/* Tests for the horizon fan chart (Price outlook) in the What if panel.
   Run: node tests/fan.test.cjs   (needs Playwright). Same fixtures as whatif.test.cjs: AAPL, 100 shares, $100 price, $80 cost.
   Expected numbers are recomputed here from demo.json volatility with an independent formula; the app's code is not called. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const DEMO = JSON.parse(fs.readFileSync(path.join(DOCS, "data", "demo.json"), "utf8"));
const BUFFETT = { maxStock: 20, maxSector: 40, maxCorr: 0.85, volBudget: 20, ddBudget: 45 };
const results = [];
const check = (n, ok, d) => results.push({ name: n, ok, detail: ok ? "" : d });
const eq = (n, got, want) => check(n, got === want, "got " + JSON.stringify(got) + ", want " + JSON.stringify(want));
const usd2 = (n) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const phi = (z) => { const n = 20000, a = -10, h = (z - a) / n, f = (x) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI); let s = f(a) + f(z); for (let i = 1; i < n; i++) s += f(a + i * h) * (i % 2 ? 4 : 2); return s * h / 3; };
// Best / OK / Worst: 1 outcome in 10 beyond Best and beyond Worst, the same as Test changes, whatever the band width.
const Z = 1.2815515655446004;
const T = { "1 week": 1 / 52, "1 month": 1 / 12, "3 months": 0.25, "6 months": 0.5, "1 year": 1 };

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
async function fresh(browser, base) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage(); page.errs = [];
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") page.errs.push(m.text()); });
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.setInputFiles("#import-file", { name: "h.csv", mimeType: "text/csv", buffer: fs.readFileSync(path.join(__dirname, "magnificent7.csv")) });
  await page.waitForSelector("#balance .bars");
  for (const k of Object.keys(BUFFETT)) { await page.fill("#l-" + k, String(BUFFETT[k])); await page.dispatchEvent("#l-" + k, "change"); }
  await page.click("#t-decide"); await page.selectOption("#pick", { label: "AAPL · 14.3%" });
  return page;
}
const setRange = (page, id, v) => page.evaluate(([i, x]) => { const e = document.getElementById(i); e.value = x; e.dispatchEvent(new Event("input", { bubbles: true })); }, [id, String(v)]);
// Fan table -> { horizon: [best, ok, worst, chance] } using each cell's first text node (the dollar price, not the position value).
const fan = (page) => page.$$eval("#wi-fan-table tbody tr", (trs) => Object.fromEntries(trs.map((tr) => { const td = [...tr.querySelectorAll("td")]; return [td[0].textContent, td.slice(1).map((c) => c.firstChild.textContent.trim())]; })));

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();
  const vol = DEMO.tickers.AAPL.vol, P = 100;
  const page = await fresh(browser, base);

  let f = await fan(page);
  eq("fan: five horizons, in order", Object.keys(f).join("|"), Object.keys(T).join("|"));
  const heads = await page.$$eval("#wi-fan-table thead th", (t) => t.map((x) => x.textContent));
  eq("fan: columns Best, OK, Worst", heads.slice(0, 4).join("|"), "Horizon|Best|OK|Worst");
  for (const h of Object.keys(T)) {
    const sd = vol * Math.sqrt(T[h]);
    eq("fan default / " + h + ": best = 100 x exp(+1.28 sd), OK 100, worst = 100 x exp(-1.28 sd)", f[h].slice(0, 3).join("|"), [usd2(P * Math.exp(Z * sd)), usd2(P), usd2(P * Math.exp(-Z * sd))].join("|"));
    eq("fan default / " + h + ": target = today means 50%", f[h][3], "50%");
  }
  check("fan: SVG chart drawn with a shaded band and a median line", (await page.$$("#wi-fan svg path.fan, #wi-fan svg path.mid")).length === 2, "missing path");
  const pos = await page.$eval("#wi-fan-table tbody tr:nth-child(5) td:nth-child(4) .sub", (e) => e.textContent);
  eq("fan: small figure is the value of 100 shares at the Worst price", pos, "$" + Math.round(100 * P * Math.exp(-Z * vol)).toLocaleString("en-US"));
  check("fan: the note says Best and Worst are 1 in 10, whatever the band", /Best and Worst are 1\.28σ either side of OK, so 1 outcome in 10 lies beyond each, whatever the range width/.test(await page.textContent("#wi-fan")), (await page.textContent("#wi-fan")).slice(-500));

  await setRange(page, "wi-vm", 150);
  f = await fan(page);
  eq("volatility slider 150%: 1-year worst = 100 x exp(-1.28 x 1.5 vol)", f["1 year"][2], usd2(P * Math.exp(-Z * 1.5 * vol)));
  eq("volatility slider: label", await page.textContent("#wi-vm-out"), "150% of the past year's");
  await setRange(page, "wi-vm", 100);

  await setRange(page, "wi-dr", 10);
  f = await fan(page);
  const mu = Math.log(1.1);
  eq("assumed return +10%: 1-year median = 110.00", f["1 year"][1], usd2(P * 1.1));
  eq("assumed return +10%: 6-month median = 100 x 1.1^0.5", f["6 months"][1], usd2(P * Math.exp(mu * 0.5)));
  eq("assumed return +10%: 1-year worst = 100 x exp(mu - 1.28 vol)", f["1 year"][2], usd2(P * Math.exp(mu - Z * vol)));
  eq("assumed return +10%: target 100 chance at 1 year = 1 - Phi((0 - mu) / vol)", f["1 year"][3], Math.round((1 - phi(-mu / vol)) * 100) + "%");
  check("assumed return: note says it is the user's assumption", /your assumption, not an estimate/.test(await page.textContent("#wi-fan")), "note missing");
  check("assumed return: scenario table also shifts (12-month Worst)", (await page.textContent("#wi-scen")).includes(usd2(P * Math.exp(mu - Z * vol))), (await page.textContent("#wi-scen")).slice(0, 200));
  await setRange(page, "wi-dr", 0);

  await setRange(page, "wi-chg", 20); // target $120
  f = await fan(page);
  eq("target $120: 1-year chance of >= $120 = 1 - Phi(ln 1.2 / vol)", f["1 year"][3], Math.round((1 - phi(Math.log(1.2) / vol)) * 100) + "%");
  eq("target $120: 1-week chance uses the 1-week sd", f["1 week"][3], Math.round((1 - phi(Math.log(1.2) / (vol * Math.sqrt(1 / 52)))) * 100) + "%");

  check("fan: the shaded band starts at the Best / Worst width, about 80%", /Shaded band: about 80% of outcomes/.test(await page.textContent("#wi-fan")), (await page.textContent("#wi-fan")).slice(-500));
  const band = () => page.$eval("#wi-fan svg path.fan", (p) => p.getAttribute("d"));
  const band1 = await band();
  await setRange(page, "wi-z", 2);
  f = await fan(page);
  check("range width 2 sigma: the shaded band on the chart changes", (await band()) !== band1, "band path unchanged");
  eq("range width 2 sigma: the table does not move (3-month worst still 1.28 sd)", f["3 months"][2], usd2(P * Math.exp(-Z * vol * 0.5)));
  check("range width sits with the chart's sliders, above the fan", await page.evaluate(() => { const z = document.getElementById("wi-z"), fan = document.getElementById("wi-fan"); return !!(z.compareDocumentPosition(fan) & Node.DOCUMENT_POSITION_FOLLOWING); }), "wi-z is below the fan");
  check("fan: no console errors", page.errs.length === 0, page.errs.join("; "));
  await page.context().close();

  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
