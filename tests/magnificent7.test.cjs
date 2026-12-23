/* Magnificent 7 test case for the limits logic. Run: node tests/magnificent7.test.cjs
   Needs Playwright (npm i -D playwright). Uses the committed demo bundle, so it works offline.
   Deterministic checks only: weights, sectors, trim arithmetic, screening order and kill rules.
   Volatility, correlation and drawdown need real data, so they are NOT asserted here (see tests/README.md). */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const read = (f) => fs.readFileSync(path.join(__dirname, f));

// Illustrative limit sets: per stock %, per sector %, max pair correlation, volatility budget %, drawdown budget %.
const SETS = {
  bogle:   { maxStock: 5,  maxSector: 35, maxCorr: 0.9,  volBudget: 18, ddBudget: 50 },
  buffett: { maxStock: 20, maxSector: 40, maxCorr: 0.85, volBudget: 20, ddBudget: 45 },
  ackman:  { maxStock: 25, maxSector: 60, maxCorr: 1,    volBudget: 30, ddBudget: 50 },
  burry:   { maxStock: 10, maxSector: 25, maxCorr: 0.6,  volBudget: 15, ddBudget: 25 },
  barbell: { maxStock: 3,  maxSector: 20, maxCorr: 0.6,  volBudget: 10, ddBudget: 20 },
};
// What the equal-weight Mag 7 must trip: [stock flags, sector flags]. 7 stocks at 14.3%; Tech 42.9%, Comm 28.6%, Cons. Disc. 28.6%.
const EXPECT_EQUAL = { bogle: [7, 1], buffett: [0, 1], ackman: [0, 0], burry: [7, 3], barbell: [7, 3] };

const results = [];
const check = (name, ok, detail) => { results.push({ name, ok, detail: ok ? "" : detail }); };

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

async function fresh(browser, base, csvFile, limits) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") page.errs.push(m.text()); });
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.setInputFiles("#import-file", { name: "h.csv", mimeType: "text/csv", buffer: read(csvFile) });
  await page.waitForSelector("#balance .bars");
  if (limits) await setLimits(page, limits);
  return page;
}
async function setLimits(page, L) {
  for (const k of Object.keys(L)) { await page.fill("#l-" + k, String(L[k])); await page.dispatchEvent("#l-" + k, "change"); }
  await page.waitForTimeout(100);
}
const flagTexts = (page) => page.$$eval("#balance .flags li", (els) => els.map((e) => e.textContent));

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();
  const matrix = [];

  // 1. Equal-weight Mag 7: weights and sectors are exact, and each philosophy's limits trip a known number of flags.
  for (const [name, L] of Object.entries(SETS)) {
    const page = await fresh(browser, base, "magnificent7.csv", L);
    if (name === "bogle") {
      const w = await page.$$eval("#balance .bars:nth-of-type(1) .bar-val, #balance .bars .bar-val", (e) => e.map((x) => x.textContent));
      check("equal weight: every stock is 14.3%", w.slice(0, 7).every((x) => x === "14.3%"), w.slice(0, 7).join(","));
      check("equal weight: Technology 42.9%, Communication and Consumer Discretionary 28.6%", w.slice(7).sort().join() === ["28.6%", "28.6%", "42.9%"].join(), w.slice(7).join(","));
    }
    const f = await flagTexts(page);
    const stock = f.filter((t) => /per-stock limit/.test(t)).length, sector = f.filter((t) => /sector limit/.test(t)).length;
    matrix.push({ name, stock, sector });
    check("equal weight / " + name + ": " + EXPECT_EQUAL[name][0] + " stock flags and " + EXPECT_EQUAL[name][1] + " sector flags",
      stock === EXPECT_EQUAL[name][0] && sector === EXPECT_EQUAL[name][1], "got " + stock + " and " + sector);
    check("equal weight / " + name + ": no console errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  }

  // 2. Winner drift: NVDA at 40% of the portfolio. The trim arithmetic must be exact.
  {
    const page = await fresh(browser, base, "magnificent7-drift.csv", SETS.buffett);
    await page.click("#t-decide");
    await page.selectOption("#pick", { label: "NVDA · 40.0%" });
    const auto = await page.textContent("#autoflags");
    check("drift: NVDA flagged at 40.0% against the 20% limit", /NVDA is 40\.0% of the portfolio, over your 20% per-stock limit/.test(auto), auto.slice(0, 200));
    check("drift: Technology flagged at 60.0% against the 40% limit", /Technology is 60\.0% of the portfolio, over your 40% sector limit/.test(auto), auto.slice(0, 300));
    await page.click("#go-balance");
    await page.click(".opt >> nth=0");
    const v = await page.textContent(".verdict");
    check("drift: trim = 200 shares ($20,000) to reach the 20% limit", /Selling about 200 shares \(\$20,000\)/.test(v), v.slice(0, 400));
    check("drift: $20,000 must leave Technology to reach 40%", /\$20,000 has to come out of the sector/.test(v), v.slice(0, 500));
    await page.context().close();
  }

  // 3. Screening: with Technology over its cap, no Technology name may lead the candidates, and none of the seven may appear.
  {
    const page = await fresh(browser, base, "magnificent7.csv", SETS.buffett);
    await page.click("#t-screen");
    await page.waitForSelector("#cands tbody tr");
    const rows = await page.$$eval("#cands tbody tr", (trs) => trs.map((tr) => { const td = tr.querySelectorAll("td"); return { t: td[0].querySelector("strong").textContent, sector: td[1].textContent, notes: td[8].textContent }; }));
    const mag = ["AAPL", "MSFT", "GOOGL", "AMZN", "NVDA", "META", "TSLA"];
    check("screen: none of the seven held names appear as candidates", rows.every((r) => !mag.includes(r.t)), rows.filter((r) => mag.includes(r.t)).map((r) => r.t).join());
    check("screen: no Technology name in the top 5", rows.slice(0, 5).every((r) => r.sector !== "Technology"), rows.slice(0, 5).map((r) => r.t + "/" + r.sector).join());
    for (const t of ["ORCL", "AVGO"]) {
      const r = rows.find((x) => x.t === t);
      check("screen: " + t + " flagged as breaching the Technology limit", !!r && /would breach sector limit/.test(r.notes), r ? r.notes : "missing");
    }
    await page.context().close();
  }

  // 4. Kill rules against the shipped real SEC sample (NVDA gross margin about 75.0%, AAPL about 47.9%).
  {
    const page = await fresh(browser, base, "magnificent7.csv", SETS.buffett);
    await page.click("#t-decide");
    await page.selectOption("#pick", { label: "NVDA · 14.3%" });
    await page.click("#add-rule");
    await page.selectOption('[data-r="n"]', "1");
    await page.fill('[data-r="lvl"]', "76"); await page.dispatchEvent('[data-r="lvl"]', "change");
    check("rules: NVDA gross margin below 76% for 1 quarter is tripped", /Tripped/.test(await page.textContent(".rule-status")), await page.textContent(".rule-status"));
    check("rules: a tripped rule offers the thesis branch", (await page.$("#go-thesis")) !== null, "no button");
    await page.fill('[data-r="lvl"]', "70"); await page.dispatchEvent('[data-r="lvl"]', "change");
    check("rules: gross margin below 70% is not tripped", /Not tripped/.test(await page.textContent(".rule-status")), await page.textContent(".rule-status"));
    await page.selectOption("#pick", { label: "AAPL · 14.3%" });
    await page.click("#add-rule");
    await page.fill('[data-r="lvl"]', "40"); await page.dispatchEvent('[data-r="lvl"]', "change");
    check("rules: AAPL gross margin below 40% is not tripped", /Not tripped/.test(await page.textContent(".rule-status")), await page.textContent(".rule-status"));
    await page.context().close();
  }

  await browser.close(); server.close();

  console.log("\nFlags the equal-weight Magnificent 7 trips under each limit set (stock / sector):");
  for (const m of matrix) console.log("  " + m.name.padEnd(8) + m.stock + " / " + m.sector);
  console.log("");
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
