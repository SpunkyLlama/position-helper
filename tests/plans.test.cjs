/* Tests: Compare plans on the Decide tab. Hold, trim, add and exit side by side for one holding.
   Run: node tests/plans.test.cjs   (needs Playwright, npm i -D playwright)

   THE CONTRACT (plan approved by the owner, 2026-12-22)
     Panel #plans-panel, above What if. Table #pl-table: one column each for hold, trim, add, exit. A cell is
       tr[data-k] td[data-p], with its value in .pl-v and its mark against Hold in data-mark.
     Share boxes #pl-trim, #pl-add, #pl-exit, each with a message #pl-msg-<plan>. #pl-reset puts the starting amounts back.
     Starting amounts. Trim: down to the top of the target or the per-stock limit, whichever is lower; the limit counts
       shares held through funds, the target doesn't. Add: a third of the room under the per-stock limit, the sector
       limit and the target. Exit: every share in the picked account. Nothing to do leaves the box empty and says why.
     #pl-fund pays for the add: new money first. Margin is not offered for an IRA holding.
     Trades use the picked account; weights, limits, shares and scenarios count the whole stock.
     Rows shown first: shares, tax, cash, w:T, through:T, s:Sector, effN, targetsOff, limits, vol, best, ok, worst. The
       other Test changes rows are behind #pl-all. Every shared row equals Test changes given the same trade.
     Horizon and assumed return are the What if sliders. Nothing is saved, and there is no score or recommended plan. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const KEY = "position-helper-v2";
const LIM = { maxStock: 20, maxSector: 30, maxCorr: 0.99, volBudget: 100, ddBudget: 100, addPct: 5 };
const PLANS = ["hold", "trim", "add", "exit"];

const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: ok ? "" : detail });
const eq = (name, got, want) => check(name, got === want, "got " + JSON.stringify(got) + ", want " + JSON.stringify(want));
const like = (name, got, re) => check(name, re.test(got || ""), "got " + JSON.stringify(got) + ", want " + re);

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
const usd = (n) => (n < 0 ? "-" : "") + "$" + Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 });
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

// Every price typed at $100, so weights are easy to do by hand.
const H = (t, sh, o) => Object.assign({ t, sh: String(sh), cost: "80", acq: "2025-01-02", acct: "taxable", ovr: "100" }, o);
const REST = ["MSFT", "AAPL", "JNJ", "KO", "PG", "JPM"].map((t) => H(t, 100));
// The plan's example: $100,000, NVDA 40%, Technology 60%.
const EX = (o) => [H("NVDA", 400, Object.assign({ tgtLo: "5", tgtHi: "15" }, o))].concat(REST);

async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}
let browser, base;
async function open(holdings, o) {
  o = o || {};
  const ctx = await browser.newContext({ viewport: o.viewport || { width: 1280, height: 1000 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.setDefaultTimeout(4000);
  await page.goto(base);
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify({ holdings, cash: o.cash || 0, margin: o.margin, strategy: o.strategy, limits: Object.assign({}, LIM, o.limits), pick: String(o.pick || 0), hidden: [] })]);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  if (o.etf) {
    await page.setInputFiles("#data-file", { name: "etf.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ generated: "2026-12-22", funds: o.etf, skipped: {} })) });
    await page.waitForFunction((t) => document.getElementById("etf-badge").textContent.indexOf(t) >= 0, Object.keys(o.etf)[0]);
  }
  await page.click("#t-decide");
  await page.waitForSelector("#plans-panel h2");
  return page;
}
const done = async (name, page) => { check(name + ": no page errors", !page.errs.length, page.errs.join("; ")); await page.context().close(); };
// The four cells of a row, as text; marks() gives their marks.
const row = (page, k) => page.$$eval("#pl-table tbody tr", (rs, k) => { const r = rs.find((x) => x.getAttribute("data-k") === k); return r ? [...r.querySelectorAll("td[data-p] ")].map((c) => { const v = c.querySelector(".pl-v"); return v ? v.textContent.trim() : ""; }).join(" | ") : null; }, k);
const marks = (page, k) => page.$$eval("#pl-table tbody tr", (rs, k) => { const r = rs.find((x) => x.getAttribute("data-k") === k); return r ? [...r.querySelectorAll("td[data-p]")].map((c) => c.getAttribute("data-mark") || "").join(" | ") : null; }, k);
const box = (page, p) => page.inputValue("#pl-" + p);
const msg = (page, p) => page.innerText("#pl-msg-" + p);
const slide = (page, id, v) => page.$eval(id, (e, v) => { e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); }, String(v));

(async () => {
  const s = await serve(); base = "http://localhost:" + s.address().port + "/";
  browser = await chromium.launch();

  await section("the example", async () => {
    const page = await open(EX());
    eq("boxes: trim 250, add empty, exit 400", [await box(page, "trim"), await box(page, "add"), await box(page, "exit")].join(), "250,,400");
    like("trim says it goes to the target", await msg(page, "trim"), /15% target/);
    like("add says there is no room", await msg(page, "add"), /no room/i);
    eq("weight", await row(page, "w:NVDA"), "40.0% | 15.0% |  | 0.0%");
    eq("weight marks", await marks(page, "w:NVDA"), " | better |  | better");
    eq("sector", await row(page, "s:Technology"), "60.0% | 35.0% |  | 20.0%");
    eq("sector marks", await marks(page, "s:Technology"), " | better |  | better");
    eq("equal holdings: 1/0.22, 1/0.14667, 6", await row(page, "effN"), "4.55 | 6.82 |  | 6.00");
    eq("tax", await row(page, "tax"), "none | gain $5,000, long-term |  | gain $8,000, long-term");
    eq("cash", await row(page, "cash"), "$0 | $25,000 |  | $40,000");
    eq("shares", await row(page, "shares"), "400 at $80.00 | 150 at $80.00 |  | none");
    eq("holdings outside target: once sold, NVDA has none", await row(page, "targetsOff"), "1: NVDA | none |  | none");
    eq("limits: exit clears both, trim leaves Technology", await row(page, "limits"), "2: NVDA, Technology | 1: Technology |  | none");
    // NVDA's volatility is in the demo bundle; 1.28155 sigma either side at one year, no assumed return.
    const vol = await page.evaluate(async () => (await (await fetch("data/demo.json")).json()).tickers.NVDA.vol);
    const gain = (k, sh, sold) => usd(sh * 100 * Math.exp(k * 1.2815515655 * vol) + sold * 100 - 32000);
    for (const [k, z] of [["best", 1], ["ok", 0], ["worst", -1]]) eq("scenario " + k, await row(page, k), [gain(z, 400, 0), gain(z, 150, 250), "", gain(z, 0, 400)].join(" | "));
    eq("best: selling gives up upside", await marks(page, "best"), " | worse |  | worse");
    eq("ok: with no assumed return, selling at today's price changes nothing", await marks(page, "ok"), " | same |  | same");
    eq("worst: selling protects", await marks(page, "worst"), " | better |  | better");
    const above = await page.evaluate(() => !!(document.getElementById("plans-panel").compareDocumentPosition(document.getElementById("whatif-panel")) & Node.DOCUMENT_POSITION_FOLLOWING));
    check("the panel is above What if", above, "");
    const keys = await page.$$eval("#pl-table tbody tr", (r) => r.filter((x) => x.offsetParent).map((x) => x.getAttribute("data-k")));
    eq("rows shown first", keys.join(), "shares,tax,cash,w:NVDA,s:Technology,effN,targetsOff,limits,vol,best,ok,worst");
    eq("the rest are folded away", await page.getAttribute("#pl-all", "aria-expanded"), "false");
    await page.click("#pl-all");
    const all = await page.$$eval("#pl-table tbody tr", (r) => r.filter((x) => x.offsetParent).map((x) => x.getAttribute("data-k")));
    check("Show every measure adds the rest, lenses included", ["clusters", "corr", "range", "mkt", "lens:buffett", "s:Financials"].every((k) => all.indexOf(k) >= 0) && await page.getAttribute("#pl-all", "aria-expanded") === "true", all.join());
    await done("the example", page);
  });

  await section("starting amounts", async () => {
    const start = async (name, h, o, want, re) => {
      const page = await open(h, o);
      eq(name, [await box(page, "trim"), await box(page, "add"), await box(page, "exit")].join(), want);
      for (const p in re || {}) like(name + ": " + p + " message", await msg(page, p), re[p]);
      await page.context().close();
    };
    const wide = { limits: { maxSector: 100 }, pick: 1 }, M = (o) => EX().map((h) => h.t === "MSFT" ? Object.assign({}, h, o) : h);
    await start("limit 20% is lower than target 30%", EX({ tgtHi: "30" }), {}, "200,,400", { trim: /20% per-stock limit/ });
    await start("no target: down to the limit", EX({ tgtLo: "", tgtHi: "" }), {}, "200,,400", { trim: /20% per-stock limit/ });
    await start("already under both: trim empty; a third of 100 shares of room", M({}), wide, ",33,100", { trim: /already/i, add: /100 shares/ });
    await start("add: the target is tighter, 20 shares of room", M({ tgtHi: "12" }), wide, ",6,100", {});
    await start("add: the sector limit is tighter, 30 shares of room", M({}), { limits: { maxSector: 63 }, pick: 1 }, ",10,100", {});
    await start("add: room for 2 shares starts at 1", M({}), { limits: { maxSector: 100, maxStock: 10.2 }, pick: 1 }, ",1,100", {});
    await start("add: room for half a share is no room", M({}), { limits: { maxSector: 100, maxStock: 10.05 }, pick: 1 }, ",,100", { add: /no room/i });
    await start("a part share is rounded up, so the trim really gets there", EX({ tgtHi: "14.95" }), {}, "251,,400", {});
    await start("no shares held", EX({ sh: "0" }), {}, ",,", { trim: /no shares/i, exit: /no shares/i });
  });

  await section("paying for the add", async () => {
    const o = (x) => Object.assign({ limits: { maxSector: 100 }, pick: 1 }, x);
    const page = await open(EX(), o({ cash: 0 }));
    eq("new money is the default", await page.inputValue("#pl-fund"), "new");
    await page.fill("#pl-add", "30");
    eq("new money: 13,000 of 103,000", (await row(page, "w:MSFT")).split(" | ")[2], "12.6%");
    await page.selectOption("#pl-fund", "prorata");
    eq("pro rata: 13,000 of 100,000", (await row(page, "w:MSFT")).split(" | ")[2], "13.0%");
    like("pro rata: says the other sales' tax isn't worked out", (await row(page, "tax")).split(" | ")[2], /not worked out/);
    await page.selectOption("#pl-fund", "margin");
    eq("margin: 13,000 of 100,000 equity", (await row(page, "w:MSFT")).split(" | ")[2], "13.0%");
    await page.click("#pl-all");
    eq("margin: leverage shows for every plan", await row(page, "leverage"), "1.00× | " + (await box(page, "trim") ? "1.00×" : "") + " | 1.03× | 0.90×");
    eq("margin: more leverage is worse", (await marks(page, "leverage")).split(" | ")[2], "worse");
    await done("paying for the add", page);

    const cash = await open(EX(), o({ cash: 1000 }));
    await cash.fill("#pl-add", "30"); await cash.selectOption("#pl-fund", "cash");
    eq("cash: spent", (await row(cash, "cash")).split(" | ")[2], "$0");
    like("cash: the shortfall is named, with its plan", await cash.innerText("#pl-notes"), /Add: MSFT: cash covers \$1,000 of the \$3,000/);
    await cash.context().close();

    const loan = await open(EX(), { margin: { loan: "20000", maint: 30, rate: "8" } });
    eq("loan: weights are of equity, 40,000 of 80,000", (await row(loan, "w:NVDA")).split(" | ").slice(0, 2).join(), "50.0%,15.0%");
    eq("loan: trim repays it first", (await row(loan, "cash")).split(" | ").slice(0, 2).join(), "$0,$8,000");
    await loan.context().close();

    const ira = await open(EX({ acct: "ira" }));
    const opts = await ira.$$eval("#pl-fund option", (x) => x.map((y) => y.value).join());
    eq("IRA: margin is not offered", opts, "new,cash,prorata");
    like("IRA: a sale is not taxed", (await row(ira, "tax")).split(" | ")[3], /not taxed/);
    await ira.context().close();
  });

  await section("two accounts", async () => {
    // $100,000: AAPL 30 taxable at $100 and 30 in an IRA at $150, price $200, so 12% of the portfolio.
    const A = [H("AAPL", 30, { cost: "100", ovr: "200" }), H("AAPL", 30, { cost: "150", ovr: "200", acct: "ira" }), H("JNJ", 880)];
    const page = await open(A, { limits: { maxStock: 10, maxSector: 100 } });
    eq("trim counts both accounts, exit only the picked one", await box(page, "trim") + "," + await box(page, "exit"), "10,30");
    like("exit says what stays", await msg(page, "exit"), /30 more stay in your IRA/);
    eq("shares are the whole stock, at its blended cost", (await row(page, "shares")).split(" | ").filter((x, i) => i !== 2).join(), "60 at $125.00,50 at $130.00,30 at $150.00");
    eq("weight after exit is the IRA's 6%", (await row(page, "w:AAPL")).split(" | ")[3], "6.0%");
    eq("tax is the taxable row's", (await row(page, "tax")).split(" | ")[3], "gain $3,000, long-term");
    await page.selectOption("#pick", "1");
    like("picking the IRA row: not taxed", (await row(page, "tax")).split(" | ")[3], /not taxed/);
    like("... and the taxable shares stay", await msg(page, "exit"), /30 more stay in your taxable account/);
    await done("two accounts", page);
    const over = await open(A, { limits: { maxStock: 2, maxSector: 100 } });
    eq("trim can't sell the other account's shares", await box(over, "trim"), "30");
    like("... and says you'd still be over", await msg(over, "trim"), /still/i);
    await over.context().close();
  });

  await section("funds", async () => {
    // SPY 10% of the portfolio, 10% of it NVDA: NVDA is 40% direct + 1% through SPY.
    const F = (o) => EX(o).map((h) => h.t === "JPM" ? H("SPY", 100) : h), etf = { SPY: { asOf: "2026-09-30", holdings: { NVDA: 10 }, matched: 1, count: 500 } };
    const page = await open(F({ tgtLo: "", tgtHi: "" }), { etf });
    eq("the limit counts the fund's shares: 41% to 20%", await box(page, "trim"), "210");
    eq("the row with funds counted", (await row(page, "through:NVDA")).split(" | ").slice(0, 2).join(), "41.0%,20.0%");
    await done("funds", page);
    const tgt = await open(F(), { etf });
    eq("the target is on direct shares: 40% to 15%", await box(tgt, "trim"), "250");
    await tgt.context().close();
  });

  await section("missing data", async () => {
    const page = await open([H("ZZZ", 400)].concat(REST));
    eq("not in the price data: scenarios are n/a", await row(page, "best"), "n/a | n/a | " + (await box(page, "add") ? "n/a" : "") + " | n/a");
    like("... and the swing is unknown, not a number", (await row(page, "vol")).split(" | ")[0], /ZZZ/);
    await done("missing data", page);
    const cost = await open(EX({ cost: "" }));
    like("no cost: tax asks for it", (await row(cost, "tax")).split(" | ")[3], /add your average cost/i);
    eq("no cost: no made-up gain", (await row(cost, "ok")).split(" | ")[0], "n/a");
    eq("no cost: shares say so", (await row(cost, "shares")).split(" | ")[0], "400, cost unknown");
    await cost.context().close();
    const none = await open([H("ZZZ", 400, { cost: "", ovr: "" })].concat(REST));
    check("no price at all: says so, with no table", /No price/.test(await none.innerText("#plans-panel")) && !(await none.$("#pl-table")), await none.innerText("#plans-panel"));
    await done("no price", none);
    const empty = await open([]).catch(() => null);
    check("no holdings: nothing breaks", !empty || !empty.errs.length, empty && empty.errs.join());
    const tax = async (o) => { const p = await open(EX(o)); const x = (await row(p, "tax")).split(" | ")[3]; await p.context().close(); return x; };
    like("short-term gain", await tax({ acq: daysAgo(30) }), /^gain \$8,000, short-term until \d{4}-\d\d-\d\d$/);
    eq("loss", await tax({ cost: "120" }), "loss $8,000, long-term");
    eq("no date", await tax({ acq: "" }), "gain $8,000, no acquired date");
    const loss = await open(EX({ cost: "120" }));
    like("a loss brings the wash-sale rule", await loss.innerText("#pl-notes"), /wash-sale/i);
    await loss.context().close();
  });

  await section("typing", async () => {
    const page = await open(EX()), saved = () => page.evaluate((k) => localStorage.getItem(k), KEY), before = await saved();
    await page.fill("#pl-trim", "100");
    eq("a typed amount is used", (await row(page, "w:NVDA")).split(" | ")[1], "30.0%");
    check("typing keeps the cursor in the box", await page.evaluate(() => document.activeElement.id === "pl-trim"), "");
    await page.fill("#pl-trim", "999");
    eq("more than you hold is cut", (await row(page, "w:NVDA")).split(" | ")[1], "0.0%");
    like("... with a note", await page.innerText("#pl-notes"), /Trim: NVDA: a sale of 999 shares was cut to the 400/);
    await page.fill("#pl-trim", "");
    eq("an empty box empties the column", await row(page, "w:NVDA"), "40.0% |  |  | 0.0%");
    await page.fill("#pl-add", "50");
    eq("typing into Add works with no room", (await row(page, "w:NVDA")).split(" | ")[2], "42.9%");
    eq("... and it is marked worse", (await marks(page, "w:NVDA")).split(" | ")[2], "worse");
    eq("nothing is saved", await saved(), before);
    await page.fill("#pl-exit", "100");
    eq("a typed exit no longer claims to be every share", await msg(page, "exit"), "Your number.");
    await page.click("#pl-reset");
    eq("reset", [await box(page, "trim"), await box(page, "add"), await box(page, "exit")].join(), "250,,400");
    await page.fill("#pl-trim", "5"); await page.selectOption("#pl-fund", "cash");
    await page.selectOption("#pick", "1"); await page.selectOption("#pick", "0");
    eq("picking another holding starts again", await box(page, "trim") + "," + await page.inputValue("#pl-fund"), "250,new");
    await page.fill("#pl-trim", "100");
    const y = await row(page, "best");
    await slide(page, "#wi-mo", 6);
    check("the What if horizon moves the scenarios", (await row(page, "best")) !== y && /6 months/.test(await page.innerText('#pl-table tr[data-k="best"] th')), await row(page, "best"));
    await slide(page, "#wi-dr", 10);
    check("so does its assumed return: holding now beats selling at OK", (await marks(page, "ok")).split(" | ")[3] === "worse", await marks(page, "ok"));
    eq("moving a slider keeps typed amounts", await box(page, "trim"), "100");
    await done("typing", page);
  });

  await section("same as Test changes", async () => {
    const etf = { SPY: { asOf: "2026-09-30", holdings: { NVDA: 10, MSFT: 5 }, matched: 2, count: 500 } };
    const page = await open(EX().map((h) => h.t === "JPM" ? H("SPY", 100) : h), { etf, cash: 5000, margin: { loan: "10000", maint: 30, rate: "8" }, strategy: { horizon: null, sectorTargets: { Technology: [15, 25] }, etfSplits: {} } });
    await slide(page, "#wi-mo", 9); await slide(page, "#wi-dr", 6);
    await page.fill("#pl-add", "40"); await page.selectOption("#pl-fund", "margin"); await page.click("#pl-all");
    const cells = await page.$$eval("#pl-table tbody tr", (rs) => rs.map((r) => ({ k: r.getAttribute("data-k"), c: [...r.querySelectorAll("td[data-p]")].map((x) => [x.querySelector(".pl-v").textContent.trim(), x.getAttribute("data-mark")]) })));
    await page.click("#t-portfolio");
    await page.fill("#tc-mo", "9"); await page.fill("#tc-dr", "6"); await page.fill(".tc-t", "NVDA"); await page.dispatchEvent(".tc-t", "change");
    for (const [p, side, n] of [["trim", "sell", 250], ["add", "buy", 40], ["exit", "sell", 400]]) {
      const i = PLANS.indexOf(p);
      await page.selectOption(".tc-side", side); await page.selectOption(".tc-fund", "margin");
      await page.fill(".tc-amt", p === "trim" ? await page.inputValue("#pl-trim") : String(n));
      const tc = await page.$$eval("#tc-table tbody tr", (rs) => rs.map((r) => [r.getAttribute("data-k"), r.querySelector(".before").textContent.trim(), r.querySelector(".after").textContent.trim(), r.querySelector(".mark").textContent.trim()]));
      const bad = tc.filter((t) => { const c = cells.find((x) => x.k === t[0]); return !c || c.c[0][0] !== t[1] || c.c[i][0] !== t[2] || c.c[i][1] !== t[3]; });
      check(p + ": all " + tc.length + " Test changes rows are the same", tc.length > 18 && !bad.length, JSON.stringify(bad.slice(0, 3).map((t) => [t, cells.find((x) => x.k === t[0])])));
      const sc = await page.$$eval(".tc-scen tbody tr", (rs) => rs.filter((r) => r.getAttribute("data-k") !== "stress").map((r) => [r.getAttribute("data-k"), r.querySelector(".hold").textContent.trim(), r.querySelector(".after").textContent.trim()]));
      const off = sc.filter((t) => { const c = cells.find((x) => x.k === t[0]); return !c || c.c[0][0] !== t[1] || c.c[i][0] !== t[2]; });
      check(p + ": the scenarios are the same", sc.length === 3 && !off.length, JSON.stringify(off));
    }
    await done("same as Test changes", page);
  });

  await section("phone", async () => {
    const page = await open(EX(), { viewport: { width: 390, height: 844 } });
    await page.click("#pl-all");
    check("the page doesn't scroll sideways", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "");
    const x = await page.$eval("#pl-table", (t) => { const b = t.closest(".table-scroll"), th = t.querySelector('tr[data-k="effN"] th'), a = th.getBoundingClientRect().left; b.scrollLeft = 200; return { moved: b.scrollLeft, d: Math.abs(th.getBoundingClientRect().left - a) }; });
    check("the table scrolls in its box, with the measure names pinned", x.moved > 50 && x.d < 2, JSON.stringify(x));
    await done("phone", page);
  });

  await browser.close(); s.close();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)));
  console.log("\n" + (results.length - bad.length) + " passed, " + bad.length + " failed");
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
