/* Tests for the What-if panel, market-value input, volume columns and descriptive stats.
   Run: node tests/whatif.test.cjs   (needs Playwright, npm i -D playwright)
   Uses the committed demo bundle (docs/data/demo.json) and the Magnificent 7 fixtures (every price_override is $100).
   Expected numbers are either worked out by hand (comments show the arithmetic) or recomputed here from demo.json
   with an independent implementation (two-pass SD, numeric normal CDF), not by calling the app's code. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const read = (f) => fs.readFileSync(path.join(__dirname, f));
const DEMO = JSON.parse(fs.readFileSync(path.join(DOCS, "data", "demo.json"), "utf8"));
const BUFFETT = { maxStock: 20, maxSector: 40, maxCorr: 0.85, volBudget: 20, ddBudget: 45 };

const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail: ok ? "" : detail });
const eq = (name, got, want) => check(name, got === want, "got " + JSON.stringify(got) + ", want " + JSON.stringify(want));

const usd2 = (n) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Independent reference maths.
const sampleSd = (xs) => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, x) => a + (x - m) * (x - m), 0) / (xs.length - 1)); };
const median = (xs) => { const s = xs.slice().sort((a, b) => a - b), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
const phi = (z) => { // standard normal CDF by Simpson integration of the density from -10 to z (not the app's erf formula)
  const n = 20000, a = -10, h = (z - a) / n, f = (x) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
  let s = f(a) + f(z); for (let i = 1; i < n; i++) s += f(a + i * h) * (i % 2 ? 4 : 2); return s * h / 3;
};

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
async function fresh(browser, base, csv, limits) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") page.errs.push(m.text()); });
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  const buffer = Buffer.isBuffer(csv) ? csv : read(csv);
  await page.setInputFiles("#import-file", { name: "h.csv", mimeType: "text/csv", buffer });
  await page.waitForSelector("#balance .bars");
  if (limits) for (const k of Object.keys(limits)) { await page.fill("#l-" + k, String(limits[k])); await page.dispatchEvent("#l-" + k, "change"); }
  return page;
}
// Rows of a stats table: { label: [n, min, median, mean, max, sd] } plus the ticker shown under min and max.
const statRows = (page, sel) => page.$$eval(sel + " tbody tr", (trs) => Object.fromEntries(trs.map((tr) => { const td = [...tr.querySelectorAll("td")]; return [td[0].textContent, { v: td.slice(1).map((c) => c.firstChild.textContent), minL: td[2].querySelector(".sub") && td[2].querySelector(".sub").textContent, maxL: td[5].querySelector(".sub") && td[5].querySelector(".sub").textContent }]; })));
const dl = (page, sel) => page.$$eval(sel + " dt", (dts) => Object.fromEntries(dts.map((dt) => [dt.textContent, dt.nextElementSibling.textContent])));
async function decide(page, label) { await page.click("#t-decide"); await page.selectOption("#pick", { label }); }
async function setRange(page, id, v) { await page.evaluate(([i, x]) => { const e = document.getElementById(i); e.value = x; e.dispatchEvent(new Event("input", { bubbles: true })); }, [id, String(v)]); }

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();

  // 1. Stats across positions, drift fixture: NVDA $40,000 and six names at $10,000 (portfolio $100,000).
  {
    const page = await fresh(browser, base, "magnificent7-drift.csv", BUFFETT);
    const r = await statRows(page, "#pstats");
    // values 40000, 10000 x6: mean = 100000/7 = 14,286; sample variance = (25714.3^2 + 6 x 4285.7^2) / 6 = 128,571,429; sd = 11,339.
    eq("positions / market value: n, min, median, mean, max, sd", r["Market value ($)"].v.join("|"), "7|$10,000|$10,000|$14,286|$40,000|$11,339");
    eq("positions / market value: max belongs to NVDA, min to a $10,000 name", r["Market value ($)"].maxL, "NVDA");
    eq("positions / weight: 10.0, 10.0, 14.3, 40.0 and sample sd 11.3", r["Weight in portfolio"].v.join("|"), "7|10.0%|10.0%|14.3%|40.0%|11.3%");
    check("positions / sd is the sample sd (population sd would be 10.5%)", r["Weight in portfolio"].v[5] !== "10.5%", r["Weight in portfolio"].v[5]);
    eq("positions / gain vs cost: all +25.0% so sd is 0.0%", r["Gain or loss vs cost"].v.join("|"), "7|+25.0%|+25.0%|+25.0%|+25.0%|0.0%");
    await page.context().close();
  }
  // 1b. Equal-weight fixture: no spread at all. One position: refuses to describe a spread.
  {
    const page = await fresh(browser, base, "magnificent7.csv", BUFFETT);
    const r = await statRows(page, "#pstats");
    eq("positions / equal weight: every statistic 14.3%, sd 0.0%", r["Weight in portfolio"].v.join("|"), "7|14.3%|14.3%|14.3%|14.3%|0.0%");
    await page.context().close();
    const one = await fresh(browser, base, Buffer.from("ticker,shares,cost,acquired,account,price_override\nAAPL,10,100,2025-01-02,taxable,100\n"));
    check("positions: one holding shows the 'at least two' message", /at least two/.test(await one.textContent("#pstats")), await one.textContent("#pstats"));
    await one.context().close();
  }

  // 2. Typing a market value sets the share count at the current price.
  {
    const page = await fresh(browser, base, "magnificent7.csv", BUFFETT);
    const mv = page.locator('[data-f="mv"]').first();
    eq("market value input shows shares x price", await mv.inputValue(), "10000.00");
    await mv.fill("20000"); await mv.dispatchEvent("change");
    eq("market value $20,000 at $100 sets 200 shares", await page.locator('[data-f="sh"]').first().inputValue(), "200");
    check("market value change moves the weight (AAPL now 20000 / 80000 = 25.0%)", /25\.0%/.test(await page.textContent("#balance")), (await page.textContent("#balance")).slice(0, 200));
    await page.context().close();
  }

  // 3. Volume columns: average daily volume comes from the bundle; position % is shares / that volume.
  {
    const adv = DEMO.tickers.AAPL.adv;
    const page = await fresh(browser, base, Buffer.from("ticker,shares,cost,acquired,account,price_override\nAAPL,1000000,100,2025-01-02,taxable,100\nMSFT,10,100,2025-01-02,taxable,100\n"));
    const tds = await page.$$eval("#holdings tbody tr:first-child td", (t) => t.map((x) => x.textContent));
    eq("volume: avg daily volume shown in millions", tds[7], (adv / 1e6).toFixed(2) + "M");
    eq("volume: 1,000,000 shares is shares / adv of a day's volume", tds[8], (1e6 / adv * 100).toFixed(1) + "%");
    const r = await statRows(page, "#pstats");
    eq("volume: positions stats include the volume share (n = 2)", r["Position % of daily volume"].v[0], "2");
    await page.context().close();
  }

  // 4. Add shares, NVDA in the drift fixture ($100, 400 shares, cost $80, $40,000 of $100,000, Technology $60,000).
  {
    const page = await fresh(browser, base, "magnificent7-drift.csv", BUFFETT);
    await decide(page, "NVDA · 40.0%");
    await page.fill("#wi-tgt", "120"); await page.fill("#wi-add", "50");
    let d = await dl(page, "#wi-addout");
    eq("add 50 @ $100: cost $5,000", d["Cost of purchase"], "$5,000");
    eq("add 50 @ $100: shares 400 -> 450", d["Shares"], "400 → 450");
    eq("add 50 @ $100: average cost (32,000 + 5,000) / 450 = 82.22", d["Average cost"], "$80.00 → $82.22");
    eq("add 50 @ $100: position value 40,000 -> 45,000", d["Position value at today's price"], "$40,000 → $45,000");
    eq("add 50 @ $100: zero gain at today's price", d["Added shares, gain or loss at today's price"], "$0");
    eq("add 50 @ $100, target $120: 50 x 20 = $1,000", d["Added shares, gain or loss at your target $120.00"], "$1,000");
    eq("add 50 @ $100, target $120: whole position 450 x 120 - 37,000 = 17,000 (+45.9%)", d["Whole position vs your cost, at target"], "$17,000 (+45.9%)");
    eq("add 50 @ $100: weight 45,000 / 105,000 = 42.9%", d["Weight in portfolio"], "40.0% → 42.9% of 20% max");
    eq("add 50 @ $100: Technology 65,000 / 105,000 = 61.9%", d["Technology sector weight"], "60.0% → 61.9% of 40% max");
    const fl = await page.textContent("#wi-addout .flags");
    check("add 50: per-stock and sector flags both trip", /NVDA would be 42\.9%/.test(fl) && /Technology would be 61\.9%/.test(fl), fl);
    // Different purchase price: 10 shares at $90 while the stock is $100 -> +$100 now.
    await page.fill("#wi-add", "10"); await page.fill("#wi-px", "90");
    d = await dl(page, "#wi-addout");
    eq("add 10 @ $90: cost $900", d["Cost of purchase"], "$900");
    eq("add 10 @ $90: gain at today's price 10 x (100 - 90) = $100", d["Added shares, gain or loss at today's price"], "$100");
    eq("add 10 @ $90, target $120: 10 x 30 = $300", d["Added shares, gain or loss at your target $120.00"], "$300");
    // Funding from cash: the portfolio has $0 cash, so it warns, and the total does not grow by the cost.
    await page.fill("#wi-add", "50"); await page.fill("#wi-px", ""); await page.check("#wi-cash");
    d = await dl(page, "#wi-addout");
    eq("add 50 from cash: total stays 100,000 so weight is 45.0%", d["Weight in portfolio"], "40.0% → 45.0% of 20% max");
    check("add 50 from cash: warns the cash is $0", /holds only \$0 in cash/.test(await page.textContent("#wi-addout .flags")), await page.textContent("#wi-addout .flags"));
    check("what-if: no console errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  }

  // 4b. Nothing tripped: sector limit loosened to 70%, so a 1-share purchase of AAPL (10,100 of 100,100 = 10.1%) breaks no limit.
  {
    const page = await fresh(browser, base, "magnificent7-drift.csv", Object.assign({}, BUFFETT, { maxSector: 70 }));
    await decide(page, "AAPL · 10.0%");
    await page.fill("#wi-add", "1");
    check("add 1 share of AAPL under 20% / 70% limits: no flag", /No limit you set is tripped/.test(await page.textContent("#wi-addout .flags")), await page.textContent("#wi-addout .flags"));
    await page.context().close();
  }

  // 5. Price scenario on AAPL (equal-weight fixture: 100 shares, $100 price, $80 cost). Reference maths from demo.json.
  {
    const vol = DEMO.tickers.AAPL.vol, P = 100;
    const page = await fresh(browser, base, "magnificent7.csv", BUFFETT);
    await decide(page, "AAPL · 14.3%");
    const rows = async () => page.$$eval("#wi-scen tbody tr", (trs) => trs.map((tr) => [...tr.querySelectorAll("td")].map((t) => t.textContent)));
    let t = await rows();
    // Rows: Today, Best, OK, Worst, Your target. Best and Worst are 1.28 sd either side of OK (1 in 10 beyond each).
    const Z = 1.2815515655446004;
    eq("scenario: rows Today, Best, OK, Worst, Your target", t.map((r) => r[0]).join("|"), "Today|Best|OK|Worst|Your target");
    eq("scenario: 12 months, best = 100 x exp(+1.28 vol)", t[1][1], usd2(P * Math.exp(Z * vol)));
    eq("scenario: OK = the middle, $100 with no assumed return", t[2][1], usd2(P));
    eq("scenario: worst = 100 x exp(-1.28 vol)", t[3][1], usd2(P * Math.exp(-Z * vol)));
    check("scenario: the note says Best and Worst are 1 in 10", /Best and Worst are 1\.28σ either side of OK, so 1 outcome in 10 lies beyond each/.test(await page.textContent("#wi-scen")), (await page.textContent("#wi-scen")).slice(-400));
    check("scenario: range width starts at 1.28σ, the Best / Worst edges", /^about 80% of outcomes \(±1\.28σ\)$/.test(await page.textContent("#wi-z-out")), await page.textContent("#wi-z-out"));
    eq("scenario: range width slider shows 1.28 with a 0.01 step", await page.$eval("#wi-z", (e) => e.value + "|" + e.step), "1.28|0.01");
    eq("scenario: today's row value 100 shares x $100 = $10,000, gain vs $8,000 cost = $2,000 (+25.0%)", t[0][3] + "|" + t[0][4], "$10,000|$2,000 (+25.0%)");
    check("scenario: target equal to today means a 50% chance", /about 50%/.test(await page.textContent("#wi-scen")), await page.textContent("#wi-scen"));
    await setRange(page, "wi-mo", 36);
    t = await rows();
    eq("scenario: 36 months widens Worst by sqrt(3)", t[3][1], usd2(P * Math.exp(-Z * vol * Math.sqrt(3))));
    eq("scenario: horizon label updates", await page.textContent("#wi-mo-out"), "36 months");
    await setRange(page, "wi-mo", 12); await setRange(page, "wi-z", 2);
    t = await rows();
    eq("scenario: range width 2 sigma leaves Worst at 1.28 sd", t[3][1], usd2(P * Math.exp(-Z * vol)));
    check("scenario: 2 sigma label says about 95% (±2.0σ)", /^about 95% of outcomes \(±2\.0σ\)$/.test(await page.textContent("#wi-z-out")), await page.textContent("#wi-z-out"));
    await setRange(page, "wi-z", 1);
    // Slider -> target: +20% gives $120; chance of ending at or above = 1 - Phi(ln(1.2) / vol).
    await setRange(page, "wi-chg", 20);
    eq("scenario: +20% slider sets the target input to 120.00", await page.inputValue("#wi-tgt"), "120.00");
    const want = Math.round((1 - phi(Math.log(1.2) / vol)) * 100);
    check("scenario: chance of ending at or above $120 matches 1 - Phi(ln 1.2 / sigma) = " + want + "%", new RegExp("at or above \\$120\\.00 after 12 months is about " + want + "%").test(await page.textContent("#wi-scen")), (await page.textContent("#wi-scen")).slice(0, 200));
    t = await rows();
    eq("scenario: target row at $120 is 100 x 120 = $12,000, gain vs cost $4,000 (+50.0%)", t[4][3] + "|" + t[4][4], "$12,000|$4,000 (+50.0%)");
    // Typed target below today flips the wording to 'at or below'.
    await page.fill("#wi-tgt", "80");
    const lowWant = Math.round(phi(Math.log(0.8) / vol) * 100);
    check("scenario: target $80 reads 'at or below' with " + lowWant + "%", new RegExp("at or below \\$80\\.00 after 12 months is about " + lowWant + "%").test(await page.textContent("#wi-scen")), (await page.textContent("#wi-scen")).slice(0, 200));
    await page.context().close();
  }

  // 6. Descriptive stats for one stock: last 252 closes and daily returns, recomputed from demo.json.
  {
    const rows = DEMO.history.AAPL.slice(-252), closes = rows.map((r) => r[1]);
    const rets = []; for (let i = 1; i < rows.length; i++) rets.push(rows[i][2] / rows[i - 1][2] - 1);
    const vols = rows.map((r) => r[3]);
    const page = await fresh(browser, base, "magnificent7.csv", BUFFETT);
    await decide(page, "AAPL · 14.3%");
    const r = await statRows(page, "#dstats-panel");
    const c = r["Close price ($)"].v;
    eq("stock stats / close: n, min, median, mean, max, sd", c.join("|"), [252, usd2(Math.min(...closes)), usd2(median(closes)), usd2(closes.reduce((a, b) => a + b, 0) / 252), usd2(Math.max(...closes)), usd2(sampleSd(closes))].join("|"));
    const sg = (v) => (v > 0 ? "+" : "") + (v * 100).toFixed(2) + "%";
    const q = r["Daily return"].v;
    eq("stock stats / daily return: n, min, median, max, sd", [q[0], q[1], q[2], q[4], q[5]].join("|"), [rets.length, sg(Math.min(...rets)), sg(median(rets)), sg(Math.max(...rets)), sg(sampleSd(rets))].join("|"));
    eq("stock stats / volume: n and the minimum", r["Daily volume (shares)"].v[0] + "|" + r["Daily volume (shares)"].v[1], "252|" + (Math.min(...vols) / 1e6).toFixed(2) + "M");
    await page.context().close();
  }

  // 7. Stats across the whole watchlist in the demo bundle.
  {
    const names = Object.keys(DEMO.tickers), vols = names.map((t) => DEMO.tickers[t].vol);
    const page = await fresh(browser, base, "magnificent7.csv", BUFFETT);
    await page.click("#t-screen"); await page.waitForSelector("#wstats tbody tr");
    const r = (await statRows(page, "#wstats"))["1y volatility"];
    const pc = (v) => (v * 100).toFixed(0) + "%";
    const lo = names[vols.indexOf(Math.min(...vols))], hi = names[vols.indexOf(Math.max(...vols))];
    eq("watchlist stats / volatility: n, min, median, mean, max, sd", r.v.join("|"), [names.length, pc(Math.min(...vols)), pc(median(vols)), pc(vols.reduce((a, b) => a + b, 0) / vols.length), pc(Math.max(...vols)), pc(sampleSd(vols))].join("|"));
    eq("watchlist stats / volatility: min and max name the right tickers", r.minL + "|" + r.maxL, lo + "|" + hi);
    check("watchlist stats: no console errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  }

  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
