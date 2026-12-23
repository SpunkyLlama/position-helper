/* Tests: a new user sets their own rules first, and the horizon sets the starting months.
   Run: node tests/firstrun.test.cjs   (needs Playwright, npm i -D playwright)

   THE CONTRACT (plan approved by the owner, 2026-12-23)
     Card (#setup), only in a browser with nothing saved: five limits, the maintenance rate and the horizon, prefilled.
       "Use these numbers" saves and closes it; a number that can't work saves nothing. "Skip for now" closes it.
     state.setup is "open" or "skipped" until the user confirms, then it is removed. Data and backups without it count as
       confirmed. "These are my limits" or changing any limit in the Balance limits panel confirms too.
     Until confirmed, messages say "the starting 10% per-stock limit", not "your". The checks themselves are the same.
     Horizon: short opens Test changes, What if and Compare plans at 6 months, long at 36, not chosen at 12: on load, when
       it changes, after a restore and after Undo restore. */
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
const LIM = { maxStock: 10, maxSector: 30, maxCorr: 0.8, volBudget: 20, ddBudget: 35, addPct: 5 };
// Breaks every kind of limit: one stock, a sector, correlation, swing, review point and the maintenance rate.
const BUSY = [H("NVDA", 100, 90), H("MSFT", 60, 300), H("AAPL", 60, 150)];
const st = (o) => Object.assign({ holdings: BUSY, cash: 0, limits: Object.assign({}, LIM, { maxCorr: 0.3, volBudget: 10 }), pick: "0", hidden: [], strategy: { horizon: null, sectorTargets: {}, etfSplits: {} }, margin: { loan: "", maint: 30, rate: "" } }, o);
const horizon = (h, o) => st(Object.assign({ strategy: { horizon: h, sectorTargets: {}, etfSplits: {} } }, o));
const file = (state) => JSON.stringify({ app: "position-helper", kind: "backup", version: 1, saved: "2026-12-22T15:00:00.000Z", state, journal: [] });

async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}
let browser, base;
async function ready(page) { await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0 && document.querySelector("#tc-rows")); }
async function open(state, o) {
  const page = await (await browser.newContext(Object.assign({ viewport: { width: 1280, height: 1000 } }, o))).newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = []; page.on("pageerror", (e) => page.errs.push(e.message)); page.setDefaultTimeout(4000);
  await page.goto(base);
  if (state) { await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(state)]); await page.reload(); }
  await ready(page);
  return page;
}
const done = async (name, page) => { check(name + ": no page errors", !page.errs.length, page.errs.join("; ")); await page.context().close(); };
const saved = async (page) => JSON.parse(await page.evaluate((k) => localStorage.getItem(k), KEY));
const card = async (page) => (await page.locator("#setup h2").count()) === 1;
const months = async (page) => [await page.inputValue("#tc-mo"), await page.evaluate(() => { location.hash = "decide"; return new Promise((r) => setTimeout(() => { const v = document.getElementById("wi-mo").value; location.hash = "portfolio"; setTimeout(() => r(v), 50); }, 80)); })];
const OWN = /\byour (?:[\d.]+%? )?(?:per-stock |sector )?(?:limits?\b|review point|maintenance requirement)/gi, START = /\bthe starting (?:[\d.]+%? )?(?:per-stock |sector )?(?:limits?\b|review point|maintenance requirement)/gi;
// Every panel that names a limit, on all three tabs, with a change being tested.
async function words(page) {
  await page.fill(".tc-t", "NVDA"); await page.fill(".tc-amt", "10"); await page.dispatchEvent(".tc-amt", "change"); await page.waitForTimeout(80);
  let out = "";
  for (const id of ["#balance", "#tchanges", "#pwhatif"]) out += await page.innerText(id) + "\n";
  await page.click("#t-decide"); await page.fill("#wi-add", "50"); await page.waitForTimeout(80);
  for (const id of ["#autoflags", "#plans-panel", "#whatif-panel"]) out += await page.innerText(id) + "\n";
  await page.click("#t-screen"); await page.waitForTimeout(80); out += await page.innerText("#cands");
  await page.click("#t-portfolio");
  return out;
}

(async () => {
  const s = await serve(); base = "http://localhost:" + s.address().port + "/";
  browser = await chromium.launch();

  await section("who sees it", async () => {
    let page = await open();
    check("an empty browser sees the card", await card(page), "no card");
    like("it says the numbers are a starting point, not advice", await page.innerText("#setup"), /starting point, not advice/);
    eq("prefilled", [await page.inputValue("#su-maxStock"), await page.inputValue("#su-maxSector"), await page.inputValue("#su-maxCorr"), await page.inputValue("#su-volBudget"), await page.inputValue("#su-ddBudget"), await page.inputValue("#su-maint"), await page.inputValue("#su-horizon")], ["10", "30", "0.8", "20", "35", "30", ""]);
    eq("nothing is saved by looking", await page.evaluate((k) => localStorage.getItem(k), KEY), null);
    await page.fill("#su-maxStock", "8"); await page.click("#load-example");
    eq("the rest of the page works, and the card keeps what was typed", [await card(page), await page.inputValue("#su-maxStock"), (await saved(page)).holdings.length > 0], [true, "8", true]);
    await page.reload(); await ready(page);
    check("an unfinished setup is still there after a reload", await card(page), "gone");
    await done("empty", page);
    for (const [n, state] of [["with holdings", st()], ["without holdings", st({ holdings: [] })], ["from an old version", { holdings: BUSY }]]) {
      page = await open(state); check("saved data " + n + ": no card, and no gap where it was", !(await card(page)) && !(await page.isVisible("#setup")), "card shown"); await done(n, page);
    }
  });

  await section("use these numbers", async () => {
    const page = await open();
    for (const [id, bad] of [["maxStock", "0"], ["maxSector", "150"], ["maxCorr", "1.2"], ["volBudget", ""], ["ddBudget", "-5"], ["maint", "100"]]) {
      const good = await page.inputValue("#su-" + id);
      await page.fill("#su-" + id, bad); await page.click("#su-ok");
      check("refused: " + id + " = " + JSON.stringify(bad), (await card(page)) && (await page.innerText("#su-err")).length > 0 && (await page.evaluate((k) => localStorage.getItem(k), KEY)) === null && (await page.getAttribute("#su-" + id, "aria-invalid")) === "true", "accepted");
      await page.fill("#su-" + id, good);
    }
    for (const [id, v] of [["maxStock", "7"], ["maxSector", "25"], ["maxCorr", "0.6"], ["volBudget", "15"], ["ddBudget", "20"], ["maint", "40"]]) await page.fill("#su-" + id, v);
    await page.selectOption("#su-horizon", "short"); await page.click("#su-ok");
    check("the card closes", !(await card(page)), "still open");
    let x = await saved(page);
    eq("every value is saved, and setup is over", [x.limits, x.margin.maint, x.strategy.horizon, "setup" in x], [{ maxStock: 7, maxSector: 25, maxCorr: 0.6, volBudget: 15, ddBudget: 20, addPct: 5 }, 40, "short", false]);
    eq("the panels show them", [await page.inputValue("#l-maxStock"), await page.inputValue("#l-ddBudget"), await page.inputValue("#m-maint"), await page.inputValue("#horizon")], ["7", "20", "40", "short"]);
    eq("the short horizon applies at once", await page.inputValue("#tc-mo"), "6");
    await page.reload(); await ready(page);
    eq("still set after a reload", [await card(page), await page.inputValue("#l-maxStock"), await page.inputValue("#tc-mo")], [false, "7", "6"]);
    await done("use", page);
  });

  await section("wording", async () => {
    const margin = { loan: "52000", maint: 60, rate: "" };
    let page = await open(st({ margin, setup: "skipped" }));
    const a = await words(page);
    eq("skipped: nothing says \"your\" limit", a.match(OWN), null);
    check("skipped: messages say \"the starting\"", (a.match(START) || []).length >= 10, "found " + (a.match(START) || []).length);
    for (const re of [/over the starting 10% per-stock limit/, /over the starting 30% sector limit/, /over the starting 10% limit/, /past the starting 35% review point/, /under the starting 60% maintenance requirement/]) like("skipped", a, re);
    like("the limits panel says so", await page.innerText("#limits-start"), /starting numbers/);
    await page.click("#limits-ok");
    eq("\"These are my limits\" confirms", ["setup" in (await saved(page)), await page.innerText("#limits-start")], [false, ""]);
    await page.reload(); await ready(page);
    const b = await words(page);
    eq("confirmed: nothing says \"the starting\"", b.match(START), null);
    const A = a.split("\n"), B = b.replace(OWN, (m) => m.replace(/^your/i, "the starting")).split("\n"), at = A.findIndex((l, i) => l !== B[i]);
    check("the checks are the same either way", at < 0 && A.length === B.length, "line " + at + ": " + JSON.stringify([A[at], B[at]]).slice(0, 400));
    await done("wording", page);
    page = await open(st({ setup: "skipped" }));
    await page.fill("#l-maxSector", "45"); await page.dispatchEvent("#l-maxSector", "change");
    eq("changing a limit confirms", ["setup" in (await saved(page)), /over your 10% per-stock limit/.test(await page.innerText("#balance"))], [false, true]);
    await done("edit confirms", page);
    page = await open();
    await page.click("#su-skip");
    eq("Skip for now: closed, saved as skipped, limits kept", [await card(page), (await saved(page)).setup, (await saved(page)).limits], [false, "skipped", LIM]);
    await page.reload(); await ready(page);
    eq("... and it doesn't come back", [await card(page), await page.isVisible("#limits-ok")], [false, true]);
    await done("skip", page);
    const app = fs.readFileSync(path.join(DOCS, "app.js"), "utf8"), left = app.split("\n").map((l, i) => [i + 1, l]).filter((x) => /your " \+ (L|Lm|max|margin|d\.margin|state\.limits|cap)\b/.test(x[1])).map((x) => x[0]);
    eq("no message in app.js has \"your\" typed in before a limit", left, []);
  });

  await section("horizon", async () => {
    for (const [h, m] of [["short", "6"], ["long", "36"], [null, "12"]]) { const page = await open(horizon(h)); eq("on load, " + h, await months(page), [m, m]); await done("" + h, page); }
    const page = await open(horizon(null));
    await page.selectOption("#horizon", "long");
    eq("when it changes", await months(page), ["36", "36"]);
    like("past 12 months: a caution", await (async () => { await page.fill(".tc-t", "NVDA"); await page.fill(".tc-amt", "1"); await page.dispatchEvent(".tc-amt", "change"); return page.innerText("#tchanges"); })(), /one year of price history/);
    await page.fill("#tc-mo", "3"); await page.dispatchEvent("#tc-mo", "change");
    check("up to 12 months: none", !/one year of price history/.test(await page.innerText("#tchanges")), "shown");
    await page.fill("#cash", "5"); await page.press("#cash", "Tab");
    eq("your own months stay when something else changes", await page.inputValue("#tc-mo"), "3");
    await page.setInputFiles("#restore-file", { name: "b.json", mimeType: "application/json", buffer: Buffer.from(file(horizon("short"))) }); await page.click("#rs-apply");
    eq("after a restore", await months(page), ["6", "6"]);
    await page.click("#rs-undo");
    eq("after Undo restore", await months(page), ["36", "36"]);
    check("the page no longer says the horizon is unused", !/nothing uses it/.test(await page.innerText("#strategy-panel")), "");
    await done("horizon", page);
  });

  await section("with a backup", async () => {
    const page = await open();
    const put = async (state) => { await page.setInputFiles("#restore-file", { name: "b.json", mimeType: "application/json", buffer: Buffer.from(file(state)) }); await page.waitForSelector("#rs-apply"); };
    check("the card offers it", (await page.locator('#setup label[for="restore-file"]').count()) === 1, "no link");
    await put(st());
    check("the preview is scrolled into view", await page.$eval("#rs-apply", (e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), await page.$eval("#rs-apply", (e) => JSON.stringify([e.getBoundingClientRect().top, innerHeight, scrollY])));
    await page.click("#rs-apply");
    eq("an older backup counts as confirmed", [await card(page), "setup" in (await saved(page))], [false, false]);
    await page.click("#rs-undo");
    eq("Undo brings the card back", [await card(page), (await saved(page)).setup], [true, "open"]);
    await put(st({ setup: "skipped" })); await page.click("#rs-apply");
    eq("one from a user who skipped stays skipped", [await card(page), (await saved(page)).setup, await page.isVisible("#limits-ok")], [false, "skipped", true]);
    await put(st()); await page.click("#rs-apply"); await page.click("#rs-undo");
    eq("Undo back to skipped", (await saved(page)).setup, "skipped");
    await page.click("#limits-ok"); await put(st({ setup: "skipped" })); await page.click("#rs-apply"); await page.click("#rs-undo");
    eq("Undo back to confirmed", ["setup" in (await saved(page)), await page.innerText("#limits-start")], [false, ""]);
    await put(st({ setup: "<img src=x>" })); await page.click("#rs-apply");
    eq("an unknown setup value is ignored", "setup" in (await saved(page)), false);
    await done("backup", page);
  });

  await section("phone", async () => {
    const page = await open(null, { viewport: { width: 390, height: 844 } });
    check("no sideways page scroll", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "");
    eq("every box has a label", await page.$$eval("#setup input, #setup select", (l) => l.filter((e) => !e.labels.length).length), 0);
    await done("phone", page);
  });

  await browser.close(); s.close();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)));
  console.log("\n" + (results.length - bad.length) + " passed, " + bad.length + " failed");
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
