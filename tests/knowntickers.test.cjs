/* Tests: the site knows every ticker on the watchlist.
   Run: node tests/knowntickers.test.cjs   (needs Playwright, npm i -D playwright; no network)

   THE CONTRACT (asked for by the owner, 2026-12-26)
     The site takes names, sectors and suggestions from docs/data/demo.json; only the scripts read watchlist.csv. So every ticker in
       watchlist.csv is in demo.json with the same sector and name. One that is missing would be "Unknown" and skip the sector limit.
     The watchlist's funds are treated as funds (by "ETF" in the name, or the sector), not as companies.
   If this fails after you add a ticker to watchlist.csv, add it to demo.json too, last in the list: demo_history() in
     scripts/fetch_data.py gives the same made-up prices as before for the others when the date is demo.json's asOf. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail: ok ? "" : detail });

function serve() {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      let p = path.normalize(path.join(DOCS, decodeURIComponent(req.url.split("?")[0])));
      if (!p.startsWith(DOCS)) { res.writeHead(403); return res.end(); }
      if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, "index.html");
      if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "content-type": MIME[path.extname(p)] || "application/octet-stream" });
      res.end(fs.readFileSync(p));
    }).listen(0, () => resolve(s));
  });
}

const LINES = fs.readFileSync(path.join(__dirname, "..", "watchlist.csv"), "utf8").trim().split(/\r?\n/).slice(1).map((l) => /^([^,]+),([^,]+),"?(.*?)"?$/.exec(l).slice(1));
const DEMO = JSON.parse(fs.readFileSync(path.join(DOCS, "data", "demo.json"), "utf8")), T = DEMO.tickers;
const h = (t, sh) => ({ t, sh, cost: 100, acq: "2026-01-05", acct: "taxable", ovr: 100, role: "", tgtLo: "", tgtHi: "", rules: [] });
const L = { maxStock: 50, maxSector: 30, maxCorr: 0.8, volBudget: 60, ddBudget: 35, addPct: 5 };

(async () => {
  check("the watchlist was read", LINES.length >= 47, LINES.length + " rows");
  for (const [t, sector, name] of LINES) check(t + " is known, with the watchlist's sector and name", !!T[t] && T[t].sector === sector && T[t].name === name, JSON.stringify(T[t] ? [T[t].sector, T[t].name] : "missing"));
  check("each has prices and correlations", LINES.every(([t]) => (DEMO.history[t] || []).length && DEMO.corr.tickers.indexOf(t) >= 0), "");

  const server = await serve(), base = "http://localhost:" + server.address().port + "/", browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 900 } })).newPage(), errs = []; page.on("pageerror", (e) => errs.push(e.message));
  const open = async (hs) => { await page.goto(base); await page.evaluate((s) => localStorage.setItem("position-helper-v2", s), JSON.stringify({ holdings: hs, cash: 0, limits: L, pick: "0", hidden: [] })); await page.reload(); await page.waitForSelector("#balance .bars"); return page.textContent("#balance"); };
  const eight = ["SCHA", "RWX", "ICLN", "QTUM", "LULU", "WDC", "MDT", "ENPH"], txt = await open([h("ENPH", 40), h("ICLN", 20)].concat(["SCHA", "RWX", "QTUM", "LULU", "WDC", "MDT"].map((t) => h(t, 10))));
  check("nothing is Unknown", !/Unknown/.test(txt), txt.slice(0, 500));
  check("ENPH and ICLN count together as Clean Energy", /Clean Energy is 50\.0% of the portfolio, over your 30% sector limit/.test(txt), txt.slice(0, 900));
  const names = await page.$$eval("#tickers option", (l) => l.map((o) => o.value)); check("all eight are suggested", eight.every((t) => names.indexOf(t) >= 0), "");
  await page.click("#get-prices"); await page.waitForSelector("#pp-key"); await page.waitForTimeout(300);
  check("Get real prices asks for no sector", (await page.$$(".pp-sec")).length === 0, "asked");
  await page.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; })); const lens = await page.textContent("#p-portfolio"), out = (/Left out as funds: ([A-Z, ]+)\./.exec(lens) || ["", ""])[1].split(", ").sort().join();
  check("the four funds are treated as funds, the companies aren't", out === "ICLN,QTUM,RWX,SCHA", out);
  check("no page errors", errs.length === 0, errs.join("; "));
  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
