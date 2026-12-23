/* Tests: one stock held in two accounts counts as one stock.
   Run: node tests/twoaccounts.test.cjs   (needs Playwright, npm i -D playwright)

   THE CONTRACT (decided 2026-12-22)
     Splitting a holding across rows (taxable and IRA, or two lots) must not change any portfolio-level answer: the
     per-stock limit, correlated pairs, clusters, effective N, volatility, sectors, targets, or what any panel says.
     evaluate().stocks = [{ t, w, value, sh, rows, ... }], one per ticker, in order of first appearance; rows with no
     ticker stay separate. evaluate().rows keeps each row's own weight, cost and account.
     A Target % means the whole stock (owner's choice): each row's target is checked against the stock's total. Blank
     ones are ignored, the same message shows once, and rows with different targets are each checked.
     A limit message names the accounts when there is more than one. Margin math still leaves IRA rows out. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const KEY = "position-helper-v2";
const LIM = (o) => Object.assign({ maxStock: 10, maxSector: 100, maxCorr: 0.8, volBudget: 100, ddBudget: 100, addPct: 5 }, o || {});

const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: ok ? "" : detail });
const near = (a, b) => typeof a === "number" && Math.abs(a - b) < 1e-9;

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
const H = (t, usd, acct, tgt) => ({ t, sh: String(usd / 200), cost: "100", acq: "2025-01-02", acct: acct || "taxable", ovr: "200", tgtLo: tgt ? String(tgt[0]) : "", tgtHi: tgt ? String(tgt[1]) : "" });
// The probe from the plan: AAPL 12% with a 10-15% target, JNJ 88%.
const T = [10, 15];
const ONE = [H("AAPL", 12000, "taxable", T), H("JNJ", 88000)];
const SPLIT = [H("AAPL", 6000, "taxable", T), H("AAPL", 6000, "ira", T), H("JNJ", 88000)];
// A fuller portfolio, whole and split two ways.
const BIG1 = [H("AAPL", 12000, "taxable", [5, 8]), H("NVDA", 8000), H("SPY", 50000), H("JNJ", 30000)];
const BIG2 = (acct) => [H("AAPL", 5000, "taxable", [5, 8]), H("NVDA", 8000), H("SPY", 20000), H("AAPL", 4000, acct), H("JNJ", 30000), H("SPY", 30000, acct), H("AAPL", 3000, acct, [5, 8])];
const ETF = { generated: "2026-12-22", funds: { SPY: { asOf: "2026-09-30", holdings: { AAPL: 7, NVDA: 8 }, matched: 2, count: 504 } }, skipped: {} };

async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}
async function open(browser, base, holdings, limits, extra) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.setDefaultTimeout(5000);
  await page.goto(base);
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(Object.assign({ holdings, cash: 0, limits, pick: "0", hidden: [] }, extra || {}))]);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.waitForSelector("#balance .bars");
  return page;
}
const ev = (page, holdings, limits, extra) => page.evaluate(([h, l, x]) => window.PositionHelper.evaluate(Object.assign({ holdings: h, cash: 0, limits: l, strategy: {} }, x)), [holdings, limits, extra || {}]);
// The account breakdown is the one wording difference allowed between a split and a whole holding.
const ACCTS = / \([\d.]+% (?:taxable|IRA)(?: \+ [\d.]+% (?:taxable|IRA))+\)/g;
const strip = (s) => String(s).replace(ACCTS, "").replace(/\s+/g, " ").trim();
const text = (page, sel) => page.$(sel).then((el) => (el ? el.innerText() : "(missing " + sel + ")"));
const num = (x) => (typeof x === "number" ? +x.toFixed(9) : x);
const answers = (e) => JSON.stringify({ stocks: e.stocks && e.stocks.map((s) => [s.t, s.w, s.value]), sectors: e.sectors, pv: e.pv, effN: e.effN, pairs: e.pairs, clusters: e.clusters, sectorDrift: e.sectorDrift, through: e.through, flags: e.flags.map((f) => [f.k, f.lvl, f.t, f.t2, f.ts, f.s, strip(f.msg)]) }, (k, v) => num(v));
const firstDiff = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return "..." + a.slice(Math.max(0, i - 60), i + 120) + "\n        vs ..." + b.slice(Math.max(0, i - 60), i + 120); };
const same = (name, a, b) => check(name, a === b, firstDiff(a, b));
const byK = (e, k) => e.flags.filter((f) => f.k === k);

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();

  await section("evaluate", async () => {
    const page = await open(browser, base, SPLIT, LIM());
    const e = await ev(page, SPLIT, LIM()), one = await ev(page, ONE, LIM());
    const f = byK(e, "stock").filter((x) => x.t === "AAPL");
    check("limit: one red flag at 12%, naming the accounts", f.length === 1 && f[0].lvl === "bad" && f[0].msg === "AAPL is 12.0% of the portfolio (6.0% taxable + 6.0% IRA), over your 10% per-stock limit.", JSON.stringify(f));
    check("correlation: a stock is not paired with itself", e.pairs.length === 0 && byK(e, "corr").length === 0, JSON.stringify(e.pairs));
    check("clusters: a stock is not a group", e.clusters.length === 0 && byK(e, "cluster").length === 0, JSON.stringify(e.clusters));
    check("effective N: 1 / (0.12^2 + 0.88^2)", near(e.effN, 1 / (0.12 * 0.12 + 0.88 * 0.88)) && near(e.effN, one.effN), e.effN);
    check("target: 12% is inside 10-15%, no flag", byK(e, "drift").length === 0 && e.rows[0].drift === "in" && e.rows[1].drift === "in", JSON.stringify(byK(e, "drift")));
    check("rows keep their own weight, cost and account", e.rows.length === 3 && near(e.rows[0].w, 0.06) && near(e.rows[1].w, 0.06) && e.rows[1].acct === "ira" && e.rows[1].cost === 100, "");
    check("stocks: AAPL once, 12%, two rows", e.stocks && e.stocks.length === 2 && e.stocks[0].t === "AAPL" && near(e.stocks[0].w, 0.12) && e.stocks[0].rows.length === 2, "");
    check("one row: the message is as before", byK(one, "stock")[0].msg === "AAPL is 12.0% of the portfolio, over your 10% per-stock limit.", byK(one, "stock")[0].msg);

    const low = LIM({ maxCorr: 0, ddBudget: 1, volBudget: 1 });   // trips every kind of flag
    const whole = await ev(page, BIG1, low);
    check("the comparison below has pairs, clusters and drift in it", whole.pairs.length > 0 && whole.clusters.length > 0 && byK(whole, "drift").length === 1 && byK(whole, "dd").length > 1 && byK(whole, "filing").length > 0, "");
    same("split over accounts, 3 rows: every answer is the same", answers(await ev(page, BIG2("ira"), low)), answers(whole));
    const loan = { margin: { loan: "20000", maint: 30, rate: "8" } };
    same("split into taxable lots, with a loan: every answer is the same", answers(await ev(page, BIG2("taxable"), low, loan)), answers(await ev(page, BIG1, low, loan)));
    const mg = await ev(page, SPLIT, LIM(), loan);
    check("margin math still leaves the IRA row out", near(mg.margin.mvT, 94000), mg.margin.mvT);
    check("two taxable lots: no account breakdown", byK(await ev(page, [H("AAPL", 6000), H("AAPL", 6000), H("JNJ", 88000)], LIM()), "stock")[0].msg === "AAPL is 12.0% of the portfolio, over your 10% per-stock limit.", "");
    check("4% + 6% is exactly 10%: not over", byK(await ev(page, [H("AAPL", 4000), H("AAPL", 6000, "ira"), H("JNJ", 90000)], LIM()), "stock").every((x) => x.t !== "AAPL"), "");

    const d = (a, b) => ev(page, [H("AAPL", 6000, "taxable", a), H("AAPL", 6000, "ira", b), H("JNJ", 88000)], LIM()).then((x) => byK(x, "drift").map((y) => y.msg));
    const same2 = await d([1, 5], [1, 5]), blank = await d(null, [1, 5]), differ = await d([1, 5], [20, 30]);
    check("target over: said once, on the total", same2.length === 1 && same2[0] === "AAPL is 12.0% of the portfolio, over your 1–5% target.", JSON.stringify(same2));
    check("one blank target: the other still counts", blank.length === 1 && blank[0] === same2[0], JSON.stringify(blank));
    check("different targets: each is checked", differ.length === 2 && /over your 1–5%/.test(differ[0]) && /12\.0%.*under your 20–30%/.test(differ[1]), JSON.stringify(differ));
    const b = await ev(page, [H("", 0), H("", 0), H("JNJ", 100000)], LIM());
    check("two rows with no ticker yet: no pair, no group", b.pairs.length === 0 && b.clusters.length === 0 && b.flags.every((x) => !/^ | and  move/.test(x.msg)), JSON.stringify(b.pairs));
    check("evaluate: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  // The same portfolio, whole and split, on every panel.
  await section("panels", async () => {
    const lim = LIM({ maxCorr: 0.2, ddBudget: 20, volBudget: 10 });
    const got = [];
    for (const holdings of [BIG1, BIG2("ira")]) {
      const page = await open(browser, base, holdings, lim), g = {};
      await page.setInputFiles("#data-file", { name: "etf.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(ETF)) });
      await page.waitForSelector("#through-table");
      g.balance = strip(await text(page, "#balance")); g.pwhatif = strip(await text(page, "#pw-out")); g.pstats = strip(await text(page, "#pstats"));
      g.bars = await page.$$eval("#balance .bars:first-of-type .bar-label", (x) => x.map((y) => y.textContent));
      await page.fill(".tc-row .tc-t", "AAPL"); await page.dispatchEvent(".tc-row .tc-t", "change");
      await page.selectOption(".tc-row .tc-unit", "dollars"); await page.fill(".tc-row .tc-amt", "4000");
      if (await page.$(".tc-acct")) await page.selectOption(".tc-acct", { index: 1 });   // held in several rows: the owner picks one
      await page.waitForSelector("#tc-table tr[data-k]");
      g.changes = strip(await text(page, "#tc-table"));
      check("panels: no page errors", page.errs.length === 0, page.errs.join("; "));
      got.push(g); await page.context().close();
    }
    const [w, s] = got;
    check("balance: one bar per stock", s.bars.filter((x) => x === "AAPL").length === 1 && s.bars.filter((x) => x === "SPY").length === 1, s.bars.join());
    same("balance: reads the same", s.balance, w.balance);
    same("portfolio what if: reads the same", s.pwhatif, w.pwhatif);
    same("descriptive stats: read the same", s.pstats, w.pstats);
    same("test changes, buying $4,000 of AAPL: reads the same", s.changes, w.changes);
    check("test changes: AAPL 12.0% to 15.4%", /AAPL weight \(limit 10%\) 12\.0% 15\.4% worse/.test(s.changes), s.changes.slice(0, 600));
  });

  await section("decide", async () => {
    const walk = async (page, labels) => { for (const s of labels) await page.locator("#walk .opt", { hasText: s }).first().click(); return text(page, "#walk .verdict"); };
    const swing = (s) => (/typical swing in a year\s+(.*)/i.exec(s) || [])[1];
    // Limit 15%: room is 15 - 12 = 3%, $3,000 or 15 shares.
    let page = await open(browser, base, SPLIT, LIM({ maxStock: 15 }));
    await page.click("#t-decide");
    check("weight: 12.0% in all, naming the accounts", /12\.0% of 15% max \(6\.0% taxable \+ 6\.0% IRA\)/.test(await text(page, "#stats")), await text(page, "#stats"));
    check("picker: tells the two rows apart", (await page.$$eval("#pick option", (o) => o.map((x) => x.textContent))).slice(0, 2).join("|") === "AAPL (taxable) · 6.0%|AAPL (IRA) · 6.0%", "");
    const room = await walk(page, ["Only the price moved", "Yes, I would buy", "Yes, written down"]);
    check("room: $3,000, about 15 shares", /Room under your limits: \$3,000, about 15 shares/.test(room), room);
    await page.fill("#wi-add", "20");
    const add = await text(page, "#wi-addout");
    check("add 20: AAPL would be 15.4%, over 15%", /AAPL would be 15\.4% of the portfolio, over your 15% per-stock limit/.test(add) && /12\.0% → 15\.4% of 15% max/.test(add), add);
    await page.fill(".lad-px", "200"); await page.fill(".lad-sh", "20"); await page.waitForSelector("#wi-lad-table");
    check("ladder of 20: the same warning", ((await text(page, "#whatif-panel")).match(/AAPL would be 15\.4% of the portfolio/g) || []).length === 2, "");
    const whole = await open(browser, base, ONE, LIM({ maxStock: 15 }));
    await whole.click("#t-decide"); await whole.fill("#wi-add", "20");
    const add1 = await text(whole, "#wi-addout");
    check("add 20: the portfolio's swing is the same as for one row", swing(add) && swing(add) === swing(add1), swing(add) + " vs " + swing(add1));
    check("decide: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close(); await whole.context().close();

    page = await open(browser, base, SPLIT, LIM(), { pick: "1" });
    await page.click("#t-decide");
    const trim = await walk(page, ["A balance limit is breached", "Yes, intact"]);
    check("trim, from the IRA row: 12.0% in all, sell about 10 shares ($2,000)", /Per-stock: 12\.0%/.test(trim) && /about 10 shares \(\$2,000\)/.test(trim), trim);
    await page.context().close();
  });

  await browser.close(); server.close();
  const failed = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.detail ? "\n        " + String(r.detail).slice(0, 460) : "")));
  console.log("\n" + (results.length - failed.length) + " passed, " + failed.length + " failed");
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
