/* Tests: the title with your name, and the summary in its own box.
   Run: node tests/name.test.cjs   (needs Playwright, npm i -D playwright; no network)

   THE CONTRACT (asked for by the owner, 2026-12-24)
     The Portfolio tab is titled "<name>'s Portfolio", or "Your Portfolio" with no name. You type the name; the app never guesses one.
     It is saved in this browser with everything else, goes into a backup file and comes back from one. Nothing else saved changes.
     A blank name removes it. It is text, never markup, and at most 40 characters.
     The summary is a box titled "Summary" that holds the headline, its lines and the three figures. An empty portfolio has no Summary title.
     The app calls itself a decision tool, not a learning tool. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const KEY = "position-helper-v2";
const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: ok ? "" : detail });
const eq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), "got " + JSON.stringify(got) + ", want " + JSON.stringify(want));
const like = (name, got, re) => check(name, re.test(got || ""), "got " + JSON.stringify(got) + ", want " + re);
const not = (name, got, re) => check(name, got != null && !re.test(got), "got " + JSON.stringify(got) + ", don't want " + re);

function serve() {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      let p = path.normalize(path.join(DOCS, decodeURIComponent(req.url.split("?")[0])));
      if (!p.startsWith(DOCS)) { res.writeHead(403); return res.end(); }
      if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, "index.html");
      if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "Content-Type": MIME[path.extname(p)] || "application/octet-stream" });
      fs.createReadStream(p).pipe(res);
    }).listen(0, () => resolve(s));
  });
}

/* Typed prices of $100, so a weight is just shares over the total and doesn't move with the price data. */
const h = (t, sh, o) => Object.assign({ t, sh, cost: 100, acq: "2026-01-05", acct: "taxable", ovr: 100, role: "", tgtLo: "", tgtHi: "", rules: [] }, o);
const LIMITS = { maxStock: 10, maxSector: 30, maxCorr: 0.8, volBudget: 60, ddBudget: 99, addPct: 5 };
const st = (o) => Object.assign({ holdings: [], cash: 0, limits: LIMITS, pick: "", hidden: [], strategy: { horizon: null, sectorTargets: {} }, margin: { loan: "", maint: 30, rate: "" } }, o);
/* AAPL 40%, JPM 20%, XOM 5%, cash 35%: over on two stocks and on Technology. AAPL is 4 times its limit, Technology 1.33. */
const TWO = { holdings: [h("AAPL", 40), h("JPM", 20), h("XOM", 5)], cash: 3500 };
const CALM = { holdings: [h("AAPL", 5), h("JPM", 5), h("XOM", 5)], cash: 8500 };

let browser, base;
async function open(state, o) {
  const page = await (await browser.newContext(Object.assign({ viewport: { width: 1280, height: 900 } }, o))).newPage();
  page.errs = []; page.on("pageerror", (e) => page.errs.push(e.message)); page.setDefaultTimeout(3000);
  await page.goto(base);
  if (state) { await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(state)]); await page.reload(); }
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0 && document.querySelector("#tc-rows"));
  return page;
}
const done = async (name, page) => { check(name + ": no page errors", !page.errs.length, page.errs.join("; ")); await page.context().close(); };
const section = async (name, fn) => { try { await fn(); } catch (e) { check(name, false, "stopped: " + String(e.message).split("\n")[0]); } };
const saved = (page) => page.evaluate((k) => localStorage.getItem(k), KEY);
const top = async (page, sel) => { const b = await page.locator(sel).first().boundingBox(); return b ? Math.round(b.y) : null; };
const flat = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

(async () => {
  const s = await serve(); base = "http://localhost:" + s.address().port + "/";
  browser = await chromium.launch();
  const jobs = [], job = (name, fn) => jobs.push(section(name, fn));

  const who = (page) => page.innerText("#who-h"), name = async (page) => JSON.parse(await saved(page)).name;
  const type = async (page, v) => { await page.click("#who-edit"); await page.fill("#who-name", v); await page.click("#who-save"); };

  job("the title", async () => {
    const page = await open(st(TWO)), before = await saved(page);
    eq("no name yet", await who(page), "Your Portfolio"); eq("the button says what it does", await page.innerText("#who-edit"), "Add your name"); check("the box is closed", !(await page.isVisible("#who-name")), "");
    await page.click("#who-edit"); check("the title and its button make way", !(await page.isVisible("#who-h")) && !(await page.isVisible("#who-edit")), ""); eq("the cursor is in the box", await page.evaluate(() => document.activeElement.id), "who-name");
    await page.fill("#who-name", "Nobody"); await page.press("#who-name", "Escape"); eq("Escape changes nothing", [await who(page), await saved(page)], ["Your Portfolio", before]); eq("and the keyboard is back on the button", await page.evaluate(() => document.activeElement.id), "who-edit");
    await page.click("#who-edit"); eq("nor is it kept in the box", await page.inputValue("#who-name"), ""); await page.fill("#who-name", "  Chris "); await page.press("#who-name", "Enter");
    eq("Enter saves it, trimmed", await who(page), "Chris's Portfolio"); eq("the button changes", await page.innerText("#who-edit"), "Edit name"); check("the box closes", !(await page.isVisible("#who-name")), "");
    const a = JSON.parse(await saved(page)), b = await page.evaluate((x) => { const P = window.PositionHelper, y = P.makeBackup(); y.state = JSON.parse(x); y.state.strategy.etfSplits = {}; return JSON.parse(JSON.stringify(P.readBackup(JSON.stringify(y)).state)); }, before); eq("only the name is added to what is saved", [a.name, Object.keys(a).filter((k) => k !== "name").map((k) => [k, a[k]])], ["Chris", Object.keys(b).map((k) => [k, b[k]])]);
    await page.reload(); await page.waitForSelector("#balance .bars"); eq("a reload keeps it", await who(page), "Chris's Portfolio");
    await page.click("#who-edit"); eq("editing starts from it", await page.inputValue("#who-name"), "Chris"); await page.click("#who-cancel"); eq("Cancel keeps it", await who(page), "Chris's Portfolio");
    for (const t of ["decide", "screen", "journal"]) { await page.click("#t-" + t); check("hidden on " + t, !(await page.isVisible("#who-h")), "shown"); } await page.click("#t-portfolio"); check("back on Portfolio", await page.isVisible("#who-h"), "");
    await type(page, "   "); eq("a blank name removes it", [await who(page), await name(page)], ["Your Portfolio", undefined]);
    await type(page, "<img src=x onerror=window.pwned=1>"); like("it is text", await who(page), /^<img src=x/); check("never markup", !(await page.$("#who img")) && !(await page.evaluate(() => window.pwned)), "");
    await type(page, "x".repeat(60)); eq("40 characters at most", (await name(page)).length, 40); await done("title", page);
  });

  job("junk in what is saved", async () => { for (const v of [5, null, {}, ["x"]]) { const page = await open(st(Object.assign({ name: v }, TWO))); eq("a name of " + JSON.stringify(v), await who(page), "Your Portfolio"); await done("junk", page); } });

  job("backup", async () => {
    const page = await open(st(Object.assign({ name: "Chris" }, TWO))), r = await page.evaluate(() => { const P = window.PositionHelper, b = P.makeBackup(), put = (n) => JSON.stringify(Object.assign({}, b, { state: Object.assign({}, b.state, { name: n }) })), read = (n) => { const x = P.readBackup(put(n)); return [x.error, x.state.name, x.dropped]; }; return [b.state.name, read("Chris"), read(undefined), read(7), read("y".repeat(60))[1].length]; });
    eq("in the file, and read back", r.slice(0, 2), ["Chris", [null, "Chris", 0]]); eq("a file from before names", r[2].map((x) => x == null ? null : x), [null, null, 0]); eq("a bad one is left out and counted", r[3].map((x) => x == null ? null : x), [null, null, 1]); eq("a long one is cut", r[4], 40);
    const file = await page.evaluate(() => { const b = window.PositionHelper.makeBackup(); b.state.name = "Ana"; return JSON.stringify(b); });
    await page.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; }));
    await page.setInputFiles("#restore-file", { name: "b.json", mimeType: "application/json", buffer: Buffer.from(file) }); await page.click("#rs-apply"); eq("Restore shows the new name", await who(page), "Ana's Portfolio");
    await page.click("#rs-undo"); eq("Undo restore puts the old one back", await who(page), "Chris's Portfolio"); await done("backup", page);
  });

  job("the summary box", async () => {
    let page = await open(st(TWO)); eq("it has a title", await page.innerText("#summary h2"), "Summary"); eq("then the headline", await page.innerText("#sum-h"), "You're over 3 of your limits");
    eq("and the three figures", await page.$$eval("#summary .sum-fact dt", (l) => l.map((x) => x.textContent)), ["Portfolio", "Yearly swing", "Acts like"]);
    const box = await page.$eval("#summary", (e) => { const c = getComputedStyle(e); return [parseFloat(c.borderTopWidth) > 0, parseFloat(c.paddingLeft) >= 10]; }); eq("drawn as a box", box, [true, true]);
    const y = await Promise.all(["#who-h", "#summary", "#buy"].map((s) => top(page, s))); check("title, box, then the purchase box", y[0] < y[1] && y[1] < y[2], JSON.stringify(y)); await done("box", page);
    page = await open(); eq("nothing owned: no Summary title", await page.locator("#summary h2").count(), 0); eq("the question stays", await page.innerText("#sum-h"), "What do you own?"); await done("empty", page);
  });

  job("on a phone", async () => {
    for (const w of [320, 360, 390, 430]) { const page = await open(st(Object.assign({ name: "Maximiliana-Alexandrina Featherstonehaugh" }, TWO)), { viewport: { width: w, height: 740 }, isMobile: true, hasTouch: true });
      const g = await page.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return [r("#buy").top - r(".band").bottom, r("#balance").top - r("#buy").bottom].map(Math.round); }); check(w + ": the boxes don't touch the header or each other", g.every((x) => x >= 8), JSON.stringify(g)); check(w + ": a long name fits", await flat(page), ""); await page.click("#who-edit"); check(w + ": and so does its box", await flat(page), "");
      const f = await page.$$eval("#who-name, #who-save, #who-cancel", (l) => l.every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.height >= 24; })); check(w + ": every control in view", f, ""); await done("phone " + w, page); }
  });

  job("wording", async () => { const page = await open(st(TWO)), t = await page.evaluate(() => document.body.textContent); not("not a learning tool", t, /learning tool/i); eq("a decision tool, in the how-to and at the foot of the page", (t.match(/decision tool, not financial advice/gi) || []).length, 2); not("nor in the README", fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8"), /learning tool/i); await done("wording", page); });

  await Promise.all(jobs);
  await browser.close(); s.close();
  results.forEach((r) => console.log((r.ok ? "ok    " : "FAIL  ") + r.name + (r.ok ? "" : "\n      " + r.detail)));
  const bad = results.filter((r) => !r.ok).length;
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
