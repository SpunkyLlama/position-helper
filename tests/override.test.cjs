/* Tests for the typed price override and the latest-close note.
   Run: node tests/override.test.cjs   (needs Playwright, npm i -D playwright)

   THE CONTRACT (decided 2026-12-20: a typed price always wins, but the app shows the newer close)
     evaluate() rows gain close (the bundle's latest close, or null when the ticker has no data) and ovrUsed
     (true when a typed price above 0 sets the price). price and value still use the typed price.
     In the Holdings table, a row whose typed price is in use and whose ticker has a close shows
     <span class="ovr-note"> under the Price input with that close and the bundle's as-of date
     ("Close $755.94 on 2026-12-02"). No note without a typed price, or without a close. */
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

const H = (t, ovr) => ({ t, sh: "100", cost: "80", acq: "2025-01-02", acct: "taxable", ovr: ovr || "" });
// AAPL typed at $200, MSFT on its close, ZZZZ (no data) typed at $50.
const SAVED = { holdings: [H("AAPL", "200"), H("MSFT"), H("ZZZZ", "50")], cash: 0, limits: LIMITS, pick: "0", hidden: [] };

async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}

(async () => {
  const server = await serve();
  const base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  const errs = [];
  page.on("pageerror", (e) => errs.push(e.message));
  page.setDefaultTimeout(5000);
  await page.goto(base);
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(SAVED)]);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.waitForSelector("#holdings tbody tr");

  // The page loads the demo bundle (no saved bundle in this fresh browser); its as-of date is the close's date.
  const asOf = JSON.parse(fs.readFileSync(path.join(DOCS, "data", "demo.json"), "utf8")).asOf;
  check("the demo bundle has an as-of date", /^\d{4}-\d{2}-\d{2}$/.test(asOf || ""), String(asOf));

  await section("evaluate", async () => {
    const r = await page.evaluate((s) => {
      const e = window.PositionHelper.evaluate({ holdings: s.holdings, cash: 0, limits: s.limits });
      return e.rows.map((x) => ({ t: x.t, price: x.price, value: x.value, close: x.close, ovrUsed: x.ovrUsed }));
    }, SAVED);
    const [a, m, z] = r;
    check("AAPL: typed $200 still sets price and value", a.price === 200 && a.value === 20000, JSON.stringify(a));
    check("AAPL: close is the bundle's close, not the typed price", typeof a.close === "number" && a.close > 0 && a.close !== 200, JSON.stringify(a));
    check("AAPL: ovrUsed is true", a.ovrUsed === true, JSON.stringify(a));
    check("MSFT: no typed price, so ovrUsed is false and price is the close", m.ovrUsed === false && m.price === m.close && m.close > 0, JSON.stringify(m));
    check("ZZZZ: no data, so close is null and the typed $50 is used", z.close === null && z.ovrUsed === true && z.price === 50, JSON.stringify(z));
  });

  await section("holdings table", async () => {
    const cells = await page.evaluate(() => Array.from(document.querySelectorAll("#holdings tbody tr")).map((tr) => {
      const n = tr.querySelector(".ovr-note");
      return n ? n.textContent : null;
    }));
    const close = await page.evaluate(() => window.PositionHelper.evaluate({ holdings: [{ t: "AAPL", sh: "1" }] }).rows[0].close);
    const want = "$" + (close || 0).toFixed(2);
    check("AAPL row shows a note with the latest close", cells[0] != null && cells[0].includes(want), String(cells[0]) + " (want " + want + ")");
    check("AAPL note gives the as-of date", cells[0] != null && cells[0].includes(asOf), String(cells[0]));
    check("MSFT row (no typed price) has no note", cells[1] === null, String(cells[1]));
    check("ZZZZ row (no close) has no note", cells[2] === null, String(cells[2]));
  });

  await section("clearing the typed price removes the note", async () => {
    await page.fill('#holdings input[data-f="ovr"][data-i="0"]', "");
    await page.dispatchEvent('#holdings input[data-f="ovr"][data-i="0"]', "change");
    await page.waitForTimeout(100);
    const n = await page.$$eval("#holdings tbody tr:first-child .ovr-note", (x) => x.length);
    check("no note once AAPL's typed price is cleared", n === 0, n + " notes");
  });

  check("no page errors", errs.length === 0, errs.join(" | "));
  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
