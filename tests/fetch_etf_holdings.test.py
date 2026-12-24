"""Tests for step 3d, part 1: scripts/fetch_etf_holdings.py and the ISIN map. Run: python tests/fetch_etf_holdings.test.py
No network. Uses two real SEC files, trimmed:
  tests/nport-sample-spy.xml   SPY's NPORT-P for 2026-09-30, cut from 504 holdings to 11 chosen to hit each trap
  tests/nport-sample.hdr.sgml  the SEC header of one NPORT-P from a trust that files for many funds

Why an ISIN map (owner's decision, 2026-12-22): N-PORT holdings carry no ticker. ISIN is the only identifier on
every holding. CUSIP is 000000000 for companies registered outside the US (Linde, Medtronic); LEI is missing for
some (Chevron); names mislead (Honeywell International vs the spun-off Honeywell Aerospace). ISIN is one per share
class, so a company with two classes (Alphabet) has two rows in the map under one ticker.

THE CONTRACT
  etf_isins.csv (repo root): ticker,isin,name. One row per share class. Every ISIN passes its check digit.
  fetch_etf_holdings.isin_ok(isin) -> bool                 12 characters and a valid check digit
  fetch_etf_holdings.read_isin_map(path=None) -> {isin: ticker}
  fetch_etf_holdings.parse_nport(text) -> {"asOf", "netAssets", "regName", "holdings": [{"name", "isin", "cusip", "pct", "cat"}]}
      pct is the filing's pctVal: percent of the fund's net assets, as a float (7.37 means 7.37%).
  fetch_etf_holdings.match_holdings(holdings, isin_map, top=10)
      -> {"holdings": {ticker: pct summed over its classes}, "otherPct", "nonStockPct", "topOther": [[name, pct], ...],
          "matched", "count"}
      otherPct: unmatched stocks (assetCat EC or EP). nonStockPct: every other unmatched line (cash pools, bonds,
      derivatives). Percents can sum past 100: a fund that lends shares reinvests the cash collateral (QTUM: 12% in a
      cash pool, 112% in all). matched and count are numbers of holding lines. topOther: the largest unmatched stocks.
  asOf is the filing's repPdDate, the date the holdings are as of. Not repPdEnd: that is the fund's fiscal year-end.
  fetch_etf_holdings.is_fund(watchlist_row, fund_symbols) -> bool
      on the SEC's fund list, or "ETF" as a whole word in the watchlist name (SPY is not on the fund list)
  fetch_etf_holdings.header_series(text) -> {"seriesId", "tickers", "period", "filed"}   dates as YYYY-MM-DD
  python scripts/fetch_etf_holdings.py --xml-dir DIR --tickers A,B --out FILE
      offline: reads DIR/<TICKER>.xml, needs no SEC_USER_AGENT, and writes
      {"generated", "funds": {TICKER: {"asOf", "netAssets", "holdings", "otherPct", "topOther", "matched", "count"}},
       "skipped": {TICKER: reason}}
"""
import contextlib, csv, io, json, os, sys, tempfile, unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT / "scripts"))
try:
    import fetch_etf_holdings as fe  # noqa: E402
except ImportError:
    fe = None

SAMPLE = HERE / "nport-sample-spy.xml"
HEADER = HERE / "nport-sample.hdr.sgml"
FUNDS = {"SPY", "SCHA", "AGG", "TLT", "GLD", "RWX", "ICLN", "QTUM"}
EXTRA = {"XOM"}   # not on the watchlist: the owner asked for it (2026-12-24), as the app has it in its demo prices and example


def need():
    if fe is None:
        raise AssertionError("scripts/fetch_etf_holdings.py does not exist yet")


def watchlist():
    with open(ROOT / "watchlist.csv", newline="", encoding="utf-8") as f:
        return [r["ticker"].strip().upper() for r in csv.DictReader(f) if r["ticker"].strip() and not r["ticker"].startswith("#")]


class IsinMap(unittest.TestCase):
    def test_check_digit(self):
        need()
        self.assertTrue(fe.isin_ok("US0378331005"))    # Apple
        self.assertTrue(fe.isin_ok("IE000S9YS762"))    # Linde, letters inside
        self.assertFalse(fe.isin_ok("US0378331006"))   # last digit wrong
        self.assertFalse(fe.isin_ok("US037833100"))    # too short

    def test_map_file(self):
        path = ROOT / "etf_isins.csv"
        self.assertTrue(path.exists(), "etf_isins.csv does not exist yet")
        with open(path, newline="", encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        need()
        bad = [r["isin"] for r in rows if not fe.isin_ok(r["isin"])]
        self.assertEqual(bad, [], "ISINs failing the check digit")
        isins = [r["isin"] for r in rows]
        self.assertEqual(len(isins), len(set(isins)), "an ISIN appears twice")
        tickers = {r["ticker"] for r in rows}
        wl = set(watchlist())
        self.assertEqual(tickers - wl, EXTRA, "map tickers not on the watchlist")
        self.assertEqual((wl - FUNDS) - tickers, set(), "watchlist stocks missing from the map")
        self.assertEqual(sum(1 for r in rows if r["ticker"] == "GOOGL"), 2, "GOOGL needs both Alphabet share classes")
        self.assertEqual(fe.read_isin_map(path).get("US02079K1079"), "GOOGL")
        # From the funds' own filings: SPY 2026-09-30 for Exxon (a new holding company since July 2026, so a new ISIN), ICLN 2026-10-31 for Enphase.
        self.assertEqual(fe.read_isin_map(path).get("US30233Q1085"), "XOM")
        self.assertEqual(fe.read_isin_map(path).get("US29355A1079"), "ENPH")
        self.assertEqual(fe.read_isin_map(path).get("US03703U1079"), "ANT")


class ParseAndMatch(unittest.TestCase):
    def setUp(self):
        need()
        self.p = fe.parse_nport(SAMPLE.read_text(encoding="utf-8"))
        self.m = fe.match_holdings(self.p["holdings"], fe.read_isin_map())

    def test_parse(self):
        self.assertEqual(self.p["asOf"], "2026-09-30")
        self.assertAlmostEqual(self.p["netAssets"], 809216143062.12, places=2)
        self.assertEqual(len(self.p["holdings"]), 11)
        apple = [h for h in self.p["holdings"] if h["isin"] == "US0378331005"][0]
        self.assertAlmostEqual(apple["pct"], 7.369258000012)
        linde = [h for h in self.p["holdings"] if h["name"] == "Linde PLC"][0]
        self.assertEqual((linde["isin"], linde["cusip"]), ("IE000S9YS762", "000000000"))

    def test_two_share_classes_sum(self):
        self.assertAlmostEqual(self.m["holdings"]["GOOGL"], 2.455813461735 + 3.061318570351)

    def test_name_trap(self):
        # Honeywell Aerospace is a different company: only Honeywell International counts as HON.
        self.assertAlmostEqual(self.m["holdings"]["HON"], 0.101621159099)

    def test_no_cusip_and_no_lei_still_match(self):
        self.assertIn("LIN", self.m["holdings"])   # CUSIP 000000000
        self.assertIn("MDT", self.m["holdings"])   # CUSIP 000000000
        self.assertIn("CVX", self.m["holdings"])   # no LEI

    def test_other(self):
        self.assertEqual((self.m["matched"], self.m["count"]), (8, 11))
        self.assertAlmostEqual(self.m["otherPct"], 0.075628021497 + 0.074657395589)   # Aflac, Honeywell Aerospace
        self.assertEqual([n for n, _ in self.m["topOther"]], ["Aflac Inc", "Honeywell Aerospace Inc"])

    def test_non_stock_lines_are_apart(self):
        # The one derivative (a contingent value right, assetCat DE) is not a stock.
        self.assertAlmostEqual(self.m["nonStockPct"], 0.000003186572)

    def test_cash_pool_is_not_other_stocks(self):
        # Shape of QTUM's 2026-09-30 filing: lent-share collateral in a cash pool, assetCat STIV.
        h = [{"name": "Pool LLC", "isin": "", "cusip": "", "pct": 11.98, "cat": "STIV"},
             {"name": "Arqit Quantum Inc", "isin": "", "cusip": "", "pct": 2.12, "cat": "EC"},
             {"name": "Apple Inc", "isin": "US0378331005", "cusip": "", "pct": 1.0, "cat": "EC"}]
        m = fe.match_holdings(h, {"US0378331005": "AAPL"})
        self.assertAlmostEqual(m["otherPct"], 2.12)
        self.assertAlmostEqual(m["nonStockPct"], 11.98)
        self.assertEqual(m["topOther"], [["Arqit Quantum Inc", 2.12]])

    def test_as_of_is_the_holdings_date_not_fiscal_year_end(self):
        # QTUM's filing has repPdEnd 2026-12-31 (fiscal year-end) and repPdDate 2026-09-30 (holdings date).
        text = SAMPLE.read_text(encoding="utf-8").replace("<repPdEnd>2026-09-30</repPdEnd>", "<repPdEnd>2026-12-31</repPdEnd>")
        self.assertIn("<repPdEnd>2026-12-31</repPdEnd>", text)
        self.assertEqual(fe.parse_nport(text)["asOf"], "2026-09-30")


class FundDetection(unittest.TestCase):
    def test_etf_is_a_whole_word(self):
        need()
        self.assertTrue(fe.is_fund({"ticker": "SPY", "name": "SPDR S&P 500 ETF"}, set()))
        self.assertTrue(fe.is_fund({"ticker": "AGG", "name": "iShares Core US Aggregate Bond"}, {"AGG"}))
        self.assertFalse(fe.is_fund({"ticker": "NFLX", "name": "Netflix"}, set()))   # nETFlix
        self.assertFalse(fe.is_fund({"ticker": "AAPL", "name": "Apple"}, set()))


class Header(unittest.TestCase):
    def test_series(self):
        need()
        h = fe.header_series(HEADER.read_text(encoding="utf-8"))
        self.assertEqual(h["seriesId"], "S000108815")
        self.assertEqual(h["tickers"], ["AT"])
        self.assertEqual((h["period"], h["filed"]), ("2026-09-30", "2026-11-30"))


class Offline(unittest.TestCase):
    def test_main_writes_the_bundle(self):
        need()
        env, argv = dict(os.environ), sys.argv
        os.environ.pop("SEC_USER_AGENT", None)
        try:
            with tempfile.TemporaryDirectory() as d:
                (Path(d) / "SPY.xml").write_text(SAMPLE.read_text(encoding="utf-8"), encoding="utf-8")
                out = Path(d) / "etf-holdings.json"
                sys.argv = ["fetch_etf_holdings.py", "--xml-dir", d, "--tickers", "SPY,QTUM", "--out", str(out)]
                with contextlib.redirect_stdout(io.StringIO()):
                    fe.main()
                data = json.loads(out.read_text())
        finally:
            os.environ.clear(); os.environ.update(env); sys.argv = argv
        spy = data["funds"]["SPY"]
        self.assertEqual(spy["asOf"], "2026-09-30")
        self.assertAlmostEqual(spy["holdings"]["NVDA"], 8.380082966176)
        self.assertIn("QTUM", data["skipped"])
        self.assertEqual(data["canMatch"], sorted(set(fe.read_isin_map().values())), "the app needs to know which tickers the file could recognise")
        self.assertNotIn("(removed)", json.dumps(data), "the bundle should carry holdings only, not filing signatures")


if __name__ == "__main__":
    unittest.main(verbosity=2)
