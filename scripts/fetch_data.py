#!/usr/bin/env python3
"""Daily end-of-day data job.

Reads watchlist.csv, pulls daily prices from Tiingo, and writes static JSON
files under docs/data/ for the GitHub Pages app to read:

  docs/data/latest.json         last close + risk stats per ticker
  docs/data/corr.json           correlation matrix of daily returns
  docs/data/history/<TICKER>.json   [[date, close, adjClose], ...]

Only public market data is written. Nothing about anyone's holdings ever
touches this repo.

Usage:
  TIINGO_API_KEY=... python scripts/fetch_data.py        # real run
  python scripts/fetch_data.py --demo                    # synthetic data, clearly flagged

Standard library only, so the workflow needs no pip install.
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
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WATCHLIST = ROOT / "watchlist.csv"
OUT = ROOT / "docs" / "data"
HIST = OUT / "history"

WINDOW = 252            # trading days used for risk stats
KEEP_DAYS = 760         # calendar days of history kept per ticker
MIN_OBS = 60            # fewer observations than this -> no risk stats
MIN_COMMON = 120        # fewer shared return dates than this -> no correlation
REQUEST_DELAY = float(os.environ.get("REQUEST_DELAY", "1.5"))   # seconds between requests
BACKOFF = float(os.environ.get("RATE_LIMIT_BACKOFF", "120"))    # seconds to wait after HTTP 429
MAX_RETRIES = 5


def read_watchlist():
    rows = []
    with open(WATCHLIST, newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            t = (r.get("ticker") or "").strip().upper()
            if t and not t.startswith("#"):
                rows.append({"ticker": t, "sector": (r.get("sector") or "Unknown").strip(),
                             "name": (r.get("name") or "").strip()})
    seen, out = set(), []
    for r in rows:
        if r["ticker"] not in seen:
            seen.add(r["ticker"])
            out.append(r)
    return out


# ---------------------------------------------------------------- Tiingo ----
def tiingo_prices(ticker, start, token):
    url = ("https://api.tiingo.com/tiingo/daily/%s/prices?startDate=%s&resampleFreq=daily"
           % (urllib.request.quote(ticker), start))
    req = urllib.request.Request(url, headers={"Authorization": "Token " + token,
                                               "Content-Type": "application/json"})
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < MAX_RETRIES:
                print("  rate limited on %s, waiting %ss" % (ticker, int(BACKOFF)), flush=True)
                time.sleep(BACKOFF)
                continue
            if e.code == 404:
                raise LookupError("not found at Tiingo")
            if attempt < MAX_RETRIES and e.code >= 500:
                time.sleep(5 * attempt)
                continue
            raise
        except (urllib.error.URLError, TimeoutError):
            if attempt < MAX_RETRIES:
                time.sleep(5 * attempt)
                continue
            raise
    return []


def load_history(ticker):
    p = HIST / (ticker + ".json")
    if not p.exists():
        return {}
    try:
        return {r[0]: [r[1], r[2]] for r in json.loads(p.read_text())}
    except (ValueError, IndexError):
        return {}


def save_history(ticker, rows):
    HIST.mkdir(parents=True, exist_ok=True)
    (HIST / (ticker + ".json")).write_text(json.dumps(rows, separators=(",", ":")))


def merge(existing, fresh):
    for r in fresh:
        d = r["date"][:10]
        close, adj = r.get("close"), r.get("adjClose", r.get("close"))
        if close is None or adj is None:
            continue
        existing[d] = [round(float(close), 4), round(float(adj), 4)]
    cutoff = (dt.date.today() - dt.timedelta(days=KEEP_DAYS)).isoformat()
    return [[d, v[0], v[1]] for d, v in sorted(existing.items()) if d >= cutoff]


# ------------------------------------------------------------------ demo ----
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
    out = {}
    for t in tickers:
        beta = rng.uniform(0.2, 1.5)
        idio = rng.uniform(0.006, 0.020)
        p, rows = rng.uniform(25, 400), []
        for i, day in enumerate(days):
            p *= math.exp(beta * market[i] + rng.gauss(0.0001, idio))
            rows.append([day.isoformat(), round(p, 4), round(p, 4)])
        out[t] = rows
    return out


# ----------------------------------------------------------------- stats ----
def log_returns(rows):
    return [(rows[i][0], math.log(rows[i][2] / rows[i - 1][2])) for i in range(1, len(rows))
            if rows[i - 1][2] > 0 and rows[i][2] > 0]


def risk_stats(rows):
    w = rows[-(WINDOW + 1):]
    if len(w) < MIN_OBS:
        return None
    rets = [r for _, r in log_returns(w)]
    vol = statistics.pstdev(rets) * math.sqrt(252)
    peak, maxdd = w[0][2], 0.0
    for _, _, adj in w:
        peak = max(peak, adj)
        maxdd = min(maxdd, adj / peak - 1)
    hi = max(r[2] for r in w)
    lo = min(r[2] for r in w)
    return {"ret1y": round(w[-1][2] / w[0][2] - 1, 4), "vol": round(vol, 4), "maxdd": round(maxdd, 4),
            "ddHigh": round(w[-1][2] / hi - 1, 4), "n": len(w)}


def pearson(a, b):
    n = len(a)
    ma, mb = sum(a) / n, sum(b) / n
    cov = sum((x - ma) * (y - mb) for x, y in zip(a, b))
    va = sum((x - ma) ** 2 for x in a)
    vb = sum((y - mb) ** 2 for y in b)
    return cov / math.sqrt(va * vb) if va > 0 and vb > 0 else None


def correlation(histories):
    names = [t for t, rows in histories.items() if len(rows) >= MIN_OBS]
    rets = {t: dict(log_returns(histories[t][-(WINDOW + 1):])) for t in names}
    m = [[None] * len(names) for _ in names]
    for i, a in enumerate(names):
        m[i][i] = 1.0
        for j in range(i + 1, len(names)):
            common = sorted(set(rets[a]) & set(rets[names[j]]))
            if len(common) < MIN_COMMON:
                continue
            c = pearson([rets[a][d] for d in common], [rets[names[j]][d] for d in common])
            m[i][j] = m[j][i] = None if c is None else round(c, 3)
    return {"tickers": names, "matrix": m}


# ------------------------------------------------------------------ main ----
def main():
    demo = "--demo" in sys.argv
    token = os.environ.get("TIINGO_API_KEY", "")
    if not demo and not token:
        sys.exit("TIINGO_API_KEY is not set. Add it as a repository secret, or run with --demo.")

    wl = read_watchlist()
    if not wl:
        sys.exit("watchlist.csv has no tickers.")
    OUT.mkdir(parents=True, exist_ok=True)

    histories, failed = {}, []
    if demo:
        histories = demo_history([r["ticker"] for r in wl])
        for t, rows in histories.items():
            save_history(t, rows)
    else:
        start = (dt.date.today() - dt.timedelta(days=KEEP_DAYS)).isoformat()
        for i, r in enumerate(wl):
            t = r["ticker"]
            existing = load_history(t)
            since = start
            if existing:
                since = (dt.date.fromisoformat(max(existing)) - dt.timedelta(days=7)).isoformat()
            try:
                fresh = tiingo_prices(t, since, token)
                rows = merge(existing, fresh)
                save_history(t, rows)
                histories[t] = rows
                print("%3d/%d %-8s %d rows" % (i + 1, len(wl), t, len(rows)), flush=True)
            except Exception as e:  # keep going; one bad ticker must not sink the run
                failed.append(t)
                print("%3d/%d %-8s FAILED: %s" % (i + 1, len(wl), t, e), flush=True)
                if existing:
                    histories[t] = [[d, v[0], v[1]] for d, v in sorted(existing.items())]
            time.sleep(REQUEST_DELAY)
        if not histories:
            sys.exit("No ticker returned data. Nothing written.")

    tickers = {}
    for r in wl:
        rows = histories.get(r["ticker"])
        if not rows:
            continue
        entry = {"sector": r["sector"], "name": r["name"], "close": rows[-1][1], "date": rows[-1][0]}
        stats = risk_stats(rows)
        if stats:
            entry.update(stats)
        tickers[r["ticker"]] = entry

    as_of = max(v["date"] for v in tickers.values())
    latest = {"demo": demo, "asOf": as_of, "generated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
              "window": WINDOW, "failed": failed, "tickers": tickers}
    (OUT / "latest.json").write_text(json.dumps(latest, indent=1))
    (OUT / "corr.json").write_text(json.dumps(correlation(histories), separators=(",", ":")))
    print("Wrote %d tickers, as of %s%s%s" % (len(tickers), as_of, " (DEMO DATA)" if demo else "",
                                              ", failed: " + ",".join(failed) if failed else ""))


if __name__ == "__main__":
    main()
