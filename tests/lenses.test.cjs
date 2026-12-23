/* Tests for step 7: investor lenses.
   Run: node tests/lenses.test.cjs   (needs Playwright, npm i -D playwright)

   THE CONTRACT
     docs/lenses.js sets window.LENSES, the table the owner edits: names, numbers, reasons and on/off. No logic.
     window.PositionHelper.checkLens(lens, e), with e from evaluate(), returns
       { id, name, pass, miss, unknown, rules: [{ check, label, status: "pass" | "miss" | "unknown", detail }],
         checked, funds }.
     Funds (owner's decision, 2026-12-22). The eight rules that read company filings leave funds out. funds lists the
       tickers left out; checked is the share of what you hold that is in companies with filings, and is always shown,
       so a pass on a small part can't look like a pass on the whole. There is no minimum. A fund is a ticker in
       etf-holdings.json, or with a typed sector split, or with the whole word ETF in its name, or in the Bonds, Broad
       Index or Commodities sector. A company with no filings is never left out: it stays unknown.
     Rules switched off are left out. Labels are written from the numbers, so they always match them.
     A rule about companies or holdings: any miss makes it a miss and names the tickers; otherwise any holding with no
       data makes it unknown; it passes only when every holding was checked and met it. Missing data never passes.
     A rule with a missing number, or a check the app doesn't know, is unknown and says so. Nothing crashes.
     Portfolio tab: #lenses has one details[data-lens] per lens that is on. Test changes: one lens:<id> row each.
     Lenses compare only: they add no flags and change no limits or targets.
   The engine checks use their own rules, so editing docs/lenses.js never breaks them. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const KEY = "position-helper-v2";
const LIM = { maxStock: 10, maxSector: 30, maxCorr: 0.8, volBudget: 20, ddBudget: 35, addPct: 5 };

const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: ok ? "" : detail });

let lensFile = null;   // a stand-in for docs/lenses.js, when a check needs one
function serve() {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      const u = decodeURIComponent(req.url.split("?")[0]);
      if (u === "/lenses.js" && lensFile != null) { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(lensFile); }
      let p = path.normalize(path.join(DOCS, u));
      if (!p.startsWith(DOCS)) { res.writeHead(403); return res.end(); }
      if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, "index.html");
      if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "content-type": MIME[path.extname(p)] || "application/octet-stream" });
      res.end(fs.readFileSync(p));
    }).listen(0, () => resolve(s));
  });
}
const DRIFT = fs.readFileSync(path.join(__dirname, "magnificent7-drift.csv"), "utf8").trim().split(/\r?\n/).slice(1).map((l) => { const c = l.split(","); return { t: c[0], sh: c[1], cost: c[2], acq: c[3], acct: c[4], ovr: c[5] }; });
const yearsAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - Math.round(n * 365.25)); return d.toISOString().slice(0, 10); };
const H = (t, usd, o) => Object.assign({ t, sh: String(usd / 100), cost: "80", acq: "2020-01-02", acct: "taxable", ovr: "100" }, o || {});

// Made-up companies, 12 quarters each, so every answer can be worked out by hand.
const Q = (o) => Array.from({ length: 12 }, (_, i) => {
  const x = Object.assign({ gm: 0.5, op: 0.3, fcf: 100, dil: -0.01, cover: 10, debt: 1000, cash: 200, shares: 100 }, o, (o.at || {})[i]);
  return { end: "2026-" + i, fcfAfterSbc: x.fcf, dilutedShares: x.shares, debt: x.debt, cash: x.cash, m: { gm: x.gm, opMargin: x.op, dilutionYoY: x.dil, interestCover: x.cover, fcfMarginAfterSbc: 0.1 } };
});
const co = (o) => ({ name: "Test", latest: {}, flags: [], notes: [], quarters: Q(o || {}) });
const FIL = { generated: "2026-12-22", source: "test", companies: {
  AAPL: co(), MSFT: co({ at: { 3: { gm: 0.4, op: 0.2 }, 5: { fcf: -10 }, 6: { fcf: -10 } }, dil: 0.02, cover: 3, debt: 3000 }), NVDA: co({ fcf: -5, cash: 1500 }), JNJ: co({ gm: null, op: null, fcf: null, cover: null, dil: null, debt: null, cash: null }) }, skipped: {} };

async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}
async function open(browser, base, holdings, extra, noFil) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.setDefaultTimeout(4000);
  await page.goto(base);
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(Object.assign({ holdings, cash: 0, limits: LIM, pick: "0", hidden: [] }, extra || {}))]);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.waitForSelector("#balance .bars");
  if (!noFil) { await page.setInputFiles("#data-file", { name: "filings.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(FIL)) }); await page.waitForFunction(() => /Loaded filings/.test(document.body.textContent)); }
  return page;
}

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();

  await section("engine", async () => {
    const page = await open(browser, base, DRIFT);
    const run = (rules, holdings, x) => page.evaluate(([r, h, l, o]) => {
      const P = window.PositionHelper, e = P.evaluate(Object.assign({ holdings: h, cash: 0, limits: l, strategy: {} }, o));
      return P.checkLens({ id: "t", name: "Test", rules: r }, e);
    }, [rules, holdings, LIM, x || {}]);
    const one = async (rule, holdings, x) => (await run([rule], holdings, x)).rules[0];
    const is = (name, r, status, detail) => check(name, r && r.status === status && (!detail || detail.test(r.detail)), JSON.stringify(r));

    const B = [{ check: "holdings", min: 5, max: 15 }, { check: "topShare", n: 5, min: 60 }, { check: "noMargin" }];
    let L = await run(B, DRIFT);
    check("Buffett-style on the drift fixture: 7 holdings, top 5 at 80%, no loan: 3 pass", L.pass === 3 && L.miss === 0 && L.unknown === 0 && /^7 /.test(L.rules[0].detail) && /80\.0%/.test(L.rules[1].detail), JSON.stringify(L));
    L = await run(B, DRIFT, { margin: { loan: "20000", maint: 30, rate: "8" } });
    check("a margin loan is a miss", L.miss === 1 && L.rules[2].status === "miss" && /\$20,000/.test(L.rules[2].detail), JSON.stringify(L));
    check("labels are written from the numbers", L.rules[0].label === "5 to 15 holdings" && (await one({ check: "holdings", min: 8, max: 12 }, DRIFT)).label === "8 to 12 holdings", L.rules[0].label);
    is("7 holdings against 8 to 12: a miss", await one({ check: "holdings", min: 8, max: 12 }, DRIFT), "miss");
    is("one stock in two accounts is one holding", await one({ check: "holdings", min: 1, max: 1 }, [H("AAPL", 500), H("AAPL", 500, { acct: "ira" })]), "pass", /^1 /);
    is("weight range: NVDA at 40% is named, the 10% ones are not", await one({ check: "weightRange", min: 5, max: 20 }, DRIFT), "miss", /^NVDA 40\.0%$/);
    is("cash: $2,000 of $10,000 meets 10%", await one({ check: "cash", min: 10 }, [H("AAPL", 8000)], { cash: 2000 }), "pass", /20\.0%/);
    is("cash: none is a miss", await one({ check: "cash", min: 10 }, [H("AAPL", 8000)]), "miss");
    is("held 3 years: a 1-year holding is named", await one({ check: "heldYears", min: 3 }, [H("AAPL", 500), H("MSFT", 500, { acq: yearsAgo(1) })]), "miss", /^MSFT 1\.0 years$/);
    is("a fund still counts in rules that need no filings", await one({ check: "weightRange", min: 5, max: 20 }, [H("AAPL", 1500), H("SPY", 8500)]), "miss", /^SPY 85\.0%$/);
    is("held: no date is unknown", await one({ check: "heldYears", min: 3 }, [H("AAPL", 500), H("MSFT", 500, { acq: "" })]), "unknown", /MSFT/);

    const A = [H("AAPL", 1000)], M = [H("AAPL", 1000), H("MSFT", 1000)], N = [H("NVDA", 1000)], J = [H("AAPL", 1000), H("JNJ", 1000)], F = [H("AAPL", 2500), H("MSFT", 1500), H("SPY", 6000)];
    // MSFT gross margin: eleven quarters at 50% and one at 40% average 49.17%, so the low is 9.2 points under.
    is("gross margin: steady passes", await one({ check: "grossMargin", max: 5 }, A), "pass");
    is("gross margin: 9.2 points under its average", await one({ check: "grossMargin", max: 5 }, M), "miss", /^MSFT 9\.2 points$/);
    is("gross margin: the same fall is fine at 10 points", await one({ check: "grossMargin", max: 10 }, M), "pass");
    is("operating margin: works the same way", await one({ check: "opMargin", max: 5 }, M), "miss", /^MSFT 9\.2 points$/);
    is("free cash flow: positive passes", await one({ check: "fcf" }, A), "pass");
    is("free cash flow: negative is a miss", await one({ check: "fcf" }, N), "miss", /^NVDA/);
    is("steady cash flow: 10 of 12 meets 10", await one({ check: "fcfSteady", min: 10, of: 12 }, M), "pass");
    is("steady cash flow: 10 of 12 misses 11", await one({ check: "fcfSteady", min: 11, of: 12 }, M), "miss", /^MSFT 10 of 12$/);
    is("share count: up 2.0% against 1%", await one({ check: "shares", max: 1 }, M), "miss", /^MSFT \+2\.0%$/);
    is("interest cover: 3.0x against 5x", await one({ check: "interestCover", min: 5 }, M), "miss", /^MSFT 3\.0×$/);
    // Debt less cash over 12-month free cash flow: AAPL 800 / 400 = 2 years; MSFT 2800 / 400 = 7.
    is("debt: 2 years passes 4, 7 years doesn't", await one({ check: "debtYears", max: 4 }, M), "miss", /^MSFT 7\.0 years$/);
    is("debt: more cash than debt passes, even with no cash flow", await one({ check: "debtYears", max: 4 }, N), "pass");
    // Price 100 x 100 shares / 400 = 25.
    is("price to free cash flow: 25 against 30", await one({ check: "priceFcf", max: 30 }, A), "pass");
    is("price to free cash flow: 25 against 15", await one({ check: "priceFcf", max: 15 }, A), "miss", /^AAPL 25\.0×$/);
    is("price to free cash flow: negative cash flow is a miss", await one({ check: "priceFcf", max: 15 }, N), "miss", /NVDA/);
    is("below the 1-year high: AAPL is 5.6% under", await one({ check: "belowHigh", min: 25 }, A), "miss", /^AAPL 5\.6%$/);
    is("below the 1-year high: meets 5%", await one({ check: "belowHigh", min: 5 }, A), "pass");
    is("turnover: always unknown", await one({ check: "turnover" }, A), "unknown", /past trades/);

    for (const r of [{ check: "grossMargin", max: 5 }, { check: "opMargin", max: 5 }, { check: "fcf" }, { check: "fcfSteady", min: 1, of: 12 }, { check: "shares", max: 1 }, { check: "interestCover", min: 5 }, { check: "debtYears", max: 4 }, { check: "priceFcf", max: 90 }]) {
      is(r.check + ": a company with gaps in its filings is unknown, never a pass", await one(r, J), "unknown", /JNJ/);
      is(r.check + ": a fund is left out, and the share checked is shown", await one(r, [H("AAPL", 2500), H("SPY", 7500)]), "pass", /^1 company, 25\.0% of what you hold$/);
      is(r.check + ": only funds held is unknown, not a pass", await one(r, [H("SPY", 1000), H("GLD", 1000)]), "unknown", /^Only funds held\.$/);
    }
    is("a miss is still a miss when another holding has no data", await one({ check: "shares", max: 1 }, M.concat(J[1])), "miss", /MSFT \+2\.0%.*JNJ/);

    L = await run([{ check: "fcf" }, { check: "shares", max: 1 }], F);
    check("AAPL 25%, MSFT 15%, SPY 60%: 40.0% checked, SPY left out", Math.abs(L.checked - 0.4) < 1e-9 && L.funds.join() === "SPY", JSON.stringify(L));
    check("... a pass says what it covers", L.rules[0].status === "pass" && L.rules[0].detail === "all 2 companies, 40.0% of what you hold", JSON.stringify(L.rules[0]));
    check("... a miss names only the company", L.rules[1].status === "miss" && L.rules[1].detail === "MSFT +2.0%", JSON.stringify(L.rules[1]));
    L = await run([{ check: "fcf" }], [H("AAPL", 2500), H("JNJ", 1500), H("SPY", 6000)]);
    check("a company with no data beside a fund: still unknown, naming only the company", L.rules[0].status === "unknown" && L.rules[0].detail === "No data for JNJ" && L.funds.join() === "SPY", JSON.stringify(L));
    L = await run([{ check: "fcf" }], [H("AAPL", 2500), H("XOM", 2500), H("SPY", 5000)]);
    check("checked counts only companies with filings: XOM has none", Math.abs(L.checked - 0.25) < 1e-9 && L.rules[0].status === "unknown", JSON.stringify(L));
    L = await run([{ check: "fcf" }], [H("AAPL", 5000), H("SPY", 2500), H("SPY", 2500, { acct: "ira" })]);
    check("a fund in two accounts is named once", L.funds.join() === "SPY" && Math.abs(L.checked - 0.5) < 1e-9, JSON.stringify(L));
    L = await run([{ check: "fcf" }], M);
    check("no funds: everything checked, none left out", L.checked === 1 && L.funds.length === 0 && L.rules[0].detail === "all 2 companies, 100.0% of what you hold", JSON.stringify(L));

    const funds = async (h, x) => (await run([{ check: "fcf" }], h, x)).funds.join();
    check("fund by its name (SPY), or its sector (AGG, TLT, GLD)", (await funds(["SPY", "AGG", "TLT", "GLD"].map((t) => H(t, 1000)))) === "SPY,AGG,TLT,GLD", "");
    check("Netflix is not a fund, though its name contains etf", (await funds([H("NFLX", 1000)])) === "", "");
    check("a ticker the app doesn't know is not a fund", (await funds([H("ZZZ", 1000)])) === "", "");
    check("fund by a typed sector split", (await funds([H("ZZZ", 1000)], { strategy: { etfSplits: { ZZZ: { Technology: 50 } } } })) === "ZZZ", "");
    await page.setInputFiles("#data-file", { name: "etf.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ generated: "2026-12-22", funds: { ZZZ: { asOf: "2026-09-30", holdings: { AAPL: 7 }, matched: 1, count: 9 } }, skipped: {} })) });
    await page.waitForFunction(() => /ZZZ/.test(document.getElementById("etf-badge").textContent));
    check("fund by etf-holdings.json", (await funds([H("ZZZ", 1000)])) === "ZZZ", "");
    is("no holdings: unknown", await one({ check: "fcf" }, []), "unknown");
    is("a missing number is unknown and says so", await one({ check: "priceFcf" }, A), "unknown", /lenses\.js/);
    is("a check the app doesn't know is unknown", await one({ check: "nonsense", max: 1 }, A), "unknown", /lenses\.js/);
    L = await run([{ check: "noMargin" }, { check: "holdings", min: 5, max: 15, on: false }], A);
    check("a rule switched off is left out", L.rules.length === 1 && L.pass === 1 && L.miss === 0, JSON.stringify(L));
    check("engine: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  await section("the shipped table", async () => {
    const page = await open(browser, base, DRIFT);
    const T = await page.evaluate(([h, l]) => {
      const P = window.PositionHelper, e = P.evaluate({ holdings: h, cash: 0, limits: l, strategy: {} });
      return (window.LENSES || []).map((x) => ({ x, r: P.checkLens(x, e) }));
    }, [DRIFT, LIM]);
    check("three lenses, each with an id, name, reason and what it can't see", T.length >= 1 && T.every(({ x }) => /^[a-z]+$/.test(x.id) && x.name && x.about && x.cannotSee && x.rules.length > 0), JSON.stringify(T.map(({ x }) => x.id)));
    check("ids are all different", new Set(T.map(({ x }) => x.id)).size === T.length, "");
    const bad = []; T.forEach(({ x, r }) => r.rules.forEach((y) => { if (/lenses\.js/.test(y.detail)) bad.push(x.id + ": " + y.check); }));
    check("every rule is one the app knows, with its numbers", T.length > 0 && bad.length === 0, bad.join(", "));
    check("every rule has a reason", T.length > 0 && T.every(({ x }) => x.rules.every((y) => typeof y.why === "string" && y.why.length > 10)), "");
    await page.context().close();
  });

  const MINE = 'window.LENSES = [' +
    '{ id: "one", name: "Style one", about: "About one.", cannotSee: "Blind spot one.", rules: [{ check: "holdings", min: 2, max: 9, why: "Reason A." }, { check: "weightRange", min: 0, max: 45, why: "Reason B." }, { check: "fcf", why: "Reason C." }] },' +
    '{ id: "two", name: "Style <two>", about: "About two.", cannotSee: "Blind spot two.", rules: [{ check: "noMargin", why: "Reason D." }] },' +
    '{ id: "three", name: "Style three", on: false, about: "x", cannotSee: "x", rules: [{ check: "noMargin", why: "x" }] }];';

  await section("panel", async () => {
    lensFile = MINE;
    const page = await open(browser, base, [H("AAPL", 4000), H("MSFT", 6000)]);
    const sum = (id) => page.innerText('#lenses details[data-lens="' + id + '"] summary');
    check("panel: one entry per lens that is on", (await page.locator("#lenses details[data-lens]").count()) === 2, "");
    check("panel: the count", /Style one.*2 pass, 1 miss, 0 unknown/s.test(await sum("one")), await sum("one"));
    check("panel: names are shown as text, not markup", /Style <two>/.test(await sum("two")), await sum("two"));
    await page.click('#lenses details[data-lens="one"] summary');
    const tr = await page.$$eval('#lenses details[data-lens="one"] tbody tr', (x) => x.map((y) => y.innerText.replace(/\s+/g, " ")));
    check("panel: each rule with its result, tickers and reason", tr.length === 3 && /2 to 9 holdings.*Reason A\..*pass/.test(tr[0]) && /miss.*MSFT 60\.0%/.test(tr[1]), tr.join("|"));
    const all = await page.innerText("#lenses");
    check("panel: says it is a comparison, not advice, and what it can't see", /never change/i.test(all) && /not advice/i.test(all) && /Blind spot one\./.test(all), all);
    await page.fill("#cash", "100"); await page.dispatchEvent("#cash", "change");
    check("panel: stays open when the portfolio changes", await page.$eval('#lenses details[data-lens="one"]', (x) => x.open), "");
    // The browser reports an opened or closed section slightly late (the toggle event), so redraw in the same instant.
    const inst = (id) => page.evaluate((i) => {
      const d = () => document.querySelector('#lenses details[data-lens="' + i + '"]'), c = document.getElementById("cash"), old = d(), was = old.open;
      old.querySelector("summary").click(); c.value = String(+c.value + 1); c.dispatchEvent(new Event("change", { bubbles: true }));
      return { was, now: d().open, redrawn: d() !== old };
    }, id);
    const opened = await inst("two");
    check("panel: a section opened in the same instant as a change stays open", opened.redrawn && !opened.was && opened.now, JSON.stringify(opened));
    await page.$eval('#lenses details[data-lens="one"]', (x) => { x.open = true; }); await page.waitForTimeout(100);
    const closed = await inst("one");
    check("panel: a section closed in the same instant as a change stays closed", closed.redrawn && closed.was && !closed.now, JSON.stringify(closed));
    const flags = await page.evaluate(() => window.PositionHelper.evaluate({ holdings: [], cash: 0, limits: {}, strategy: {} }).flags.length);
    check("lenses add no flags", flags === 0, flags);

    const row = (id) => page.$$eval('#tc-table tr[data-k="lens:' + id + '"] th, #tc-table tr[data-k="lens:' + id + '"] td', (x) => x.map((y) => y.textContent.trim()).join("|"));
    await page.fill("#cash", "0"); await page.dispatchEvent("#cash", "change");
    await page.fill(".tc-t", "MSFT"); await page.selectOption(".tc-side", "sell"); await page.fill(".tc-amt", "40");
    check("Test changes: trimming MSFT to 20% moves toward the style", (await row("one")) === "Style one rules|2 pass, 1 miss, 0 unknown|3 pass, 0 miss, 0 unknown|better", await row("one"));
    check("Test changes: an unchanged lens is the same", /same$/.test(await row("two")), await row("two"));
    await page.selectOption(".tc-side", "buy"); await page.selectOption(".tc-fund", "margin"); await page.fill(".tc-amt", "10");
    check("Test changes: borrowing moves away from a no-margin style", (await row("two")) === "Style <two> rules|1 pass, 0 miss, 0 unknown|0 pass, 1 miss, 0 unknown|worse", await row("two"));
    await page.fill(".tc-t", "XOM"); await page.dispatchEvent(".tc-t", "change"); await page.selectOption(".tc-fund", "new");
    check("Test changes: a buy with no filings makes the mark unknown", /unknown$/.test(await row("one")) && /1 unknown/.test(await row("one")), await row("one"));
    check("Test changes: a switched-off lens has no row", (await row("three")) === "", await row("three"));
    check("panel: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();

    // One style with only company rules. MSFT (+2.0%) misses the share-count rule; AAPL passes both.
    lensFile = 'window.LENSES = [{ id: "one", name: "Style one", about: "A.", cannotSee: "B.", rules: [{ check: "fcf", why: "Reason A." }, { check: "shares", max: 1, why: "Reason B." }] }];';
    const fp = await open(browser, base, [H("AAPL", 2500), H("MSFT", 1500), H("SPY", 6000)]);
    await fp.click('#lenses details[data-lens="one"] summary');
    const say = await fp.innerText('#lenses details[data-lens="one"]');
    check("panel: says how much was checked and which funds were left out", /Company rules checked 40\.0% of what you hold\. Left out as funds: SPY\./.test(say), say);
    const tcRow = () => fp.$$eval('#tc-table tr[data-k="lens:one"] td', (x) => x.map((y) => y.textContent.trim()).join("|"));
    await fp.fill(".tc-t", "SPY"); await fp.selectOption(".tc-fund", "swap"); await fp.selectOption(".tc-from", "MSFT"); await fp.fill(".tc-amt", "15");
    check("Test changes: swapping the failing stock for SPY is shown, not better", (await tcRow()) === "1 pass, 1 miss, 0 unknown, 40.0% checked|2 pass, 0 miss, 0 unknown, 25.0% checked|shown", await tcRow());
    await fp.fill(".tc-t", "AAPL"); await fp.dispatchEvent(".tc-t", "change");
    check("Test changes: swapping it for AAPL, with as much checked, is better", (await tcRow()) === "1 pass, 1 miss, 0 unknown, 40.0% checked|2 pass, 0 miss, 0 unknown, 40.0% checked|better", await tcRow());
    check("funds: no page errors", fp.errs.length === 0, fp.errs.join("; "));
    await fp.context().close(); lensFile = MINE;

    const plain = await open(browser, base, [H("AAPL", 4000), H("MSFT", 6000)], {}, true);
    check("panel: there on a plain page load, before any file is loaded", (await plain.locator("#lenses details[data-lens]").count()) === 2, "");
    await plain.context().close();

    lensFile = "window.LENSES = [ { id: 'one', rules: [ ";   // a slip while editing
    const broken = await open(browser, base, DRIFT);
    check("a typing slip in lenses.js: the app still works and says so", /lenses\.js/.test(await broken.innerText("#lenses")) && (await broken.locator("#balance .bars").count()) > 0, "");
    await broken.context().close(); lensFile = null;
  });

  await browser.close(); server.close();
  const failed = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.detail ? "\n        " + String(r.detail).slice(0, 460) : "")));
  console.log("\n" + (results.length - failed.length) + " passed, " + failed.length + " failed");
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
