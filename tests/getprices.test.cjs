/* Tests: "Get real prices" loads prices in the browser with the user's own key.
   Run: node tests/getprices.test.cjs   (needs Playwright, npm i -D playwright; no network, no real key)

   THE CONTRACT (plan approved by the owner, 2026-12-23)
     #get-prices opens #prices-panel: key, tickers, sectors, Get prices, Stop. Tickers are the ones held, SPY, and any typed.
     Nothing on the page changes until a load ends. Then the new prices replace the old set in one go, badge included.
     Stop, a lost connection or a bad key change nothing, and what was fetched is not fetched again next time.
     Prices from the user's own fetch_data.py file are replaced only after a second click.
     A ticker that fails is named. If it had real prices before, they stay, marked with their date.
     Quick refresh: when that takes fewer calls, only the days since the last load are fetched, and the result is the same
       as a full load. The panel says so first. It never starts from the user's own Python file.
     Sectors and fund ticks typed here are part of state.prices, so backups hold them. The key never is: it is not in the
       saved state, a backup, an address or the page text, and only tickers and dates go to the provider. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const KEY = "position-helper-v2", JKEY = "position-helper-journal-v1";
const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: ok ? "" : detail });
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); check(name, a === b, "got " + a + ", want " + b); };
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
const H = (t, sh, cost, o) => Object.assign({ t, sh: String(sh), cost: String(cost), acq: "2025-01-02", acct: "taxable", ovr: "" }, o);
const st = (holdings, o) => Object.assign({ holdings, cash: 1234, limits: { maxStock: 10, maxSector: 30, maxCorr: 0.8, volBudget: 20, ddBudget: 35, addPct: 5 }, pick: "0", hidden: [], strategy: { horizon: null, sectorTargets: {}, etfSplits: {} }, margin: { loan: "", maint: 30, rate: "" } }, o);
const SECRET = "sk_TESTKEY_9f8e7d", PKEY = "position-helper-key-massive";
const TWO = [H("AAPL", 777, 150), H("ZZZQ", 333, 20)];     // ZZZQ is in no list the app knows
const DAY = "2026-12-22";

/* The pretend provider: weekday bars from a repeatable walk, the same whatever dates are asked for, NOPE unknown, one
   dividend for AAPL, and a 2-for-1 split of KO on 2026-12-23. */
const BOOK = ["AAPL", "MSFT", "XOM", "JNJ", "KO", "SPY", "ZZZQ"];
const bars = (t, from, to, today) => walk(t, "2025-01-01", to).filter((b) => new Date(b.t).toISOString().slice(0, 10) >= from)
  .map((b) => t === "KO" && today >= "2026-12-23" && new Date(b.t).toISOString().slice(0, 10) < "2026-12-23" ? Object.assign(b, { c: b.c / 2 }) : b);
function walk(t, from, to) {
  let s = 7; for (const c of t) s = (s * 31 + c.charCodeAt(0)) % 2147483647;
  const out = [], d = new Date(from + "T05:00:00Z"); let p = 50 + s % 200;
  while (d.toISOString().slice(0, 10) <= to) {
    s = (s * 16807) % 2147483647; if (d.getUTCDay() % 6) { p *= Math.exp((s / 2147483647 - 0.495) * 0.03); out.push({ t: +d, o: p, h: p, l: p, c: +p.toFixed(2), v: 1000 + s % 1000 }); }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}
async function provider(page, o) {
  const x = page.api = Object.assign({ calls: [], mode: {}, hold: null }, o);
  await page.route("https://api.massive.com/**", async (route) => {
    const url = route.request().url(), m = /\/ticker\/([^/]+)\/range\/1\/day\/([\d-]+)\/([\d-]+)/.exec(url), g = /grouped\/locale\/us\/market\/stocks\/([\d-]+)/.exec(url), t = m ? decodeURIComponent(m[1]) : g ? g[1] : /splits/.test(url) ? "splits" : "dividends";
    const today = await page.evaluate(() => new Date().toISOString().slice(0, 10)).catch(() => "");
    x.calls.push({ url, t, auth: route.request().headers().authorization, body: route.request().postData() });
    if (x.hold && t === x.hold) await x.wait;
    const how = x.mode[t] || x.mode.all, send = (status, body) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) }).catch(() => {});
    if (how === "down") return route.abort("internetdisconnected").catch(() => {});
    if (how) return send(how, { status: "ERROR", error: "no" });
    if (g) return send(200, { results: BOOK.flatMap((k) => bars(k, g[1], g[1], today).map((b) => Object.assign(b, { T: k }))) });
    if (t === "splits") return send(200, { results: today >= "2026-12-23" && /\bKO\b/.test(url) && url.split("execution_date.gt=")[1].slice(0, 10) < "2026-12-23" ? [{ ticker: "KO", execution_date: "2026-12-23", split_from: 1, split_to: 2 }] : [] });
    if (!m) return send(200, { results: [{ ticker: "AAPL", ex_dividend_date: "2026-11-09", cash_amount: 0.26, split_adjusted_cash_amount: 0.26, currency: "USD" }] });
    return send(200, t === "NOPE" ? { resultsCount: 0 } : { results: bars(t, m[2], m[3], today) });
  });
}
async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}
let browser, base;
async function fast(page) {
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0 && document.querySelector("#tc-rows"));
  await page.evaluate(() => { const m = window.PRICES && window.PRICES.providers.massive; if (m) { m.windowMs = 20; m.retryMs = 30; } });
}
async function open(state, o) {
  const page = await (await browser.newContext(Object.assign({ viewport: { width: 1280, height: 1000 } }, o))).newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = []; page.on("pageerror", (e) => page.errs.push(e.message)); page.setDefaultTimeout(4000);
  await page.clock.install({ time: new Date("2026-12-23T15:00:00Z") });
  await provider(page);
  await page.goto(base);
  if (state) { await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(state)]); await page.reload(); }
  await fast(page);
  return page;
}
const done = async (name, page) => { check(name + ": no page errors", !page.errs.length, page.errs.join("; ")); await page.context().close(); };
const saved = async (page) => JSON.parse(await page.evaluate((k) => localStorage.getItem(k), KEY));
const badge = (page) => page.innerText("#data-badge");
const msg = (page) => page.innerText("#pp-msg");
const panel = async (page) => { if (!(await page.locator("#pp-go").count())) await page.click("#get-prices"); };
const ended = (page) => page.waitForFunction(() => !document.getElementById("pp-stop") && document.getElementById("pp-msg").textContent.trim());
/* "Loaded" shows a moment before the browser has finished writing the prices, and a reload in that gap loses them. A
   write queued here can only finish after the app's own. */
async function reload(page) {
  await page.evaluate(() => new Promise((ok, no) => { const r = indexedDB.open("position-helper", 1); r.onerror = no; r.onsuccess = () => { const t = r.result.transaction("kv", "readwrite"); t.objectStore("kv").get("bundle"); t.oncomplete = () => { r.result.close(); ok(); }; }; }));
  await page.reload(); await fast(page);
}
async function go(page, key) {
  await panel(page); if (key !== undefined) await page.fill("#pp-key", key);
  await page.click("#pp-go"); await ended(page);
}
const value = (page, i) => page.locator("#holdings tbody tr").nth(i).evaluate((tr) => [tr.textContent].concat([...tr.querySelectorAll("input")].map((e) => e.value + "/" + e.placeholder)).join("|"));
const setFile = (page, sel, name, obj) => page.setInputFiles(sel, { name, mimeType: "application/json", buffer: Buffer.from(typeof obj === "string" ? obj : JSON.stringify(obj)) });
/* A bundle as fetch_data.py writes it. */
const pyFile = () => { const d = JSON.parse(fs.readFileSync(path.join(DOCS, "data", "demo.json"), "utf8")); d.demo = false; d.asOf = "2026-12-21"; return d; };

(async () => {
  const s = await serve(); base = "http://localhost:" + s.address().port + "/";
  browser = await chromium.launch();

  await section("first load", async () => {
    const page = await open(st(TWO));
    like("the demo badge says the prices are made up", await badge(page), /made-up prices/);
    const near = await page.$$eval("#data-badge, #get-prices", (l) => { const [a, b] = l.map((x) => x.getBoundingClientRect()); return b.left - a.right < 24 && Math.abs(a.top + a.bottom - b.top - b.bottom) < 12; });
    check("the button is right beside it", near && /Get real prices/.test(await page.innerText("#get-prices")), "");
    const lede = await page.innerText(".lede");
    check("the header no longer says nothing is ever sent", !/never sent/i.test(lede), lede);
    like("it says what is sent and to whom", lede, /ticker symbols.*key.*Massive/i);
    eq("nothing is asked for until the user asks", page.api.calls.length, 0);
    await page.click("#get-prices");
    const text = await page.innerText("#prices-panel");
    like("the panel names the tickers", text, /AAPL/); like("and SPY", text, /SPY/); like("and ZZZQ", text, /ZZZQ/);
    like("and how long it takes", text, /minute|second/i);
    like("and where the key is kept", text, /this browser/i); like("and who could read it", text, /github\.io/i);
    eq("sign-up opens outside the app, without passing it on", await page.$eval("#pp-signup", (a) => [a.protocol, /(^|\.)massive\.com$/.test(a.hostname), a.target, /noopener/.test(a.rel)]), ["https:", true, "_blank", true]);
    eq("only the unknown ticker asks for a sector", await page.$$eval("#prices-panel .pp-sec", (l) => l.map((e) => e.getAttribute("data-t"))), ["ZZZQ"]);
    await page.click("#pp-go");
    like("no key: it asks for one", await msg(page), /key/i); eq("and sends nothing", page.api.calls.length, 0);
    const before = await badge(page), held = await value(page, 0);
    let release; page.api.wait = new Promise((r) => { release = r; }); page.api.hold = "SPY";
    await page.fill("#pp-key", "  " + SECRET + " "); await page.click("#pp-go");
    await page.waitForFunction(() => /\d of 3/.test(document.getElementById("pp-prog").textContent));
    eq("while it runs nothing else has changed", [await badge(page), await value(page, 0)], [before, held]);
    await page.focus("#pp-extra"); await page.keyboard.type("half typ");
    release(); page.api.hold = null; await ended(page);
    eq("what was being typed when it finished is still there", await page.evaluate(() => [document.getElementById("pp-extra").value, document.activeElement.id]), ["half typ", "pp-extra"]);
    await page.fill("#pp-extra", "");
    like("the badge gives the date", await badge(page), /Prices as of 2026-12-22/); check("and is no longer a demo", !/demo/i.test(await badge(page)), await badge(page));
    like("it says how many loaded", await msg(page), /3 tickers/);
    check("the holding has a real price", (await value(page, 1)).indexOf("Unknown") < 0 && (await value(page, 0)) !== held, await value(page, 1));
    eq("one call each, plus dividends", page.api.calls.map((c) => c.t).sort(), ["AAPL", "SPY", "ZZZQ", "dividends"]);
    check("the key goes in a header", page.api.calls.every((c) => c.auth === "Bearer " + SECRET), JSON.stringify(page.api.calls[0]));
    check("and never in an address", page.api.calls.every((c) => c.url.indexOf(SECRET) < 0), "");
    check("no shares, cost, cash or limits are sent", page.api.calls.every((c) => !/777|333|1234/.test(c.url) && !c.body), page.api.calls.map((c) => c.url).join());
    const all = await page.evaluate(() => JSON.stringify(localStorage) + document.body.innerHTML + JSON.stringify(PositionHelper.makeBackup()));
    eq("the key is in one place only", all.split(SECRET).length - 1, 1);
    eq("which is its own entry", (await page.evaluate((k) => localStorage.getItem(k), PKEY)), SECRET);
    await reload(page);
    like("after a reload the prices are still there", await badge(page), /Prices as of 2026-12-22/);
    await page.click("#get-prices"); eq("and the key is remembered without showing it", [await page.locator("#pp-key").count(), await page.locator("#pp-forget").count()], [0, 1]);
    await page.click("#pp-forget");
    eq("Forget key removes it", [await page.evaluate((k) => localStorage.getItem(k), PKEY), await page.locator("#pp-key").count()], [null, 1]);
    like("the prices stay", await badge(page), /2026-12-22/);
    await done("first load", page);
  });

  await section("sectors and funds", async () => {
    const page = await open(st([H("AAPL", 10, 150), H("ZZZQ", 10, 20), H("FNDX", 10, 20)]));
    await go(page, SECRET);
    like("a known ticker gets its sector", await page.innerText("#balance"), /Technology/); like("an unknown one is Unknown", await page.innerText("#balance"), /Unknown/);
    await page.selectOption('.pp-sec[data-t="ZZZQ"]', "Energy"); await page.selectOption('.pp-sec[data-t="FNDX"]', "Health Care"); await page.check('.pp-fund[data-t="FNDX"]');
    const sectors = () => page.evaluate(() => { const S = JSON.parse(localStorage.getItem("position-helper-v2")); return Object.keys(PositionHelper.evaluate({ holdings: S.holdings, cash: 0, limits: S.limits, strategy: S.strategy, margin: S.margin }).sectors).sort(); });
    eq("picking one applies at once", await sectors(), ["Energy", "Health Care", "Technology"]);
    eq("they are saved with what you typed", (await saved(page)).prices, { sectors: { ZZZQ: "Energy", FNDX: "Health Care" }, funds: { FNDX: true }, extra: [] });
    const lens = () => page.evaluate(() => document.getElementById("lenses").textContent);
    like("a ticked fund is left out of the company rules", await lens(), /FNDX/);
    await page.uncheck('.pp-fund[data-t="FNDX"]'); const off = await lens(); await page.check('.pp-fund[data-t="FNDX"]');
    check("and unticking it changes that", off !== await lens(), "the lenses read the same");
    await reload(page); eq("they survive a reload", await sectors(), ["Energy", "Health Care", "Technology"]);
    const bk = await page.evaluate(() => JSON.stringify(PositionHelper.makeBackup()));
    await page.click("#get-prices"); await page.selectOption('.pp-sec[data-t="ZZZQ"]', ""); eq("clearing one puts it back to Unknown", await sectors(), ["Health Care", "Technology", "Unknown"]);
    await setFile(page, "#restore-file", "b.json", bk); await page.click("#rs-apply");
    eq("a backup brings them back", await sectors(), ["Energy", "Health Care", "Technology"]);
    await page.click("#rs-undo"); eq("and Undo takes them away again", await sectors(), ["Health Care", "Technology", "Unknown"]);
    const old = JSON.parse(bk); delete old.state.prices;
    eq("a backup from before this change still restores", await page.evaluate((t) => { const r = PositionHelper.readBackup(t); return [r.error, r.dropped, r.state.prices === undefined]; }, JSON.stringify(old)), [null, 0, true]);
    const odd = JSON.parse(bk); odd.state.prices = { sectors: { A: 5, B: "Energy" }, funds: { C: "yes", D: true }, extra: ["QQQ", 7], key: SECRET };
    eq("odd values in a backup are dropped and counted", await page.evaluate((t) => { const r = PositionHelper.readBackup(t); return [r.state.prices, r.dropped]; }, JSON.stringify(odd)), [{ sectors: { B: "Energy" }, funds: { D: true }, extra: ["QQQ"] }, 3]);
    await done("sectors and funds", page);
  });

  // The app's list has BRK-B and GOOGL. BRK.B is the same share, and GOOG the same company; BRK.A is neither.
  await section("sectors of class shares", async () => {
    // The list of names loads just after the panel opens; then every box offers its sectors.
    const asks = async (page) => { await page.waitForFunction(() => document.querySelectorAll("#pp-s-0 option").length > 5); return page.$$eval("#prices-panel .pp-sec", (l) => l.map((e) => e.getAttribute("data-t") + ":" + e.value)); };
    const rows = (page) => page.evaluate(() => { const S = JSON.parse(localStorage.getItem("position-helper-v2")); return PositionHelper.evaluate({ holdings: S.holdings, cash: 0, limits: S.limits, strategy: S.strategy, margin: S.margin }).rows.map((r) => r.t + ":" + r.sector); });
    const held = ["BRK.B", "GOOG", "BRK.A", "ZZZQ"].map((t) => H(t, 10, 150));
    let page = await open(st(held));
    await panel(page);
    eq("only tickers the app can't place are asked about", await asks(page), ["BRK.A:", "ZZZQ:"]);
    await go(page, SECRET);
    const want = ["BRK.B:Financials", "GOOG:Communication", "BRK.A:Unknown", "ZZZQ:Unknown"];
    eq("BRK.B and GOOG get their sectors, BRK.A stays Unknown", await rows(page), want);
    like("the sector counts in the Balance check", await page.innerText("#balance"), /Financials/);
    await reload(page); eq("after a reload too", await rows(page), want);
    eq("nothing is saved as if you had typed it", ((await saved(page)).prices || { sectors: {} }).sectors, {});
    await done("sectors of class shares", page);

    page = await open(st(held, { prices: { sectors: { "BRK.B": "Energy" }, funds: {}, extra: [] } }));
    await panel(page);
    eq("a sector you typed earlier is still shown", await asks(page), ["BRK.B:Energy", "BRK.A:", "ZZZQ:"]);
    await go(page, SECRET); eq("and still wins", (await rows(page))[0], "BRK.B:Energy");
    await page.selectOption('.pp-sec[data-t="BRK.B"]', ""); await go(page);
    eq("clearing it brings back the app's own", (await rows(page))[0], "BRK.B:Financials");
    await done("typed class share sector", page);
  });

  await section("stop and carry on", async () => {
    const page = await open(st(TWO)), before = await badge(page);
    let release; page.api.wait = new Promise((r) => { release = r; }); page.api.hold = "ZZZQ";
    await panel(page); await page.fill("#pp-key", SECRET); await page.click("#pp-go");
    await page.waitForFunction(() => /1 of 3/.test(document.getElementById("pp-prog").textContent));
    await page.click("#pp-stop"); release(); page.api.hold = null; await ended(page);
    eq("Stop changes nothing", await badge(page), before); like("and says what is kept", await msg(page), /stopped/i);
    const n = page.api.calls.filter((c) => c.t === "AAPL").length;
    await reload(page); await go(page);
    eq("the next try skips what it has, even after a reload", [n, page.api.calls.filter((c) => c.t === "AAPL").length], [1, 1]);
    like("and finishes", await badge(page), /2026-12-22/);
    await done("stop", page);
  });

  await section("when it goes wrong", async () => {
    let page = await open(st(TWO)); const before = await badge(page);
    page.api.mode = { all: 401 }; await go(page, "wrongkey");
    like("a bad key is named as the reason", await msg(page), /key/i); eq("one call, and nothing changed", [page.api.calls.length, await badge(page)], [1, before]);
    eq("the bad key is not kept", await page.evaluate((k) => localStorage.getItem(k), PKEY), null);
    page.api.mode = { ZZZQ: "down" }; await go(page, SECRET);
    like("a lost connection says so", await msg(page), /connection/i); eq("and nothing changed", await badge(page), before);
    page.api.mode = {}; await go(page); like("trying again finishes", await badge(page), /2026-12-22/);
    eq("without asking for AAPL twice", page.api.calls.filter((c) => c.t === "AAPL").length, 1);
    await done("bad key and lost connection", page);
    page = await open(st(TWO.concat(H("NOPE", 5, 10)))); page.api.mode = { dividends: 403 }; await go(page, SECRET);
    like("a ticker Massive doesn't know is named", await msg(page), /NOPE/); like("in the badge too", await badge(page), /failed: NOPE/);
    like("missing dividends are mentioned", await msg(page), /dividend/i);
    await done("unknown ticker", page);
    page = await open(st(TWO)); page.api.mode = { all: 429 }; await go(page, SECRET);
    like("too many calls: it gives up politely", await msg(page), /too many|limit/i); check("after a few tries", page.api.calls.length < 6, String(page.api.calls.length));
    await done("too many calls", page);
  });

  await section("older prices are kept for a ticker that fails", async () => {
    const page = await open(st(TWO));
    await go(page, SECRET); const had = await value(page, 1);
    await page.clock.setSystemTime(new Date("2026-12-31T15:00:00Z")); await reload(page);
    page.api.mode = { ZZZQ: 500 }; await go(page);
    like("the rest move on", await badge(page), /Prices as of 2026-12-30/); like("the old ones are marked with their date", await badge(page), /ZZZQ.*2026-12-22/);
    eq("and still price the holding", await page.evaluate(() => /no price data/i.test(document.getElementById("balance").innerText)), false);
    eq("at the same price", (await value(page, 1)).split("|").slice(1), had.split("|").slice(1));
    await done("older prices", page);
  });

  await section("quick refresh", async () => {
    const SIX = ["AAPL", "MSFT", "XOM", "JNJ", "ZZZQ"].map((t) => H(t, 10, 50));
    const kept = (page) => page.evaluate(() => new Promise((ok) => { const r = indexedDB.open("position-helper", 1); r.onsuccess = () => { const g = r.result.transaction("kv").objectStore("kv").get("bundle"); g.onsuccess = () => { const b = g.result; r.result.close(); delete b.generated; ok(b); }; }; }));
    const at = async (page, day) => { await page.clock.setSystemTime(new Date(day + "T15:00:00Z")); await reload(page); page.api.calls.length = 0; };
    const kinds = (page) => page.api.calls.map((c) => c.t);
    const full = async (day, holdings) => { const p = await open(st(holdings)); await at(p, day); await go(p, SECRET); const b = await kept(p); await p.context().close(); return b; };
    const page = await open(st(SIX)); await go(page, SECRET);
    await at(page, "2026-12-24"); await panel(page); await page.waitForFunction(() => /2026-12-22/.test(document.getElementById("pp-body").textContent)).catch(() => {});
    like("the panel says only new days are fetched", await page.innerText("#pp-body"), /since 2026-12-22.*few seconds/is);
    await go(page);
    eq("four calls, none per ticker", kinds(page), ["dividends", "splits", "2026-12-22", "2026-12-23"]);
    like("the badge moves on", await badge(page), /Prices as of 2026-12-23/); eq("the result is what a full load gives", await kept(page), await full("2026-12-24", SIX));
    check("no shares or key in an address", page.api.calls.every((c) => c.url.indexOf(SECRET) < 0 && !c.body && c.auth === "Bearer " + SECRET), page.api.calls.map((c) => c.url).join());

    await at(page, "2026-12-29"); const before = await badge(page);
    let release; page.api.wait = new Promise((r) => { release = r; }); page.api.hold = "2026-12-25";
    await panel(page); await page.waitForTimeout(100); await page.click("#pp-go"); await page.waitForFunction(() => /2 of 4/.test(document.getElementById("pp-prog").textContent));
    await page.click("#pp-stop"); release(); page.api.hold = null; await ended(page);
    eq("Stop changes nothing", await badge(page), before); like("and says the days it got are kept", await msg(page), /2 days .*kept/);
    await at(page, "2026-12-29"); await go(page);
    eq("the next try starts from there", kinds(page), ["dividends", "splits", "2026-12-25", "2026-12-28"]); eq("and still matches a full load", await kept(page), await full("2026-12-29", SIX));

    await setFile(page, "#data-file", "market-data.json", pyFile()); await page.waitForFunction(() => /2026-12-21/.test(document.getElementById("data-badge").textContent));
    await at(page, "2026-12-30"); await panel(page); await page.click("#pp-go"); await page.waitForTimeout(100); await page.click("#pp-go"); await ended(page);
    eq("after a Python file, none of its prices are mixed in", await kept(page), await full("2026-12-30", SIX));
    await at(page, "2026-12-31"); page.api.mode = { "2026-12-30": 500 }; await go(page); page.api.mode = {}; await at(page, "2026-12-31"); await go(page);
    eq("a day that fails partway means a full load, kept as finished", kinds(page), ["dividends"]); eq("with the same result", await kept(page), await full("2026-12-31", SIX));
    await done("quick refresh", page);

    const KO = SIX.concat(H("KO", 10, 50)), sp = await open(st(KO)); await at(sp, "2026-12-22"); await go(sp, SECRET); await at(sp, "2026-12-24"); await go(sp);
    eq("a ticker that split is the only one fetched in full", kinds(sp), ["dividends", "splits", "2026-12-21", "2026-12-22", "2026-12-23", "KO"]);
    eq("and the split leaves no jump", await kept(sp), await full("2026-12-24", KO));
    await done("split", sp);
  });

  await section("your own Python file", async () => {
    const page = await open(st(TWO));
    await setFile(page, "#data-file", "market-data.json", pyFile()); await page.waitForFunction(() => /2026-12-21/.test(document.getElementById("data-badge").textContent));
    await panel(page); await page.fill("#pp-key", SECRET); await page.click("#pp-go"); await page.waitForTimeout(100);
    like("it warns before replacing the file's prices", await msg(page), /your own file|fetch_data/i); eq("and has asked for nothing", page.api.calls.length, 0);
    like("the button says what a second press does", await page.innerText("#pp-go"), /replace/i);
    await page.click("#pp-go"); await ended(page); like("the second press goes ahead", await badge(page), /2026-12-22/);
    await go(page); check("no warning once the prices came from here", /2026-12-22/.test(await badge(page)) && !/your own file/i.test(await msg(page)), await msg(page));
    await done("Python file", page);
  });

  await section("other tickers and demo data", async () => {
    const page = await open(st(TWO));
    await panel(page); await page.fill("#pp-extra", "qqq, brk-b  aapl"); await page.dispatchEvent("#pp-extra", "change");
    eq("typed tickers are saved once each, without the held ones", (await saved(page)).prices.extra, ["QQQ", "BRK-B"]);
    await go(page, SECRET); eq("and loaded", await page.$$eval("#tickers option", (l) => l.map((o) => o.value).sort()), ["AAPL", "BRK-B", "QQQ", "SPY", "ZZZQ"]);
    check("BRK-B is asked for as BRK.B", page.api.calls.some((c) => c.t === "BRK.B"), "");
    await page.click("#data-reset"); await page.waitForFunction(() => /DEMO/.test(document.getElementById("data-badge").textContent));
    eq("Use demo data keeps the key", await page.evaluate((k) => localStorage.getItem(k), PKEY), SECRET);
    const n = page.api.calls.length; await go(page); check("and clears what was fetched", page.api.calls.length - n === 6, String(page.api.calls.length - n));
    await done("other tickers", page);
  });

  await section("a stale badge", async () => {
    const page = await open(st(TWO)); await go(page, SECRET);
    await page.clock.setSystemTime(new Date("2027-01-10T15:00:00Z")); await reload(page);
    like("it says to get prices again, not to run Python", await badge(page), /stale.*get (real )?prices/i); check("no Python", !/fetch_data/.test(await badge(page)), await badge(page));
    await setFile(page, "#data-file", "market-data.json", pyFile()); await page.waitForFunction(() => /2026-12-21/.test(document.getElementById("data-badge").textContent));
    like("a stale file from Python still says to run Python", await badge(page), /stale: run fetch_data\.py again/);
    await done("stale", page);
  });

  await section("phone and keyboard", async () => {
    const page = await open(st(TWO), { viewport: { width: 390, height: 844 } });
    await page.focus("#get-prices"); await page.keyboard.press("Enter");
    eq("the button says it is open", await page.getAttribute("#get-prices", "aria-expanded"), "true");
    check("no sideways page scroll", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "");
    eq("every box has a label", await page.evaluate(() => [...document.querySelectorAll("#prices-panel input, #prices-panel select")].filter((e) => !e.labels.length).length), 0);
    eq("the key box hides what is typed", await page.getAttribute("#pp-key", "type"), "password");
    await done("phone", page);
  });

  await browser.close(); s.close();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)));
  console.log("\n" + (results.length - bad.length) + " passed, " + bad.length + " failed");
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
