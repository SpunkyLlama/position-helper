/* Tests: Save backup and Restore backup move everything you typed to another browser.
   Run: node tests/backup.test.cjs   (needs Playwright, npm i -D playwright)

   THE CONTRACT (plan approved by the owner, 2026-12-22)
     File. makeBackup() = { app: "position-helper", kind: "backup", version: 1, saved, state, journal }: holdings with
       kill rules, cash, margin, limits, strategy, hidden tickers and the journal. No prices, filings or fund holdings.
     Reading. readBackup(text) changes nothing. It returns { error } or { error: null, saved, state, journal, dropped }.
       A damaged file, another kind of file or a newer version is refused. A bad value inside a good file is left out and
       counted in dropped. Nothing in the file can run as code.
     Restore replaces everything and merges nothing. Nothing is saved before Restore is pressed. The page shows the
       restored numbers without a reload. Undo restore puts back holdings, settings and journal, and asks once more if
       anything was edited since. */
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
const RULE = [{ m: "gm", op: "below", lvl: "45", n: 2 }];
const H = (t, sh, cost, o) => Object.assign({ t, sh: String(sh), cost: String(cost), acq: "2025-01-02", acct: "taxable", ovr: "", role: "", tgtLo: "", tgtHi: "" }, o);
const FULL = { holdings: [H("NVDA", 10, 80, { ovr: "100", role: "core", tgtLo: 5, tgtHi: "15", rules: RULE }), H("AAPL", 3, "", { acct: "ira", acq: "" }), { t: "JNJ", sh: "20", cost: "150", acq: "2024-05-06", acct: "taxable", ovr: "" }],
  cash: 1234.5, limits: { maxStock: 12, maxSector: 41, maxCorr: 0.7, volBudget: 22, ddBudget: 33, addPct: 4 }, pick: "1", hidden: ["KO"],
  strategy: { horizon: "long", sectorTargets: { Technology: [15, 25], Energy: ["", 10] }, etfSplits: { SPY: { Technology: 30, "Health Care": 12.5 } } }, margin: { loan: "500", maint: 35, rate: "7.5" } };
const LOG = [{ d: "2026-12-01", t: "NVDA", a: "Hold", p: 180.25, w: 'Margins held, "as expected"', c: 70 }, { d: "2026-11-01", t: "JNJ", a: "Trim", p: null, w: "Rent", c: 55 }];
const SMALL = { holdings: [H("PG", 5, 100), H("KO", 7, 60)], cash: 9, limits: { maxStock: 10, maxSector: 30, maxCorr: 0.8, volBudget: 20, ddBudget: 35, addPct: 5 }, pick: "0", hidden: [], strategy: { horizon: null, sectorTargets: {}, etfSplits: {} }, margin: { loan: "", maint: 30, rate: "" } };
const file = (state, journal, o) => JSON.stringify(Object.assign({ app: "position-helper", kind: "backup", version: 1, saved: "2026-12-22T15:00:00.000Z", state, journal: journal || [] }, o));

async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}
let browser, base;
async function open(state, journal, o) {
  const page = await (await browser.newContext(Object.assign({ viewport: { width: 1280, height: 1000 } }, o))).newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = []; page.on("pageerror", (e) => page.errs.push(e.message)); page.setDefaultTimeout(4000);
  await page.goto(base);
  if (state) {
    await page.evaluate(([k, v, j, l]) => { localStorage.setItem(k, v); if (l) localStorage.setItem(j, l); }, [KEY, JSON.stringify(state), JKEY, journal ? JSON.stringify(journal) : null]);
    await page.reload();
  }
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0 && document.querySelector("#tc-rows"));
  return page;
}
const done = async (name, page) => { check(name + ": no page errors", !page.errs.length, page.errs.join("; ")); await page.context().close(); };
const raw = (page) => page.evaluate(([a, b]) => [localStorage.getItem(a), localStorage.getItem(b)], [KEY, JKEY]);
const saved = async (page) => (await raw(page)).map((x) => JSON.parse(x));
const put = (page, id, name, text) => page.setInputFiles(id, { name, mimeType: "application/json", buffer: Buffer.from(text) });
const preview = async (page, text) => { await put(page, "#restore-file", "b.json", text); await page.waitForSelector("#rs-apply"); };
const toast = (page, re) => page.waitForFunction((r) => new RegExp(r).test(document.getElementById("toast").textContent) && document.getElementById("toast").textContent, re).then((h) => h.jsonValue());
const val = (page, id) => page.inputValue(id);
const row = (page, k) => page.$$eval('#rs-table tr[data-k="' + k + '"] td', (t) => t.map((x) => x.textContent));
// Key order never matters, only values.
const sorted = (x) => Array.isArray(x) ? x.map(sorted) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x;

(async () => {
  const s = await serve(); base = "http://localhost:" + s.address().port + "/";
  browser = await chromium.launch();

  await section("reading a file", async () => {
    const page = await open();
    const read = (t) => page.evaluate((t) => window.PositionHelper.readBackup(t), t);
    let r = await read(file(FULL, LOG));
    eq("a good file: everything, nothing left out", [r.error, sorted(r.state), sorted(r.journal), r.dropped], [null, sorted(FULL), sorted(LOG), 0]);
    like("broken JSON is refused", (await read(file(FULL).slice(0, 200))).error, /could not be read|damaged/i);
    like("a CSV is refused", (await read("ticker,shares\nNVDA,1\n")).error, /Import CSV/);
    like("an empty file is refused", (await read("")).error, /./);
    for (const [n, t] of [["prices", '{"tickers":{},"corr":{"tickers":[],"matrix":[]}}'], ["filings", '{"companies":{}}'], ["fund holdings", '{"funds":{}}']]) like(n + ": points to the right button", (await read(t)).error, /Load market data/);
    for (const t of ["null", "[]", "5", "{}", '{"app":"other","kind":"backup","version":1}']) like("not a backup: " + t, (await read(t)).error, /not a position-helper backup/i);
    like("a newer version is refused", (await read(file(FULL, LOG, { version: 2 }))).error, /newer version/);
    for (const [n, t] of [["holdings that are not a list", file(Object.assign({}, FULL, { holdings: {} }))], ["no state", file(undefined)], ["a journal that is not a list", file(FULL, null, { journal: "x" })], ["no version", file(FULL, [], { version: "a" })]]) like("damaged: " + n, (await read(t)).error, /damaged/);
    const X = '<img src=x onerror="window.hit=1">';
    r = await read(file({ holdings: [Object.assign(H("NVDA", 5, 10), { sh: X, cost: -4, acq: "2025-02-30", acct: "x", role: "banana", tgtLo: {}, rules: [{ m: "nope", op: "below", lvl: "1", n: 1 }, { m: "gm", op: "above", lvl: X, n: 99 }, 7], extra: X }), "x", null],
      cash: "abc", limits: { maxStock: -1, maxSector: X, other: 5 }, pick: X, hidden: ["KO", 5], strategy: { horizon: "x", sectorTargets: { Technology: X, Energy: [X, 9] }, etfSplits: { SPY: { Technology: X, Energy: 9 }, QQQ: [1] } }, margin: { loan: X, maint: 400, rate: -1 } }, [{ d: "2026-12-01", t: "A", a: "B", p: X, w: "C", c: X }, 5]));
    eq("bad values are left out: holding", r.state.holdings, [{ t: "NVDA", sh: "", cost: "", acq: "", acct: "taxable", ovr: "", role: "", tgtLo: "", tgtHi: "", rules: [{ m: "gm", op: "above", lvl: "", n: 1 }] }]);
    eq("... cash, limits, margin", [r.state.cash, r.state.limits.maxStock, r.state.limits.maxSector, Object.keys(r.state.limits).length, r.state.margin], [0, 10, 30, 6, { loan: "", maint: 30, rate: "" }]);
    eq("... strategy, hidden, pick", [r.state.strategy, r.state.hidden, r.state.pick], [{ horizon: null, sectorTargets: { Energy: ["", 9] }, etfSplits: { SPY: { Energy: 9 } } }, ["KO"], "0"]);
    eq("... journal", r.journal, [{ d: "2026-12-01", t: "A", a: "B", p: null, w: "C", c: 0 }]);
    check("... and they are counted", r.dropped >= 15, "dropped " + r.dropped);
    r = await read(file(FULL).replace('"SPY":{', '"__proto__":{"Technology":1},"SPY":{'));
    eq("__proto__ as a ticker is ignored", Object.keys(r.state.strategy.etfSplits), ["SPY"]);
    await done("reading a file", page);
  });

  await section("round trip", async () => {
    const page = await open(FULL, LOG), before = await raw(page);
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#save-backup")]);
    const out = fs.readFileSync(await dl.path(), "utf8"), b = JSON.parse(out);
    like("the file's name has the date", dl.suggestedFilename(), /^position-helper-backup-\d{4}-\d\d-\d\d\.json$/);
    eq("... the same day as the computer's clock", dl.suggestedFilename().slice(23, 33), await page.evaluate(() => { const d = new Date(), p = (n) => ("0" + n).slice(-2); return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); }));
    eq("no market data in it", Object.keys(b).sort(), ["app", "journal", "kind", "saved", "state", "version"]);
    eq("saving changes nothing", await raw(page), before);
    await done("save", page);

    const other = await open();
    await preview(other, out);
    check("a new browser: nothing to lose, so no warning", !/replaces/.test(await other.innerText("#import-box")), await other.innerText("#import-box"));
    await other.click("#rs-apply"); await toast(other, "^Restored");
    eq("a new browser gets every value", sorted(await saved(other)), sorted([FULL, LOG]));
    eq("the boxes show it without a reload", [await val(other, "#cash"), await val(other, "#l-maxStock"), await val(other, "#l-maxCorr"), await val(other, "#addpct"), await val(other, "#m-loan"), await val(other, "#m-maint"), await val(other, "#m-rate"), await val(other, "#horizon")], ["1234.5", "12", "0.7", "4", "500", "35", "7.5", "long"]);
    eq("holdings, targets and splits too", [await other.locator("#holdings tbody tr").count(), await other.locator("#sector-targets tbody tr").count(), await other.locator("[data-sp-pct]").count()], [3, 2, 2]);
    await other.click("#t-journal");
    eq("and the journal", await other.locator("#journal tbody tr").count(), 2);
    await other.click("#t-decide");
    eq("and the holding picked on Decide", await val(other, "#pick"), "1");
    await other.reload(); await other.waitForSelector("#tc-rows", { state: "attached" });
    eq("it is still there after a reload", sorted(await saved(other)), sorted([FULL, LOG]));
    await done("round trip", other);
  });

  await section("preview, Cancel and Undo", async () => {
    const page = await open(SMALL, LOG.slice(0, 1)), before = await raw(page);
    await preview(page, file(FULL, LOG));
    like("says when it was saved", await page.innerText("#import-box"), /Saved 2026-12-22/);
    eq("this browser beside the file", [await row(page, "holdings"), await row(page, "rules"), await row(page, "targets"), await row(page, "splits"), await row(page, "journal"), await row(page, "cash"), await row(page, "loan")],
      [["Holdings", "2", "3"], ["Kill rules", "0", "1"], ["Sector targets", "0", "2"], ["Funds with a split", "0", "1"], ["Journal entries", "1", "2"], ["Cash", "$9.00", "$1,234.50"], ["Margin loan", "none", "$500.00"]]);
    like("says what will be replaced", await page.innerText("#import-box"), /replaces this browser's 2 holdings and 1 journal entry[\s\S]*Nothing is merged/);
    check("offers a backup first", await page.isVisible("#rs-save"), "");
    eq("nothing is saved yet", await raw(page), before);
    await page.click("#rs-cancel");
    eq("Cancel changes nothing and closes the preview", [JSON.stringify(await raw(page)) === JSON.stringify(before), await page.innerText("#import-box")], [true, ""]);

    await page.fill(".tc-t", "PG"); await page.dispatchEvent(".tc-t", "change");
    await preview(page, file(FULL, LOG)); await page.click("#rs-apply"); await toast(page, "^Restored");
    eq("Restore replaces, it doesn't merge", (await saved(page))[0].holdings.map((h) => h.t), ["NVDA", "AAPL", "JNJ"]);
    eq("a half-typed Test changes row is cleared", await val(page, ".tc-t"), "");
    await page.click("#rs-undo");
    eq("Undo puts back every value", sorted(await saved(page)), sorted([SMALL, LOG.slice(0, 1)]));
    eq("... and the boxes", [await val(page, "#cash"), await val(page, "#l-maxStock"), await val(page, "#m-loan"), await val(page, "#horizon")], ["9", "10", "", ""]);
    eq("... and then goes away", await page.innerText("#import-box"), "");

    await preview(page, file(FULL, LOG)); await page.click("#rs-apply"); await toast(page, "^Restored");
    await page.click("#t-decide"); await page.selectOption("#pick", "2"); await page.click("#t-portfolio");
    await page.fill("#cash", "77"); await page.dispatchEvent("#cash", "change");
    await page.click("#rs-undo");
    like("Undo after an edit asks once more", await page.innerText("#import-box"), /edited/);
    eq("... and hasn't undone it yet", (await saved(page))[0].cash, 77);
    await page.click("#rs-undo");
    eq("... then undoes it", (await saved(page))[0].cash, 9);
    await preview(page, file(FULL, LOG)); await page.click("#rs-apply"); await toast(page, "^Restored");
    await page.click("#t-decide"); await page.selectOption("#pick", "2"); await page.click("#t-portfolio");
    await page.click("#rs-undo");
    eq("just looking at another holding is not an edit", (await saved(page))[0].cash, 9);
    await done("undo", page);
  });

  await section("with Import CSV", async () => {
    const page = await open(SMALL);
    await put(page, "#import-file", "h.csv", "ticker,shares\nPG,8\n"); await page.click("#im-apply"); await page.waitForSelector("#im-undo");
    await preview(page, file(FULL, LOG)); await page.click("#rs-cancel");
    check("Cancel brings Undo import back", await page.isVisible("#im-undo"), "");
    await preview(page, file(FULL, LOG)); await page.click("#rs-apply"); await page.waitForSelector("#rs-undo");
    check("after a restore, Undo import is gone", !(await page.$("#im-undo")), "");
    await put(page, "#import-file", "h.csv", "ticker,shares\nNVDA,11\n"); await page.waitForSelector("#im-apply");
    check("an import preview replaces Undo restore", !(await page.$("#rs-undo")), "");
    await preview(page, file(SMALL));
    check("a restore preview replaces the import preview", !(await page.$("#im-apply")), "");
    await page.click("#rs-cancel");
    eq("... which doesn't come back", await page.innerText("#import-box"), "");
    await done("with import", page);
  });

  await section("refused on screen", async () => {
    const page = await open(FULL, LOG), before = await raw(page);
    await put(page, "#restore-file", "x.json", '{"companies":{}}');
    like("market data: which button to use", await toast(page, "Load market data"), /Load market data/);
    await put(page, "#data-file", "b.json", file(SMALL));
    like("a backup under Load market data: which button to use", await toast(page, "Restore backup"), /Restore backup/);
    await put(page, "#restore-file", "x.json", file(SMALL, [], { version: 9 }));
    await toast(page, "newer version"); await page.waitForTimeout(3000);
    like("a long message stays up long enough to read", await page.innerText("#toast"), /newer version/);
    eq("nothing changed, nothing opened", [JSON.stringify(await raw(page)) === JSON.stringify(before), await page.innerText("#import-box")], [true, ""]);
    const X = '<img src=x onerror="window.hit=1">', bad = JSON.parse(JSON.stringify(FULL));
    bad.holdings[0].t = X; bad.holdings[1].sh = X; bad.hidden = [X]; bad.strategy.sectorTargets[X] = [1, 2]; bad.strategy.etfSplits[X] = { [X]: 5 };
    await preview(page, file(bad, [{ d: X, t: X, a: X, p: 1, w: X, c: X }]));
    like("says how many values were left out", await page.innerText("#import-box"), /2 values/);
    await page.click("#rs-apply"); await toast(page, "^Restored");
    for (const t of ["journal", "decide", "screen", "portfolio"]) { await page.click("#t-" + t); await page.waitForTimeout(60); }
    eq("HTML in the file never runs", [await page.evaluate(() => window.hit || 0), await page.locator("img").count()], [0, 0]);
    // Saved data that was tampered with some other way: the journal escapes its confidence number too.
    await page.evaluate(([k, x]) => localStorage.setItem(k, JSON.stringify([{ d: "2026-12-01", t: "A", a: "B", p: 1, w: "C", c: x }])), [JKEY, X]);
    await page.click("#t-journal"); await page.waitForTimeout(60);
    eq("the journal escapes confidence", await page.locator("#journal img").count(), 0);
    await done("refused", page);
    const phone = await open(SMALL, LOG, { viewport: { width: 390, height: 844 } });
    await preview(phone, file(FULL, LOG));
    check("phone: no sideways page scroll", await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "");
    check("phone: the whole table fits", await phone.$eval("#rs-table", (t) => t.getBoundingClientRect().right <= document.getElementById("import-box").getBoundingClientRect().right), "");
    await done("phone", phone);
  });

  await browser.close(); s.close();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)));
  console.log("\n" + (results.length - bad.length) + " passed, " + bad.length + " failed");
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
