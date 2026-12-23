/* Tests for step 3d part 2: what your funds hold, and the per-stock limit on the combined figure.
   Run: node tests/lookthrough.test.cjs   (needs Playwright, npm i -D playwright)

   THE CONTRACT (decided 2026-12-22)
     "Load market data" also takes out/etf-holdings.json from scripts/fetch_etf_holdings.py:
       { generated, funds: { TICKER: { asOf, holdings: { STOCK: percent of the fund }, matched, count } }, skipped: { TICKER: why } }
     It is kept in this browser until "Use demo data". No sample ships: without a file, nothing changes.
     evaluate().through = [{ t, direct, via: [{ f, w }], total }], weights as fractions, for each stock held through at
     least one fund, largest total first; [] without a file. A ticker on two rows is added together.
     The per-stock limit is checked on total. Flag k "through" when only the combined figure passes the limit; when the
     direct weight passes it on its own, the "stock" flag stays the only breach and its text gains the fund part.
     The typed sector split is the owner's choice for sectors: N-PORT data never moves a sector, volatility or effective N.
     UI: #etf-badge; #through-table (tr[data-t]) and #through-asof in the Balance panel; rows "through" and "through:T" in
     the Test changes table. Decide (room, trim, both what-ifs), the Portfolio what-if and the Screen notes agree. */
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
// $100,000: NVDA 8%, SPY 50% (8% NVDA), QTUM 20% (5% NVDA), JNJ 22%. NVDA in all: 8 + 4 + 1 = 13%.
const EXAMPLE = [H("NVDA", 8000), H("SPY", 50000), H("QTUM", 20000), H("JNJ", 22000)];
const RECENT = daysAgo(83), OLD = daysAgo(400);
const FUND = (asOf, holdings, count) => ({ name: "Fund", asOf, netAssets: 1e9, filed: asOf, accession: "x", holdings, otherPct: 50, nonStockPct: 0, topOther: [], matched: Object.keys(holdings).length, count });
const ETF = { generated: new Date().toISOString(), source: "SEC Form N-PORT",
  funds: { SPY: FUND(RECENT, { NVDA: 8, AAPL: 6 }, 504), QTUM: FUND(OLD, { NVDA: 5 }, 88) }, skipped: { AGG: "HTTP 500" } };
const PARTS = "(8.0% direct + 4.0% via SPY + 1.0% via QTUM)";
const FLAG = "NVDA is 13.0% of the portfolio counting your funds " + PARTS + ", over your 10% per-stock limit.";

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
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(Object.assign({ holdings, cash: 0, limits: LIM(limit), pick: "0", hidden: [] }, extra || {}))]);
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
const ev = (page, holdings, limit, extra) => page.evaluate(([h, l, x]) => window.PositionHelper.evaluate(Object.assign({ holdings: h, cash: 0, limits: l, strategy: {} }, x)), [holdings, LIM(limit), extra || {}]);
const nv = (e) => (e.through || []).find((x) => x.t === "NVDA");
const flagsOf = (e, t) => e.flags.filter((f) => f.t === t && (f.k === "stock" || f.k === "through"));
const text = (page, sel) => page.$(sel).then((el) => (el ? el.textContent() : ""));
const tcRow = (page, k) => page.$$eval("#tc-table tr[data-k]", (rs, key) => { const r = rs.find((x) => x.getAttribute("data-k") === key); return r ? ["before", "after", "mark"].map((c) => r.querySelector("." + c).textContent.trim()) : null; }, k);

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();

  await section("evaluate", async () => {
    const page = await open(browser, base, EXAMPLE, 10);
    const split = { strategy: { etfSplits: { SPY: { Technology: 30, "Health Care": 10 } } } };
    const before = await ev(page, EXAMPLE, 10, split);
    check("no file: through is an empty list", Array.isArray(before.through) && before.through.length === 0, JSON.stringify(before.through));
    check("no file: no NVDA flag at 8%", flagsOf(before, "NVDA").length === 0, JSON.stringify(flagsOf(before, "NVDA")));
    check("no file: no list in the Balance panel", !(await page.$("#through-table")) && !(await page.$("#through-asof")), "");
    check("no file: the badge says how to get one", /none loaded.*fetch_etf_holdings\.py/.test(await text(page, "#etf-badge")), await text(page, "#etf-badge"));

    const msg = await load(page, ETF);
    check("load: the toast counts the funds", /2 funds/.test(msg), msg);
    const e = await ev(page, EXAMPLE, 10, split), x = nv(e);
    check("NVDA: 8% direct, 13% in all", x && near(x.direct, 0.08) && near(x.total, 0.13), JSON.stringify(x));
    check("NVDA: 4% via SPY, then 1% via QTUM", x && x.via.length === 2 && x.via[0].f === "SPY" && near(x.via[0].w, 0.04) && x.via[1].f === "QTUM" && near(x.via[1].w, 0.01), JSON.stringify(x));
    check("largest total first: NVDA, then AAPL", e.through && e.through.map((y) => y.t).join() === "NVDA,AAPL", JSON.stringify(e.through));
    const f = flagsOf(e, "NVDA");
    check("one flag, k through, red, exact text", f.length === 1 && f[0].k === "through" && f[0].lvl === "bad" && f[0].msg === FLAG, JSON.stringify(f));
    const rest = (r) => { const c = Object.assign({}, r); delete c.through; c.flags = r.flags.filter((y) => y.k !== "through" && !(y.k === "stock" && y.t === "SPY")); return JSON.stringify(c); };
    check("sectors (typed split), volatility, effective N, margin and other flags: identical with and without the file (SPY's own per-stock flag aside: see broad.test.cjs)", rest(e) === rest(before), "");
    check("the comparison above has real numbers in it", before.sectors.Technology > 0.2 && before.effN > 1 && before.pv > 0, JSON.stringify([before.sectors, before.effN, before.pv]));

    check("exactly at the limit: no flag", flagsOf(await ev(page, EXAMPLE, 13), "NVDA").length === 0, "");
    const only = await ev(page, [H("SPY", 50000), H("JNJ", 50000)], 3), a = flagsOf(only, "AAPL");
    check("only through a fund: NVDA 4% with no direct part", nv(only) && nv(only).direct === 0 && near(nv(only).total, 0.04), JSON.stringify(nv(only)));
    check("only through a fund: exactly at 3% is not flagged", a.length === 0, JSON.stringify(a));
    check("only through a fund: the text leaves out direct", (flagsOf(only, "NVDA")[0] || {}).msg === "NVDA is 4.0% of the portfolio counting your funds (4.0% via SPY), over your 3% per-stock limit.", JSON.stringify(flagsOf(only, "NVDA")));
    const two = nv(await ev(page, [H("NVDA", 4000), H("NVDA", 4000, "ira"), H("SPY", 30000), H("SPY", 20000, "ira"), H("QTUM", 20000), H("JNJ", 22000)], 10));
    check("a stock and a fund on two rows each: the same 13%", two && near(two.direct, 0.08) && near(two.total, 0.13) && two.via.length === 2, JSON.stringify(two));
    const over = flagsOf(await ev(page, [H("NVDA", 12000), H("SPY", 50000), H("JNJ", 38000)], 10), "NVDA");
    check("direct already over: one breach, with the fund part added", over.length === 1 && over[0].k === "stock" && over[0].msg === "NVDA is 12.0% of the portfolio, over your 10% per-stock limit. Counting your funds it is 16.0% (12.0% direct + 4.0% via SPY).", JSON.stringify(over));
    const rowsOver = flagsOf(await ev(page, [H("NVDA", 12000), H("NVDA", 11000, "ira"), H("SPY", 50000), H("JNJ", 27000)], 10), "NVDA");
    check("direct over on two rows: one breach on the total, fund part included", rowsOver.length === 1 && rowsOver[0].msg === "NVDA is 23.0% of the portfolio (12.0% taxable + 11.0% IRA), over your 10% per-stock limit. Counting your funds it is 27.0% (23.0% direct + 4.0% via SPY).", JSON.stringify(rowsOver));
    const loan = await ev(page, EXAMPLE, 10, { margin: { loan: "50000", maint: 30 } });
    check("with a loan, on equity: 26%", nv(loan) && near(nv(loan).total, 0.26) && /of your equity/.test((flagsOf(loan, "NVDA")[0] || {}).msg), JSON.stringify(flagsOf(loan, "NVDA")));
    // Brokers write BRK.B; SEC files and the app's own lists write BRK-B. The user's spelling is the one shown.
    await load(page, { generated: ETF.generated, funds: { SPY: { asOf: RECENT, holdings: { "BRK-B": 10, NVDA: 8 }, matched: 2, count: 504 } } });
    for (const t of ["BRK.B", "BRK/B", "BRK-B"]) {
      const b = await ev(page, [H(t, 8000), H("SPY", 50000), H("JNJ", 42000)], 10), y = b.through.filter((z) => /^BRK/.test(z.t)), g = flagsOf(b, t);
      check(t + ": your shares and the fund's are one stock, 13%", y.length === 1 && y[0].t === t && near(y[0].direct, 0.08) && near(y[0].total, 0.13), JSON.stringify(y));
      check(t + ": the combined breach is flagged once", g.length === 1 && g[0].msg === t + " is 13.0% of the portfolio counting your funds (8.0% direct + 5.0% via SPY), over your 10% per-stock limit.", JSON.stringify(g));
    }
    const classA = await ev(page, [H("BRK.A", 8000), H("SPY", 50000), H("JNJ", 42000)], 10), brk = classA.through.filter((z) => /^BRK/.test(z.t));
    check("BRK.A is not BRK-B", brk.length === 1 && brk[0].t === "BRK-B" && brk[0].direct === 0, JSON.stringify(brk));
    // Filings too: a real company's figures under a made-up class share.
    const demo = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "docs", "data", "demo-filings.json"), "utf8")).companies.NVDA;
    await load(page, { generated: RECENT, source: "test", companies: { "BRK-B": demo } });
    const fil = async (t) => (await ev(page, [H(t, 8000), H("JNJ", 92000)], 10)).flags.filter((z) => z.k === "filing").map((z) => z.t);
    const [dash, dot, other] = [await fil("BRK-B"), await fil("BRK.B"), await fil("BRK.A")];
    check("filings: BRK.B gets BRK-B's, BRK.A does not", dash.length > 0 && dot.length === dash.length && dot.every((z) => z === "BRK.B") && other.length === 0, JSON.stringify([dash, dot, other]));
    check("evaluate: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  await section("balance panel and loading", async () => {
    const page = await open(browser, base, EXAMPLE.concat([H("AGG", 0)]), 10);
    await load(page, ETF);
    const row = () => page.$$eval('#through-table tr[data-t="NVDA"] > *', (c) => c.map((y) => y.textContent.trim()));
    check("list: NVDA, 8.0% direct, each fund, 13.0% in all", JSON.stringify(await row()) === JSON.stringify(["NVDA", "8.0%", "4.0% SPY, 1.0% QTUM", "13.0%"]), JSON.stringify(await row()));
    const asof = await text(page, "#through-asof");
    check("as-of: SPY's date and match count", asof.includes("SPY: " + RECENT) && /2 of 504/.test(asof), asof);
    check("as-of: only the fund from 400 days ago is marked old", (asof.match(/\bold\b/g) || []).length === 1 && asof.search(/\bold\b/) > asof.indexOf("QTUM: " + OLD), asof);
    check("as-of: a held fund the script skipped is named", /AGG.*HTTP 500/.test(asof), asof);
    check("as-of: says the figure is a minimum", /at least/.test(asof), asof);
    check("limit flags: the combined breach is listed", (await text(page, "#balance .flags")).includes(FLAG), "");
    check("badge: names the funds", /SPY, QTUM/.test(await text(page, "#etf-badge")), await text(page, "#etf-badge"));
    await page.reload(); await ready(page);
    check("reload: the file is kept", (await row())[3] === "13.0%", JSON.stringify(await row()));
    const bad = await load(page, { hello: 1 });
    check("a wrong file is refused and names the script", /fetch_etf_holdings\.py/.test(bad) && (await row())[3] === "13.0%", bad);
    const broken = await load(page, { funds: { SPY: null, QTUM: { asOf: 5, holdings: { NVDA: "x", JNJ: -3 } } } });
    check("junk inside a fund: no crash, nothing counted", page.errs.length === 0 && !(await page.$("#through-table")), broken + " " + page.errs.join("; "));
    await load(page, { funds: { SPY: FUND("<img src=x onerror=window.pwned=1>", { "<b>X</b>": 40 }, 1) } });
    check("text from the file is never run as HTML", !(await page.$("#through-asof img")) && !(await page.$("#through-table b")) && !(await page.evaluate(() => window.pwned)), "");
    await load(page, ETF);
    await page.click("#data-reset");
    await page.waitForFunction(() => /none loaded/.test(document.getElementById("etf-badge").textContent));
    check("reset: the list is gone", !(await page.$("#through-table")), "");
    await page.reload(); await ready(page);
    check("reset: still gone after a reload", !(await page.$("#through-table")) && /none loaded/.test(await text(page, "#etf-badge")), "");
    check("loading: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  await section("test changes", async () => {
    // NVDA 8% + SPY 20% (1.6% NVDA). Buying $50,000 of SPY from cash: 8 + 5.6 = 13.6%.
    const page = await open(browser, base, [H("NVDA", 8000), H("SPY", 20000)], 10, { cash: 72000 });
    const change = async (t, amt) => {
      await page.fill(".tc-row .tc-t", t); await page.dispatchEvent(".tc-row .tc-t", "change");
      await page.selectOption(".tc-row .tc-unit", "dollars"); await page.selectOption(".tc-row .tc-fund", "cash");
      await page.fill(".tc-row .tc-px", "200"); await page.fill(".tc-row .tc-amt", String(amt));
      await page.waitForSelector("#tc-table tr[data-k]");
    };
    await change("SPY", 50000);
    check("no file: no fund row", (await tcRow(page, "through")) === null, "");
    await load(page, ETF);
    const r = await tcRow(page, "through");
    check("buying SPY: NVDA 9.6% to 13.6%, worse", r && r[0].includes("NVDA 9.6%") && r[1].includes("NVDA 13.6%") && r[2] === "worse", JSON.stringify(r));
    const l = await tcRow(page, "limits");
    check("buying SPY: NVDA joins the limits you're over", l && l[0] === "none" && l[1] === "1: NVDA" && l[2] === "worse", JSON.stringify(l));
    await change("NVDA", 1000);
    const n = await tcRow(page, "through:NVDA");
    check("buying NVDA: its own combined row, 9.6% to 10.6%, worse", n && n[0] === "9.6%" && n[1] === "10.6%" && n[2] === "worse", JSON.stringify(n));
    check("test changes: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  await section("decide", async () => {
    const walk = async (page, labels) => { for (const s of labels) await page.locator("#walk .opt", { hasText: s }).first().click(); return text(page, "#walk .verdict"); };
    // Limit 15%: room is 15 - 13 = 2%, $2,000 or 10 shares. Without the funds it would be 7%.
    let page = await open(browser, base, EXAMPLE, 15);
    await load(page, ETF); await page.click("#t-decide");
    const room = await walk(page, ["Only the price moved", "Yes, I would buy", "Yes, written down"]);
    check("room: $2,000, about 10 shares, and says funds are counted", /Room under your limits: \$2,000, about 10 shares/.test(room) && /counting your funds/.test(room), room);
    await page.fill("#wi-add", "20");
    const add = await text(page, "#wi-addout");
    check("add 20: NVDA would be 16.3% counting funds, over 15%", /NVDA would be 16\.3% of the portfolio counting your funds/.test(add) && !/No limit you set is tripped/.test(add), add);
    await page.fill(".lad-px", "200"); await page.fill(".lad-sh", "20"); await page.waitForSelector("#wi-lad-table");
    check("ladder of 20: the same warning", ((await text(page, "#whatif-panel")).match(/NVDA would be 16\.3% of the portfolio counting your funds/g) || []).length === 2, "");
    check("decide: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();

    page = await open(browser, base, EXAMPLE, 10);
    await load(page, ETF); await page.click("#t-decide");
    check("the flag is listed for NVDA", (await text(page, "#autoflags")).includes(FLAG), "");
    const trim = await walk(page, ["A balance limit is breached", "Yes, intact"]);
    check("trim: 13.0% counting funds, sell about 15 shares ($3,000)", /13\.0% counting your funds/.test(trim) && /about 15 shares \(\$3,000\)/.test(trim), trim);
    await page.context().close();

    page = await open(browser, base, EXAMPLE, 4);
    await load(page, ETF); await page.click("#t-decide");
    const alone = await walk(page, ["A balance limit is breached", "Yes, intact"]);
    check("funds alone at 5% against 4%: selling the stock cannot fix it", /funds alone hold 5\.0%/.test(alone) && !/returns it to the limit/.test(alone), alone);
    await page.context().close();
  });

  await section("portfolio what if and screen", async () => {
    let page = await open(browser, base, EXAMPLE, 10);
    await load(page, ETF);
    check("portfolio what if: the combined breach is listed", /NVDA would be 13\.0% of the portfolio counting your funds/.test(await text(page, "#pw-out")), "");
    await page.context().close();
    // NVDA not held, 4% through SPY. A 5% test buy gives 5 + 4 x 0.95 = 8.8%, over 8%.
    page = await open(browser, base, [H("SPY", 50000), H("JNJ", 50000)], 8);
    const note = () => page.$$eval("#cands tbody tr", (rs) => { const r = rs.find((x) => x.querySelector("strong") && x.querySelector("strong").textContent === "NVDA"); return r ? r.textContent : ""; });
    await page.click("#t-screen"); await page.waitForSelector("#cands tbody tr");
    check("screen, no file: no per-stock note", !/per-stock/.test(await note()), await note());
    await load(page, ETF);
    check("screen: over the per-stock limit counting funds", /over per-stock limit counting your funds/.test(await note()), await note());
    check("what if and screen: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  // The same portfolio under both spellings, in a stock the price data doesn't have, reads the same on every panel.
  await section("class share spelling on the panels", async () => {
    const seen = {};
    for (const t of ["XYZ-B", "XYZ.B"]) {
      const page = await open(browser, base, [H(t, 8000), H("SPY", 50000), H("JNJ", 42000)], 10), all = [];
      await load(page, { generated: ETF.generated, funds: { SPY: { asOf: RECENT, holdings: { "XYZ-B": 10 }, matched: 1, count: 504 } } });
      for (const id of ["#balance", "#pw-out"]) all.push(await text(page, id));
      await page.click("#t-decide"); await page.selectOption("#pick", "0"); await page.waitForSelector("#pl-table");
      for (const id of ["#autoflags", "#stats", "#pl-table", "#whatif-panel"]) all.push(await text(page, id));
      seen[t] = all.map((x) => x.split(t).join("XYZ")); check(t + ": no page errors", page.errs.length === 0, page.errs.join("; "));
      if (t === "XYZ-B") check("after a full exit the fund's 5% is still counted", /5\.\d%/.test(all[4]), all[4].slice(0, 300));
      await page.context().close();
    }
    ["Balance", "portfolio what if", "flags on Decide", "the numbers", "compare plans", "what if"].forEach((n, i) => {
      const a = seen["XYZ-B"][i], b = seen["XYZ.B"][i]; let k = 0; while (k < a.length && a[k] === b[k]) k++;
      check(n + ": the same under both spellings", a.length > 0 && a === b, a.slice(k - 60, k + 80) + "  <>  " + b.slice(k - 60, k + 80));
    });
  });

  await browser.close(); server.close();
  const failed = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.detail ? "\n        " + String(r.detail).slice(0, 400) : "")));
  console.log("\n" + (results.length - failed.length) + " passed, " + failed.length + " failed");
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
