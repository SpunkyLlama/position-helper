"""Checks how fetch_filings.py reports tickers the SEC has no financial data for. Run: python tests/fetch_filings_skips.test.py
No network: the SEC calls are replaced with fakes. Tests only the reporting, not real SEC responses."""
import contextlib, io, json, os, sys, tempfile, unittest, urllib.error
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import fetch_filings as ff  # noqa: E402


def http_error(code):
    return urllib.error.HTTPError("https://example.invalid", code, "x", {}, None)


class SkipReporting(unittest.TestCase):
    def run_script(self):
        ciks = {"ZZSPY": 1, "ZZOK": 2, "ZZERR": 3}

        def fake_get_json(url, agent):
            if url.endswith("CIK0000000001.json"):
                raise http_error(404)   # in the SEC ticker list, but no company facts (a fund or trust)
            if url.endswith("CIK0000000003.json"):
                raise http_error(500)   # a real failure
            return {"ok": 1}

        saved = (ff.get_json, ff.cik_map, ff.build_company, ff.PAUSE)
        ff.get_json, ff.cik_map, ff.PAUSE = fake_get_json, lambda agent: ciks, 0
        ff.build_company = lambda facts: {"name": "OK Corp", "quarters": [1], "flags": []} if facts == {"ok": 1} else None
        env, argv = dict(os.environ), sys.argv
        os.environ["SEC_USER_AGENT"] = "Test Runner test@example.invalid"
        try:
            with tempfile.TemporaryDirectory() as d:
                out = Path(d) / "filings.json"
                sys.argv = ["fetch_filings.py", "--tickers", "ZZSPY,ZZOK,ZZERR", "--out", str(out)]
                buf = io.StringIO()
                with contextlib.redirect_stdout(buf):
                    ff.main()
                return buf.getvalue(), json.loads(out.read_text())
        finally:
            ff.get_json, ff.cik_map, ff.build_company, ff.PAUSE = saved
            os.environ.clear(); os.environ.update(env); sys.argv = argv

    def test_404_is_a_skip_not_a_failure(self):
        text, data = self.run_script()
        line = [l for l in text.splitlines() if l.startswith("ZZSPY")][0]
        self.assertIn("skipped:", line)
        self.assertNotIn("FAILED", line)
        self.assertIn("no XBRL financial data", data["skipped"]["ZZSPY"])

    def test_other_http_errors_still_fail(self):
        text, data = self.run_script()
        line = [l for l in text.splitlines() if l.startswith("ZZERR")][0]
        self.assertIn("FAILED: HTTP 500", line)
        self.assertEqual(data["skipped"]["ZZERR"], "HTTP 500")

    def test_a_good_company_is_still_written(self):
        text, data = self.run_script()
        self.assertIn("ZZOK", data["companies"])
        self.assertIn("1 companies, 2 skipped", text)


if __name__ == "__main__":
    unittest.main(verbosity=2)
