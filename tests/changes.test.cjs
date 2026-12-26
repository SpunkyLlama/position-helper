/* Tests for step 4a: applyChanges, the before/after engine behind 4b's Test changes panel.
   Run: node tests/changes.test.cjs   (needs Playwright, npm i -D playwright)

   THE CONTRACT
     window.PositionHelper.applyChanges(holdings, cash, margin, changes) returns
       { holdings, cash, margin, notes: [{ lvl: "info" | "warn" | "bad", msg }] }
     and never changes its inputs.
     A change is { t, side: "buy" | "sell", shares | dollars, px?, funding?, from?, row?, fromRow? }.
       row and fromRow pick a holding when a ticker is held in several rows: see tests/pickaccount.test.cjs.
       Price: px when typed (> 0); else the holding's typed price, the bundle's last close, then its cost (the
       same order evaluate() values it with). A buy of a ticker with no price at all is skipped with a "bad" note.
       dollars buys or sells dollars / price shares.
     Buys: a held ticker's shares rise and its average cost becomes the weighted average at the buy price; a new
       ticker becomes a taxable holding with cost = the buy price. funding:
         "new" (default)  new money: nothing else changes.
         "cash"           cash pays; a shortfall is reported and treated as new money (cash never goes below 0).
         "prorata"        every other holding and the cash are cut by the same fraction to pay for it.
         "swap"           sells the holding named in `from` to pay; a shortfall is reported as new money.
         "margin"         the cost is added to the margin loan.
     Sells: cut to the shares held (reported); a position sold to 0 is removed; the proceeds repay any margin
       loan first, and the rest goes to cash (all of it for an IRA holding). Selling a ticker you don't hold is skipped with a note.
     Changes apply in order. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const LIMITS = { maxStock: 10, maxSector: 30, maxCorr: 0.8, volBudget: 20, ddBudget: 35, addPct: 5 };
const DEMO = JSON.parse(fs.readFileSync(path.join(DOCS, "data", "demo.json"), "utf8"));

const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail: ok ? "" : detail });
const near = (a, b, tol) => a != null && b != null && Math.abs(a - b) < (tol || 1e-6);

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
function fixtureHoldings() {
  const lines = fs.readFileSync(path.join(__dirname, "magnificent7-drift.csv"), "utf8").trim().split(/\r?\n/).slice(1);
  return lines.map((l) => { const c = l.split(","); return { t: c[0], sh: c[1], cost: c[2], acq: c[3], acct: c[4], ovr: c[5] }; });
}

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errs = []; page.on("pageerror", (e) => errs.push(e.message));
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  const has = await page.evaluate(() => typeof (window.PositionHelper || {}).applyChanges === "function");
  check("applyChanges is exposed on window.PositionHelper", has, "");
  // Run applyChanges, then evaluate the result, in the page.
  const run = (cash, margin, changes, holdings) => page.evaluate(([H, cash, margin, ch, L]) => {
    const A = window.PositionHelper.applyChanges;
    if (typeof A !== "function") return null;
    const before = JSON.stringify([H, cash, margin, ch]);
    const r = A(H, cash, margin, ch);
    const e = window.PositionHelper.evaluate({ holdings: r.holdings, cash: r.cash, margin: r.margin, limits: L });
    const w = {}; e.rows.forEach((x) => { w[x.t] = x.w; });
    return { r, pure: JSON.stringify([H, cash, margin, ch]) === before, total: e.total, base: e.base, w, sec: e.sectors,
      sh: Object.fromEntries(r.holdings.map((h) => [h.t, +h.sh])), cost: Object.fromEntries(r.holdings.map((h) => [h.t, +h.cost])),
      hold: Object.fromEntries(r.holdings.map((h) => [h.t, h])), notes: r.notes.map((n) => n.lvl + ": " + n.msg).join(" | ") };
  }, [holdings || fixtureHoldings(), cash, margin || { loan: "", maint: 30, rate: "" }, changes, LIMITS]);
  async function section(name, fn) { try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); } }

  // 1. The design doc's sell: 200 NVDA from the drift fixture.
  await section("sell", async () => {
    const x = await run(0, null, [{ t: "NVDA", side: "sell", shares: 200 }]);
    check("sell 200 NVDA: $80,000 of holdings plus $20,000 cash, a $100,000 total", x && x.r.cash === 20000 && x.total === 100000, x && JSON.stringify([x.r.cash, x.total]));
    check("sell 200 NVDA: NVDA 20% and Technology 40%", x && near(x.w.NVDA, 0.2) && near(x.sec.Technology, 0.4), x && JSON.stringify([x.w.NVDA, x.sec.Technology]));
    check("sell: average cost is unchanged ($80)", x && x.cost.NVDA === 80 && x.sh.NVDA === 200, x && JSON.stringify([x.sh.NVDA, x.cost.NVDA]));
    check("sell: the inputs are not changed", x && x.pure, "");
    const o = await run(0, null, [{ t: "NVDA", side: "sell", shares: 500 }]);
    check("oversize sell: cut to the 400 held, reported", o && o.r.cash === 40000 && /400/.test(o.notes) && /warn/.test(o.notes), o && o.notes);
    check("oversize sell: a position sold to 0 is removed", o && !("NVDA" in o.sh) && o.r.holdings.length === 6, o && JSON.stringify(o.sh));
    const n = await run(0, null, [{ t: "ANT", side: "sell", shares: 5 }]);
    check("selling a ticker you don't hold is skipped with a note", n && n.r.holdings.length === 7 && n.r.cash === 0 && /ANT/.test(n.notes), n && n.notes);
    const d = await run(0, null, [{ t: "NVDA", side: "sell", dollars: 5000 }]);
    check("sell $5,000 of NVDA: 50 shares", d && d.sh.NVDA === 350 && d.r.cash === 5000, d && JSON.stringify([d.sh.NVDA, d.r.cash]));
    const m = await run(0, { loan: "15000", maint: 30, rate: "" }, [{ t: "NVDA", side: "sell", shares: 200 }]);
    check("sell with a $15,000 loan: repays the loan first, $5,000 to cash", m && +m.r.margin.loan === 0 && m.r.cash === 5000, m && JSON.stringify([m.r.margin.loan, m.r.cash]));
    check("sell with a loan: maintenance and rate are kept", m && m.r.margin.maint === 30 && m.r.margin.rate === "", m && JSON.stringify(m.r.margin));
  });

  // 2. Buys and each way to pay.
  await section("buy", async () => {
    const x = await run(0, null, [{ t: "TSLA", side: "buy", shares: 100 }]);
    check("buy 100 TSLA with new money: 200 shares, average cost $90", x && x.sh.TSLA === 200 && near(x.cost.TSLA, 90), x && JSON.stringify([x.sh.TSLA, x.cost.TSLA]));
    check("new money: total rises to $110,000, cash unchanged", x && x.total === 110000 && x.r.cash === 0, x && JSON.stringify([x.total, x.r.cash]));
    const px = await run(0, null, [{ t: "AAPL", side: "buy", shares: 100, px: 90 }]);
    check("buy at a typed $90: average cost $85, value still at the $100 price", px && near(px.cost.AAPL, 85) && px.total === 110000, px && JSON.stringify([px.cost.AAPL, px.total]));
    const dl = await run(0, null, [{ t: "AAPL", side: "buy", dollars: 5000 }]);
    check("buy $5,000 of AAPL: 50 shares", dl && dl.sh.AAPL === 150, dl && JSON.stringify(dl.sh.AAPL));
    const c = await run(20000, null, [{ t: "AAPL", side: "buy", shares: 100, funding: "cash" }]);
    check("pay from cash: cash $20,000 to $10,000, total unchanged at $120,000", c && c.r.cash === 10000 && c.total === 120000, c && JSON.stringify([c.r.cash, c.total]));
    const cs = await run(5000, null, [{ t: "AAPL", side: "buy", shares: 100, funding: "cash" }]);
    check("cash short: cash to 0, the $5,000 gap reported as new money", cs && cs.r.cash === 0 && /\$5,000/.test(cs.notes) && /new money/.test(cs.notes), cs && cs.notes);
    const pr = await run(0, null, [{ t: "AAPL", side: "buy", shares: 100, funding: "prorata" }]);
    check("pro rata: total stays $100,000 and AAPL is 20%", pr && near(pr.total, 100000, 1e-6) && near(pr.w.AAPL, 0.2), pr && JSON.stringify([pr.total, pr.w.AAPL]));
    check("pro rata: every other holding cut by a ninth (NVDA 400 to 355.56)", pr && near(pr.sh.NVDA, 400 * 8 / 9, 1e-9) && near(pr.sh.TSLA, 100 * 8 / 9, 1e-9), pr && JSON.stringify(pr.sh));
    const pc = await run(10000, null, [{ t: "AAPL", side: "buy", shares: 100, funding: "prorata" }]);
    check("pro rata with $10,000 cash: cash is cut by the same tenth", pc && near(pc.r.cash, 9000, 1e-9) && near(pc.sh.NVDA, 360, 1e-9), pc && JSON.stringify([pc.r.cash, pc.sh.NVDA]));
    const sw = await run(0, null, [{ t: "AAPL", side: "buy", shares: 100, funding: "swap", from: "NVDA" }]);
    check("swap from NVDA: NVDA 400 to 300, total $100,000, AAPL 20% and NVDA 30%", sw && sw.sh.NVDA === 300 && sw.total === 100000 && near(sw.w.AAPL, 0.2) && near(sw.w.NVDA, 0.3), sw && JSON.stringify([sw.sh.NVDA, sw.total]));
    const ss = await run(0, null, [{ t: "AAPL", side: "buy", shares: 200, funding: "swap", from: "TSLA" }]);
    check("swap short: TSLA sold in full, the $10,000 gap reported as new money", ss && !("TSLA" in ss.sh) && /\$10,000/.test(ss.notes), ss && ss.notes);
    const mg = await run(0, null, [{ t: "AAPL", side: "buy", shares: 100, funding: "margin" }]);
    check("on margin: the loan rises to $10,000 and equity stays $100,000", mg && +mg.r.margin.loan === 10000 && mg.base === 100000, mg && JSON.stringify([mg.r.margin, mg.base]));
  });

  // 3. New tickers.
  await section("new tickers", async () => {
    const spy = await run(0, null, [{ t: "SPY", side: "buy", shares: 10 }]);
    const close = DEMO.tickers.SPY.close, h = spy && spy.hold.SPY;
    check("a bundle ticker you don't hold: added at its last close, taxable", !!h && near(+h.cost, close) && +h.sh === 10 && h.acct === "taxable", JSON.stringify(h));
    const ant = await run(0, null, [{ t: "ZZZZ", side: "buy", shares: 40, px: 100 }]);
    check("a ticker outside the bundle with a typed price: added, valued at $4,000", ant && ant.sh.ZZZZ === 40 && near(ant.total, 104000), ant && JSON.stringify([ant.sh.ZZZZ, ant.total]));
    const nop = await run(0, null, [{ t: "ZZZZ", side: "buy", shares: 40 }]);
    check("a ticker with no price anywhere: skipped with a bad note", nop && !("ZZZZ" in nop.sh) && /bad: .*ZZZZ/.test(nop.notes), nop && nop.notes);
    const two = await run(0, null, [{ t: "NVDA", side: "sell", shares: 100 }, { t: "AAPL", side: "buy", shares: 100, funding: "cash" }]);
    check("changes apply in order: the sale's cash pays for the buy", two && two.r.cash === 0 && two.sh.AAPL === 200 && two.total === 100000, two && JSON.stringify([two.r.cash, two.total]));
  });

  check("no page errors", errs.length === 0, errs.join("; "));
  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
