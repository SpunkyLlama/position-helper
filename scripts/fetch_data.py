#!/usr/bin/env python3
"""Local end-of-day data job (yfinance).

Run this on your own machine. It reads watchlist.csv, downloads daily prices
with yfinance, and writes ONE bundle file for the app to load:

  out/market-data.json   last close + risk stats + average volume, correlation matrix, ~1y history
                         (history rows are [date, close, adjClose, volume])

Yahoo data is for personal use only (see the yfinance PyPI page), so the bundle
is git-ignored and never published. Load it in the app with "Load market data".

Usage:
  pip install -r requirements.txt
  python scripts/fetch_data.py                 # real run -> out/market-data.json
  python scripts/fetch_data.py --demo          # synthetic data, clearly flagged
  python scripts/fetch_data.py --demo --out docs/data/demo.json   # refresh the committed demo

Only the fetch needs pandas/yfinance; the stats below are standard library.
"""
import csv
import datetime as dt
import json
import math
import os
import random
import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# watchlist.local.csv (git-ignored) wins over the committed example, so your real tickers stay private.
WATCHLIST = ROOT / "watchlist.local.csv" if (ROOT / "watchlist.local.csv").exists() else ROOT / "watchlist.csv"
DEFAULT_OUT = ROOT / "out" / "market-data.json"

WINDOW = 252            # trading days used for risk stats
KEEP_DAYS = 760         # calendar days of history kept per ticker
BATCH = 20              # tickers per yfinance request
BATCH_PAUSE = float(os.environ.get("BATCH_PAUSE", "3"))      # seconds between batches
BACKOFF = float(os.environ.get("RATE_LIMIT_BACKOFF", "60"))  # seconds to wait before retrying a failed batch
MAX_RETRIES = 3
MIN_OBS = 60            # fewer observations than this -> short-history stats only (flagged)
MIN_SHORT = 10          # fewer observations than this -> no risk stats at all
MIN_COMMON = 120        # fewer shared return dates than this -> no correlation
ADV_DAYS = 30           # trading days averaged for average daily volume (shares)


def read_watchlist():
    rows = []
    with open(WATCHLIST, newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            t = (r.get("ticker") or "").strip().upper()
            if t and not t.startswith("#"):
                rows.append({"ticker": t, "sector": (r.get("sector") or "Unknown").strip(),
                             "name": (r.get("name") or "").strip(), "cik": (r.get("cik") or "").strip()})
    seen, out = set(), []
    for r in rows:
        if r["ticker"] not in seen:
            seen.add(r["ticker"])
            out.append(r)
    return out


# -------------------------------------------------------------- yfinance ----
def rows_from_frame(df, ticker):
    """One ticker's [[date, close, adjClose, volume], ...] out of a yfinance.download frame.
    volume is None where Yahoo returned none (it is shares traded that day)."""
    import pandas as pd
    sub = df[ticker] if isinstance(df.columns, pd.MultiIndex) else df
    if "Close" not in sub.columns:
        return []
    sub = sub.dropna(subset=["Close"])
    adj = sub["Adj Close"] if "Adj Close" in sub.columns else sub["Close"]
    vol = sub["Volume"] if "Volume" in sub.columns else [float("nan")] * len(sub)
    return [[idx.strftime("%Y-%m-%d"), round(float(c), 4), round(float(a), 4) if a == a else round(float(c), 4),
             int(v) if v == v else None]
            for idx, c, a, v in zip(sub.index, sub["Close"], adj, vol)]


def yf_histories(tickers):
    import yfinance as yf
    out, failed = {}, []
    for i in range(0, len(tickers), BATCH):
        batch = tickers[i:i + BATCH]
        df = None
        for attempt in range(1, MAX_RETRIES + 1):
            try:
                df = yf.download(batch, period="2y", interval="1d", auto_adjust=False, group_by="ticker",
                                 progress=False, threads=False)
                if df is not None and len(df):
                    break
            except Exception as e:  # rate limits and network errors both land here
                print("  batch error (%s), attempt %d" % (type(e).__name__, attempt), flush=True)
            if attempt < MAX_RETRIES:
                time.sleep(BACKOFF)
        for t in batch:
            try:
                rows = rows_from_frame(df, t) if df is not None and len(df) else []
            except KeyError:
                rows = []
            if rows:
                out[t] = rows
                print("%-8s %d rows" % (t, len(rows)), flush=True)
            else:
                failed.append(t)
                print("%-8s FAILED (no data returned)" % t, flush=True)
        time.sleep(BATCH_PAUSE)
    return out, failed


# ------------------------------------------------------------------ demo ----
    ipo = {"ANT": "2026-11-19"}  # demo tickers that listed recently: no prices before this date
def demo_history(tickers):
    """Synthetic prices with a shared market factor. NOT real data."""
    rng = random.Random(7)
    days, d = [], dt.date.today()
    while len(days) < 520:
        if d.weekday() < 5:
            days.append(d)
        d -= dt.timedelta(days=1)
    days.reverse()
    market = [rng.gauss(0.0004, 0.010) for _ in days]
    vrng = random.Random(11)  # volume has its own generator so prices stay identical to earlier demo bundles
    out = {}
    for t in tickers:
        beta = rng.uniform(0.2, 1.5)
        idio = rng.uniform(0.006, 0.020)
        p, rows = rng.uniform(25, 400), []
        base_vol = vrng.uniform(1e6, 5e7)
        for i, day in enumerate(days):
            p *= math.exp(beta * market[i] + rng.gauss(0.0001, idio))
            rows.append([day.isoformat(), round(p, 4), round(p, 4), int(base_vol * math.exp(vrng.gauss(0, 0.35)))])
                out[t] = [r for r in rows if r[0] >= ipo[t]] if t in ipo else rows
    return out


# ----------------------------------------------------------------- stats ----
def log_returns(rows):
    return [(rows[i][0], math.log(rows[i][2] / rows[i - 1][2])) for i in range(1, len(rows))
            if rows[i - 1][2] > 0 and rows[i][2] > 0]


    w = rows[-(WINDOW + 1):]
    if len(w) < MIN_SHORT:
        return None
    rets = [r for _, r in log_returns(w)]
    vol = statistics.pstdev(rets) * math.sqrt(252)
    if len(w) < MIN_OBS:
        # Recent listing: volatility from the days there are, flagged. No 1-year return or drawdown.
        return {"vol": round(vol, 4), "ddHigh": round(w[-1][2] / max(r[2] for r in w) - 1, 4), "n": len(w), "short": True}
    w = rows[-(WINDOW + 1):]
    if len(w) < MIN_OBS:
        return None
    rets = [r for _, r in log_returns(w)]
    vol = statistics.pstdev(rets) * math.sqrt(252)
    peak, maxdd = w[0][2], 0.0
    for row in w:
        adj = row[2]
        peak = max(peak, adj)
        maxdd = min(maxdd, adj / peak - 1)
    hi = max(r[2] for r in w)
    lo = min(r[2] for r in w)
    return {"ret1y": round(w[-1][2] / w[0][2] - 1, 4), "vol": round(vol, 4), "maxdd": round(maxdd, 4),
            "ddHigh": round(w[-1][2] / hi - 1, 4), "n": len(w)}


def avg_volume(rows):
    """Mean daily volume (shares) over the last ADV_DAYS rows; None if too few days have volume."""
    vols = [r[3] for r in rows[-ADV_DAYS:] if len(r) > 3 and r[3]]
    return round(sum(vols) / len(vols)) if len(vols) >= ADV_DAYS // 2 else None


def pearson(a, b):
    n = len(a)
    ma, mb = sum(a) / n, sum(b) / n
    cov = sum((x - ma) * (y - mb) for x, y in zip(a, b))
    va = sum((x - ma) ** 2 for x in a)
    vb = sum((y - mb) ** 2 for y in b)
    return cov / math.sqrt(va * vb) if va > 0 and vb > 0 else None


def correlation(histories):
        names = [t for t, rows in histories.items() if len(rows) >= MIN_SHORT]
    rets = {t: dict(log_returns(histories[t][-(WINDOW + 1):])) for t in names}
    m = [[None] * len(names) for _ in names]
    for i, a in enumerate(names):
        m[i][i] = 1.0
        for j in range(i + 1, len(names)):
            common = sorted(set(rets[a]) & set(rets[names[j]]))
                        need = min(MIN_COMMON, len(rets[a]), len(rets[names[j]]))  # a short history uses every day it has
            if len(common) < max(need, MIN_SHORT - 1):
                continue
            c = pearson([rets[a][d] for d in common], [rets[names[j]][d] for d in common])
            m[i][j] = m[j][i] = None if c is None else round(c, 3)
    return {"tickers": names, "matrix": m}


# ------------------------------------------------------------------ main ----
def build_bundle(wl, histories, failed, demo):
    tickers = {}
    for r in wl:
        rows = histories.get(r["ticker"])
        if not rows:
            continue
        entry = {"sector": r["sector"], "name": r["name"], "close": rows[-1][1], "date": rows[-1][0]}
        stats = risk_stats(rows)
        if stats:
            entry.update(stats)
        adv = avg_volume(rows)
        if adv is not None:
            entry["adv"] = adv
        tickers[r["ticker"]] = entry
    as_of = max(v["date"] for v in tickers.values())
    keep = WINDOW + 5
    return {"demo": demo, "asOf": as_of,
            "generated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
            "window": WINDOW, "failed": failed, "tickers": tickers,
            "corr": correlation(histories),
            "history": {t: rows[-keep:] for t, rows in histories.items() if t in tickers}}


def main():
    demo = "--demo" in sys.argv
    out = DEFAULT_OUT
    if "--out" in sys.argv:
        out = Path(sys.argv[sys.argv.index("--out") + 1])
        out = out if out.is_absolute() else Path.cwd() / out
    wl = read_watchlist()
    if not wl:
        sys.exit("watchlist.csv has no tickers.")
    names = [r["ticker"] for r in wl]
    if demo:
        histories, failed = demo_history(names), []
    else:
        histories, failed = yf_histories(names)
        if not histories:
            sys.exit("No ticker returned data. Nothing written. Yahoo may be rate limiting; wait and retry.")
    bundle = build_bundle(wl, histories, failed, demo)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(bundle, separators=(",", ":")))
    print("Wrote %s: %d tickers, as of %s%s%s" % (out, len(bundle["tickers"]), bundle["asOf"], " (DEMO DATA)" if demo else "",
                                                  ", failed: " + ",".join(failed) if failed else ""))


if __name__ == "__main__":
    main()
