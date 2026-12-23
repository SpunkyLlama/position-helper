/* Tests for step 3b of the portfolio strategy design: margin.
   Run: node tests/margin.test.cjs   (needs Playwright, npm i -D playwright)

   THE WORKED EXAMPLE (design doc, "Margin and leverage"): holdings $100,000, loan $50,000, maintenance 30%,
   tech $40,000. Built here as five holdings of 200 shares at a typed $100: AAPL and MSFT (Technology), GOOGL and
   META (Communication), AMZN (Consumer Discretionary). No cash.
     equity 50,000 · leverage 2.0 · cushion 20,000 · tech 80% of equity · market drop to a call 28.6% ·
     tech-only drop to a call 71.4%

   THE CONTRACT (user's decisions, 2026-12-19)
     state.margin = { loan, maint, rate }: loan and rate as typed ("" = none), maint defaults to 30 (percent).
     Old saved state without it gains { loan: "", maint: 30, rate: "" } on its next save.
     evaluate({ ..., margin }) returns, besides everything it returns today:
       base     the denominator of every weight: equity (holdings + cash - loan) when there is a loan and equity
                is above 0, otherwise holdings + cash. "Equity everywhere": per-stock, sector, cluster and target
                weights all use it. total stays holdings + cash.
       margin   { loan, maint, rate, equity, leverage, mvT, acctEquity, cushion, dropToCall, beta, indexDropToCall,
                  sectorDropToCall: { sector: fraction or null }, sectorsOfEquity: { sector: fraction }, interest }
                leverage = holdings / equity (1 with no loan and no cash).
                The margin-call math uses taxable holdings only (IRA rows are left out): mvT. Cash in the account
                offsets the loan, as a broker's debit balance does: debit = loan - cash.
                cushion = mvT + cash - loan - maint x mvT.
                dropToCall = 1 - debit / ((1 - maint) x mvT); null when there is no debit (no call possible).
                Below 0 means a call now.
                sectorDropToCall[s] = (mvT - debit / (1 - maint)) / taxable value in s; null when over 100% or
                no debit. beta = value-weighted beta to SPY of the taxable holdings (1 where the data has none);
                indexDropToCall = dropToCall / beta.
                interest = loan x rate / 100.
     Flags, k: "margin": bad when equity is 0 or below (weights then fall back to holdings + cash); bad when the
     cushion is below 0 (a call now); warn when dropToCall is below the per-stock drawdown budget.
     Add shares and the ladder (Decide): a "Borrow on margin" box (#wi-margin), exclusive with "Pay from cash".
     On margin the cost is added to the loan; a warning names Reg T when account equity after the buy is under
     50% of the taxable holdings after it.
     Portfolio what if: with a loan, weights are shares of the scenario's equity, a row shows equity before and
     after, the fan starts from the scenario's equity, and a scenario that uses up the cushion is flagged. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const KEY = "position-helper-v2";
const LIMITS = { maxStock: 10, maxSector: 30, maxCorr: 0.8, volBudget: 20, ddBudget: 35, addPct: 5 };
const DEMO = JSON.parse(fs.readFileSync(path.join(DOCS, "data", "demo.json"), "utf8"));

const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail: ok ? "" : detail });
const near = (a, b, tol) => a != null && b != null && Math.abs(a - b) < (tol || 1e-9);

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

const H = (t, acct) => ({ t, sh: "200", cost: "80", acq: "2025-01-02", acct: acct || "taxable", ovr: "100" });
const EXAMPLE = () => [H("AAPL"), H("MSFT"), H("GOOGL"), H("META"), H("AMZN")];
const M = (loan, maint, rate) => ({ loan: loan == null ? "" : String(loan), maint: maint == null ? 30 : maint, rate: rate == null ? "" : String(rate) });

async function open(browser, base, saved) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.setDefaultTimeout(5000);
  await page.goto(base);
  if (saved) { await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(saved)]); await page.reload(); }
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  return page;
}
const evaluate = (page, p) => page.evaluate((p) => JSON.parse(JSON.stringify(window.PositionHelper.evaluate(p))), p);
const savedState = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}
// Beta to SPY from the demo bundle, computed here rather than read from the app.
function betaOf(t) {
  const c = DEMO.corr, i = c.tickers.indexOf(t), j = c.tickers.indexOf("SPY");
  const r = i >= 0 && j >= 0 ? c.matrix[i][j] : null, v = DEMO.tickers[t] && DEMO.tickers[t].vol, sv = DEMO.tickers.SPY && DEMO.tickers.SPY.vol;
  return r == null || !v || !sv ? 1 : r * v / sv;
}

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();

  // 1. The worked example.
  await section("worked example", async () => {
    const page = await open(browser, base);
    const r = await evaluate(page, { holdings: EXAMPLE(), cash: 0, limits: LIMITS, margin: M(50000) });
    const m = r.margin || {};
    check("example: total stays $100,000", r.total === 100000, "got " + r.total);
    check("example: equity $50,000 and base $50,000", m.equity === 50000 && r.base === 50000, JSON.stringify([m.equity, r.base]));
    check("example: leverage 2.0", near(m.leverage, 2), "got " + m.leverage);
    check("example: cushion $20,000", near(m.cushion, 20000, 1e-6), "got " + m.cushion);
    check("example: market drop to a call 28.6%", near(m.dropToCall, 1 - 50000 / (0.7 * 100000)) && (m.dropToCall * 100).toFixed(1) === "28.6", "got " + m.dropToCall);
    check("example: tech-only drop to a call 71.4%", m.sectorDropToCall && (m.sectorDropToCall.Technology * 100).toFixed(1) === "71.4", JSON.stringify(m.sectorDropToCall));
    check("example: Consumer Discretionary alone cannot bring a call (null)", m.sectorDropToCall && m.sectorDropToCall["Consumer Discretionary"] === null, JSON.stringify(m.sectorDropToCall));
    check("example: tech is 80% of equity", m.sectorsOfEquity && near(m.sectorsOfEquity.Technology, 0.8), JSON.stringify(m.sectorsOfEquity));
    const row = Object.fromEntries(r.rows.map((x) => [x.t, x]));
    check("equity everywhere: AAPL ($20,000) is 40% of equity", near(row.AAPL.w, 0.4), "got " + row.AAPL.w);
    check("equity everywhere: the sector weight is 80%", near(r.sectors.Technology, 0.8), "got " + r.sectors.Technology);
    check("equity everywhere: the sector flag says 80.0% of your equity", r.flags.some((f) => f.k === "sector" && f.s === "Technology" && /80\.0% of your equity/.test(f.msg)), JSON.stringify(r.flags.filter((f) => f.k === "sector")));
    check("equity everywhere: the stock flag says 40.0% of your equity", r.flags.some((f) => f.k === "stock" && f.t === "AAPL" && /AAPL is 40\.0% of your equity/.test(f.msg)), JSON.stringify(r.flags.filter((f) => f.k === "stock")));
    const exp = EXAMPLE().reduce((a, h) => a + 20000 * betaOf(h.t), 0) / 100000;
    check("beta: value-weighted beta to SPY from the bundle", near(m.beta, exp, 1e-9), m.beta + " vs " + exp);
    check("beta: index drop to a call = drop / beta", near(m.indexDropToCall, m.dropToCall / exp, 1e-9), "got " + m.indexDropToCall);
    check("flags: 28.6% is under the 35% drawdown budget, so a margin warning", r.flags.some((f) => f.k === "margin" && f.lvl === "warn" && /28\.6%/.test(f.msg) && /35%/.test(f.msg)), JSON.stringify(r.flags.filter((f) => f.k === "margin")));
    const r20 = await evaluate(page, { holdings: EXAMPLE(), cash: 0, limits: Object.assign({}, LIMITS, { ddBudget: 20 }), margin: M(50000) });
    check("flags: with a 20% budget there is no margin flag", !r20.flags.some((f) => f.k === "margin"), JSON.stringify(r20.flags.filter((f) => f.k === "margin")));
    const ri = await evaluate(page, { holdings: EXAMPLE(), cash: 0, limits: LIMITS, margin: M(50000, 30, 8) });
    check("interest: 8% on $50,000 is $4,000 a year", near(ri.margin.interest, 4000, 1e-6), "got " + ri.margin.interest);
    const r25 = await evaluate(page, { holdings: EXAMPLE(), cash: 0, limits: LIMITS, margin: M(50000, 25) });
    check("maintenance 25%: drop to a call 33.3%", (r25.margin.dropToCall * 100).toFixed(1) === "33.3", "got " + r25.margin.dropToCall);
    check("worked example: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  // 2. No loan changes nothing; cash, IRA and a loan larger than everything.
  await section("edge cases", async () => {
    const page = await open(browser, base);
    const n = await evaluate(page, { holdings: EXAMPLE(), cash: 0, limits: LIMITS });
    check("no loan: base equals total", n.base === n.total && n.total === 100000, JSON.stringify([n.base, n.total]));
    check("no loan: leverage 1, no drop to a call", n.margin && near(n.margin.leverage, 1) && n.margin.dropToCall === null, JSON.stringify(n.margin));
    check("no loan: weights unchanged (AAPL 20%)", near(n.rows[0].w, 0.2), "got " + n.rows[0].w);
    check("no loan: no margin flags", !n.flags.some((f) => f.k === "margin"), JSON.stringify(n.flags.filter((f) => f.k === "margin")));
    const z = await evaluate(page, { holdings: EXAMPLE(), cash: 0, limits: LIMITS, margin: M(0) });
    check("a loan of 0 is no loan", z.base === 100000 && z.margin.dropToCall === null, JSON.stringify([z.base, z.margin.dropToCall]));

    const c = await evaluate(page, { holdings: EXAMPLE(), cash: 10000, limits: LIMITS, margin: M(50000) });
    check("cash offsets the loan: drop to a call = 1 - 40,000 / (0.7 x 100,000) = 42.9%", (c.margin.dropToCall * 100).toFixed(1) === "42.9", "got " + c.margin.dropToCall);
    check("cash: equity $60,000 is the base", c.base === 60000, "got " + c.base);

    const ira = await evaluate(page, { holdings: [H("AAPL", "ira"), H("MSFT", "ira"), H("GOOGL"), H("META"), H("AMZN")], cash: 0, limits: LIMITS, margin: M(50000) });
    check("IRA left out: taxable holdings $60,000", ira.margin.mvT === 60000, "got " + ira.margin.mvT);
    check("IRA left out: cushion 60,000 - 50,000 - 18,000 = -8,000", near(ira.margin.cushion, -8000, 1e-6), "got " + ira.margin.cushion);
    check("IRA left out: a call now is a bad margin flag", ira.flags.some((f) => f.k === "margin" && f.lvl === "bad" && /margin call/i.test(f.msg)), JSON.stringify(ira.flags.filter((f) => f.k === "margin")));
    check("IRA left out: equity is still $50,000 (the IRA is yours)", ira.margin.equity === 50000, "got " + ira.margin.equity);
    check("IRA left out: no taxable tech, so tech cannot bring a call alone", ira.margin.sectorDropToCall.Technology === null, JSON.stringify(ira.margin.sectorDropToCall));

    const neg = await evaluate(page, { holdings: EXAMPLE(), cash: 0, limits: LIMITS, margin: M(120000) });
    check("loan over everything: equity -$20,000 is a bad flag", neg.margin.equity === -20000 && neg.flags.some((f) => f.k === "margin" && f.lvl === "bad" && /negative/i.test(f.msg)), JSON.stringify(neg.flags.filter((f) => f.k === "margin")));
    check("loan over everything: weights fall back to holdings + cash", neg.base === 100000 && near(neg.rows[0].w, 0.2), JSON.stringify([neg.base, neg.rows[0].w]));
    await page.context().close();
  });

  // 3. State, inputs and the Balance panel.
  await section("inputs and balance", async () => {
    const old = { holdings: EXAMPLE(), cash: 0, limits: LIMITS, pick: "", hidden: [] };
    const page = await open(browser, base, old);
    await page.waitForSelector("#balance .bars");
    check("inputs: maintenance shows 30 by default", (await page.inputValue("#m-maint")) === "30", await page.inputValue("#m-maint"));
    check("no loan: Balance has no margin section", !/Leverage/.test(await page.textContent("#balance")), "");
    await page.fill("#m-loan", "50000"); await page.dispatchEvent("#m-loan", "change");
    const s = await savedState(page);
    check("state: the loan is saved with the default maintenance", JSON.stringify(s.margin) === JSON.stringify({ loan: "50000", maint: 30, rate: "" }), JSON.stringify(s.margin));
    const txt = await page.textContent("#balance");
    check("Balance: leverage 2.00x", /Leverage\s*2\.00×/.test(txt), txt.slice(0, 900));
    check("Balance: market drop to a margin call 28.6%", /Market drop to a margin call\s*28\.6%/.test(txt), txt.slice(0, 900));
    check("Balance: Technology alone 71.4%", /Technology 71\.4%/.test(txt), txt.slice(0, 900));
    check("Balance: an index drop of 100% or more is not shown as a percentage", !/Index \(SPY\) drop to a call\s*1\d\d\.\d%/.test(txt) && /Index \(SPY\) drop to a call\s*(\d{1,2}\.\d%|more than 100%)/.test(txt), txt.slice(0, 1200));
    check("Balance: says weights are shares of equity", /share of your equity/i.test(txt), txt.slice(0, 900));
    await page.fill("#m-maint", "25"); await page.dispatchEvent("#m-maint", "change");
    check("Balance: maintenance 25% gives 33.3%", /Market drop to a margin call\s*33\.3%/.test(await page.textContent("#balance")), "");
    await page.fill("#m-maint", "-5"); await page.dispatchEvent("#m-maint", "change");
    check("inputs: a maintenance outside 0-100 is refused and the box goes back", (await page.inputValue("#m-maint")) === "25" && (await savedState(page)).margin.maint === 25, await page.inputValue("#m-maint"));
    check("inputs and balance: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  // 4. Add shares and the ladder: Reg T.
  await section("reg t", async () => {
    const page = await open(browser, base, { holdings: EXAMPLE(), cash: 0, limits: LIMITS, pick: "0", hidden: [], margin: M(50000) });
    await page.click("#t-decide");
    await page.waitForSelector("#wi-add");
    await page.fill("#wi-add", "100");
    await page.check("#wi-margin");
    check("funding: margin and cash cannot both be ticked", !(await page.isChecked("#wi-cash")), "");
    let out = await page.textContent("#wi-addout");
    check("add on margin: the loan rises to $60,000", /Margin loan\s*\$50,000 → \$60,000/.test(out), out.slice(0, 700));
    check("add on margin: Reg T warning (equity $50,000 under 50% of $110,000)", /Reg T/.test(out), out.slice(0, 900));
    await page.check("#wi-cash");
    check("funding: ticking cash unticks margin", !(await page.isChecked("#wi-margin")), "");
    await page.uncheck("#wi-cash");
    out = await page.textContent("#wi-addout");
    check("add with new money: no Reg T warning", !/Reg T/.test(out), out.slice(0, 600));
    check("add with new money: weights are shares of equity (AAPL $30,000 of $60,000 = 50.0%)", /Weight in portfolio\s*40\.0% → 50\.0%/.test(out), out.slice(0, 900));
    await page.check("#wi-margin");
    await page.fill(".lad-px", "100"); await page.fill(".lad-sh", "100");
    const lad = await page.textContent("#wi-lad-out");
    check("ladder on margin: Reg T warning", /Reg T/.test(lad), lad.slice(0, 900));
    check("reg t: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  // 5. Portfolio what if with a loan.
  await section("portfolio what if", async () => {
    const page = await open(browser, base, { holdings: EXAMPLE(), cash: 0, limits: LIMITS, pick: "", hidden: [], margin: M(50000) });
    await page.waitForSelector("#pw-table");
    for (const t of ["AAPL", "MSFT", "GOOGL", "META", "AMZN"]) await page.fill(`.pw-mv[data-t="${t}"]`, "-10");
    let sum = await page.textContent("#pw-sum");
    check("what if: equity $50,000 to $40,000 (-20.0%) on a 10% fall", /Equity\s*\$50,000 → \$40,000 \(-20\.0%\)/.test(sum), sum.slice(0, 700));
    const med = await page.$eval("#pw-fan-table tbody tr td:nth-child(3)", (td) => td.textContent).catch(() => null);
    check("what if: the fan starts from the scenario's equity ($40,000.00)", med === "$40,000.00", "got " + med);
    check("what if: no margin call at -10%", !/margin call/i.test(sum), sum.slice(0, 900));
    for (const t of ["AAPL", "MSFT", "GOOGL", "META", "AMZN"]) await page.fill(`.pw-mv[data-t="${t}"]`, "-30");
    sum = await page.textContent("#pw-sum");
    check("what if: -30% uses up the cushion: a margin call", /margin call/i.test(sum), sum.slice(0, 900));
    check("portfolio what if: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  // A holding in each of 11 sectors makes one very long value, which used to squeeze every label to a word a line.
  await section("labels keep their room", async () => {
    const page = await open(browser, base, { holdings: ["AAPL", "GOOGL", "AMZN", "PG", "JNJ", "JPM", "CVX", "CAT", "NEE", "PLD", "LIN"].map((t) => H(t)), cash: 0, limits: LIMITS, pick: "0", hidden: [], margin: M(60000, 30, 6) });
    const look = () => page.$$eval("#balance dl.stats dt", (l) => l.map((e) => { const r = document.createRange(); r.selectNodeContents(e.firstChild); return { t: e.textContent, w: e.getBoundingClientRect().width, lines: r.getClientRects().length }; }));
    let l = await look();
    check("wide screen: every Balance label is on one line", l.length >= 10 && l.every((x) => x.lines === 1), JSON.stringify(l.filter((x) => x.lines !== 1)));
    await page.setViewportSize({ width: 390, height: 900 }); l = await look();
    check("phone: every Balance label has at least 120px", l.every((x) => x.w >= 120), JSON.stringify(l.filter((x) => x.w < 120)));
    const cut = await page.$$eval("#balance dl.stats dd", (d) => d.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth).map((e) => e.textContent));
    check("phone: no Balance value is cut off", cut.length === 0, JSON.stringify(cut));
    await page.click("#t-decide");
    const f = await page.textContent("#fil-panel");
    check("filing metrics: one period after Apple Inc.", f.includes("Apple Inc. Latest:") && !f.includes(".."), f.slice(0, 120));
    check("labels: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
