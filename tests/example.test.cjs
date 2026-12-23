/* Tests: Load example never costs you your holdings.
   Run: node tests/example.test.cjs   (needs Playwright, npm i -D playwright; no network)

   THE CONTRACT (bug found in step 9e, 2026-12-23; the owner asked for the fix)
     One click on Load example used to replace saved holdings and cash with made-up ones, with no question and no Undo.
     With no holdings and no cash it still loads at once. An empty row from Add holding is not a holding.
     Otherwise it asks in #import-box, like Import and Restore, and says how many holdings and how much cash it replaces.
       Nothing is saved before Replace. Limits, sector targets, margin and the journal are never touched.
     Undo example puts back holdings (kill rules, roles and targets included), cash and the holding picked on Decide. It
       asks once more if holdings or cash were edited since. Loading the example again never loses the real holdings.
     At most one of the three is open: this question, an import preview, a restore preview.
     Pressed while prices are still loading, it waits for them. It still asks first if there is something to lose. */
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
const H = (t, sh, cost, o) => Object.assign({ t, sh: String(sh), cost: String(cost), acq: "2025-01-02", acct: "taxable", ovr: "", role: "", tgtLo: "", tgtHi: "" }, o);
const MINE = [H("KO", 77, 60, { acct: "ira", role: "income", tgtLo: "5", tgtHi: "20", rules: [{ m: "gm", op: "below", lvl: "45", n: 2 }] }), H("PG", 5, 100)];
const st = (o) => Object.assign({ holdings: MINE, cash: 4321, limits: { maxStock: 12, maxSector: 41, maxCorr: 0.7, volBudget: 22, ddBudget: 33, addPct: 4 }, pick: "1", hidden: [], strategy: { horizon: "long", sectorTargets: { Energy: [5, 10] }, etfSplits: {} }, margin: { loan: "500", maint: 35, rate: "7.5" } }, o);
const LOG = [{ d: "2026-12-01", t: "KO", a: "Hold", p: 70, w: "Margins held", c: 70 }];
const EXAMPLE = "AAPL,MSFT,NVDA,JPM,XOM,AGG";

let browser, base;
async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}
const ready = (page) => page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0 && document.querySelector("#tc-rows"));
async function open(state) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = []; page.on("pageerror", (e) => page.errs.push(e.message)); page.setDefaultTimeout(4000);
  await page.goto(base);
  if (state) { await page.evaluate(([k, v, j, l]) => { localStorage.setItem(k, v); localStorage.setItem(j, l); }, [KEY, JSON.stringify(state), JKEY, JSON.stringify(LOG)]); await page.reload(); }
  await ready(page);
  return page;
}
const done = async (name, page) => { check(name + ": no page errors", !page.errs.length, page.errs.join("; ")); await page.context().close(); };
const saved = async (page) => JSON.parse(await page.evaluate((k) => localStorage.getItem(k), KEY));
const held = async (page) => { const s = await saved(page); return s ? s.holdings.map((h) => h.t).join() + " " + s.cash : null; };
const shown = (page) => page.$$eval("#holdings tbody tr", (l) => l.map((r) => r.querySelector("input").value).join());
const box = (page) => page.innerText("#import-box");
const load = (page) => page.click("#load-example");
const file = (page, sel, name, type, text) => page.setInputFiles(sel, { name, mimeType: type, buffer: Buffer.from(text) });

(async () => {
  const s = await serve(); base = "http://localhost:" + s.address().port + "/";
  browser = await chromium.launch();
  const jobs = [];
  const job = (name, fn) => jobs.push(section(name, fn));

  job("nothing to lose", async () => {
    let page = await open();
    await load(page);
    eq("an empty browser: one click, as before", await held(page), EXAMPLE + " 5000");
    eq("and no question", await box(page), "");
    await done("empty", page);
    page = await open(st({ holdings: [], cash: 0 }));
    await page.click("#add-row"); await load(page);
    eq("an empty row is not a holding", await held(page), EXAMPLE + " 5000");
    await done("empty row", page);
  });

  job("asks, then Cancel", async () => {
    const page = await open(st()), before = await saved(page);
    await load(page);
    eq("nothing is saved by the click", await saved(page), before);
    const q = await box(page);
    like("it says what goes: the holdings", q, /2 holdings/); like("and the cash", q, /\$4,321/); like("and that they're made up", q, /made-up/i);
    like("and how long Undo lasts", q, /until you reload or close this page/);
    eq("the keyboard lands on Cancel, not Replace", await page.evaluate(() => document.activeElement.id), "ex-cancel");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#ex-save")]);
    const bk = JSON.parse(fs.readFileSync(await dl.path(), "utf8"));
    eq("Save backup first holds the real holdings", bk.state.holdings.map((h) => h.t), ["KO", "PG"]);
    check("and the question stays open", await page.isVisible("#ex-apply"), "");
    await page.fill("#cash", "99"); await page.dispatchEvent("#cash", "change");
    like("the question keeps up with an edit", await box(page), /\$99/);
    await page.click("#ex-cancel");
    eq("Cancel closes it and changes nothing", [await box(page), await held(page)], ["", "KO,PG 99"]);
    await done("cancel", page);
  });

  job("replace and Undo", async () => {
    const page = await open(st()), before = await saved(page), log = await page.evaluate((k) => localStorage.getItem(k), JKEY);
    await load(page); await page.click("#ex-apply");
    eq("Replace loads the example", [await held(page), await shown(page), await page.inputValue("#cash")], [EXAMPLE + " 5000", EXAMPLE, "5000"]);
    const now = await saved(page);
    eq("limits, strategy and margin stay", [now.limits, now.strategy, now.margin], [before.limits, before.strategy, before.margin]);
    await load(page);
    eq("pressing it again with the example untouched asks nothing", [await page.isVisible("#ex-undo"), await page.locator("#ex-apply").count()], [true, 0]);
    await page.click("#ex-undo");
    eq("Undo puts back everything saved", await saved(page), before);
    eq("and on screen", [await shown(page), await page.inputValue("#cash"), await box(page)], ["KO,PG", "4321", ""]);
    eq("the journal is untouched", await page.evaluate((k) => localStorage.getItem(k), JKEY), log);
    await done("undo", page);
  });

  job("edits after it", async () => {
    const page = await open(st()), before = await saved(page);
    await load(page); await page.click("#ex-apply");
    await page.fill("#l-maxStock", "15"); await page.dispatchEvent("#l-maxStock", "change");
    await page.fill("#cash", "77"); await page.dispatchEvent("#cash", "change");
    await page.click("#ex-undo");
    like("Undo after an edit asks once more", await box(page), /edited/i);
    eq("... and hasn't undone it yet", await held(page), EXAMPLE + " 77");
    // The example again, over an edited example: what Undo keeps is still the real portfolio.
    await load(page); await page.click("#ex-apply"); await page.click("#ex-undo");
    const back = await saved(page);
    eq("the real holdings survive a second load", [back.holdings, back.cash], [before.holdings, 4321]);
    eq("a limit changed since is kept", back.limits.maxStock, 15);
    await done("edits", page);
  });

  job("cash only", async () => {
    const page = await open(st({ holdings: [], pick: "" }));
    await load(page);
    like("cash alone is worth asking about", await box(page), /\$4,321/);
    check("and it doesn't mention 0 holdings", !/0 holdings/.test(await box(page)), await box(page));
    await page.click("#ex-apply"); await page.click("#ex-undo");
    eq("Undo puts the cash back", await held(page), " 4321");
    await done("cash only", page);
  });

  job("one at a time", async () => {
    const page = await open(st());
    await load(page);
    await file(page, "#import-file", "h.csv", "text/csv", "ticker,shares\nPG,8\n"); await page.waitForSelector("#im-apply");
    check("an import preview replaces the question", !(await page.$("#ex-apply")), "");
    await load(page);
    check("and the question replaces the preview", (await page.$("#ex-apply")) && !(await page.$("#im-apply")), await box(page));
    await file(page, "#restore-file", "b.json", "application/json", JSON.stringify({ app: "position-helper", kind: "backup", version: 1, saved: "2026-12-22T15:00:00.000Z", state: st({ cash: 9 }), journal: [] })); await page.waitForSelector("#rs-apply");
    check("a restore preview replaces the question", !(await page.$("#ex-apply")), "");
    await page.click("#rs-apply"); await page.waitForSelector("#rs-undo");
    await load(page); await page.click("#ex-cancel");
    check("Cancel brings Undo restore back", await page.isVisible("#rs-undo"), await box(page));
    await load(page); await page.click("#ex-apply");
    eq("after Replace, the Undo is the example's", [await page.isVisible("#ex-undo"), await page.locator("#rs-undo").count()], [true, 0]);
    await page.click("#ex-undo"); eq("and it works", await held(page), "KO,PG 9");
    await done("one at a time", page);
  });

  job("before the prices arrive", async () => {
    for (const [name, state, want] of [["empty", null, EXAMPLE + " 5000"], ["with holdings", st(), "KO,PG 4321"]]) {
      const page = await open(state);
      let go; const gate = new Promise((ok) => { go = ok; });
      await page.route("**/data/demo.json*", async (r) => { await gate; r.continue(); });
      await page.goto(base, { waitUntil: "domcontentloaded" });
      await load(page);
      like(name + ": it says it is waiting", await page.innerText("#toast"), /loading/i);
      go(); await ready(page); await page.waitForTimeout(100);
      eq(name + ": then it goes on by itself", [await held(page), await page.locator("#ex-apply").count()], [want, state ? 1 : 0]);
      await done("early, " + name, page);
    }
    const page = await open(); await page.route("**/data/demo.json*", (r) => r.abort());
    await page.goto(base); await page.waitForSelector("#tc-rows"); await load(page);
    like("prices that never came: it says what to do", await page.innerText("#toast"), /Load market data first/);
    await page.context().close();
  });

  await Promise.all(jobs);
  await browser.close(); s.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
