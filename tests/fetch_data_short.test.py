"""Short price history (a recent IPO such as ANT) in fetch_data.py. Run: python tests/fetch_data_short.test.py
Standard library only, no network: price rows are made up here.

RED ON PURPOSE. These describe the behaviour you chose ("short-history stats, flagged"). They fail on main today:
make them pass by changing scripts/fetch_data.py. The numbers below (MIN_SHORT = 10) are a suggestion; if you
pick another threshold, change the tests first and say why in the PR."""
import datetime as dt
import math
import random
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import fetch_data as fd  # noqa: E402


def rows(n, seed=1, start=dt.date(2025, 1, 2), daily_vol=0.03):
    """n weekday rows of [date, close, adjClose, volume], a random walk."""
    rng, p, d, out = random.Random(seed), 83.0, start, []
    while len(out) < n:
        if d.weekday() < 5:
            p *= math.exp(rng.gauss(0, daily_vol))
            out.append([d.isoformat(), round(p, 4), round(p, 4), 1_000_000])
        d += dt.timedelta(days=1)
    return out


class ShortHistoryStats(unittest.TestCase):
    def test_full_history_unchanged(self):
        s = fd.risk_stats(rows(300))
        self.assertIsNotNone(s)
        self.assertIn("maxdd", s)
        self.assertIn("ret1y", s)
        self.assertNotIn("short", s, "a full year of history is not short")

    def test_16_days_gets_vol_and_flag(self):
        s = fd.risk_stats(rows(16))  # ANT on 2026-12-11: 16 trading days since the 2026-11-19 IPO
        self.assertIsNotNone(s, "16 days should give stats, flagged as short")
        self.assertTrue(s.get("short"), "short history must be flagged")
        self.assertEqual(s["n"], 16)
        self.assertGreater(s["vol"], 0)

    def test_16_days_vol_is_the_usual_formula(self):
        r = rows(16)
        rets = [math.log(r[i][2] / r[i - 1][2]) for i in range(1, len(r))]
        want = round(__import__("statistics").pstdev(rets) * math.sqrt(252), 4)
        self.assertAlmostEqual(fd.risk_stats(r)["vol"], want, places=4)

    def test_16_days_has_no_one_year_figures(self):
        # A 16-day "1y max drawdown" or "1y return" would be mislabelled, so leave them out.
        s = fd.risk_stats(rows(16)) or {}
        self.assertNotIn("maxdd", s)
        self.assertNotIn("ret1y", s)

    def test_too_few_days_still_none(self):
        self.assertIsNone(fd.risk_stats(rows(9)), "under MIN_SHORT rows: no stats at all")


class ShortHistoryCorrelation(unittest.TestCase):
    def test_short_ticker_gets_correlations(self):
        long_rows, short_rows = rows(300, seed=2), rows(300, seed=3)[-16:]
        c = fd.correlation({"AAA": long_rows, "ANT": short_rows})
        self.assertIn("ANT", c["tickers"])
        i, j = c["tickers"].index("AAA"), c["tickers"].index("ANT")
        self.assertIsNotNone(c["matrix"][i][j], "15 shared return days should give a (flagged) correlation")


class DemoBundle(unittest.TestCase):
    def test_demo_ant_starts_at_ipo(self):
        h = fd.demo_history(["SPY", "ANT"])
        self.assertGreaterEqual(h["ANT"][0][0], "2026-11-19", "demo ANT should not have prices before its IPO")
        self.assertLess(h["SPY"][0][0], "2026-11-19")

    def test_bundle_marks_short(self):
        wl = [{"ticker": "AAA", "sector": "X", "name": "A", "cik": ""}, {"ticker": "ANT", "sector": "Technology", "name": "Anthropic", "cik": ""}]
        b = fd.build_bundle(wl, {"AAA": rows(300, seed=4), "ANT": rows(300, seed=5)[-16:]}, [], True)
        self.assertTrue(b["tickers"]["ANT"].get("short"))
        self.assertIn("vol", b["tickers"]["ANT"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
