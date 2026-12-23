/* Tests: GOOG and GOOGL count as one stock, Alphabet.
   Run: node tests/shareclasses.test.cjs   (needs Playwright, npm i -D playwright)

   THE CONTRACT (decided 2026-12-23)
     One stock for every question about size and balance: the per-stock limit (with and without funds), targets, pairs that
     move together, clusters, effective N, Decide's room and trim figures, Test changes, both what-ifs and the Screen list.
     The order of the rows never changes an answer.
     Still two tickers for facts about each class: price, volatility, falls, missing price data, cost, tax and trades.
     evaluate().stocks and .through carry name, "GOOG + GOOGL" when both are held; .t stays one real ticker.
     Only this pair. BRK.A and BRK-B, or FOX and FOXA, stay separate stocks. */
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

// The demo prices, plus a GOOG that moves almost exactly with GOOGL but has its own volatility and a deeper fall.
const DEMO = JSON.parse(fs.readFileSync(path.join(DOCS, "data", "demo.json"), "utf8"));
const WITH = (() => {
  const d = JSON.parse(JSON.stringify(DEMO)), g = d.corr.tickers.indexOf("GOOGL");
  d.demo = false;
  d.tickers.GOOG = Object.assign({}, d.tickers.GOOGL, { vol: 0.26, maxdd: -0.32 });
  d.history.GOOG = d.history.GOOGL;
  const row = d.corr.matrix[g].slice(); row[g] = 0.99;
  d.corr.matrix.forEach((r, i) => r.push(row[i])); d.corr.matrix.push(row.concat([1])); d.corr.tickers.push("GOOG");
  return d;
})();
const TODAY = new Date().toISOString().slice(0, 10);
const ETF = { generated: TODAY, funds: { SPY: { asOf: TODAY, holdings: { GOOGL: 6, JNJ: 1 }, matched: 2, count: 504 } }, skipped: {} };

// Every price typed at $200, so the weights are exact.
const H = (t, usd, acct, tgt) => ({ t, sh: String(usd / 200), cost: "100", acq: "2025-01-02", acct: acct || "taxable", ovr: "200", tgtLo: tgt ? String(tgt[0]) : "", tgtHi: tgt ? String(tgt[1]) : "" });
// $100,000: 8% GOOG, 7% GOOGL, 85% JNJ. With funds: 8% GOOG, 5% GOOGL, 50% SPY (6% GOOGL, so 3%), 37% JNJ = 16% Alphabet.
const TWO = [H("GOOG", 8000), H("GOOGL", 7000), H("JNJ", 85000)];
const FUNDS = [H("GOOG", 8000), H("GOOGL", 5000), H("SPY", 50000), H("JNJ", 37000)];

async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}
async function open(browser, base, holdings, limits, extra, files) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.setDefaultTimeout(5000);
  await page.goto(base);
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(Object.assign({ holdings, cash: 0, limits: LIM(limits), pick: "0", hidden: [] }, extra || {}))]);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.waitForSelector("#balance .bars");
  for (const f of files || [WITH]) await load(page, f);
  return page;
}
async function load(page, obj) {
  await page.evaluate(() => { document.getElementById("toast").textContent = ""; });
  await page.setInputFiles("#data-file", { name: "file.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(obj)) });
  await page.waitForFunction(() => document.getElementById("toast").textContent !== "");
}
const ev = (page, holdings, limits, extra) => page.evaluate(([h, l, x]) => window.PositionHelper.evaluate(Object.assign({ holdings: h, cash: 0, limits: l, strategy: {} }, x)), [holdings, LIM(limits), extra || {}]);
// Alphabet's size breaches; JNJ and SPY are over these limits too, on purpose.
const size = (e) => e.flags.filter((f) => (f.k === "stock" || f.k === "through") && /^GOOG/.test(f.t));
const text = (page, sel) => page.$(sel).then((el) => (el ? el.textContent() : ""));
const tcRow = (page, k) => page.$$eval("#tc-table tr[data-k]", (rs, key) => { const r = rs.find((x) => x.getAttribute("data-k") === key); return r ? ["before", "after", "mark"].map((c) => r.querySelector("." + c).textContent.trim()) : null; }, k);
const change = async (page, t, side, amt, fund) => {
  await page.fill(".tc-row .tc-t", t); await page.dispatchEvent(".tc-row .tc-t", "change");
  await page.selectOption(".tc-row .tc-side", side); await page.selectOption(".tc-row .tc-unit", "dollars");
  if (fund) await page.selectOption(".tc-row .tc-fund", fund);
  await page.fill(".tc-row .tc-px", "200"); await page.fill(".tc-row .tc-amt", String(amt));
  await page.waitForSelector("#tc-table tr[data-k]");
};
const PLAIN = "GOOG + GOOGL is 15.0% of the portfolio (8.0% GOOG + 7.0% GOOGL), over your 10% per-stock limit.";

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();

  await section("evaluate", async () => {
    const page = await open(browser, base, TWO);
    const e = await ev(page, TWO), f = size(e), back = await ev(page, [TWO[1], TWO[0], TWO[2]]);
    check("8% + 7% is one breach at 15%, naming both", f.length === 1 && f[0].msg === PLAIN, JSON.stringify(f));
    check("two stocks, not three", e.stocks.length === 2 && near(e.stocks[0].w, 0.15) && e.stocks[0].name === "GOOG + GOOGL" && e.stocks[0].rows.length === 2, JSON.stringify(e.stocks.map((s) => [s.t, s.name, s.w])));
    check("effective N: 1 / (0.15² + 0.85²)", near(e.effN, 1 / (0.15 * 0.15 + 0.85 * 0.85)), e.effN);
    check("not a pair or a cluster with itself", e.pairs.length === 0 && e.clusters.length === 0 && !e.flags.some((x) => x.k === "corr" || x.k === "cluster"), JSON.stringify([e.pairs, e.clusters]));
    const d = WITH.tickers, c = WITH.corr, r = (a, b) => (a === b ? 1 : c.matrix[c.tickers.indexOf(a)][c.tickers.indexOf(b)]), W = [["GOOG", 0.08], ["GOOGL", 0.07], ["JNJ", 0.85]];
    const pv = Math.sqrt(W.reduce((s, a) => s + W.reduce((q, b) => q + a[1] * b[1] * r(a[0], b[0]) * d[a[0]].vol * d[b[0]].vol, 0), 0));
    check("volatility still uses each class's own figures", near(e.pv, pv), [e.pv, pv].join());
    check("the other order gives the same answers", size(back).length === 1 && near(back.stocks[0].w, 0.15) && near(back.effN, e.effN) && back.pairs.length === 0 && back.clusters.length === 0, JSON.stringify(size(back)));
    check("exactly at the limit is not over", size(await ev(page, TWO, { maxStock: 15 })).length === 0, "");
    const accts = size(await ev(page, [H("GOOG", 8000), H("GOOGL", 4000), H("GOOGL", 3000, "ira"), H("JNJ", 85000)]));
    check("two classes in two accounts: the parts name both", accts.length === 1 && /\(8\.0% GOOG taxable \+ 4\.0% GOOGL taxable \+ 3\.0% GOOGL IRA\)/.test(accts[0].msg), JSON.stringify(accts));
    const solo = await ev(page, [H("GOOG", 15000), H("JNJ", 85000)]);
    check("one class held: worded as before", size(solo).length === 1 && size(solo)[0].msg === "GOOG is 15.0% of the portfolio, over your 10% per-stock limit.", JSON.stringify(size(solo)));

    const tg = (await ev(page, [H("GOOG", 8000, "taxable", [5, 10]), H("GOOGL", 7000), H("JNJ", 85000)], { maxStock: 100 })).flags.filter((x) => x.k === "drift");
    check("a target is for the whole stock: 15% against 5-10%", tg.length === 1 && /^GOOG \+ GOOGL is 15\.0%/.test(tg[0].msg) && /over your 5–10% target/.test(tg[0].msg), JSON.stringify(tg));
    const dd = (await ev(page, TWO, { ddBudget: 31 })).flags.filter((x) => x.k === "dd");
    const dd2 = (await ev(page, [TWO[1], TWO[0], TWO[2]], { ddBudget: 31 })).flags.filter((x) => x.k === "dd");
    check("a class's own fall is still reported, in either order", dd.length === 1 && /^GOOG fell 32%/.test(dd[0].msg) && JSON.stringify(dd) === JSON.stringify(dd2), JSON.stringify([dd, dd2]));
    const link = await ev(page, [H("BRK.A", 8000), H("BRK-B", 7000), H("FOX", 8000), H("FOXA", 7000), H("JNJ", 70000)], { maxStock: 70 });
    check("other share classes stay separate", link.stocks.length === 5, JSON.stringify(link.stocks.map((s) => s.t)));

    // Alphabet's filings are the company's, whichever class the file names, and are said once.
    const co = JSON.parse(fs.readFileSync(path.join(DOCS, "data", "demo-filings.json"), "utf8")).companies.NVDA;
    await load(page, { generated: TODAY, source: "test", companies: { GOOGL: co } });
    const fil = async (hs) => (await ev(page, hs)).flags.filter((x) => x.k === "filing").length;
    const [one, two, rev] = [await fil([H("GOOG", 8000), H("JNJ", 92000)]), await fil(TWO), await fil([TWO[1], TWO[0], TWO[2]])];
    check("filings: found for GOOG, and said once for both", co.flags.length > 0 && one === co.flags.length && two === one && rev === one, [one, two, rev].join());
    check("evaluate: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  await section("one class with no price data", async () => {
    const page = await open(browser, base, TWO, {}, {}, []);   // the demo has GOOGL only
    for (const hs of [TWO, [TWO[1], TWO[0], TWO[2]]]) {
      const e = await ev(page, hs, { maxCorr: 0.1 }), none = e.flags.filter((x) => x.k === "nodata").map((x) => x.t), n = hs[0].t + " first: ";
      check(n + "GOOG's missing data is still reported", none.join() === "GOOG", none.join());
      check(n + "one stock, one breach", e.stocks.length === 2 && size(e).length === 1, JSON.stringify(size(e)));
      check(n + "the pair with JNJ is found through GOOGL's prices", e.pairs.length === 1 && near(e.pairs[0].c, 0.13), JSON.stringify(e.pairs));
    }
    await page.context().close();
  });

  await section("inside funds", async () => {
    const page = await open(browser, base, FUNDS, {}, {}, [WITH, ETF]);
    const solo = await ev(page, [H("GOOG", 8000), H("SPY", 50000), H("JNJ", 42000)]), s = size(solo);
    check("GOOG 8% + 3% through SPY's GOOGL = 11%, over 10%", s.length === 1 && s[0].msg === "GOOG is 11.0% of the portfolio counting your funds (8.0% direct + 3.0% via SPY), over your 10% per-stock limit.", JSON.stringify(s));
    const e = await ev(page, FUNDS), a = e.through.filter((x) => /^GOOG/.test(x.t)), f = size(e);
    check("both held: one entry, 13% direct and 16% in all", a.length === 1 && near(a[0].direct, 0.13) && near(a[0].total, 0.16) && a[0].name === "GOOG + GOOGL", JSON.stringify(a));
    check("both held: one breach with every part", f.length === 1 && f[0].msg === "GOOG + GOOGL is 13.0% of the portfolio (8.0% GOOG + 5.0% GOOGL), over your 10% per-stock limit. Counting your funds it is 16.0% (13.0% direct + 3.0% via SPY).", JSON.stringify(f));
    const list = await page.$$eval("#through-table tbody tr", (rs) => rs.map((r) => Array.from(r.children).map((c) => c.textContent.trim())).filter((r) => /GOOG/.test(r[0])));
    check("Balance: one line in the funds list", JSON.stringify(list) === JSON.stringify([["GOOG + GOOGL", "13.0%", "3.0% SPY", "16.0%"]]), JSON.stringify(list));
    const bars = await page.$$eval("#balance .bars", (b) => b[0].textContent);
    check("Balance: one bar", /GOOG \+ GOOGL/.test(bars) && (bars.match(/GOOG\b/g) || []).length === 1, bars);

    // Limit 20%: room is 20 - 16 = 4%, $4,000 or 20 shares. Limit 10%: $6,000 over, 30 shares, from either row.
    const walk = async (labels) => { for (const l of labels) await page.locator("#walk .opt", { hasText: l }).first().click(); return text(page, "#walk .verdict"); };
    await page.click("#t-decide");
    for (const i of ["0", "1"]) {
      const t = i === "0" ? "GOOG" : "GOOGL";
      await page.selectOption("#pick", i); await page.waitForSelector("#pl-table");
      check("Decide on " + t + ": the breach is listed", (await text(page, "#autoflags")).includes(f.length ? f[0].msg : "?"), await text(page, "#autoflags"));
      const trim = await walk(["A balance limit is breached", "Yes, intact"]);
      check("Decide on " + t + ": sell about 30 shares ($6,000)", /16\.0% counting your funds/.test(trim) && /about 30 shares \(\$6,000\)/.test(trim), trim);
    }
    const labels = await page.$$eval("#pick option", (o) => o.map((x) => x.textContent));
    check("picker: no account names when each class has one row", labels[0].startsWith("GOOG ·") && labels[1].startsWith("GOOGL ·"), labels.join("|"));
    check("inside funds: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();

    const p2 = await open(browser, base, FUNDS, { maxStock: 20 }, {}, [WITH, ETF]);
    await p2.click("#t-decide");
    for (const l of ["Only the price moved", "Yes, I would buy", "Yes, written down"]) await p2.locator("#walk .opt", { hasText: l }).first().click();
    const room = await text(p2, "#walk .verdict");
    check("room: $4,000, about 20 shares", /Room under your limits: \$4,000, about 20 shares/.test(room), room);
    await p2.fill("#wi-add", "50");   // $10,000 more GOOG with new money: 23,000 + 3,000 of 110,000 = 23.6%
    const add = await text(p2, "#wi-addout");
    check("what if: 50 more is 23.6% counting funds, one warning", (add.match(/GOOG \+ GOOGL would be/g) || []).length === 1 && /23\.6%/.test(add), add);
    await p2.context().close();
  });

  await section("test changes and compare plans", async () => {
    const page = await open(browser, base, [H("GOOGL", 7000), H("GOOG", 2000, "ira"), H("JNJ", 91000)], { maxStock: 95 });
    await change(page, "GOOG", "buy", 10000, "prorata");
    const w = await tcRow(page, "w:GOOG");
    check("buying GOOG from the rest: 9% to 19%, so GOOGL is not sold", w && w[0] === "9.0%" && w[1] === "19.0%", JSON.stringify(w));
    const lab = await page.$$eval("#tc-table tr[data-k='w:GOOG'] th", (x) => x.map((y) => y.textContent).join());
    check("the weight row names both", /GOOG/.test(lab) && /GOOGL/.test(lab), lab);
    await change(page, "GOOGL", "sell", 7000);
    const out = await tcRow(page, "w:GOOGL"), tax = await text(page, ".tc-pos");
    check("selling all GOOGL leaves the GOOG: 9.0% to 2.0%", out && out[0] === "9.0%" && out[1] === "2.0%", JSON.stringify(out));
    check("tax: GOOGL's own gain, and no GOOGL shares claimed in the IRA", /gain of \$3,500/.test(tax) && !/You also hold/.test(tax), tax);
    check("outcomes: only GOOGL's 35 shares", /35 at \$100\.00/.test(tax), tax.slice(0, 600));
    const ch = await page.evaluate((h) => window.PositionHelper.applyChanges(h, 0, {}, [{ t: "GOOG", side: "sell", shares: 99 }]), [H("GOOGL", 7000), H("GOOG", 2000)]);
    check("a sale of GOOG never touches GOOGL", ch.holdings.length === 1 && ch.holdings[0].t === "GOOGL" && +ch.holdings[0].sh === 35, JSON.stringify(ch.holdings));
    check("test changes: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  await section("portfolio what if", async () => {
    const page = await open(browser, base, TWO);
    await page.$eval("#pw-mkt", (x) => { x.value = "0"; x.dispatchEvent(new Event("input", { bubbles: true })); });
    const flat = await text(page, "#pw-out"), sw = (flat.match(/typical swing in a year([\d.]+%) → ([\d.]+%)/) || []);
    check("one warning, for both", (flat.match(/GOOG \+ GOOGL would be 15\.0%/g) || []).length === 1 && (flat.match(/GOOGL? would be/g) || []).length === 1, flat);
    check("no change means the same volatility", sw[1] && sw[1] === sw[2], JSON.stringify(sw));
    await page.context().close();
  });

  await section("screen", async () => {
    for (const [held, other] of [["GOOG", "GOOGL"], ["GOOGL", "GOOG"]]) {
      const page = await open(browser, base, [H(held, 8000), H("JNJ", 92000)]);
      await page.click("#t-screen"); await page.waitForSelector("#cands tbody tr");
      const ts = await page.$$eval("#cands tbody tr", (x) => x.map((y) => y.querySelector("strong").textContent));
      check("holding " + held + ": " + other + " is not offered as something new", ts.length > 20 && !ts.includes(other) && !ts.includes(held), ts.join());
      await page.context().close();
    }
  });

  await browser.close(); server.close();
  const failed = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.detail ? "\n        " + String(r.detail).slice(0, 500) : "")));
  console.log("\n" + (results.length - failed.length) + " passed, " + failed.length + " failed");
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
