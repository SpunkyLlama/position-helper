/* Tests for the portfolio-wide What if panel (Portfolio tab).
   Run: node tests/pwhatif.test.cjs   (needs Playwright). Fixture: seven positions, 100 shares each at a $100 price override, $80 cost, no cash ($70,000).
   Betas, scenario values, volatility and the fan are recomputed here from demo.json with independent code. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const DEMO = JSON.parse(fs.readFileSync(path.join(DOCS, "data", "demo.json"), "utf8"));
const BUFFETT = { maxStock: 20, maxSector: 40, maxCorr: 0.85, volBudget: 20, ddBudget: 45 };
const NAMES = ["AAPL", "MSFT", "GOOGL", "AMZN", "NVDA", "META", "TSLA"];
const results = [];
const check = (n, ok, d) => results.push({ name: n, ok, detail: ok ? "" : d });
const eq = (n, got, want) => check(n, got === want, "got " + JSON.stringify(got) + ", want " + JSON.stringify(want));
const usd = (n) => (n < 0 ? "-" : "") + "$" + Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 });
const usd2 = (n) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const Z = 1.2815515655446004; // Best / Worst: 1 outcome in 10 beyond each
const phi = (z) => { const n = 20000, a = -10, h = (z - a) / n, f = (x) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI); let s = f(a) + f(z); for (let i = 1; i < n; i++) s += f(a + i * h) * (i % 2 ? 4 : 2); return s * h / 3; };

// Independent reference maths from the bundle.
const IDX = Object.fromEntries(DEMO.corr.tickers.map((t, i) => [t, i]));
const corr = (a, b) => DEMO.corr.matrix[IDX[a]][IDX[b]];
const vol = (t) => DEMO.tickers[t].vol;
const beta = (t) => corr(t, "SPY") * vol(t) / vol("SPY");
const portVol = (ws) => { let s = 0; for (const a of Object.keys(ws)) for (const b of Object.keys(ws)) s += ws[a] * ws[b] * corr(a, b) * vol(a) * vol(b); return Math.sqrt(s); };
// Scenario: market move M (fraction), optional typed moves {T: fraction}; each position starts at $10,000.
function scen(M, typed) {
  const v = {}; let total = 0;
  for (const t of NAMES) { const mv = typed && typed[t] != null ? typed[t] : beta(t) * M; v[t] = 10000 * (1 + mv); total += v[t]; }
  const w = Object.fromEntries(NAMES.map((t) => [t, v[t] / total]));
  return { v, total, w, pv: portVol(w) };
}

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
async function fresh(browser, base, limits) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage(); page.errs = [];
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") page.errs.push(m.text()); });
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.setInputFiles("#import-file", { name: "h.csv", mimeType: "text/csv", buffer: fs.readFileSync(path.join(__dirname, "magnificent7.csv")) });
  await page.waitForSelector("#balance .bars");
  for (const k of Object.keys(limits)) { await page.fill("#l-" + k, String(limits[k])); await page.dispatchEvent("#l-" + k, "change"); }
  return page;
}
const setRange = (page, id, v) => page.evaluate(([i, x]) => { const e = document.getElementById(i); e.value = x; e.dispatchEvent(new Event("input", { bubbles: true })); }, [id, String(v)]);
const dl = (page) => page.$$eval("#pw-sum dl dt", (dts) => Object.fromEntries(dts.map((dt) => [dt.textContent, dt.nextElementSibling.textContent])));
const rowCells = (page, c) => page.$$eval('#pw-table tbody td[data-c="' + c + '"]', (tds) => tds.map((t) => t.textContent));
const fan = (page) => page.$$eval("#pw-fan-table tbody tr", (trs) => Object.fromEntries(trs.map((tr) => { const td = [...tr.querySelectorAll("td")]; return [td[0].textContent, td.slice(1).map((c) => c.firstChild.textContent.trim())]; })));

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();
  const page = await fresh(browser, base, BUFFETT);

  // Today (market move 0): nothing changes.
  let s = await dl(page), sc = scen(0);
  eq("panel has seven rows", (await rowCells(page, "beta")).length, 7);
  eq("move 0: value unchanged", s["Portfolio value"], "$70,000 → $70,000 (0.0%)");
  eq("betas match corr(SPY) x vol / vol(SPY), two decimals", (await rowCells(page, "beta")).join("|"), NAMES.map((t) => beta(t).toFixed(2)).join("|"));
  eq("volatility before and after match an independent sqrt(w'Cw), equal weights", s["Portfolio's typical swing in a year"], (sc.pv * 100).toFixed(1) + "% → " + (sc.pv * 100).toFixed(1) + "% of your 20% limit");

  // Whole-market -20%: each stock moves by beta x -20%.
  await setRange(page, "pw-mkt", -20);
  sc = scen(-0.2); s = await dl(page);
  eq("market -20%: portfolio value = sum of 10,000 x (1 + beta x -0.2)", s["Portfolio value"], "$70,000 → " + usd(sc.total) + " (" + (sc.total / 70000 - 1 >= 0 ? "+" : "") + ((sc.total / 70000 - 1) * 100).toFixed(1) + "%)");
  eq("market -20%: each position's value", (await rowCells(page, "val")).join("|"), NAMES.map((t) => "$10,000 → " + usd(sc.v[t])).join("|"));
  eq("market -20%: weights after", (await rowCells(page, "w")).join("|"), NAMES.map((t) => "14.3% → " + (sc.w[t] * 100).toFixed(1) + "%").join("|"));
  eq("market -20%: volatility after uses the scenario weights", s["Portfolio's typical swing in a year"].split(" → ")[1], (sc.pv * 100).toFixed(1) + "% of your 20% limit");
  // Gain vs cost: value after - 100 x 80 per stock, summed.
  const g1 = NAMES.reduce((a, t) => a + sc.v[t] - 8000, 0);
  eq("market -20%: gain vs cost before and after", s["Gain or loss vs your cost (positions with a cost)"], "$14,000 → " + usd(g1));
  eq("market label", await page.textContent("#pw-mkt-out"), "-20%");

  // A typed move replaces the modelled one for that stock only.
  await page.fill('.pw-mv[data-t="AAPL"]', "10");
  sc = scen(-0.2, { AAPL: 0.1 }); s = await dl(page);
  eq("typed +10% on AAPL: its value is $11,000 and the others stay modelled", (await rowCells(page, "val"))[0] + "|" + (await rowCells(page, "val"))[1], "$10,000 → $11,000|$10,000 → " + usd(sc.v.MSFT));
  eq("typed move: total", s["Portfolio value"].split(" → ")[1].split(" (")[0], usd(sc.total));

  // Outlook fan starts from the scenario value and uses the scenario volatility.
  let f = await fan(page);
  const y = (name, dr) => ({ worst: sc.total * Math.exp((dr || 0) - Z * sc.pv), ok: sc.total * Math.exp(dr || 0), best: sc.total * Math.exp((dr || 0) + Z * sc.pv) });
  eq("fan: 1-year best / OK / worst from the scenario value and volatility", f["1 year"].slice(0, 3).join("|"), [usd2(y().best), usd2(y().ok), usd2(y().worst)].join("|"));
  eq("fan: columns Best, OK, Worst", (await page.$$eval("#pw-fan-table thead th", (t) => t.map((x) => x.textContent))).slice(0, 4).join("|"), "Horizon|Best|OK|Worst");
  const sd3 = sc.pv * 0.5;
  eq("fan: 3-month worst = value x exp(-1.28 vol x sqrt(0.25))", f["3 months"][2], usd2(sc.total * Math.exp(-Z * sd3)));
  eq("range width starts at 1.28σ, the Best / Worst edges", await page.textContent("#pw-z-out") + "|" + await page.$eval("#pw-z", (e) => e.value + "|" + e.step), "about 80% of outcomes (±1.28σ)|1.28|0.01");
  await setRange(page, "pw-z", 2);
  eq("fan: range width 2 sigma leaves the table at 1.28 sd", (await fan(page))["3 months"][2], usd2(sc.total * Math.exp(-Z * sd3)));
  await setRange(page, "pw-z", 1);
  await setRange(page, "pw-vm", 150);
  f = await fan(page);
  eq("fan: volatility slider 150%", f["1 year"][2], usd2(sc.total * Math.exp(-Z * 1.5 * sc.pv)));
  await setRange(page, "pw-vm", 100); await setRange(page, "pw-dr", 10);
  f = await fan(page);
  eq("fan: assumed +10% a year moves the 1-year median to value x 1.1", f["1 year"][1], usd2(sc.total * 1.1));
  await setRange(page, "pw-dr", 0);
  await page.fill("#pw-tgt", String(Math.round(sc.total * 1.1)));
  f = await fan(page);
  const tgt = Math.round(sc.total * 1.1);
  eq("fan: chance of ending at or above a target 10% higher = 1 - Phi(ln(T/V) / vol)", f["1 year"][3], Math.round((1 - phi(Math.log(tgt / sc.total) / sc.pv)) * 100) + "%");

  // Back to today, no console errors, panel survives a holdings change.
  await setRange(page, "pw-mkt", 0);
  check("portfolio what-if: no console errors", page.errs.length === 0, page.errs.join("; "));
  await page.context().close();

  // Stress correlation: every pairwise correlation moves s of the way to 1, rho' = rho + s (1 - rho).
  {
    const p4 = await fresh(browser, base, BUFFETT), w = Object.fromEntries(NAMES.map((t) => [t, 1 / 7]));
    const pvS = (st) => { let q = 0; for (const a of NAMES) for (const b of NAMES) { const r = corr(a, b); q += w[a] * w[b] * (r + st * (1 - r)) * vol(a) * vol(b); } return Math.sqrt(q); };
    const ac = (st) => { let q = 0, n = 0; for (let i = 0; i < 7; i++) for (let j = i + 1; j < 7; j++) { const r = corr(NAMES[i], NAMES[j]); q += r + st * (1 - r); n++; } return q / n; };
    const allTogether = NAMES.reduce((a, t) => a + vol(t) / 7, 0);
    let s4 = await dl(p4);
    eq("stress 0: average correlation unchanged", s4["How much your stocks move together (average)"], ac(0).toFixed(2) + " → " + ac(0).toFixed(2));
    eq("stress 0: reference row = sum of w x vol (every pair at correlation 1)", s4["Typical swing if every stock moved in lockstep"], (allTogether * 100).toFixed(1) + "% of your 20% limit");
    await setRange(p4, "pw-sc", 50);
    s4 = await dl(p4);
    eq("stress 50%: volatility after = sqrt(w' C w) with rho' = rho + 0.5 (1 - rho)", s4["Portfolio's typical swing in a year"], (pvS(0) * 100).toFixed(1) + "% → " + (pvS(0.5) * 100).toFixed(1) + "% of your 20% limit");
    eq("stress 50%: average correlation before and after", s4["How much your stocks move together (average)"], ac(0).toFixed(2) + " → " + ac(0.5).toFixed(2));
    eq("stress label", await p4.textContent("#pw-sc-out"), "50% of the way to 1");
    const f4 = await fan(p4);
    eq("stress 50%: fan 1-year worst uses the stressed volatility", f4["1 year"][2], usd2(70000 * Math.exp(-Z * pvS(0.5))));
    await setRange(p4, "pw-sc", 100);
    s4 = await dl(p4);
    eq("stress 100%: volatility after = the every-pair-together figure", s4["Portfolio's typical swing in a year"].split(" → ")[1], (allTogether * 100).toFixed(1) + "% of your 20% limit");
    eq("stress 100%: average correlation 1.00", s4["How much your stocks move together (average)"].split(" → ")[1], "1.00");
    check("stress: raises volatility", pvS(1) > pvS(0.5) && pvS(0.5) > pvS(0), "not monotonic");
    await setRange(p4, "pw-sc", 0);
    s4 = await dl(p4);
    eq("stress back to 0 restores the volatility", s4["Portfolio's typical swing in a year"], (pvS(0) * 100).toFixed(1) + "% → " + (pvS(0) * 100).toFixed(1) + "% of your 20% limit");
    check("stress: no console errors", p4.errs.length === 0, p4.errs.join("; "));
    await p4.context().close();
  }

  // Limits are checked after the scenario: a 10% per-stock limit is tripped by 14.3% weights.
  const p2 = await fresh(browser, base, { maxStock: 10, maxSector: 40, maxCorr: 0.85, volBudget: 20, ddBudget: 45 });
  check("limit flag after scenario: over the 10% per-stock limit", /over your 10% per-stock limit/.test(await p2.textContent("#pw-sum")), (await p2.textContent("#pw-sum")).slice(0, 300));
  await p2.context().close();

  // An empty portfolio says so instead of drawing nothing.
  const ctx = await browser.newContext(); const p3 = await ctx.newPage();
  await p3.goto(base); await p3.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  check("empty portfolio: friendly message", /Add holdings with prices/.test(await p3.textContent("#pwhatif")), await p3.textContent("#pwhatif"));
  await ctx.close();

  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
