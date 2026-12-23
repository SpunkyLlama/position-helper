/* Tests for evaluate(): the whole-portfolio measures as a pure function, step 1 of the
   portfolio strategy and what-if design.
   Run: node tests/evaluate.test.cjs   (needs Playwright, npm i -D playwright)
   Uses the committed demo bundle and the Magnificent 7 drift fixture (NVDA 40%, Technology 60%).

   RED ON PURPOSE. Every check fails on main until evaluate() exists. The work is yours:

   THE CONTRACT these tests hold you to
     window.PositionHelper.evaluate({ holdings, cash, limits })
       holdings: the same objects the app stores ({ t, sh, cost, acq, acct, ovr, rules? })
       cash:     a number
       limits:   { maxStock, maxSector, maxCorr, volBudget, ddBudget, addPct }
     returns what derive() returns today: { rows, total, invested, sectors, pv, assumed, flags, pairs }
     and must be PURE: it reads its arguments and the loaded market data only. It never reads or
     writes `state`, never saves, never renders, and never changes the objects it is given.

   HOW (one way)
     1. In docs/app.js, copy derive() to evaluate(p) and replace each read of state.holdings,
        state.cash and state.limits with p.holdings, p.cash and p.limits.
     2. Make derive() a one-liner that calls evaluate() with state's values, so every existing
        screen goes through the new function. Nothing on the page should change.
     3. Expose it for tests (and later the what-if panel): window.PositionHelper = { evaluate: evaluate };
   Things to decide:
     - Should evaluate() fill in missing limits from DEFAULT_LIMITS, or require all of them?
     - derive() rows carry `idx` (the row's position in state.holdings). Keep it, or does a
       what-if row need something else to point back to the holding?
   Check 2 is the safety net: it compares your function with what the page already shows. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };

const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail: ok ? "" : detail });
const near = (a, b, tol) => typeof a === "number" && Math.abs(a - b) <= (tol == null ? 1e-9 : tol);

// Same static server as the other test files: the app fetches docs/data/*.json, which a file:// URL cannot do.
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

// The drift fixture as the app stores it, parsed here rather than read from the app.
function fixtureHoldings() {
  const lines = fs.readFileSync(path.join(__dirname, "magnificent7-drift.csv"), "utf8").trim().split(/\r?\n/).slice(1);
  return lines.map((l) => { const c = l.split(","); return { t: c[0], sh: c[1], cost: c[2], acq: c[3], acct: c[4], ovr: c[5] }; });
}
const LIMITS = { maxStock: 10, maxSector: 30, maxCorr: 0.8, volBudget: 20, ddBudget: 35, addPct: 5 };

async function fresh(browser, base) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.click("#su-ok"); // first run (step 8): confirm the limits, so the page says "your" as evaluate() does
  await page.setInputFiles("#import-file", { name: "h.csv", mimeType: "text/csv", buffer: fs.readFileSync(path.join(__dirname, "magnificent7-drift.csv")) });
  await page.waitForSelector("#balance .bars");
  return page;
}

// Calls evaluate in the page. Returns { missing: true } when it does not exist yet, so checks fail with a clear message.
function evaluate(page, p) {
  return page.evaluate((p) => {
    const ph = window.PositionHelper;
    if (!ph || typeof ph.evaluate !== "function") return { missing: true };
    const r = ph.evaluate(p);
    return JSON.parse(JSON.stringify(r));
  }, p);
}
const MISSING = "window.PositionHelper.evaluate is not defined yet";

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();
  const page = await fresh(browser, base);

  // 1. It exists.
  const exists = await page.evaluate(() => !!(window.PositionHelper && typeof window.PositionHelper.evaluate === "function"));
  check("evaluate is exposed as window.PositionHelper.evaluate", exists, MISSING);

  // 2. Same numbers as the page. Hand-worked: $100,000 total, NVDA $40,000 = 40%, each other stock 10%;
  //    Technology (AAPL, MSFT, NVDA) 60%, Communication 20%, Consumer Discretionary 20%.
  {
    const r = await evaluate(page, { holdings: fixtureHoldings(), cash: 0, limits: LIMITS });
    if (r.missing) check("drift fixture: same numbers as the page", false, MISSING);
    else {
      const w = Object.fromEntries(r.rows.map((x) => [x.t, x.w]));
      check("drift fixture: total is $100,000", near(r.total, 100000), "got " + r.total);
      check("drift fixture: NVDA weight 40%", near(w.NVDA, 0.4), "got " + w.NVDA);
      check("drift fixture: AAPL weight 10%", near(w.AAPL, 0.1), "got " + w.AAPL);
      check("drift fixture: Technology 60%", near(r.sectors.Technology, 0.6), "got " + r.sectors.Technology);
      check("drift fixture: Communication 20%", near(r.sectors.Communication, 0.2), "got " + r.sectors.Communication);

      // The page renders bars as "label ... 40.0%". Every bar must match evaluate() to one decimal.
      const bars = await page.$$eval("#balance .bar-row", (rs) => rs.map((x) => [x.querySelector(".bar-label").textContent, x.querySelector(".bar-val").textContent]));
      const mine = Object.assign({}, w, r.sectors), off = bars.filter(([k, v]) => !(k in mine) || (mine[k] * 100).toFixed(1) + "%" !== v);
      check("drift fixture: every Balance bar matches evaluate()", bars.length > 0 && off.length === 0, "mismatched: " + JSON.stringify(off));

      // Limit flags: the page's list must be exactly evaluate()'s non-filing flags, in order.
      const pageFlags = await page.$$eval("#balance ul.flags", (uls) => Array.from(uls[0].querySelectorAll("li")).map((li) => li.textContent));
      const myFlags = r.flags.filter((f) => f.k !== "filing" && f.k !== "rule").map((f) => f.msg);
      const sameFlags = myFlags.length ? JSON.stringify(myFlags) === JSON.stringify(pageFlags) : pageFlags.length === 1 && /Every limit/.test(pageFlags[0]);
      check("drift fixture: limit flags match the page", sameFlags, "page " + JSON.stringify(pageFlags) + "\n        evaluate " + JSON.stringify(myFlags));

      // Volatility: the page prints pct(pv) to one decimal in the Risk list.
      const volText = await page.$$eval("#balance dl.stats dd", (dds) => dds[0].textContent);
      check("drift fixture: estimated volatility matches the page", r.pv != null && volText.indexOf((r.pv * 100).toFixed(1) + "%") === 0, "page " + volText + ", evaluate " + r.pv);
    }
  }

  // 3. Pure: a what-if must not touch the saved portfolio, the page, or its own input.
  {
    const saved = await page.evaluate(() => localStorage.getItem("position-helper-v2"));
    const barsBefore = await page.innerHTML("#balance");
    const input = { holdings: fixtureHoldings().concat([{ t: "XOM", sh: "100", cost: "90", acq: "", acct: "taxable", ovr: "100" }]), cash: 5000, limits: LIMITS };
    const inputCopy = JSON.stringify(input);
    const r = await page.evaluate((p) => {
      const ph = window.PositionHelper;
      if (!ph || typeof ph.evaluate !== "function") return { missing: true };
      ph.evaluate(p);
      return { after: JSON.stringify(p) };
    }, input);
    if (r.missing) check("pure: leaves state, page and input alone", false, MISSING);
    else {
      check("pure: saved portfolio unchanged", (await page.evaluate(() => localStorage.getItem("position-helper-v2"))) === saved, "localStorage changed");
      check("pure: Balance panel unchanged", (await page.innerHTML("#balance")) === barsBefore, "the page re-rendered");
      check("pure: input object unchanged", r.after === inputCopy, "evaluate() changed its argument");
    }
  }

  // 4. What-if arithmetic. Trim NVDA to 200 shares: total $80,000, NVDA 25%, Technology 50%.
  //    Add 100 XOM at a $100 override and $5,000 cash to the untrimmed fixture: total $115,000, XOM 8.70%, Energy 8.70%.
  {
    const trimmed = fixtureHoldings().map((h) => (h.t === "NVDA" ? Object.assign({}, h, { sh: "200" }) : h));
    const a = await evaluate(page, { holdings: trimmed, cash: 0, limits: LIMITS });
    if (a.missing) check("what-if: trim NVDA to 200 shares", false, MISSING);
    else {
      const w = Object.fromEntries(a.rows.map((x) => [x.t, x.w]));
      check("what-if trim: total $80,000", near(a.total, 80000), "got " + a.total);
      check("what-if trim: NVDA 25%", near(w.NVDA, 0.25), "got " + w.NVDA);
      check("what-if trim: Technology 50%", near(a.sectors.Technology, 0.5), "got " + a.sectors.Technology);
    }
    const added = fixtureHoldings().concat([{ t: "XOM", sh: "100", cost: "90", acq: "", acct: "taxable", ovr: "100" }]);
    const b = await evaluate(page, { holdings: added, cash: 5000, limits: LIMITS });
    if (b.missing) check("what-if: add 100 XOM with $5,000 cash", false, MISSING);
    else {
      const x = b.rows.find((r) => r.t === "XOM");
      check("what-if add: total $115,000", near(b.total, 115000), "got " + b.total);
      check("what-if add: XOM 8.70%", x && near(x.w, 10000 / 115000), "got " + (x && x.w));
      check("what-if add: Energy 8.70%", near(b.sectors.Energy, 10000 / 115000), "got " + b.sectors.Energy);
    }
    // Limits come from the argument, not from state: a 50% per-stock limit means no NVDA stock flag.
    const c = await evaluate(page, { holdings: fixtureHoldings(), cash: 0, limits: Object.assign({}, LIMITS, { maxStock: 50 }) });
    if (c.missing) check("limits come from the argument", false, MISSING);
    else check("limits come from the argument: no NVDA stock flag at a 50% limit", !c.flags.some((f) => f.k === "stock" && f.t === "NVDA"), JSON.stringify(c.flags.filter((f) => f.k === "stock")));
  }

  check("no page errors", page.errs.length === 0, page.errs.join("; "));
  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
