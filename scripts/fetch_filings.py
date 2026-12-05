#!/usr/bin/env python3
"""SEC EDGAR filing metrics for the tickers in your watchlist.

Reads the SEC's free XBRL "company facts" API, rebuilds discrete quarters from
10-Q / 10-K data, computes the metrics from the notes (earnings quality, margins,
dilution, working capital, backlog, leverage) and writes out/filings.json for the
app's "Load market data" button.

SEC data is public domain, but the SEC requires every script to identify itself:
set SEC_USER_AGENT to your name and contact, for example
  SEC_USER_AGENT="Jane Doe jane@example.com"
The value is sent to the SEC only. It is never written to any output file.

Usage:
  python scripts/fetch_filings.py                       # whole watchlist -> out/filings.json
  python scripts/fetch_filings.py --tickers AAPL,MSFT   # a few tickers
  python scripts/fetch_filings.py --facts-dir DIR       # offline: read DIR/<TICKER>.json (testing)

Funds and ETFs have no XBRL facts and are skipped. Standard library only.
"""
import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_data import read_watchlist, ROOT  # noqa: E402

OUT_DEFAULT = ROOT / "out" / "filings.json"
CIK_CACHE = ROOT / "out" / "cik-map.json"
KEEP_QUARTERS = 12
PAUSE = float(os.environ.get("SEC_PAUSE", "0.5"))     # seconds between requests (SEC limit: 10 per second)
BACKOFF = float(os.environ.get("SEC_BACKOFF", "30"))  # wait after a 403/429 rate-limit response

# Tag fallbacks in priority order. us-gaap unless noted.
FLOW = {
    "revenue": ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet", "RevenueFromContractWithCustomerIncludingAssessedTax", "RevenuesNetOfInterestExpense"],
    "grossProfit": ["GrossProfit"],
    "costOfRevenue": ["CostOfRevenue", "CostOfGoodsAndServicesSold"],
    "opIncome": ["OperatingIncomeLoss"],
    "netIncome": ["NetIncomeLoss", "ProfitLoss"],
    "ocf": ["NetCashProvidedByUsedInOperatingActivities"],
    "capex": ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
    "sbc": ["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"],
    "da": ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization", "DepreciationAmortizationAndAccretionNet", "DepreciationAmortizationAndOther"],
    "interest": ["InterestExpense", "InterestExpenseDebt", "InterestExpenseNonoperating"],
}
SHARES = ["WeightedAverageNumberOfDilutedSharesOutstanding"]
INSTANT = {
    "receivables": ["AccountsReceivableNetCurrent"],
    "inventory": ["InventoryNet"],
    "deferredRevenue": ["ContractWithCustomerLiabilityCurrent", "DeferredRevenueCurrent"],
    "rpo": ["RevenueRemainingPerformanceObligation"],
    "debt": ["LongTermDebt", "LongTermDebtNoncurrent", "DebtLongtermAndShorttermCombinedAmount"],
    "cash": ["CashAndCashEquivalentsAtCarryingValue"],
}


def d(s):
    return dt.date.fromisoformat(s)


# ------------------------------------------------------------ extraction ----
def tag_rows(gaap, tag, unit):
    """Facts of one tag in `unit`; the newest filing wins per (start, end)."""
    best = {}
    for r in gaap.get(tag, {}).get("units", {}).get(unit, []):
        key = (r.get("start"), r["end"])
        if key not in best or r.get("filed", "") >= best[key].get("filed", ""):
            best[key] = r
    return list(best.values())


def merged(gaap, tags, unit, fn):
    """Companies switch XBRL tags over the years, so combine them: for each period end the
    first tag (in priority order) that has a value wins. Returns ({end: value}, [tags used])."""
    out, used = {}, []
    for tag in tags:
        vals = fn(tag_rows(gaap, tag, unit))
        new = {e: v for e, v in vals.items() if e not in out}
        if new:
            used.append(tag)
            out.update(new)
    return out, used


def discrete_quarters(rows):
    """{quarter end date: value} from flow facts.

    10-Q income-statement items often come as 3-month facts; cash-flow items only
    year-to-date (3, 6, 9 and 12 months). Direct 3-month facts win; otherwise a
    quarter is the difference between consecutive year-to-date facts that share a start."""
    direct, derived = {}, {}
    by_start = {}
    for r in rows:
        if "start" not in r:
            continue
        days = (d(r["end"]) - d(r["start"])).days
        if 80 <= days <= 100:
            direct[r["end"]] = r["val"]
        by_start.setdefault(r["start"], []).append(r)
    for start, facts in by_start.items():
        prev_val, prev_end = 0, d(start)
        for r in sorted(facts, key=lambda x: x["end"]):
            gap = (d(r["end"]) - prev_end).days
            if 80 <= gap <= 100:
                derived[r["end"]] = r["val"] - prev_val
                prev_val, prev_end = r["val"], d(r["end"])
            else:
                break
    derived.update(direct)
    return derived


def direct_quarters(rows):
    """Only facts that span one quarter (never derived: weighted-average share counts are not additive)."""
    return {r["end"]: r["val"] for r in rows if "start" in r and 80 <= (d(r["end"]) - d(r["start"])).days <= 100}


def annual_values(rows):
    return {r["end"]: r["val"] for r in rows if "start" in r and 350 <= (d(r["end"]) - d(r["start"])).days <= 380}


def instants(rows):
    return {r["end"]: r["val"] for r in rows if "start" not in r}


def company_quarters(facts):
    gaap = facts.get("facts", {}).get("us-gaap", {})
    flows, used = {}, {}
    for name, tags in FLOW.items():
        flows[name], used[name] = merged(gaap, tags, "USD", discrete_quarters)
    # Weighted-average shares: quarterly facts only. A Q4 figure is not derivable by subtraction,
    # so the annual average stands in for Q4 (consistent year over year).
    shares, used["dilutedShares"] = merged(gaap, SHARES, "shares", direct_quarters)
    annual, _ = merged(gaap, SHARES, "shares", annual_values)
    for e, v in annual.items():
        shares.setdefault(e, v)
    inst = {}
    for name, tags in INSTANT.items():
        inst[name], used[name] = merged(gaap, tags, "USD", instants)

    anchor = flows["revenue"] or flows["netIncome"]
    ends = sorted(anchor)[-(KEEP_QUARTERS + 4):]
    qs = []
    for e in ends:
        q = {"end": e}
        for k in FLOW:
            q[k] = flows[k].get(e)
        q["dilutedShares"] = shares.get(e)
        for k in INSTANT:
            q[k] = inst[k].get(e)
        qs.append(q)
    return qs, used


# --------------------------------------------------------------- metrics ----
def ratio(a, b):
    return a / b if a is not None and b not in (None, 0) else None


def ttm(qs, i, key):
    if i < 3:
        return None
    v = [qs[j].get(key) for j in range(i - 3, i + 1)]
    return None if any(x is None for x in v) else sum(v)


def add_metrics(qs):
    for i, q in enumerate(qs):
        gp = q["grossProfit"]
        if gp is None and q["revenue"] is not None and q["costOfRevenue"] is not None:
            gp = q["revenue"] - q["costOfRevenue"]
        q["fcf"] = None if q["ocf"] is None or q["capex"] is None else q["ocf"] - q["capex"]
        q["fcfAfterSbc"] = None if q["fcf"] is None or q["sbc"] is None else q["fcf"] - q["sbc"]
        yoy = qs[i - 4] if i >= 4 else None
        m = {
            "gm": ratio(gp, q["revenue"]),
            "opMargin": ratio(q["opIncome"], q["revenue"]),
            "revenueYoY": None if not yoy or not yoy["revenue"] or q["revenue"] is None else q["revenue"] / yoy["revenue"] - 1,
            "dilutionYoY": None if not yoy or not yoy["dilutedShares"] or q["dilutedShares"] is None else q["dilutedShares"] / yoy["dilutedShares"] - 1,
            "dso": None if q["receivables"] is None or not q["revenue"] else q["receivables"] / q["revenue"] * 91,
            "rpoYoY": None if not yoy or not yoy.get("rpo") or q["rpo"] is None else q["rpo"] / yoy["rpo"] - 1,
            "capexToDa": ratio(q["capex"], q["da"]),
        }
        ni, ocf = ttm(qs, i, "netIncome"), ttm(qs, i, "ocf")
        m["ocfToNi"] = ratio(ocf, ni) if ni and ni > 0 else None
        fcfs, rev = ttm(qs, i, "fcfAfterSbc"), ttm(qs, i, "revenue")
        m["fcfMarginAfterSbc"] = ratio(fcfs, rev)
        oi, intr = ttm(qs, i, "opIncome"), ttm(qs, i, "interest")
        m["interestCover"] = ratio(oi, intr) if intr and intr > 0 else None
        if gp is not None:
            q["grossProfit"] = gp
        q["m"] = {k: (None if v is None else round(v, 4)) for k, v in m.items()}
    return qs


def flags_for(qs):
    """The notes' red flags, in plain words. Needs enough quarters to compare."""
    out = []
    if len(qs) < 2:
        return out
    cur, prev = qs[-1], qs[-2]
    m, pm = cur["m"], prev["m"]
    # Banks and insurers have no gross margin, and their operating cash flow swings with trading balances,
    # so cash-conversion, receivables, capex and coverage checks would only mislead.
    if all(q["m"]["gm"] is None for q in qs[-4:]):
        return []

    if m["ocfToNi"] is not None and pm["ocfToNi"] is not None and m["ocfToNi"] < 0.8 and pm["ocfToNi"] < 0.8:
        out.append(("cash", "warn", "Operating cash flow is %.0f%% of net income over the last 12 months, and was low a quarter earlier too. Check receivables and accruals." % (m["ocfToNi"] * 100)))
    if m["fcfMarginAfterSbc"] is not None and m["fcfMarginAfterSbc"] < 0:
        out.append(("sbc", "warn", "Free cash flow is negative after stock-based compensation (%.1f%% of revenue over 12 months). SBC is paid in dilution." % (m["fcfMarginAfterSbc"] * 100)))
    if m["dilutionYoY"] is not None and m["dilutionYoY"] > 0.03:
        out.append(("dilution", "warn", "Diluted share count is up %.1f%% year over year. Is dilution outpacing buybacks?" % (m["dilutionYoY"] * 100)))
    if len(qs) >= 6:
        d1 = None if m["gm"] is None or qs[-5]["m"]["gm"] is None else m["gm"] - qs[-5]["m"]["gm"]
        d2 = None if pm["gm"] is None or qs[-6]["m"]["gm"] is None else pm["gm"] - qs[-6]["m"]["gm"]
        if d1 is not None and d2 is not None and d1 < -0.01 and d2 < -0.01:
            out.append(("margin", "warn", "Gross margin is down %.1f points year over year, and was down the quarter before as well." % (-d1 * 100)))
    if len(qs) >= 5 and m["dso"] is not None and qs[-5]["m"]["dso"]:
        dso_g = m["dso"] / qs[-5]["m"]["dso"] - 1
        rev_g = m["revenueYoY"] if m["revenueYoY"] is not None else 0
        if dso_g > 0.10 and dso_g > rev_g:
            out.append(("dso", "warn", "Days sales outstanding rose %.0f%% year over year, faster than revenue (%.0f%%). That can signal weaker demand or looser terms." % (dso_g * 100, rev_g * 100)))
    if m["rpoYoY"] is not None and m["revenueYoY"] is not None and m["rpoYoY"] < m["revenueYoY"] - 0.05:
        out.append(("rpo", "warn", "Remaining performance obligations grew %.0f%% against revenue growth of %.0f%%. Contracted backlog is growing slower than sales." % (m["rpoYoY"] * 100, m["revenueYoY"] * 100)))
    if m["interestCover"] is not None and m["interestCover"] < 3:
        out.append(("interest", "warn", "Operating income covers interest only %.1fx over the last 12 months." % m["interestCover"]))
    if m["capexToDa"] is not None and m["capexToDa"] > 1.5:
        out.append(("capex", "info", "Capital spending is %.1fx depreciation. Heavy investment: check the return it is expected to earn." % m["capexToDa"]))
    return [{"k": k, "lvl": lvl, "msg": msg} for k, lvl, msg in out]


def latest_filing(facts):
    best = None
    for tag in facts.get("facts", {}).get("us-gaap", {}).values():
        for rows in tag.get("units", {}).values():
            for r in rows:
                if r.get("form") in ("10-K", "10-Q") and (best is None or (r["filed"], r["end"]) > (best["filed"], best["periodEnd"])):
                    best = {"form": r["form"], "filed": r["filed"], "periodEnd": r["end"]}
    return best


def build_company(facts):
    qs, used = company_quarters(facts)
    if len(qs) < 4:
        return None
    qs = add_metrics(qs)
    flags = flags_for(qs)
    notes = []
    if all(q["m"]["gm"] is None for q in qs[-4:]):
        notes.append("No gross margin reported (bank, insurer or similar). Cash-conversion, working-capital and coverage checks are not meaningful here, so no flags are raised.")
    return {"cik": facts.get("cik"), "name": facts.get("entityName", ""), "latest": latest_filing(facts), "tags": used,
            "flags": flags, "notes": notes, "quarters": qs[-KEEP_QUARTERS:]}


# --------------------------------------------------------------- network ----
def ua():
    v = os.environ.get("SEC_USER_AGENT", "").strip()
    if not v or "@" not in v:
        sys.exit('Set SEC_USER_AGENT to your name and contact email, e.g. SEC_USER_AGENT="Jane Doe jane@example.com". The SEC requires it.')
    return v


def get_json(url, agent):
    req = urllib.request.Request(url, headers={"User-Agent": agent, "Accept-Encoding": "identity"})
    for attempt in range(1, 5):
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code in (403, 429) and attempt < 4:
                print("  rate limited by the SEC, waiting %ss" % int(BACKOFF), flush=True)
                time.sleep(BACKOFF)
                continue
            raise
    return None


def cik_map(agent):
    if CIK_CACHE.exists() and time.time() - CIK_CACHE.stat().st_mtime < 7 * 86400:
        return json.loads(CIK_CACHE.read_text())
    raw = get_json("https://www.sec.gov/files/company_tickers.json", agent)
    m = {v["ticker"].upper(): int(v["cik_str"]) for v in raw.values()}
    CIK_CACHE.parent.mkdir(parents=True, exist_ok=True)
    CIK_CACHE.write_text(json.dumps(m))
    return m


def main():
    args = sys.argv[1:]
    opt = lambda k: args[args.index(k) + 1] if k in args else None  # noqa: E731
    out = Path(opt("--out")) if opt("--out") else OUT_DEFAULT
    facts_dir = Path(opt("--facts-dir")) if opt("--facts-dir") else None
    wl = read_watchlist()
    only = opt("--tickers")
    if only:
        want = {t.strip().upper() for t in only.split(",")}
        wl = [r for r in wl if r["ticker"] in want] or [{"ticker": t, "sector": "Unknown", "name": "", "cik": ""} for t in sorted(want)]
    agent = None if facts_dir else ua()
    ciks = {} if facts_dir else None

    companies, skipped = {}, {}
    for i, r in enumerate(wl):
        t = r["ticker"]
        try:
            if facts_dir:
                p = facts_dir / (t + ".json")
                if not p.exists():
                    skipped[t] = "no file"
                    continue
                facts = json.loads(p.read_text())
            else:
                if ciks is None or not ciks:
                    ciks = cik_map(agent)
                cik = int(r["cik"]) if r.get("cik") else ciks.get(t)
                if cik is None:
                    skipped[t] = "no SEC filer (fund or foreign listing)"
                    print("%-8s skipped: %s" % (t, skipped[t]), flush=True)
                    continue
                time.sleep(PAUSE)
                facts = get_json("https://data.sec.gov/api/xbrl/companyfacts/CIK%010d.json" % cik, agent)
            c = build_company(facts)
            if c is None:
                skipped[t] = "not enough quarterly XBRL data"
                print("%-8s skipped: %s" % (t, skipped[t]), flush=True)
                continue
            companies[t] = c
            print("%-8s %s: %d quarters, %d flags" % (t, c["name"], len(c["quarters"]), len(c["flags"])), flush=True)
        except urllib.error.HTTPError as e:
            if e.code == 404 and not facts_dir:
                # The ticker is in the SEC's list but the SEC holds no XBRL company facts for it: a fund or trust
                # (SPY, GLD-style products), or a wrong cik in watchlist.local.csv. Not a failure of the run.
                skipped[t] = "no XBRL financial data from the SEC (fund, trust, or wrong cik)"
                print("%-8s skipped: %s" % (t, skipped[t]), flush=True)
                continue
            skipped[t] = "HTTP %s" % e.code
            print("%-8s FAILED: HTTP %s" % (t, e.code), flush=True)
        except Exception as e:  # one bad company must not sink the run
            skipped[t] = type(e).__name__
            print("%-8s FAILED: %s" % (t, e), flush=True)
    if not companies:
        sys.exit("No company returned filing data. Nothing written.")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"generated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
                               "source": "SEC EDGAR XBRL company facts", "sample": "--sample" in args,
                               "companies": companies, "skipped": skipped}, separators=(",", ":")))
    print("Wrote %s: %d companies, %d skipped" % (out, len(companies), len(skipped)))


if __name__ == "__main__":
    main()
