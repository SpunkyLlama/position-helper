/* Tests for step 3a of the portfolio strategy design: effective number of positions, correlated clusters, and
   target bands on the Balance bars.
   Run: node tests/clusters.test.cjs   (needs Playwright, npm i -D playwright)
   Uses the demo bundle and the drift fixture: $100,000, NVDA 40%, AAPL, MSFT, GOOGL, AMZN, META, TSLA 10% each.

   THE CONTRACT (user's decisions, 2026-12-19)
     evaluate() also returns:
       effN       effective number of positions = 1 / sum of squared weights, over HOLDINGS ONLY: each weight is a
                  share of the invested amount, so cash does not change it. null when nothing is invested.
                  Drift fixture: 1 / (0.4^2 + 6 x 0.1^2) = 4.545..., shown as 4.55.
       clusters   [{ ts: [tickers], w }] for every group of two or more holdings linked by a correlation ABOVE the
                  max pair correlation limit (the same test as the pair flag: c > maxCorr). Links chain: if A-B and
                  B-C are linked, A, B and C are one cluster even when A-C is not. w = combined portfolio weight.
                  Sorted by w, largest first; tickers by weight, then name.
       sectorTgt  { sector: { lo, hi } } for every sector target that names a sector, after clamping and swapping.
     flags gains one { lvl: "warn", k: "cluster", ts, msg } per cluster whose w is over the per-stock limit. The
     message names the tickers, the combined weight and the per-stock limit.
     Balance panel: "Effective number of positions" with "of N" holdings; a dashed band on a stock or sector bar
     for its target range, and a note about it only when some target exists.
     Decide: a cluster flag shows on every member's Decide tab.
   HAND-BUILT CORRELATIONS (patched into the demo bundle): AAPL-MSFT 0.90, MSFT-NVDA 0.85, GOOGL-META 0.90.
   Every other pair among the seven keeps its demo value, all 0.50 or below. AAPL-NVDA is 0.33: linked only
   through MSFT. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const KEY = "position-helper-v2";
const LIMITS = { maxStock: 10, maxSector: 30, maxCorr: 0.8, volBudget: 20, ddBudget: 35, addPct: 5 };

const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail: ok ? "" : detail });
const near = (a, b) => a != null && Math.abs(a - b) < 1e-9;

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

// The demo bundle with the hand-built correlations, served in place of data/demo.json.
function patchedBundle() {
  const b = JSON.parse(fs.readFileSync(path.join(DOCS, "data", "demo.json"), "utf8")), c = b.corr;
  const set = (a, z, v) => { const i = c.tickers.indexOf(a), j = c.tickers.indexOf(z); c.matrix[i][j] = v; c.matrix[j][i] = v; };
  set("AAPL", "MSFT", 0.9); set("MSFT", "NVDA", 0.85); set("GOOGL", "META", 0.9);
  return JSON.stringify(b);
}
function fixtureHoldings() {
  const lines = fs.readFileSync(path.join(__dirname, "magnificent7-drift.csv"), "utf8").trim().split(/\r?\n/).slice(1);
  return lines.map((l) => { const c = l.split(","); return { t: c[0], sh: c[1], cost: c[2], acq: c[3], acct: c[4], ovr: c[5] }; });
}

async function open(browser, base, opts) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.setDefaultTimeout(5000);
  if (opts.patch) { const body = patchedBundle(); await page.route("**/data/demo.json*", (r) => r.fulfill({ status: 200, contentType: "application/json", body })); }
  await page.goto(base);
  if (opts.saved) {
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(opts.saved)]);
    await page.reload();
  }
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  return page;
}
const evaluate = (page, p) => page.evaluate((p) => JSON.parse(JSON.stringify(window.PositionHelper.evaluate(p))), p);
async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();

  // 1. Effective number of positions.
  await section("effective N", async () => {
    const page = await open(browser, base, {});
    const r = await evaluate(page, { holdings: fixtureHoldings(), cash: 0, limits: LIMITS });
    check("effN: drift fixture is 4.55", r.effN != null && r.effN.toFixed(2) === "4.55", "got " + r.effN);
    check("effN: equals 1 / (0.4^2 + 6 x 0.1^2)", near(r.effN, 1 / (0.16 + 0.06)), "got " + r.effN);
    const c = await evaluate(page, { holdings: fixtureHoldings(), cash: 100000, limits: LIMITS });
    check("effN: $100,000 of cash leaves it at 4.55 (holdings only)", c.effN != null && c.effN.toFixed(2) === "4.55", "got " + c.effN);
    const eq = await evaluate(page, { holdings: fixtureHoldings().map((h) => Object.assign({}, h, { sh: "100" })), cash: 0, limits: LIMITS });
    check("effN: seven equal holdings give 7.00", eq.effN != null && eq.effN.toFixed(2) === "7.00", "got " + eq.effN);
    const one = await evaluate(page, { holdings: fixtureHoldings().slice(0, 1), cash: 5000, limits: LIMITS });
    check("effN: one holding gives 1.00, whatever the cash", one.effN != null && one.effN.toFixed(2) === "1.00", "got " + one.effN);
    const none = await evaluate(page, { holdings: [], cash: 5000, limits: LIMITS });
    check("effN: nothing invested gives null", none.effN === null, "got " + JSON.stringify(none.effN));
    check("effN: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  // 2. Clusters on the hand-built correlations.
  await section("clusters", async () => {
    const page = await open(browser, base, { patch: true });
    const r = await evaluate(page, { holdings: fixtureHoldings(), cash: 0, limits: LIMITS });
    const cl = (r.clusters || []).map((c) => c.ts.join("+") + "=" + c.w.toFixed(2));
    check("clusters: NVDA+AAPL+MSFT (60%) and GOOGL+META (20%), largest first", JSON.stringify(cl) === JSON.stringify(["NVDA+AAPL+MSFT=0.60", "GOOGL+META=0.20"]), JSON.stringify(cl));
    check("clusters: AAPL joins NVDA through MSFT though AAPL-NVDA is 0.33", (r.clusters || []).some((c) => c.ts.includes("AAPL") && c.ts.includes("NVDA")), JSON.stringify(r.clusters));
    check("clusters: a holding with no strong link is in none (TSLA, AMZN)", !(r.clusters || []).some((c) => c.ts.includes("TSLA") || c.ts.includes("AMZN")), JSON.stringify(r.clusters));
    const f = r.flags.filter((x) => x.k === "cluster");
    check("flags: one cluster flag per cluster over the 10% per-stock limit (two)", f.length === 2 && f.every((x) => x.lvl === "warn"), JSON.stringify(f));
    const big = f.find((x) => (x.ts || []).includes("NVDA"));
    check("flags: the message names the tickers, 60.0% and the per-stock limit", !!big && /NVDA/.test(big.msg) && /AAPL/.test(big.msg) && /MSFT/.test(big.msg) && /60\.0%/.test(big.msg) && /per-stock limit/.test(big.msg), big ? big.msg : "none");

    const r30 = await evaluate(page, { holdings: fixtureHoldings(), cash: 0, limits: Object.assign({}, LIMITS, { maxStock: 30 }) });
    check("limit 30%: both clusters listed, only the 60% one flagged", (r30.clusters || []).length === 2 && JSON.stringify(r30.flags.filter((x) => x.k === "cluster").map((x) => x.ts)) === JSON.stringify([["NVDA", "AAPL", "MSFT"]]), JSON.stringify(r30.flags.filter((x) => x.k === "cluster")));

    const r85 = await evaluate(page, { holdings: fixtureHoldings(), cash: 0, limits: Object.assign({}, LIMITS, { maxCorr: 0.85 }) });
    const cl85 = (r85.clusters || []).map((c) => c.ts.join("+"));
    check("threshold is strict: at 0.85, MSFT-NVDA (0.85) no longer links", JSON.stringify(cl85) === JSON.stringify(["AAPL+MSFT", "GOOGL+META"]), JSON.stringify(cl85));
    const r95 = await evaluate(page, { holdings: fixtureHoldings(), cash: 0, limits: Object.assign({}, LIMITS, { maxCorr: 0.95 }) });
    check("threshold 0.95: no clusters, no cluster flags", JSON.stringify(r95.clusters) === "[]" && !r95.flags.some((x) => x.k === "cluster"), JSON.stringify(r95.clusters));

    const plain = await open(browser, base, {});
    const d = await evaluate(plain, { holdings: fixtureHoldings(), cash: 0, limits: LIMITS });
    check("demo correlations (all 0.50 or below): no clusters", JSON.stringify(d.clusters) === "[]", JSON.stringify(d.clusters));
    await plain.context().close();
    check("clusters: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  // 3. sectorTgt for the bars.
  await section("sector target ranges", async () => {
    const page = await open(browser, base, {});
    const r = await evaluate(page, { holdings: fixtureHoldings(), cash: 0, limits: LIMITS, strategy: { horizon: null, sectorTargets: { technology: [25, 15], "Health Care": [5, ""], Tech: [1, 2] } } });
    check("sectorTgt: data names, swapped ends, blank end null, unknown name left out", JSON.stringify(r.sectorTgt) === JSON.stringify({ Technology: { lo: 15, hi: 25 }, "Health Care": { lo: 5, hi: null } }), JSON.stringify(r.sectorTgt));
    await page.context().close();
  });

  // 4. The page: Balance and Decide.
  await section("page", async () => {
    const strategy = { horizon: null, sectorTargets: { Technology: [15, 25] } };
    const holdings = fixtureHoldings().map((h) => h.t === "NVDA" ? Object.assign({}, h, { role: "core", tgtLo: "5", tgtHi: "15" }) : h);
    const page = await open(browser, base, { patch: true, saved: { holdings, cash: 0, limits: LIMITS, pick: "", hidden: [], strategy } });
    await page.waitForSelector("#balance .bars");
    const txt = await page.textContent("#balance");
    check("Balance: effective number of positions 4.55 of 7", /Acts like this many equal holdings\s*4\.55 of 7/.test(txt), txt.slice(0, 600));
    // The flag's own words, not the "Groups that move together" summary (which also names 60.0%). [^.] would stop
    // at the decimal point in "over 0.8", so the pattern spells the sentence out.
    const FLAG = /NVDA, AAPL, MSFT move together \(linked by correlations over 0\.8\) and add up to 60\.0% of the portfolio, over your 10% per-stock limit/;
    check("Balance: the 60% cluster flag shows", FLAG.test(txt), txt.slice(0, 800));
    check("Balance: the summary lists both groups", /Groups that move together\s*NVDA \+ AAPL \+ MSFT \(60\.0%\); GOOGL \+ META \(20\.0%\)/.test(txt), txt.slice(0, 800));
    const bands = await page.$$eval("#balance .bar-band", (b) => b.map((x) => x.closest(".bar-row").querySelector(".bar-label").textContent));
    check("Balance: target bands on NVDA and Technology only", JSON.stringify(bands.sort()) === JSON.stringify(["NVDA", "Technology"]), JSON.stringify(bands));
    const tb = await page.$eval('#balance .bar-row:has(.bar-band) .bar-band', (b) => [b.style.left, b.style.width]).catch(() => null);
    check("Balance: NVDA's 5-15% band starts at 5% and is 10% wide", JSON.stringify(tb) === JSON.stringify(["5%", "10%"]), JSON.stringify(tb));
    check("Balance: the note explains the band", /dashed/i.test(txt), txt.slice(0, 300));
    await page.click("#t-decide");
    await page.selectOption("#pick", { label: await page.$$eval("#pick option", (os) => os.map((o) => o.textContent).find((t) => /AAPL/.test(t))) });
    const af = await page.textContent("#autoflags");
    check("Decide on AAPL: shows its cluster's flag", FLAG.test(af), af);
    check("page: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();

    const hc = await open(browser, base, { saved: { holdings: fixtureHoldings(), cash: 0, limits: LIMITS, pick: "", hidden: [], strategy: { horizon: null, sectorTargets: { "Health Care": [5, ""] } } } });
    await hc.waitForSelector("#balance .bars");
    const hcRow = await hc.$$eval("#balance .bar-row", (rs) => rs.filter((r) => r.querySelector(".bar-label").textContent === "Health Care").map((r) => [r.querySelector(".bar-val").textContent, !!r.querySelector(".bar-band")]));
    check("an unheld sector with a target gets a 0.0% bar with its band", JSON.stringify(hcRow) === JSON.stringify([["0.0%", true]]), JSON.stringify(hcRow));
    await hc.context().close();

    const bare = await open(browser, base, { saved: { holdings: fixtureHoldings(), cash: 0, limits: LIMITS, pick: "", hidden: [] } });
    await bare.waitForSelector("#balance .bars");
    check("no targets: no bands and no dashed-band note", (await bare.$$("#balance .bar-band")).length === 0 && !/dashed|target/i.test(await bare.textContent("#balance")), "");
    await bare.context().close();
  });

  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
