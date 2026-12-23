#!/usr/bin/env python3
"""ETF holdings from SEC Form N-PORT, matched to your watchlist tickers.

For each fund on the watchlist, finds its latest public NPORT-P filing on SEC EDGAR, reads every holding, and
matches holdings to watchlist tickers through etf_isins.csv. N-PORT lists no tickers, and ISIN is the only
identifier on every holding: CUSIP is 000000000 for companies registered outside the US, LEI is missing for some,
and names mislead. Unmatched stocks are grouped as other (canMatch lists the tickers that can be matched); cash pools, bonds and derivatives as non-stock. Writes
out/etf-holdings.json for the app.

N-PORT data is public but lags: a quarter's filing appears about 60 days after the quarter ends, and the bundle
carries each fund's as-of date.

The SEC requires every script to identify itself: set SEC_USER_AGENT to your name and contact, for example
  SEC_USER_AGENT="Jane Doe jane@example.com"
The value is sent to the SEC only. It is never written to any output file.

Usage:
  python scripts/fetch_etf_holdings.py                        # watchlist funds -> out/etf-holdings.json
  python scripts/fetch_etf_holdings.py --tickers SPY,QTUM     # a few funds
  python scripts/fetch_etf_holdings.py --xml-dir DIR          # offline: read DIR/<TICKER>.xml (testing)

Which tickers are funds: those on the SEC's fund list (company_tickers_mf.json), plus watchlist names with "ETF"
as a whole word (SPY is a unit investment trust and is not on the fund list). A trust that files for many funds is searched
newest first, reading each filing's small SEC header for its series ID. Standard library only.
"""
import csv
import datetime as dt
import json
import re
import sys
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_data import read_watchlist, ROOT  # noqa: E402
from fetch_filings import ua, cik_map, PAUSE, BACKOFF  # noqa: E402

OUT_DEFAULT = ROOT / "out" / "etf-holdings.json"
ISIN_MAP = ROOT / "etf_isins.csv"
SERIES_CACHE = ROOT / "out" / "nport-series-cache.json"
MAX_SCAN = 600   # filing headers to read in one trust before giving up on a series
TOP_OTHER = 10


def isin_ok(isin):
    """12 characters, 2-letter country, and a valid check digit (letters A=10 .. Z=35, then Luhn)."""
    s = (isin or "").strip().upper()
    if not re.fullmatch(r"[A-Z]{2}[A-Z0-9]{9}[0-9]", s):
        return False
    digits = "".join(str(int(c, 36)) for c in s)
    total = 0
    for i, ch in enumerate(reversed(digits)):
        n = int(ch)
        if i % 2 == 1:
            n *= 2
            if n > 9:
                n -= 9
        total += n
    return total % 10 == 0


def read_isin_map(path=None):
    with open(path or ISIN_MAP, newline="", encoding="utf-8") as f:
        return {r["isin"].strip().upper(): r["ticker"].strip().upper() for r in csv.DictReader(f) if r.get("isin")}


def _local(tag):
    return tag.rsplit("}", 1)[-1]


def _child(el, name):
    for c in el:
        if _local(c.tag) == name:
            return c
    return None


def _text(el, name):
    c = _child(el, name) if el is not None else None
    return (c.text or "").strip() if c is not None and c.text else ""


def _num(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


def parse_nport(text):
    """Holdings and fund facts from an NPORT-P primary_doc.xml."""
    root = ET.fromstring(text.encode("utf-8"))
    gen = next((e for e in root.iter() if _local(e.tag) == "genInfo"), None)
    fund = next((e for e in root.iter() if _local(e.tag) == "fundInfo"), None)
    holdings = []
    for s in (e for e in root.iter() if _local(e.tag) == "invstOrSec"):
        ids = _child(s, "identifiers")
        isin = _child(ids, "isin") if ids is not None else None
        holdings.append({
            "name": _text(s, "name"),
            "isin": (isin.get("value") or "").strip().upper() if isin is not None else "",
            "cusip": _text(s, "cusip"),
            "pct": _num(_text(s, "pctVal")) or 0.0,
            "cat": _text(s, "assetCat"),
        })
    # repPdDate is the date the holdings are as of; repPdEnd is the fund's fiscal year-end (QTUM: 2026-12-31).
    return {"asOf": _text(gen, "repPdDate") or _text(gen, "repPdEnd"), "netAssets": _num(_text(fund, "netAssets")),
            "regName": _text(gen, "regName"), "holdings": holdings}


STOCK_CATS = {"EC", "EP"}   # N-PORT asset categories: common and preferred equity


def match_holdings(holdings, isin_map, top=TOP_OTHER):
    """Sum each ticker's share classes. Unmatched stocks are other; cash pools, bonds and derivatives are non-stock.
    Percents are of net assets and can sum past 100 when a fund reinvests cash collateral from lent shares."""
    out, other, non_stock, matched = {}, [], 0.0, 0
    for h in holdings:
        t = isin_map.get(h["isin"])
        if t:
            out[t] = out.get(t, 0.0) + h["pct"]
            matched += 1
        elif h.get("cat") in STOCK_CATS:
            other.append([h["name"], h["pct"]])
        else:
            non_stock += h["pct"]
    other.sort(key=lambda x: -x[1])
    return {"holdings": out, "otherPct": sum(p for _, p in other), "nonStockPct": non_stock, "topOther": other[:top],
            "matched": matched, "count": len(holdings)}


def _ymd(s):
    s = (s or "").strip()
    return "%s-%s-%s" % (s[:4], s[4:6], s[6:8]) if re.fullmatch(r"\d{8}", s) else ""


def header_series(text):
    """Series ID, class tickers, period and filing date from a filing's .hdr.sgml."""
    one = lambda tag: (re.search(r"^<%s>(.*)$" % tag, text, re.M) or [None, ""])[1].strip()  # noqa: E731
    return {"seriesId": one("SERIES-ID"),
            "tickers": [t.strip().upper() for t in re.findall(r"^<CLASS-CONTRACT-TICKER-SYMBOL>(.*)$", text, re.M) if t.strip()],
            "period": _ymd(one("PERIOD")), "filed": _ymd(one("FILING-DATE"))}


# ---------------- network (not used with --xml-dir) ----------------

def get(url, agent):
    req = urllib.request.Request(url, headers={"User-Agent": agent, "Accept-Encoding": "identity"})
    for attempt in range(1, 5):
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                return r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            if e.code in (403, 429) and attempt < 4:
                print("  rate limited by the SEC, waiting %ss" % int(BACKOFF), flush=True)
                time.sleep(BACKOFF)
                continue
            raise
    return None


def fund_map(agent):
    raw = json.loads(get("https://www.sec.gov/files/company_tickers_mf.json", agent))
    i = {k: n for n, k in enumerate(raw["fields"])}
    return {r[i["symbol"]].upper(): (int(r[i["cik"]]), r[i["seriesId"]]) for r in raw["data"]}


def latest_nport(cik, series, agent, cache):
    """(accession, raw document name, filing date) of the newest NPORT-P for this fund, or None."""
    sub = json.loads(get("https://data.sec.gov/submissions/CIK%010d.json" % cik, agent))
    r = sub["filings"]["recent"]
    rows = [(r["accessionNumber"][n], r["primaryDocument"][n], r["filingDate"][n]) for n, f in enumerate(r["form"]) if f == "NPORT-P"]
    if series is None:
        return rows[0] if rows else None
    for acc, doc, filed in rows[:MAX_SCAN]:
        sid = cache.get(acc)
        if sid is None:
            time.sleep(PAUSE)
            hdr = get("https://www.sec.gov/Archives/edgar/data/%d/%s/%s.hdr.sgml" % (cik, acc.replace("-", ""), acc), agent)
            sid = cache[acc] = header_series(hdr)["seriesId"]
        if sid == series:
            return acc, doc, filed
    return None


def bundle_entry(text, isin_map, extra=None):
    p = parse_nport(text)
    m = match_holdings(p["holdings"], isin_map)
    e = {"name": p["regName"], "asOf": p["asOf"], "netAssets": p["netAssets"]}
    e.update(extra or {})
    e.update(m)
    return e


def is_fund(row, fund_symbols):
    """On the SEC's fund list, or "ETF" as a whole word in the name: a plain substring test calls Netflix a fund."""
    return row["ticker"] in fund_symbols or re.search(r"\bETF\b", row.get("name", ""), re.I) is not None


def default_funds(agent):
    fm = fund_map(agent)
    return [r["ticker"] for r in read_watchlist() if is_fund(r, fm)], fm


def main():
    args = sys.argv[1:]
    opt = lambda k: args[args.index(k) + 1] if k in args else None  # noqa: E731
    out = Path(opt("--out")) if opt("--out") else OUT_DEFAULT
    xml_dir = Path(opt("--xml-dir")) if opt("--xml-dir") else None
    tickers = [t.strip().upper() for t in opt("--tickers").split(",") if t.strip()] if opt("--tickers") else None
    isin_map = read_isin_map()
    funds, skipped = {}, {}

    if xml_dir:
        for t in tickers or []:
            f = xml_dir / (t + ".xml")
            if not f.exists():
                skipped[t] = "no %s in --xml-dir" % f.name
                continue
            funds[t] = bundle_entry(f.read_text(encoding="utf-8"), isin_map)
    else:
        agent = ua()
        if tickers is None:
            tickers, fm = default_funds(agent)
        else:
            fm = fund_map(agent)
        ciks = cik_map(agent)
        cache = json.loads(SERIES_CACHE.read_text()) if SERIES_CACHE.exists() else {}
        for t in tickers:
            try:
                cik, series = fm.get(t) or (ciks.get(t), None)
                if not cik:
                    skipped[t] = "not on the SEC's fund or company lists"
                    continue
                found = latest_nport(cik, series, agent, cache)
                if not found:
                    skipped[t] = "no NPORT-P filing found (not a 1940 Act fund, or series not in the last %d filings)" % MAX_SCAN
                    continue
                acc, doc, filed = found
                time.sleep(PAUSE)
                raw = get("https://www.sec.gov/Archives/edgar/data/%d/%s/%s" % (cik, acc.replace("-", ""), doc.split("/")[-1]), agent)
                funds[t] = bundle_entry(raw, isin_map, {"filed": filed, "accession": acc})
            except urllib.error.HTTPError as e:
                skipped[t] = "HTTP %s" % e.code
            except (ET.ParseError, KeyError, ValueError) as e:
                skipped[t] = "could not read the filing: %s" % e
        SERIES_CACHE.parent.mkdir(parents=True, exist_ok=True)
        SERIES_CACHE.write_text(json.dumps(cache))

    for t, e in funds.items():
        print("%-6s as of %s: %d of %d holdings matched, %.1f%% other stocks, %.1f%% not stocks"
              % (t, e["asOf"], e["matched"], e["count"], e["otherPct"], e["nonStockPct"]))
    for t, why in skipped.items():
        print("%-6s skipped: %s" % (t, why))
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"generated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
                               "source": "SEC Form N-PORT", "canMatch": sorted(set(isin_map.values())), "funds": funds, "skipped": skipped}, indent=1))
    print("%d funds, %d skipped -> %s" % (len(funds), len(skipped), out))


if __name__ == "__main__":
    main()
