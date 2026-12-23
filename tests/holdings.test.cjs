/* Tests: every field of a holding is in view, at any width.
   Run: node tests/holdings.test.cjs   (needs Playwright, npm i -D playwright; no network)

   THE CONTRACT (redesign PR 4, plan approved by the owner 2026-12-23)
     On a desktop the Holdings table shows all its columns with no sideways scrolling, and no figure is cut off.
     On anything narrower each holding is a card: every field in view, each with its label, none on top of another.
     Figures still fit when the web font is missing and the computer draws them wider.
     Both are the same table, so a screen reader still hears rows and cells. Editing, removing and saving work as before. */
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

/* A price is typed only where a test needs one, so the figures are as long as real ones. */
const h = (t, sh, o) => Object.assign({ t, sh, cost: 100, acq: "2026-01-05", acct: "taxable", ovr: "", role: "", tgtLo: "", tgtHi: "", rules: [] }, o);
const LIMITS = { maxStock: 10, maxSector: 30, maxCorr: 0.8, volBudget: 60, ddBudget: 99, addPct: 5 };
const st = (o) => Object.assign({ holdings: [], cash: 0, limits: LIMITS, pick: "", hidden: [], strategy: { horizon: null, sectorTargets: {} }, margin: { loan: "", maint: 30, rate: "" } }, o);
const MIX = { cash: 5000, holdings: [
  h("AAPL", "1234.5678", { cost: "1234.56", acct: "ira", role: "diversifier", tgtLo: "12.5", tgtHi: "17.5" }),
  h("BRK-B", "20", { ovr: "1505.25", role: "speculative" }), h("GOOGL", "15000", { cost: "88.1" }), h("ZZZZ", "3", { cost: "" })] };
const LABELS = ["Ticker", "Shares", "Market value $", "Avg cost $", "Acquired", "Account", "Price $", "Avg daily vol (30d)", "Position % of vol", "Weight", "Role", "Target %"];
const CARD = LABELS.map((x) => x === "Avg daily vol (30d)" ? "Daily vol (30d)" : x === "Position % of vol" ? "% of daily vol" : x);   // short enough for one line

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
const flat = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const openAll = async (state, w, o) => { const p = await open(state, Object.assign({ viewport: { width: w, height: 900 } }, o)); await p.evaluate(() => { document.getElementById("sec-holdings").open = true; }); return p; };
/* What a person can see of the table: is anything outside its box, cut off, or on top of something else? */
const look = (page) => page.evaluate(() => {
  const t = document.getElementById("holdings"), box = t.parentElement, b = box.getBoundingClientRect(), out = [], cut = [], over = [];
  const rows = [...t.querySelectorAll("tbody tr")];
  rows.forEach((tr, n) => {
    const els = [...tr.querySelectorAll("input, select, button")].concat([...tr.querySelectorAll("td")].filter((d) => !d.querySelector("input, select, button")));
    const r = els.map((e) => e.getBoundingClientRect()), id = (k) => n + ":" + (els[k].dataset.f || (els[k].dataset.del != null ? "remove" : "cell " + els[k].cellIndex));
    r.forEach((x, k) => {
      if (x.width < 8 || x.height < 8 || x.left < b.left - 1 || x.right > b.right + 1) out.push(id(k));
      if (els[k].tagName === "INPUT" && els[k].scrollWidth > els[k].clientWidth + 1) cut.push(id(k) + " " + els[k].value);
      r.slice(0, k).forEach((y, m) => { if (x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1) over.push(id(m) + " and " + id(k)); });
    });
  });
  return { scroll: box.scrollWidth - box.clientWidth, out, cut, over };
});
const FINE = { scroll: 0, out: [], cut: [], over: [] };

(async () => {
  const s = await serve(); base = "http://localhost:" + s.address().port + "/";
  browser = await chromium.launch();
  const jobs = [], job = (name, fn) => jobs.push(section(name, fn));

  [1280, 1160].forEach((w) => job("a desktop, " + w + "px", async () => {
    const page = await openAll(st(MIX), w);
    eq(w + "px: every column is in view, nothing cut off", await look(page), FINE);
    eq(w + "px: it is still a table with its headings", (await page.$$eval("#holdings thead th", (l) => l.filter((x) => x.getBoundingClientRect().height > 8).map((x) => x.textContent.trim()))).slice(0, 12), LABELS);
    check(w + "px: one line a holding", (await page.$$eval("#holdings tbody tr", (l) => l.map((r) => r.getBoundingClientRect().height))).every((x) => x < 80), "");
    check(w + "px: the page doesn't scroll sideways", await flat(page), ""); await done(w + "px", page);
  }));

  [1024, 768, 390, 320].forEach((w) => job("cards, " + w + "px", async () => {
    const page = await openAll(st(MIX), w, w < 500 ? { isMobile: true, hasTouch: true } : {});
    eq(w + "px: every field is in view, nothing cut off", await look(page), FINE);
    eq(w + "px: each has its label", await page.$$eval("#holdings tbody tr:first-child td", (l) => l.slice(0, 12).map((d) => getComputedStyle(d, "::before").content.replace(/^"|"$/g, ""))), CARD);
    check(w + "px: the date has room for its year", await page.$eval('#holdings [data-f="acq"]', (e) => e.getBoundingClientRect().width) >= 114, "");
    check(w + "px: the headings row is out of sight", await page.$eval("#holdings thead", (e) => e.getBoundingClientRect().height <= 1), "");
    check(w + "px: the page doesn't scroll sideways", await flat(page), ""); await done(w + "px", page);
  }));

  /* Without the web font the figures are drawn in whatever the computer has, a little wider. Boxes that only just fit cut them off. */
  [["the fallback font", "#holdings * { font-family: 'DejaVu Sans Mono', monospace !important; }"], ["figures 4% wider", "#holdings input { letter-spacing: .32px; }"]].forEach(([n, css]) => job(n, async () => {
    const page = await openAll(st(MIX), 1280); await page.addStyleTag({ content: css }); const bad = {};
    for (const w of [1280, 1160, 1159, 1024, 960, 768, 700, 390, 375, 361, 360, 320]) { await page.setViewportSize({ width: w, height: 900 }); const l = await look(page); if (JSON.stringify(l) !== JSON.stringify(FINE)) bad[w] = l; }
    eq(n + ": nothing cut off at any width", bad, {}); await done(n, page);
  }));

  job("a tablet uses its width", async () => {
    const page = await openAll(st(MIX), 768), r = await page.$$eval("#holdings tbody tr", (l) => l.map((x) => x.getBoundingClientRect().top));
    check("768px: two cards side by side", Math.abs(r[0] - r[1]) < 2 && r[2] > r[0] + 20, JSON.stringify(r)); await done("tablet", page);
  });

  job("a phone: editing", async () => {
    const page = await openAll(st(MIX), 390, { isMobile: true, hasTouch: true }), before = await saved(page), f = (n, i) => page.locator(`#holdings [data-f="${n}"][data-i="${i}"]`);
    const w0 = await page.locator("#holdings tbody tr").nth(1).locator("td").nth(9).innerText();
    await f("sh", 1).tap(); await f("sh", 1).fill("40"); await f("sh", 1).dispatchEvent("change");
    eq("the shares are saved", JSON.parse(await saved(page)).holdings[1].sh, "40"); eq("the value follows", await f("mv", 1).inputValue(), "60210.00");
    not("and the weight", await page.locator("#holdings tbody tr").nth(1).locator("td").nth(9).innerText(), new RegExp("^" + w0.replace(".", "\\.") + "$"));
    like("a typed price still shows the close", await page.innerText("#holdings tbody tr:nth-child(2) .ovr-note"), /Close \$/);
    await f("role", 1).selectOption("core"); eq("a role is saved", JSON.parse(await saved(page)).holdings[1].role, "core");
    const x = await page.locator("#holdings [data-del='0']").boundingBox(); check("Remove is big enough to tap", x.width >= 32 && x.height >= 32, JSON.stringify(x));
    await page.locator("#holdings [data-del='0']").tap(); eq("Remove takes out that holding", JSON.parse(await saved(page)).holdings.map((q) => q.t), ["BRK-B", "GOOGL", "ZZZZ"]);
    await page.tap("#add-row"); eq("a new holding is a card too", await look(page), FINE);
    check("the rest of the page was never rewritten", JSON.parse(await saved(page)).cash === JSON.parse(before).cash, ""); await done("editing", page);
  });

  job("a screen reader", async () => {
    const page = await openAll(st(MIX), 390);
    eq("still a table", await page.getByRole("table").filter({ has: page.locator('[data-f="acct"]') }).count(), 1);
    eq("with rows", await page.locator("#holdings tbody").getByRole("row").count(), 4); eq("and cells", await page.locator("#holdings tbody tr").first().getByRole("cell").count(), 13);
    like("a card says which holding Remove takes out", await page.locator("#holdings [data-del='1']").getAttribute("aria-label"), /BRK-B/); await done("reader", page);
  });

  job("nothing to show", async () => {
    const page = await openAll(null, 390); like("no holdings: one line, no labels", await page.innerText("#holdings"), /No holdings yet/);
    eq("no label on it", await page.$eval("#holdings td", (d) => getComputedStyle(d, "::before").content), "none"); check("no sideways scroll", await flat(page), "");
    const two = await openAll(st(MIX), 1280), b = await saved(two); await two.setViewportSize({ width: 390, height: 800 }); eq("turning a table into cards works live", await look(two), FINE); eq("and saves nothing", await saved(two), b);
    await done("empty", page); await done("resize", two);
  });

  await Promise.all(jobs);
  await browser.close(); s.close();
  results.forEach((r) => console.log((r.ok ? "ok    " : "FAIL  ") + r.name + (r.ok ? "" : "\n      " + r.detail)));
  const bad = results.filter((r) => !r.ok).length;
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
