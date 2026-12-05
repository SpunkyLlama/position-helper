/* Tests for the watchlist on/off checklist on the Screen tab. Run: node tests/watchlist.test.cjs (needs Playwright).
   Uses the committed demo bundle and the Magnificent 7 fixture. Expected stats are recomputed from docs/data/demo.json
   with separate code (two-pass sample SD). */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const DEMO = JSON.parse(fs.readFileSync(path.join(DOCS, "data", "demo.json"), "utf8"));
const NAMES = Object.keys(DEMO.tickers), MAG = ["AAPL", "MSFT", "GOOGL", "AMZN", "NVDA", "META", "TSLA"];
const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail: ok ? "" : detail });
const eq = (name, got, want) => check(name, got === want, "got " + JSON.stringify(got) + ", want " + JSON.stringify(want));
const sd = (xs) => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, x) => a + (x - m) * (x - m), 0) / (xs.length - 1)); };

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
async function open(ctx, base) {
  const page = await ctx.newPage();
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.setInputFiles("#import-file", { name: "h.csv", mimeType: "text/csv", buffer: fs.readFileSync(path.join(__dirname, "magnificent7.csv")) });
  await page.waitForSelector("#balance .bars");
  await openPicker(page);
  return page;
}
// The checklist lives in a collapsed <details>: go to the Screen tab and open it, as a person would.
async function openPicker(page) {
  await page.click("#t-screen");
  await page.waitForSelector("#watch-list input", { state: "attached" });
  check("the checklist starts collapsed", !(await page.evaluate(() => document.getElementById("watch-toggle").open)), "details was open");
  await page.click("#watch-sum");
  await page.waitForSelector("#watch-list input", { state: "visible" });
}
const cands = (page) => page.$$eval("#cands tbody tr td:first-child strong", (e) => e.map((x) => x.textContent));
const volRow = (page) => page.$$eval("#wstats tbody tr", (trs) => { const tr = trs.find((r) => r.cells[0].textContent === "1y volatility"); return tr ? [...tr.cells].map((c) => c.firstChild.textContent) : null; });

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  let page = await open(ctx, base);

  // Default: every ticker is on.
  eq("default: one checkbox per bundle ticker", await page.locator("#watch-list input").count(), NAMES.length);
  eq("default: all of them ticked", await page.locator("#watch-list input:checked").count(), NAMES.length);
  eq("default: summary says all on", await page.textContent("#watch-sum"), "Choose watchlist tickers (" + NAMES.length + " of " + NAMES.length + " on)");
  const before = await cands(page);
  check("default: ORCL is a candidate", before.includes("ORCL"), before.slice(0, 10).join());
  check("default: none of the seven held names appears as a candidate", MAG.every((t) => !before.includes(t)), before.filter((t) => MAG.includes(t)).join());
  const volAll = NAMES.map((t) => DEMO.tickers[t].vol);
  eq("default: watchlist stats n is every ticker", (await volRow(page))[1], String(NAMES.length));

  // Untick ORCL: it leaves the candidates and the stats, the count drops, and everything else stays in the same order.
  await page.uncheck('[data-wt="ORCL"]');
  const after = await cands(page);
  check("ORCL off: no longer a candidate", !after.includes("ORCL"), after.join());
  eq("ORCL off: the other candidates keep their order", after.join(), before.filter((t) => t !== "ORCL").join());
  eq("ORCL off: summary counts 39 on", await page.textContent("#watch-sum"), "Choose watchlist tickers (" + (NAMES.length - 1) + " of " + NAMES.length + " on)");
  const without = NAMES.filter((t) => t !== "ORCL").map((t) => DEMO.tickers[t].vol), vr = await volRow(page);
  eq("ORCL off: stats n drops by one", vr[1], String(NAMES.length - 1));
  eq("ORCL off: sample SD of volatility recomputed without ORCL", vr[6], (sd(without) * 100).toFixed(0) + "%");
  check("ORCL off: stats note says one switched off", /1 switched off/.test(await page.textContent("#wstats")), (await page.textContent("#wstats")).slice(-200));

  // Held positions are unaffected by the list: switch a held name off and the portfolio still counts it.
  await page.uncheck('[data-wt="AAPL"]');
  await page.click("#t-portfolio");
  check("a held name switched off still counts in the portfolio", /AAPL/.test(await page.textContent("#balance")) && /14\.3%/.test(await page.textContent("#balance")), (await page.textContent("#balance")).slice(0, 200));
  eq("a held name switched off still counts in the portfolio stats (n = 7)", await page.$$eval("#pstats tbody tr:nth-child(2) td:nth-child(2)", (e) => e[0].textContent), "7");
  await page.click("#t-screen");
  await page.check('[data-wt="AAPL"]');

  // Saved in the browser: survives a reload.
  await page.reload();
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await openPicker(page);
  check("reload: ORCL is still switched off", !(await page.isChecked('[data-wt="ORCL"]')), "ticked");
  eq("reload: summary still counts 39 on", await page.textContent("#watch-sum"), "Choose watchlist tickers (" + (NAMES.length - 1) + " of " + NAMES.length + " on)");

  // Clear all / Select all.
  await page.click("#watch-none");
  eq("clear all: nothing ticked", await page.locator("#watch-list input:checked").count(), 0);
  check("clear all: the candidates table says why it is empty", /switched off/.test(await page.textContent("#cands")), await page.textContent("#cands"));
  check("clear all: the stats panel says every ticker is off", /Every ticker is switched off/.test(await page.textContent("#wstats")), await page.textContent("#wstats"));
  await page.click("#watch-all");
  eq("select all: everything ticked again", await page.locator("#watch-list input:checked").count(), NAMES.length);
  eq("select all: candidates are back to the original list", (await cands(page)).join(), before.join());
  // Switch off the single most volatile ticker: the max cell must fall to the runner-up and name it.
  {
    const byVol = NAMES.slice().sort((x, y) => DEMO.tickers[y].vol - DEMO.tickers[x].vol);
    const maxCell = () => page.$$eval("#wstats tbody tr", (trs) => { const tr = trs.find((r) => r.cells[0].textContent === "1y volatility"); return tr.cells[5].firstChild.textContent + "|" + tr.cells[5].querySelector(".sub").textContent; });
    eq("max volatility starts at the top ticker", await maxCell(), (DEMO.tickers[byVol[0]].vol * 100).toFixed(0) + "%|" + byVol[0]);
    await page.uncheck('[data-wt="' + byVol[0] + '"]');
    eq("top ticker off: max falls to the runner-up and names it", await maxCell(), (DEMO.tickers[byVol[1]].vol * 100).toFixed(0) + "%|" + byVol[1]);
  }
  check("watchlist: no console errors", page.errs.length === 0, page.errs.join("; "));

  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
