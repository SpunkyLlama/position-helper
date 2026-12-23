/* Tests for step 4b: the Test changes panel (Portfolio tab) and Screen's Test buttons.
   Run: node tests/testchanges.test.cjs   (needs Playwright, npm i -D playwright)

   THE DESIGN DOC'S ANT EXAMPLE is the main case: the drift fixture ($100,000, Technology 60%) plus 40 ANT bought
   at $100, now $125. ANT is Technology, 60% volatility from 16 days since listing (added to the demo bundle here).
   Buying 80 ANT at $125 with new money:
     total $105,000 -> $115,000 (shown) · largest NVDA 38.1% -> 34.8% (better) · ANT 4.8% -> 13.0% (worse)
     Technology 61.9% -> 65.2% (worse) · effective N 4.96 -> 5.45 (better)
     ANT 40 at $100.00 -> 120 at $116.67 · fall to break-even 20.0% -> 6.7% (worse)
     range at 1 year (±1σ) $2,744 to $9,111 -> $8,232 to $27,332 · chance above cost 90%, 70%, 65% -> 65%, 56%, 55%

   THE CONTRACT
     #tchanges: change rows .tc-row with .tc-t, .tc-side (buy|sell), .tc-amt, .tc-unit (shares|dollars), .tc-px,
     .tc-fund (new|cash|prorata|swap|margin), .tc-from (held tickers, used by swap), .tc-del; #tc-add; #tc-paste and
     #tc-paste-add (ticker,side,amount lines); horizon #tc-mo (months) with .tc-h[data-mo] buttons; #tc-dr.
     #tc-table rows tr[data-k] with td.before, td.after, td.mark ("better" | "worse" | "same" | "shown" | "unknown").
     Keys: fit rows first (effN, sectorsOff, targetsOff, clusters), then measures ordered for the horizon (6 months or
     less: range, mkt, dd, liq first; longer: largest, sectors, corr first). w:<T> for each changed ticker, s:<Sector>
     for each sector. With a loan: equity, leverage, dropToCall.
     #tc-notes lists applyChanges' notes. Per changed ticker, .tc-pos[data-t]: .tc-pos-table rows shares, breakeven,
     range, chance; and the scenario table .tc-scen with rows best, ok, worst, stress (td.px, td.hold, td.after,
     td.adds): price at the horizon at +1.28σ (1 in 10 better), the median, -1.28σ (1 in 10 worse), and today's price
     less the past year's largest fall. hold = position vs cost as held; after = as changed plus any gain the change
     realises; adds = after - hold.
     When the change sells shares of a holding, .tc-pos has p.tc-tax: in an IRA or 401k, not taxed; otherwise the gain
     or loss vs average cost, the wash-sale rule for a loss, and short-term (with the date it turns long-term, the day
     after the one-year anniversary of the acquired date) or long-term; with no acquired date, a request for one.
     Nothing in the panel is saved. Screen: button.tc-test[data-t] adds a pro-rata buy of the test size. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const KEY = "position-helper-v2";
const LIMITS = { maxStock: 10, maxSector: 30, maxCorr: 0.8, volBudget: 20, ddBudget: 35, addPct: 5 };

const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail: ok ? "" : detail });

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
function bundleWithAnt() {
  const d = JSON.parse(fs.readFileSync(path.join(DOCS, "data", "demo.json"), "utf8"));
  d.tickers.ANT = { name: "Ant Example", sector: "Technology", close: 125, vol: 0.6, short: true, n: 16, maxdd: -0.3, adv: 1000000, prices: [] };
  return JSON.stringify(d);
}
const usd = (x) => (x < 0 ? "-" : "") + "$" + Math.round(Math.abs(x)).toLocaleString("en-US");

async function open(browser, base, saved, ant) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.setDefaultTimeout(5000);
  if (ant) { const body = bundleWithAnt(); await page.route("**/data/demo.json*", (r) => r.fulfill({ status: 200, contentType: "application/json", body })); }
  await page.goto(base);
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(saved)]);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.waitForSelector("#tchanges");
  return page;
}
const SAVED = (extra) => Object.assign({ holdings: fixtureHoldings(), cash: 0, limits: LIMITS, pick: "", hidden: [] }, extra || {});
async function section(name, fn) { try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); } }
// Fill the last change row.
async function setRow(page, o) {
  const row = (await page.$$(".tc-row")).pop();
  if (o.t != null) { await (await row.$(".tc-t")).fill(o.t); await (await row.$(".tc-t")).dispatchEvent("change"); }
  if (o.side) await (await row.$(".tc-side")).selectOption(o.side);
  if (o.unit) await (await row.$(".tc-unit")).selectOption(o.unit);
  if (o.px != null) { await (await row.$(".tc-px")).fill(String(o.px)); }
  if (o.fund) await (await row.$(".tc-fund")).selectOption(o.fund);
  if (o.from) await (await row.$(".tc-from")).selectOption(o.from);
  if (o.amt != null) { await (await row.$(".tc-amt")).fill(String(o.amt)); }
  await page.waitForTimeout(50);
}
// Remove every change, leaving the one blank row the panel always keeps.
async function clearRows(page) {
  const state = async () => {
    const rows = await page.$$(".tc-row");
    return { n: rows.length, t: rows.length ? await (await rows[0].$(".tc-t")).inputValue() : "" };
  };
  for (let i = 0; i < 20; i++) {
    const s = await state();
    if (s.n <= 1 && !s.t) break;
    await page.click(".tc-row:last-child .tc-del");
  }
  const s = await state();
  check("clearRows: one blank row left", s.n === 1 && !s.t, JSON.stringify(s));
}
const table = (page) => page.$$eval("#tc-table tr[data-k]", (rs) => Object.fromEntries(rs.map((r) => [r.getAttribute("data-k"), [r.querySelector(".before").textContent.trim(), r.querySelector(".after").textContent.trim(), r.querySelector(".mark").textContent.trim()]])));
const keys = (page) => page.$$eval("#tc-table tr[data-k]", (rs) => rs.map((r) => r.getAttribute("data-k")));

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();
  const ANT = { t: "ANT", sh: "40", cost: "100", acq: "2026-11-20", acct: "taxable", ovr: "" };

  // 1. The design doc's ANT example.
  await section("ant example", async () => {
    const page = await open(browser, base, SAVED({ holdings: fixtureHoldings().concat([ANT]) }), true);
    const saved0 = await page.evaluate((k) => localStorage.getItem(k), KEY);
    await setRow(page, { t: "ANT", side: "buy", unit: "shares", fund: "new", amt: 80 });
    await page.waitForSelector("#tc-table tr[data-k]");
    const T = await table(page);
    const eq = (k, b, a, m) => check("ANT: " + k + " " + b + " -> " + a + " (" + m + ")", T[k] && T[k][0].includes(b) && T[k][1].includes(a) && T[k][2] === m, JSON.stringify(T[k]));
    eq("total", "$105,000", "$115,000", "shown");
    eq("largest", "NVDA 38.1%", "NVDA 34.8%", "better");
    eq("w:ANT", "4.8%", "13.0%", "worse");
    eq("s:Technology", "61.9%", "65.2%", "worse");
    eq("effN", "4.96", "5.45", "better");
    const P = await page.$$eval('.tc-pos[data-t="ANT"] .tc-pos-table tr[data-k]', (rs) => Object.fromEntries(rs.map((r) => [r.getAttribute("data-k"), [r.querySelector(".before").textContent.trim(), r.querySelector(".after").textContent.trim(), r.querySelector(".mark").textContent.trim()]])));
    const pe = (k, b, a, m) => check("ANT position: " + k + " " + b + " -> " + a + (m ? " (" + m + ")" : ""), P[k] && P[k][0] === b && P[k][1] === a && (!m || P[k][2] === m), JSON.stringify(P[k]));
    pe("shares", "40 at $100.00", "120 at $116.67", "shown");
    pe("breakeven", "20.0%", "6.7%", "worse");
    pe("range", "$2,744 to $9,111", "$8,232 to $27,332");
    pe("chance", "90%, 70%, 65%", "65%, 56%, 55%", "worse");
    check("ANT: the short window is named", /from 16 days since listing/.test(await page.textContent("#tchanges")), "");
    // Best / OK / Worst / Stress at 12 months, 0% assumed return, 1 in 10 = 1.2816 sigma.
    const S = await page.$$eval('.tc-pos[data-t="ANT"] .tc-scen tr[data-k]', (rs) => Object.fromEntries(rs.map((r) => [r.getAttribute("data-k"), { label: r.querySelector("th").textContent, px: r.querySelector(".px").textContent.trim(), hold: r.querySelector(".hold").textContent.trim(), after: r.querySelector(".after").textContent.trim(), adds: r.querySelector(".adds").textContent.trim() }])));
    check("scenarios: rows in the order Best, OK, Worst, Stress", JSON.stringify(Object.keys(S)) === JSON.stringify(["best", "ok", "worst", "stress"]), JSON.stringify(Object.keys(S)));
    const scen = (k, label, X) => {
      const hold = 40 * (X - 100), after = 120 * X - 120 * (14000 / 120), adds = 80 * (X - 125);
      check("scenarios: " + label + " at $" + X.toFixed(2), S[k] && S[k].label.indexOf(label) === 0 && S[k].px === "$" + X.toFixed(2) && S[k].hold === usd(hold) && S[k].after === usd(after) && S[k].adds === usd(adds), JSON.stringify(S[k]) + " vs " + [X.toFixed(2), usd(hold), usd(after), usd(adds)].join(" "));
    };
    const z = 1.2815515655446004;
    scen("best", "Best", 125 * Math.exp(z * 0.6));
    scen("ok", "OK", 125);
    scen("worst", "Worst", 125 * Math.exp(-z * 0.6));
    scen("stress", "Stress", 125 * 0.7);
    check("scenarios: each row says how often it is beaten", S.best && /1 in 10/.test(S.best.label) && /1 in 10/.test(S.worst.label) && /30%/.test(S.stress.label), JSON.stringify([S.best && S.best.label, S.stress && S.stress.label]));
    check("nothing in the panel is saved", (await page.evaluate((k) => localStorage.getItem(k), KEY)) === saved0, "");
    check("ant example: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  // 2. Selling, notes, horizon ordering, margin, unknown data, paste.
  await section("sell and controls", async () => {
    const page = await open(browser, base, SAVED());
    await setRow(page, { t: "NVDA", side: "sell", unit: "shares", amt: 200 });
    let T = await table(page);
    check("sell 200 NVDA: cash $0 -> $20,000", T.cash && T.cash[0] === "$0" && T.cash[1] === "$20,000", JSON.stringify(T.cash));
    check("sell 200 NVDA: largest 40.0% -> 20.0%, better", T.largest && /40\.0%/.test(T.largest[0]) && /20\.0%/.test(T.largest[1]) && T.largest[2] === "better", JSON.stringify(T.largest));
    check("sell 200 NVDA: Technology 60.0% -> 40.0%, better", T["s:Technology"] && T["s:Technology"][2] === "better", JSON.stringify(T["s:Technology"]));
    check("sell 200 NVDA: fewer limits tripped, better", T.limits && T.limits[2] === "better", JSON.stringify(T.limits));
    check("an untouched sector under its limit is shown, not marked", T["s:Communication"] && T["s:Communication"][2] === "shown", JSON.stringify(T["s:Communication"]));
    const k12 = await keys(page);
    check("order: fit rows come first", JSON.stringify(k12.slice(0, 4)) === JSON.stringify(["effN", "sectorsOff", "targetsOff", "clusters"]), k12.slice(0, 5).join(","));
    check("order at 12 months: largest before range", k12.indexOf("largest") < k12.indexOf("range"), k12.join(","));
    await page.click('.tc-h[data-mo="1"]');
    const k1 = await keys(page);
    check("horizon buttons: 1 month sets the months box", (await page.inputValue("#tc-mo")) === "1", "");
    check("order at 1 month: range before largest", k1.indexOf("range") < k1.indexOf("largest"), k1.join(","));
    check("the range row names the horizon", /1 month/.test(await page.$eval('#tc-table tr[data-k="range"] th', (x) => x.textContent)), "");
    await setRow(page, { amt: 500 });
    check("notes: an oversize sell is reported", /cut to the 400/.test(await page.textContent("#tc-notes")), await page.textContent("#tc-notes"));
    await page.click(".tc-row .tc-del");
    check("removing the only change clears the table", (await page.$$("#tc-table tr[data-k]")).length === 0, "");

    await page.click("#tc-add");
    await setRow(page, { t: "AAPL", side: "buy", unit: "shares", fund: "margin", amt: 100 });
    T = await table(page);
    check("margin: leverage, equity and drop to a call rows appear", T.leverage && T.equity && T.dropToCall && /1\.00/.test(T.leverage[0]) && /1\.10/.test(T.leverage[1]) && T.leverage[2] === "worse", JSON.stringify(T.leverage));
    await setRow(page, { fund: "swap" });
    const opts = await page.$$eval(".tc-row:last-child .tc-from option", (o) => o.map((x) => x.value).filter(Boolean));
    check("swap: the from list holds every holding", opts.length === 7 && opts.indexOf("NVDA") >= 0, opts.join(","));
    await setRow(page, { from: "NVDA" });
    T = await table(page);
    check("swap from NVDA: total $100,000 unchanged", T.total && T.total[1] === "$100,000" && T.total[2] === "shown", JSON.stringify(T.total));

    await clearRows(page);
    await setRow(page, { t: "ZZZZ", side: "buy", unit: "shares", px: 50, amt: 100 });
    T = await table(page);
    check("outside the bundle: volatility marked unknown, not zero", T.vol && T.vol[2] === "unknown" && /not in your price data/.test(T.vol[1]), JSON.stringify(T.vol));
    check("outside the bundle: its weight is still judged", T["w:ZZZZ"] && /4\.8%/.test(T["w:ZZZZ"][1]), JSON.stringify(T["w:ZZZZ"]));

    await clearRows(page);
    await page.click("#tchanges details summary");
    await page.fill("#tc-paste", "AAPL,buy,10\nNVDA, sell , 50\nbad line");
    await page.click("#tc-paste-add");
    const rows = await page.$$eval(".tc-row", (rs) => rs.map((r) => [r.querySelector(".tc-t").value, r.querySelector(".tc-side").value, r.querySelector(".tc-amt").value]));
    check("paste: two good lines become two changes", JSON.stringify(rows.filter((r) => r[0])) === JSON.stringify([["AAPL", "buy", "10"], ["NVDA", "sell", "50"]]), JSON.stringify(rows));
    check("paste: a bad line is reported", /bad line/.test(await page.textContent("#tchanges")), "");
    check("sell and controls: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  // 3. Screen's Test buttons.
  await section("screen", async () => {
    const page = await open(browser, base, SAVED());
    await page.click("#t-screen");
    await page.waitForSelector("#cands button.tc-test");
    const t = await page.$eval("#cands button.tc-test", (b) => b.getAttribute("data-t"));
    await page.click("#cands button.tc-test");
    check("Test: switches to the Portfolio tab", !(await page.$eval("#p-portfolio", (p) => p.hidden)), "");
    const r = await page.$$eval(".tc-row", (rs) => rs.map((x) => [x.querySelector(".tc-t").value, x.querySelector(".tc-side").value, x.querySelector(".tc-unit").value, x.querySelector(".tc-amt").value, x.querySelector(".tc-fund").value]).filter((x) => x[0]));
    check("Test: adds a pro-rata buy of 5% of $100,000", JSON.stringify(r) === JSON.stringify([[t, "buy", "dollars", "5000", "prorata"]]), JSON.stringify(r));
    check("Test: the table appears with the new weight", await page.$('#tc-table tr[data-k="w:' + t + '"]') !== null, "");
    check("screen: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  // 4. Tax note on a sell: ANT 40 at $100, now $125. Dates are relative to today so the test does not age.
  const isoDaysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const longTermOn = (acq) => { const d = new Date(acq + "T00:00:00Z"); d.setUTCFullYear(d.getUTCFullYear() + 1); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
  const taxNote = async (ant, row) => {
    const page = await open(browser, base, SAVED({ holdings: fixtureHoldings().concat([Object.assign({}, ANT, ant)]) }), true);
    await setRow(page, Object.assign({ t: "ANT", unit: "shares" }, row));
    await page.waitForSelector('.tc-pos[data-t="ANT"]');
    const el = await page.$('.tc-pos[data-t="ANT"] .tc-tax');
    const txt = el ? (await el.textContent()).replace(/\s+/g, " ") : null;
    const errs = page.errs.slice();
    await page.context().close();
    return { txt, errs };
  };
  await section("tax note", async () => {
    const acq = isoDaysAgo(100);
    let n = await taxNote({ acq }, { side: "sell", amt: 20 });
    check("tax: a sell held 100 days shows a note", n.txt !== null, "no .tc-tax");
    check("tax: names the gain, 20 x $25 = $500", n.txt && /gain of \$500\b/.test(n.txt), n.txt);
    check("tax: short-term, taxed as ordinary income", n.txt && /short-term/.test(n.txt) && /ordinary income/.test(n.txt), n.txt);
    check("tax: the date it turns long-term (" + longTermOn(acq) + ")", n.txt && n.txt.includes(longTermOn(acq)), n.txt);
    n = await taxNote({ acq: isoDaysAgo(400) }, { side: "sell", amt: 20 });
    check("tax: held 400 days is long-term", n.txt && /long-term/.test(n.txt) && !/short-term/.test(n.txt), n.txt);
    n = await taxNote({ acq: isoDaysAgo(100), cost: "150" }, { side: "sell", amt: 20 });
    check("tax: a sell below cost names the loss of $500 and the wash-sale rule", n.txt && /loss of \$500\b/.test(n.txt) && /wash-sale/i.test(n.txt), n.txt);
    n = await taxNote({ acq: isoDaysAgo(100), acct: "ira" }, { side: "sell", amt: 20 });
    check("tax: in an IRA the sale is not taxed", n.txt && /IRA/.test(n.txt) && /not taxed/.test(n.txt), n.txt);
    n = await taxNote({ acq: "" }, { side: "sell", amt: 20 });
    check("tax: no acquired date asks for one", n.txt && /acquired date/.test(n.txt), n.txt);
    n = await taxNote({ acq: isoDaysAgo(100) }, { side: "buy", fund: "new", amt: 20 });
    check("tax: a buy shows no tax note", n.txt === null, n.txt);
    check("tax note: no page errors", n.errs.length === 0, n.errs.join("; "));
  });

  // 5. Plain labels: everyday words on screen, the technical term kept in the Terms list.
  await section("plain labels", async () => {
    const page = await open(browser, base, SAVED());
    await setRow(page, { t: "NVDA", side: "sell", unit: "shares", amt: 200 });
    await page.waitForSelector("#tc-table tr[data-k]");
    const th = await page.$$eval("#tc-table tr[data-k]", (rs) => Object.fromEntries(rs.map((r) => [r.getAttribute("data-k"), r.querySelector("th").textContent.replace(/\s+/g, " ").trim()])));
    const lab = (k, re) => check("label " + k + ": " + re, th[k] && re.test(th[k]), JSON.stringify(th[k]));
    lab("effN", /^Acts like this many equal holdings$/);
    lab("corr", /^How much your holdings move together$/);
    lab("vol", /^Typical swing in a year$/);
    lab("range", /^Likely range at .+ \(about 2 in 3 chance\)$/);
    lab("dd", /^Holdings that fell more than your review point$/);
    lab("liq", /^Largest position vs\. a normal day's trading$/);
    lab("limits", /^Limits you're over \(on a tie, by how far over\)$/);
    const css = await page.$eval('#tc-table tr[data-k="corr"] th', (x) => { const s = getComputedStyle(x); return s.whiteSpace + "|" + s.textTransform; });
    check("row names wrap and keep normal case", css === "normal|none", css);
    check("no σ in the before/after labels", !Object.values(th).some((x) => /σ/.test(x)), JSON.stringify(th));
    const pos = await page.$eval('.tc-pos-table tr[data-k="range"] th', (x) => x.textContent);
    check("position range: plain label", /^Likely position range at .+ \(about 2 in 3 chance\)$/.test(pos), pos);
    const form = await page.$$eval("#l-maxCorr, #l-volBudget, #l-ddBudget", (els) => els.map((e) => document.querySelector('label[for="' + e.id + '"]').textContent.trim()));
    check("limits form: plain labels", JSON.stringify(form) === JSON.stringify(["Two stocks count as one bet above (0 to 1)", "Largest yearly swing for the portfolio (%)", "Review a stock after it falls (%)"]), JSON.stringify(form));
    const balance = await page.textContent("#p-portfolio");
    check("Balance: plain label", /Acts like this many equal holdings\s*\d/.test(balance), "");
    const gl = await page.$$eval(".gloss-item dt", (d) => d.map((x) => x.textContent));
    for (const t of ["Acts like N equal holdings (effective number of positions)", "Move together (correlation)", "Typical swing (volatility)", "Fall from a peak (drawdown)", "Moves with the market (beta)", "Move together in a crash (stress correlation)", "Range width (σ)"])
      check("terms list keeps the technical term: " + t, gl.includes(t), gl.join(" | "));
    check("plain labels: no page errors", page.errs.length === 0, page.errs.join("; "));
    const fanHead = await page.$$eval("#p-decide table thead th, #p-portfolio table thead th", (t) => t.map((x) => x.textContent));
    check("no σ in any table heading (capitals would turn it into Σ)", !fanHead.some((x) => /σ|Σ/.test(x)), fanHead.filter((x) => /σ|Σ/.test(x)).join(" | "));
    await page.context().close();
  });

  // 7. Edge cases found by probing: holding period by calendar date, future dates, a blank cost, pasted commas, a bad horizon.
  await section("edge cases", async () => {
    // A gain is long-term only when held MORE than one year: it turns long-term the day after the anniversary,
    // counted in the user's own calendar days, not 365 days of UTC time.
    const page = await open(browser, base, SAVED());
    const hp = (acq, today) => page.evaluate(([a, t]) => window.PositionHelper.holdPeriod(a, t), [acq, today]);
    let r = await hp("2026-11-20", "2027-11-20");
    check("holding period: on the anniversary it is still short-term, long-term tomorrow", r && r.long === false && r.on === "2027-11-21" && r.left === 1 && r.days === 365, JSON.stringify(r));
    r = await hp("2026-11-20", "2027-11-21");
    check("holding period: the day after the anniversary is long-term", r && r.long === true && r.left === 0, JSON.stringify(r));
    r = await hp("2023-03-01", "2024-02-29");
    check("holding period: 365 days across a leap day is still short of a year", r && r.days === 365 && r.long === false && r.on === "2024-03-02", JSON.stringify(r));
    r = await hp("2030-01-01", "2026-12-19");
    check("holding period: an acquired date after today is marked future", r && r.future === true, JSON.stringify(r));
    check("holding period: no date or a bad date gives null", (await hp("", "2026-12-19")) === null && (await hp("not a date", "2026-12-19")) === null, "");
    check("holding period: today defaults to the local calendar date", await page.evaluate(() => { const d = new Date(), p = (n) => String(n).padStart(2, "0"); const t = d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); return window.PositionHelper.holdPeriod(t).days === 0; }), "");

    // Paste: a comma inside a dollar amount splits the line; the message says so.
    await page.click("#tchanges details summary");
    await page.fill("#tc-paste", "AAPL,buy,$1,000");
    await page.click("#tc-paste-add");
    check("paste: '$1,000' is skipped with a hint to drop the comma", /without commas/i.test(await page.textContent("#tc-paste-msg")), await page.textContent("#tc-paste-msg"));

    // Horizon: a value outside 1 to 120 goes back to the one in use, so the box never disagrees with the table.
    await page.fill("#tc-mo", "0");
    await page.dispatchEvent("#tc-mo", "change");
    check("horizon: 0 months resets the box to 12", (await page.inputValue("#tc-mo")) === "12", await page.inputValue("#tc-mo"));
    await page.context().close();

    // Test changes tax note: a future acquired date, and a blank cost.
    let n = await taxNote({ acq: "2099-01-01" }, { side: "sell", amt: 20 });
    check("tax: a future acquired date asks you to check it", n.txt && /in the future/.test(n.txt) && !/short-term|long-term/.test(n.txt), n.txt);
    n = await taxNote({ acq: isoDaysAgo(100), cost: "" }, { side: "sell", amt: 20 });
    check("tax: a blank cost asks for it instead of calling the whole sale a gain", n.txt && /add your average cost/i.test(n.txt) && !/gain of/.test(n.txt), n.txt);

    // Decide tab: on the anniversary the holding period reads short-term; a blank cost reads n/a, not a gain.
    const d = new Date(), p2 = (x) => String(x).padStart(2, "0");
    const anniv = (d.getFullYear() - 1) + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate());
    const H = fixtureHoldings().map((h) => h.t === "NVDA" ? Object.assign({}, h, { acq: anniv }) : h.t === "AAPL" ? Object.assign({}, h, { cost: "" }) : h);
    const dp = await open(browser, base, SAVED({ holdings: H }));
    await dp.click("#t-decide");
    const pick = async (t) => { const lab = await dp.$$eval("#pick option", (o, tt) => o.map((x) => x.textContent).find((x) => x.startsWith(tt)), t); await dp.selectOption("#pick", { label: lab }); await dp.waitForTimeout(80); return (await dp.textContent("#p-decide")).replace(/\s+/g, " "); };
    let txt = await pick("NVDA");
    check("Decide: on the anniversary the holding period is short-term", /Holding period\s*36[56] days \(short-term/.test(txt), (txt.match(/Holding period.{0,60}/) || [""])[0]);
    txt = await pick("AAPL");
    check("Decide: a blank cost shows the gain as n/a", /Gain or loss\s*n\/a/.test(txt), (txt.match(/Cost basis.{0,80}/) || [""])[0]);
    check("edge cases: no page errors", dp.errs.length === 0, dp.errs.join("; "));
    await dp.context().close();
  });

  // 6. Phone width: the numbers in every Test changes table fit on a 390px screen without scrolling sideways.
  await section("phone width", async () => {
    const page = await open(browser, base, SAVED({ holdings: fixtureHoldings().concat([ANT]) }), true);
    await page.setViewportSize({ width: 390, height: 800 });
    await setRow(page, { t: "ANT", side: "sell", unit: "shares", amt: 20 });
    await page.waitForSelector('.tc-pos[data-t="ANT"] .tc-scen');
    const over = await page.$$eval("#tc-table td, .tc-pos-table td, .tc-scen td", (tds) => tds.filter((d) => d.getBoundingClientRect().right > window.innerWidth + 1).map((d) => d.className + " " + d.textContent.trim()));
    check("390px: no Test changes cell runs off the screen", over.length === 0, over.slice(0, 5).join(" | "));
    check("phone width: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
