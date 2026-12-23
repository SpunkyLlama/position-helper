/* Tests for step 3c: a typed sector split for an ETF.
   Run: node tests/etfsplit.test.cjs   (needs Playwright, npm i -D playwright)

   THE CONTRACT (decided 2026-12-20)
     state.strategy.etfSplits = { TICKER: { Sector: percent } }, typed once per ticker in the Strategy panel, so the
     same ETF on two rows (taxable and IRA) shares one split. Old saved state loads with {}.
     evaluate() spreads a split ticker's weight over the typed sectors; the untyped rest stays in the ticker's own
     sector (SPY: Broad Index). A split over 100% is scaled to 100% and flagged (k "split"). Positions are unchanged:
     row weights and effective N do not move. The sector limit, sector drift and the margin's sector drop to a call
     use the spread figures. The Portfolio what-if uses the same spread.
     UI: #etf-splits in the Strategy panel; #sp-ticker (held tickers), #sp-sector, #sp-pct, #sp-add add one sector;
     each row has an input [data-sp-pct] and a remove button [data-sp-del]; a note per ticker says how much is
     typed and where the rest stays. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const KEY = "position-helper-v2";
const LIMITS = { maxStock: 100, maxSector: 30, maxCorr: 0.99, volBudget: 100, ddBudget: 100, addPct: 5 };

const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail: ok ? "" : detail });
const near = (a, b, tol) => typeof a === "number" && Math.abs(a - b) < (tol || 1e-9);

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

// Every price typed at $200, so the weights are exact.
const H = (t, sh) => ({ t, sh: String(sh), cost: "100", acq: "2025-01-02", acct: "taxable", ovr: "200" });
// SPY $20,000 (20%) and AAPL $80,000 (80%).
const P20 = [H("SPY", 100), H("AAPL", 400)];
// SPY $50,000 (50%) and JNJ $50,000 (50%): no Technology without a split.
const P50 = [H("SPY", 250), H("JNJ", 250)];

async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}
async function open(browser, base, saved) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.setDefaultTimeout(5000);
  await page.goto(base);
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(saved)]);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.waitForSelector("#balance .bars");
  return page;
}

(async () => {
  const server = await serve();
  const base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();
  const page = await open(browser, base, { holdings: P20, cash: 0, limits: LIMITS, pick: "0", hidden: [] });
  const ev = (holdings, splits, extra) => page.evaluate(([h, s, x]) => {
    const e = window.PositionHelper.evaluate(Object.assign({ holdings: h, cash: 0, limits: x.limits, strategy: { etfSplits: s } }, x.p || {}));
    return { sectors: e.sectors, w: e.rows.map((r) => r.w), effN: e.effN, flags: e.flags.map((f) => ({ k: f.k, s: f.s, t: f.t, msg: f.msg })), sdc: e.margin.sectorDropToCall };
  }, [holdings, splits, Object.assign({ limits: LIMITS }, extra || {})]);

  await section("evaluate: one sector", async () => {
    const e = await ev(P20, { SPY: { Technology: 30 } });
    check("SPY at 20% with 30% tech adds 6%: Technology 86%", near(e.sectors.Technology, 0.86), JSON.stringify(e.sectors));
    check("the untyped 70% of SPY stays in Broad Index: 14%", near(e.sectors["Broad Index"], 0.14), JSON.stringify(e.sectors));
    check("positions do not move: SPY 20%, AAPL 80%", near(e.w[0], 0.2) && near(e.w[1], 0.8), JSON.stringify(e.w));
    const plain = await ev(P20, {});
    check("no split: Broad Index 20%, Technology 80%", near(plain.sectors["Broad Index"], 0.2) && near(plain.sectors.Technology, 0.8), JSON.stringify(plain.sectors));
    check("effective N is the same with and without a split", near(e.effN, plain.effN), e.effN + " vs " + plain.effN);
  });

  await section("evaluate: two sectors", async () => {
    const e = await ev(P20, { SPY: { Technology: 30, "Health Care": 12 } });
    const sum = Object.values(e.sectors).reduce((a, b) => a + b, 0);
    check("Health Care 2.4%", near(e.sectors["Health Care"], 0.024), JSON.stringify(e.sectors));
    check("Broad Index keeps 58%: 11.6%", near(e.sectors["Broad Index"], 0.116), JSON.stringify(e.sectors));
    check("sectors still add up to 100%", near(sum, 1), String(sum));
  });

  await section("evaluate: edge cases", async () => {
    const notHeld = await ev(P20, { QQQ: { Technology: 50 } });
    check("a split for a ticker not held changes nothing", near(notHeld.sectors["Broad Index"], 0.2) && notHeld.flags.every((f) => f.k !== "split"), JSON.stringify(notHeld.sectors));
    const over = await ev(P20, { SPY: { Technology: 60, Financials: 60 } });
    check("a 120% split is scaled to 100%: Financials 10%", near(over.sectors.Financials, 0.1), JSON.stringify(over.sectors));
    check("a 120% split leaves nothing in Broad Index", !(over.sectors["Broad Index"] > 1e-9), JSON.stringify(over.sectors));
    const f = over.flags.find((x) => x.k === "split");
    check("a 120% split is flagged, naming SPY and 120%", !!f && f.t === "SPY" && f.msg.includes("120"), JSON.stringify(over.flags));
    const bad = await ev(P20, { SPY: { Technology: "x", Energy: -5 } });
    check("a blank, negative or non-number share is ignored", near(bad.sectors["Broad Index"], 0.2) && !bad.sectors.Energy, JSON.stringify(bad.sectors));
  });

  await section("evaluate: limits and margin", async () => {
    const e = await ev(P50, { SPY: { Technology: 70 } });
    check("SPY 50% with 70% tech trips the 30% sector limit for Technology (35%)", e.flags.some((f) => f.k === "sector" && f.s === "Technology"), JSON.stringify(e.flags.map((f) => f.k + ":" + f.s)));
    const plain = await ev(P50, {});
    check("without the split there is no Technology flag", !plain.flags.some((f) => f.k === "sector" && f.s === "Technology"), "");
    // Loan $50,000, maintenance 30%, holdings $100,000: tech $75,000 with SPY at 50% tech.
    const m = await ev([H("SPY", 250), H("AAPL", 250)], { SPY: { Technology: 50 } }, { p: { margin: { loan: "50000", maint: 30, rate: "" } } });
    check("margin: tech alone drops 38.1% to a call with the split", near(m.sdc.Technology, (100000 - 50000 / 0.7) / 75000, 1e-6), String(m.sdc.Technology));
  });

  await section("strategy panel", async () => {
    const has = await page.$("#etf-splits");
    check("the Strategy panel has an ETF sector splits area", !!has, "no #etf-splits");
    const opts = await page.$$eval("#sp-ticker option", (o) => o.map((x) => x.value).filter(Boolean));
    check("the ticker choice lists the held tickers", opts.includes("SPY") && opts.includes("AAPL"), JSON.stringify(opts));
    await page.selectOption("#sp-ticker", "SPY");
    await page.selectOption("#sp-sector", "Technology");
    await page.fill("#sp-pct", "30");
    await page.click("#sp-add");
    await page.waitForTimeout(100);
    const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).strategy.etfSplits, KEY);
    check("adding SPY Technology 30 saves it", saved && saved.SPY && saved.SPY.Technology === 30, JSON.stringify(saved));
    const bar = await page.evaluate(() => {
      const r = Array.from(document.querySelectorAll("#balance .bar-row")).find((x) => x.querySelector(".bar-label").textContent === "Technology");
      return r ? r.querySelector(".bar-val").textContent : null;
    });
    check("the Balance panel's Technology bar shows 86.0%", bar === "86.0%", String(bar));
    const note = await page.$eval("#etf-splits", (el) => el.textContent);
    check("the note says 70% of SPY stays in Broad Index", note.includes("70") && note.includes("Broad Index"), note);
    await page.fill("#etf-splits [data-sp-pct]", "50");
    await page.dispatchEvent("#etf-splits [data-sp-pct]", "change");
    await page.waitForTimeout(100);
    const s2 = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).strategy.etfSplits, KEY);
    check("editing the share to 50 saves 50", s2.SPY && s2.SPY.Technology === 50, JSON.stringify(s2));
    await page.click("#etf-splits [data-sp-del]");
    await page.waitForTimeout(100);
    const s3 = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).strategy.etfSplits, KEY);
    check("removing the last sector removes SPY's split", s3 && !s3.SPY, JSON.stringify(s3));
    check("no page errors", page.errs.length === 0, page.errs.join(" | "));
    await page.context().close();
  });

  await section("portfolio what-if and old state", async () => {
    const p = await open(browser, base, { holdings: P50, cash: 0, limits: LIMITS, pick: "0", hidden: [], strategy: { horizon: null, sectorTargets: {}, etfSplits: { SPY: { Technology: 70 } } } });
    const txt = await p.$eval("#pw-out", (el) => el.textContent);
    check("the Portfolio what-if flags Technology at 35.0%", txt.includes("Technology would be 35.0%"), txt.slice(0, 300));
    await p.context().close();
    const old = await open(browser, base, { holdings: P20, cash: 0, limits: LIMITS, pick: "0", hidden: [], strategy: { horizon: "long", sectorTargets: {} } });
    const sp = await old.evaluate(() => document.querySelectorAll("#etf-splits [data-sp-pct]").length);
    check("old saved state with no splits loads, with no split rows", sp === 0 && old.errs.length === 0, sp + " rows; " + old.errs.join(" | "));
    await old.context().close();
  });

  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
