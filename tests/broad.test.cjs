/* Tests: a broad fund is checked through the stocks inside it, not as if it were one stock.
   Run: node tests/broad.test.cjs   (needs Playwright, npm i -D playwright; no network)

   THE CONTRACT (redesign PR 5, terms confirmed by the owner 2026-12-23)
     A holding is a broad fund when its sector is "Broad Index" AND the loaded etf-holdings.json shows its holdings, mostly stocks.
       Without the file, or for any other fund (bonds, small caps, a theme), the per-stock limit applies as before.
     A broad fund skips the per-stock limit, on its own and in a group that moves together. The stocks inside still count toward it,
       and so do the sector, pair and swing limits. No limit number and nothing saved changes.
     Room to add to one ends where a stock inside it reaches the per-stock limit, or a sector its limit.
     Every tab agrees: summary, bars, the purchase box, Decide, Compare plans, Test changes, both what-ifs and Screen.
     A stock you hold that the file cannot recognise is named, and so is one that might be over the limit because of it.
       canMatch in the file lists the tickers the script can recognise. An older file has none, so only what it matched is known. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const KEY = "position-helper-v2";
const LIM = (maxStock) => ({ maxStock, maxSector: 100, maxCorr: 1, volBudget: 100, ddBudget: 100, addPct: 5 });

const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: ok ? "" : detail });
const near = (a, b) => typeof a === "number" && Math.abs(a - b) < 1e-9;
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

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
const H = (t, usd, acct) => ({ t, sh: String(usd / 200), cost: "100", acq: "2025-01-02", acct: acct || "taxable", ovr: "200" });
const FUND = (holdings, o) => Object.assign({ name: "Fund", asOf: daysAgo(83), netAssets: 1e9, holdings, otherPct: 85, nonStockPct: 0, topOther: [["Micron Technology Inc", 1.8]], matched: 2, count: 504 }, o);
const FILE = (o) => Object.assign({ generated: new Date().toISOString(), source: "SEC Form N-PORT", canMatch: ["AAPL", "GOOGL", "JNJ", "MSFT", "NVDA"], skipped: {},
  funds: { SPY: FUND({ NVDA: 8, AAPL: 7 }), SCHA: FUND({}, { otherPct: 99.9, count: 1708 }), ICLN: FUND({}, { otherPct: 97, count: 130 }), AGG: FUND({}, { otherPct: 0, nonStockPct: 101.9, topOther: [], count: 13385 }) } }, o);
const L10 = { maxStock: 10, maxSector: 30, maxCorr: 1, volBudget: 100, ddBudget: 100, addPct: 5 };
const SPLIT = { SPY: { Technology: 30, Financials: 20, "Health Care": 20, Energy: 10, Utilities: 10, Materials: 10 } };

async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}
async function ready(page) {
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.waitForSelector("#balance .bars");
}
async function open(browser, base, holdings, limit, extra) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.setDefaultTimeout(5000);
  await page.goto(base);
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(Object.assign({ holdings, cash: 0, limits: typeof limit === "object" ? limit : LIM(limit), pick: "0", hidden: [] }, extra || {}))]);
  await page.reload();
  await ready(page);
  return page;
}
async function load(page, obj) {
  await page.evaluate(() => { document.getElementById("toast").textContent = ""; });
  await page.setInputFiles("#data-file", { name: "etf-holdings.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(obj)) });
  await page.waitForFunction(() => document.getElementById("toast").textContent !== "");
  return page.textContent("#toast");
}
const ev = (page, holdings, cash, o) => page.evaluate(([h, c, l, x]) => window.PositionHelper.evaluate(Object.assign({ holdings: h, cash: c, limits: l, strategy: {} }, x)), [holdings, cash, Object.assign({}, L10, (o || {}).limits), Object.assign({}, o, { limits: Object.assign({}, L10, (o || {}).limits) })]);
const keys = (e) => e.flags.filter((f) => f.k !== "dd").map((f) => f.k + ":" + (f.t || f.s || (f.ts || []).join("+"))).sort().join();
const eq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), "got " + JSON.stringify(got) + ", want " + JSON.stringify(want));
const like = (name, got, re) => check(name, re.test(got || ""), "got " + JSON.stringify(got) + ", want " + re);
const not = (name, got, re) => check(name, got != null && !re.test(got), "got " + JSON.stringify(got) + ", don't want " + re);
const text = (page, sel) => page.$(sel).then((el) => (el ? el.innerText() : ""));
const tcRow = (page, k) => page.$$eval("#tc-table tr[data-k]", (rs, key) => { const r = rs.find((x) => x.getAttribute("data-k") === key); return r ? [r.querySelector("th").textContent.trim()].concat(["before", "after", "mark"].map((c) => r.querySelector("." + c).textContent.trim())) : null; }, k);
const walk = async (page, labels) => { for (const s of labels) await page.locator("#walk .opt", { hasText: s }).first().click(); return text(page, "#walk .verdict"); };
const ADD = ["Only the price moved", "Yes, I would buy", "Yes, written down"], TRIM = ["A balance limit is breached", "Yes, intact"];
const done = async (name, page) => { check(name + ": no page errors", page.errs.length === 0, page.errs.join("; ")); await page.context().close(); };

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch(), jobs = [], job = (name, fn) => jobs.push(section(name, fn));

  job("the rule", async () => {
    const page = await open(browser, base, [H("SPY", 40000)], L10, { cash: 60000 });
    eq("no file: SPY is over the per-stock and sector limits, as before", keys(await ev(page, [H("SPY", 40000)], 60000)), "sector:Broad Index,stock:SPY");
    await load(page, FILE());
    const e = await ev(page, [H("SPY", 40000)], 60000);
    eq("with the file: only the sector limit", keys(e), "sector:Broad Index");
    like("and it says how to put the money in its real sectors", e.flags.find((f) => f.k === "sector").msg, /over your 30% sector limit\. Type SPY's sector split under Limits and strategy/);
    eq("with a full split: every limit is met", keys(await ev(page, [H("SPY", 40000)], 60000, { strategy: { etfSplits: SPLIT } })), "");
    eq("the stocks inside still count: 8% + 7% of 28% is fine", keys(await ev(page, [H("AAPL", 8000), H("SPY", 28000)], 64000)), "");
    const over = await ev(page, [H("AAPL", 8000), H("SPY", 29000)], 63000);
    eq("7% of 29% is not", keys(over), "through:AAPL"); like("it names both parts", over.flags.find((f) => f.k === "through").msg, /AAPL is 10\.0% .*\(8\.0% direct \+ 2\.0% via SPY\), over your 10%/);
    for (const t of ["SCHA", "ICLN", "AGG", "QTUM"]) like(t + " keeps the limit", keys(await ev(page, [H(t, 20000)], 80000)), new RegExp("stock:" + t));
    eq("two accounts, one fund", keys(await ev(page, [H("SPY", 15000), H("SPY", 14000, "ira")], 71000)), "");
    like("a plain stock keeps it", keys(await ev(page, [H("JNJ", 20000)], 80000)), /stock:JNJ/);
    for (const [n, f] of [["empty", null], ["mostly bonds", FUND({}, { otherPct: 5, nonStockPct: 95 })], ["with no figures", { holdings: {} }]]) { await load(page, FILE({ funds: { SPY: f } })); like("a file whose SPY is " + n + ": the limit applies", keys(await ev(page, [H("SPY", 40000)], 60000)), /stock:SPY/); }
    await done("rule", page);
  });

  job("groups that move together", async () => {
    const page = await open(browser, base, [H("SPY", 25000)], L10, { cash: 75000 }), hs = [H("SPY", 25000), H("AAPL", 4000), H("MSFT", 4000)], o = { limits: { maxCorr: 0.05 } };
    like("no file: SPY and the two make one group over the limit", keys(await ev(page, hs, 67000, o)), /cluster:SPY/);
    await load(page, FILE()); const e = await ev(page, hs, 67000, o);
    not("with the file: no group is over because of SPY", keys(e), /cluster/); check("no group counts SPY", e.clusters.every((c) => c.ts.indexOf("SPY") < 0), JSON.stringify(e.clusters));
    check("the pair limit still applies to it", e.pairs.some((p) => p.a === "SPY" || p.b === "SPY"), JSON.stringify(e.pairs)); await done("groups", page);
  });

  job("the Portfolio tab", async () => {
    const hs = [H("SPY", 28000), H("AAPL", 5000)], page = await open(browser, base, hs, L10, { cash: 67000 });
    const line = (n) => page.$$eval("#balance .bar-row", (l, k) => { const r = l.find((x) => x.querySelector(".bar-label").textContent === k); return [!!r.querySelector(".bar-limit"), r.querySelector(".bar-note").textContent]; }, n);
    eq("no file: a limit line, and over", await line("SPY"), [true, "over"]); like("and it says what the file would do", await text(page, "#broad-note"), /SPY .*holdings file.*stocks inside/);
    const before = await page.evaluate((k) => localStorage.getItem(k), KEY); await load(page, FILE());
    like("summary: within every limit", await text(page, "#sum-h"), /within every limit you set/);
    eq("SPY's bar has no limit line", await line("SPY"), [false, ""]); eq("AAPL's still does", await line("AAPL"), [true, ""]);
    like("and it says why", await text(page, "#broad-note"), /SPY is a broad fund.*stocks inside/);
    not("portfolio what-if: no per-stock warning on SPY", await text(page, "#pw-out"), /SPY would be/); not("nor is it measured against that limit", await text(page, "#pw-out"), /SPY 28\.\d% of 10%|SPY 28\.0% →/);
    eq("nothing saved changed", await page.evaluate((k) => localStorage.getItem(k), KEY), before);
    await page.setViewportSize({ width: 390, height: 800 }); check("a phone: no sideways scroll", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "");
    await done("portfolio", page);
  });

  // AAPL 8% direct + 7% of SPY's 1% = 8.07%. Room: 1.93% / 7% = 27.57% of $100,000, 137 shares at $200.
  const ROOM = [H("SPY", 1000), H("AAPL", 8000)];
  job("the purchase box", async () => {
    const page = await open(browser, base, ROOM, L10, { cash: 91000 }); await load(page, FILE());
    const buy = async (t, amt) => { await page.fill("#buy-t", t); await page.fill("#buy-amt", String(amt)); await page.selectOption("#buy-fund", "cash"); };
    await buy("SPY", 27400); like("137 shares fit", await text(page, "#buy-out"), /This fits your limits/);
    await buy("SPY", 29000); const m = await text(page, "#buy-out"); like("145 don't, and it says how many do", m, /Too much\. Up to 137 shares fit/); like("because of AAPL", m, /AAPL would be 10\.\d% .*via SPY/); not("not because of SPY itself", m, /SPY would be .*per-stock/);
    await done("box", page);
  });

  job("Decide and Compare plans", async () => {
    let page = await open(browser, base, ROOM, L10, { cash: 91000 }); await load(page, FILE()); await page.click("#t-decide");
    const add = await walk(page, ADD); like("room: $27,571, about 137 shares", add, /\$27,571, about 137 shares/); like("it ends at AAPL", add, /10% per-stock limit in AAPL, which is inside it/);
    like("the numbers: no maximum for it", await text(page, "#stats"), /1\.0% \(broad fund, no per-stock limit\)/); not("nor in the what-ifs", await text(page, "#whatif-panel"), /of 10% max/);
    eq("the add starts at a third of the room", await page.inputValue("#pl-add"), "45"); like("no trim is needed", await text(page, "#pl-msg-trim"), /Every stock inside SPY is within your 10% per-stock limit/);
    await page.context().close();
    // AAPL 8% + 7% of 40% = 10.8%. Selling 0.8 / 0.07 = $11,429 of SPY, 58 shares, brings it back.
    page = await open(browser, base, [H("SPY", 40000), H("AAPL", 8000)], Object.assign({}, L10, { maxSector: 100 }), { cash: 52000 }); await load(page, FILE()); await page.click("#t-decide");
    eq("a stock inside is over: the trim that fixes it", await page.inputValue("#pl-trim"), "58"); like("named", await text(page, "#pl-msg-trim"), /AAPL/);
    like("the tree agrees", await walk(page, TRIM), /AAPL is 10\.8%.*about 58 shares/s); await page.locator("#walk button", { hasText: /start over/i }).first().click();
    const no = await walk(page, ADD); like("and there is no room to add", no, /There is no room/); like("because of AAPL", no, /AAPL is 10\.8%/); await page.context().close();
    // AAPL 20% direct: selling every share of SPY would not fix it.
    page = await open(browser, base, [H("SPY", 10000), H("AAPL", 20000)], L10, { cash: 70000 }); await load(page, FILE()); await page.click("#t-decide");
    eq("selling SPY can't fix it: no trim is suggested", await page.inputValue("#pl-trim"), ""); like("the tree says to look at AAPL", await walk(page, TRIM), /Selling SPY can't bring AAPL under/); await done("decide", page);
  });

  job("room under a sector split", async () => {
    // Technology: 25% MSFT + half of SPY's 2%. Room to 30%: 4% / 0.5 = $8,000, 40 shares.
    const page = await open(browser, base, [H("SPY", 2000), H("MSFT", 25000)], Object.assign({}, L10, { maxStock: 40 }), { cash: 73000, strategy: { horizon: null, sectorTargets: {}, etfSplits: { SPY: { Technology: 50, "Health Care": 50 } } } });
    await load(page, FILE()); await page.click("#t-decide"); const m = await walk(page, ADD); like("it ends at Technology", m, /\$8,000, about 40 shares/); like("and says so", m, /30% Technology sector limit/); await done("sector room", page);
  });

  job("Test changes and Screen", async () => {
    let page = await open(browser, base, ROOM, L10, { cash: 91000 }); await load(page, FILE());
    await page.fill(".tc-row .tc-t", "SPY"); await page.dispatchEvent(".tc-row .tc-t", "change"); await page.selectOption(".tc-row .tc-fund", "cash"); await page.selectOption(".tc-row .tc-unit", "dollars"); await page.fill(".tc-row .tc-px", "200"); await page.fill(".tc-row .tc-amt", "20000"); await page.waitForSelector("#tc-table tr[data-k]");
    eq("SPY 1% to 21%: no limit is broken", (await tcRow(page, "limits")).slice(1, 3).map((x) => /SPY/.test(x)), [false, false]);
    const w = await tcRow(page, "w:SPY"); like("its weight has no limit", w[0], /broad fund/); eq("and is shown, not judged", w.slice(1), ["1.0%", "21.0%", "shown"]);
    const l = await tcRow(page, "largest"); like("the largest position leaves it aside", l[0], /broad funds aside/); eq("AAPL, the same", l.slice(1), ["AAPL 8.0%", "AAPL 8.0%", "same"]); await done("changes", page);
    page = await open(browser, base, [H("JNJ", 2000)], Object.assign({}, L10, { maxStock: 3 }), { cash: 98000 }); await page.click("#t-screen"); await page.waitForSelector("#cands tbody tr");
    const note = (t) => page.$$eval("#cands tbody tr", (rs, k) => { const r = rs.find((x) => x.querySelector("strong") && x.querySelector("strong").textContent === k); return r ? r.textContent : ""; }, t);
    like("Screen, no file: a 5% test is over a 3% limit", await note("SPY"), /test size over per-stock limit/); await load(page, FILE());
    not("with the file: not for SPY", await note("SPY"), /test size over/); like("still for AAPL", await note("AAPL"), /test size over per-stock limit/); await done("screen", page);
  });

  job("stocks the file can't recognise", async () => {
    // XOM is 9.5%, and the largest stock the file couldn't name is 1.8% of SPY: at most 9.5 + 0.7 = 10.2%.
    const hs = [H("XOM", 9500), H("JNJ", 9500), H("SPY", 29000)], page = await open(browser, base, hs, L10, { cash: 52000 });
    check("no file: nothing to say", !(await page.$("#through-blind")), ""); await load(page, FILE());
    const b = await text(page, "#through-blind"); like("XOM is named, with the fund", b, /XOM may also be inside SPY, and this file can't tell/); like("and what to do", b, /etf_isins\.csv/); not("JNJ is known not to be in it", b, /JNJ/);
    const s = await text(page, "#summary"); like("the summary says it might be over", s, /XOM could be over your 10% per-stock limit/); like("but doesn't count it as broken", s, /within every limit you set/);
    await page.fill("#buy-t", "XOM"); await page.fill("#buy-amt", "210"); await page.fill("#buy-amt", "260"); like("the purchase box too", await text(page, "#buy-out"), /XOM may also be inside SPY/);
    await page.click("#t-decide"); like("and Decide", await walk(page, ADD), /XOM may also be inside SPY.*less room/s);
    await page.evaluate(([k, v]) => { const x = JSON.parse(localStorage.getItem(k)); x.holdings = v; localStorage.setItem(k, JSON.stringify(x)); }, [KEY, [H("XOM", 5000), H("SPY", 29000)]]); await page.click("#t-portfolio"); await page.reload(); await ready(page);
    not("at 5% it can't be over, so the summary is quiet", await text(page, "#summary"), /XOM/); like("the note stays", await text(page, "#through-blind"), /XOM/);
    const old = FILE(); delete old.canMatch; await load(page, old); like("an older file: only what it matched is known", await text(page, "#through-blind"), /XOM/);
    await load(page, FILE({ canMatch: "<img src=x onerror=window.pwned=1>" })); check("junk in the list: no crash, no HTML", page.errs.length === 0 && !(await page.evaluate(() => window.pwned)), page.errs.join("; "));
    await load(page, FILE({ funds: { AGG: FUND({}, { otherPct: 0, nonStockPct: 101.9, topOther: [] }) } })); check("a bond fund can't hide a stock", !(await page.$("#through-blind")), ""); await done("unrecognised", page);
  });

  await Promise.all(jobs);
  await browser.close(); server.close();
  const failed = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.detail ? "\n        " + String(r.detail).slice(0, 400) : "")));
  console.log("\n" + (results.length - failed.length) + " passed, " + failed.length + " failed");
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
