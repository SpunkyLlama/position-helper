/* A recently listed stock (ANT, Anthropic, IPO 2026-11-19) in the app.
   Run: node tests/shorthist.test.cjs   (needs Playwright, npm i -D playwright)

   RED ON PURPOSE. Checks 1, 3 and 4 fail on main today. Make them pass by changing docs/app.js.
   The test serves the committed demo bundle with ANT patched in, in two shapes:
     - "short": what fetch_data.py should write after your change: vol from 16 days, short: true, n: 16, no maxdd.
     - "none":  ANT with only 5 days, so no stats at all (what main writes for ANT today, too).
   The wording checks are loose regexes on purpose: write the messages your way, then tighten them if you like. */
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

// The demo bundle plus an ANT entry. days = rows of history since the IPO.
function bundle(shape) {
  const b = JSON.parse(fs.readFileSync(path.join(DOCS, "data", "demo.json"), "utf8"));
  const days = shape === "short" ? 16 : 5, hist = [];
  let d = new Date(Date.UTC(2026, 10, 19)), p = 83;
  while (hist.length < days) {
    if (d.getUTCDay() % 6) { hist.push([d.toISOString().slice(0, 10), p, p, 20000000]); p = +(p * 1.01).toFixed(4); }
    d = new Date(d.getTime() + 864e5);
  }
  const last = hist[hist.length - 1];
  b.tickers.ANT = { sector: "Technology", name: "Anthropic", close: last[1], date: last[0] };
  if (shape === "short") Object.assign(b.tickers.ANT, { vol: 0.6, ddHigh: 0, n: 16, short: true });
  b.history.ANT = hist;
  return JSON.stringify(b);
}

const HOLDINGS = "ticker,shares,cost,acquired,account,price_override\nAAPL,100,100,2025-01-02,taxable,100\nMSFT,100,100,2025-01-02,taxable,100\nANT,100,83,2026-11-19,taxable,100\n";

async function fresh(browser, base, shape) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") page.errs.push(m.text()); });
  const body = bundle(shape);
  await page.route("**/data/demo.json*", (r) => r.fulfill({ status: 200, contentType: "application/json", body }));
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.setInputFiles("#import-file", { name: "h.csv", mimeType: "text/csv", buffer: Buffer.from(HOLDINGS) });
  await page.waitForSelector("#balance .bars");
  return page;
}

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();

  {
    const page = await fresh(browser, base, "short");
    const txt = await page.textContent("#balance");
    // 1. The Portfolio tab says ANT's volatility is from a short window.
    check("short: Portfolio says ANT's vol is from 16 days", /ANT[^.]*\b16\b[^.]*days?/i.test(txt), "no note naming ANT and its 16 days");
    // 2. Guard: ANT's vol is used (no 'left out' warning for it).
    check("short: ANT is not reported as left out", !/ANT[^.]*left out/i.test(txt), "ANT reported as left out although it has a vol");
    // 3. Decide tab: the vol row is not labelled "1y" for ANT, and drawdown is n/a.
    await page.click("#t-decide");
    await page.selectOption("#pick", { label: await page.$$eval("#pick option", (os) => os.map((o) => o.textContent).find((t) => /ANT/.test(t))) });
    const stats = await page.textContent("#stats");
    check("short: Decide labels ANT's vol as short-window, not 1y", !/1y volatility/i.test(stats) && /(since|days)/i.test(stats), stats.slice(0, 300));
    check("short: Decide shows ANT drawdown as n/a", /max drawdown\s*n\/a/i.test(stats), stats.slice(0, 300));
    // 5. What-if notes on ANT: the fan, the target scenario and the slider name the 16-day window, not "the past year".
    const fanNote = await page.textContent("#wi-fan"), scen = await page.textContent("#wi-scen"), vmOut = await page.textContent("#wi-vm-out");
    check("short: fan note names ANT's 16 days, not the past year", !/past year/i.test(fanNote) && /ANT's 16 days since listing/.test(fanNote), fanNote.slice(-400));
    check("short: scenario note names ANT's 16 days, not the past year", !/past year/i.test(scen) && /ANT's 16 days since listing/.test(scen), scen.slice(-400));
    check("short: volatility slider says the 16-day figure", vmOut === "100% of the 16-day figure", vmOut);
    // 6. Guard: a full-history holding keeps the "past year's" wording.
    await page.selectOption("#pick", { label: await page.$$eval("#pick option", (os) => os.map((o) => o.textContent).find((t) => /AAPL/.test(t))) });
    const fanA = await page.textContent("#wi-fan"), vmA = await page.textContent("#wi-vm-out");
    check("short: AAPL fan note still says the past year's volatility", /the past year's \d+% volatility/.test(fanA) && !/since listing/.test(fanA), fanA.slice(-400));
    check("short: AAPL slider still says the past year's", vmA === "100% of the past year's", vmA);
    check("short: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  }

  {
    const page = await fresh(browser, base, "none");
    const txt = await page.textContent("#balance");
    // 4. The old silent drop: a holding with no vol must be named as left out of portfolio volatility.
    check("none: ANT named as left out of portfolio volatility", /ANT[^.]*left out[^.]*volatility/i.test(txt), "no flag saying ANT is left out of the volatility estimate");
    check("none: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  }

  // 7. ANT is in the site's own example data (asked for by the owner, 2026-12-26), so typing it needs nothing else. Nothing is patched in here.
  {
    const page = await (await browser.newContext({ viewport: { width: 1200, height: 900 } })).newPage(), errs = []; page.on("pageerror", (e) => errs.push(e.message));
    await page.goto(base); await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
    check("site: ANT is suggested as Anthropic", (await page.$$eval("#tickers option", (l) => l.filter((o) => o.value === "ANT").map((o) => o.textContent))).join() === "Anthropic", "not in the list");
    const L = { maxStock: 50, maxSector: 30, maxCorr: 0.8, volBudget: 60, ddBudget: 35, addPct: 5 };
    await page.evaluate((s) => localStorage.setItem("position-helper-v2", s), JSON.stringify({ holdings: [["ANT", 40], ["AGG", 60]].map(([t, sh]) => ({ t, sh, cost: 100, acq: "2026-12-01", acct: "taxable", ovr: 100, role: "", tgtLo: "", tgtHi: "", rules: [] })), cash: 0, limits: L, pick: "0", hidden: [] }));
    await page.reload(); await page.waitForSelector("#balance .bars"); const txt = await page.textContent("#balance");
    check("site: ANT counts toward the sector limit", /Technology is 40\.0% of the portfolio, over your 30% sector limit/.test(txt), txt.slice(0, 400));
    check("site: its short history is named", /ANT's volatility is from 10 days/.test(txt) && !/ANT has no price data/.test(txt), txt.slice(-600));
    await page.click("#get-prices"); await page.waitForSelector("#pp-key"); await page.waitForTimeout(300);
    check("site: Get real prices doesn't ask for its sector", (await page.$$eval(".pp-sec", (l) => l.map((x) => x.getAttribute("data-t")))).indexOf("ANT") < 0, "asked");
    check("site: no page errors", errs.length === 0, errs.join("; ")); await page.context().close();
  }

  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
