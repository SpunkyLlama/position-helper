/* Tests for step 2a of the portfolio strategy design: the strategy data model and drift.
   Run: node tests/strategy.test.cjs   (needs Playwright, npm i -D playwright)
   Uses the committed demo bundle and the Magnificent 7 drift fixture: $100,000, NVDA 40%, every other
   stock 10%; Technology (AAPL, MSFT, NVDA) 60%, Communication (GOOGL, META) 20%,
   Consumer Discretionary (AMZN, TSLA) 20%.

   RED ON PURPOSE. Every check fails on main until 2a is built. The work is yours.

   THE CONTRACT these tests hold you to
     Each holding may carry three new fields, stored with the holding like sh and cost:
       role   "core" | "growth" | "income" | "diversifier" | "speculative", or blank
       tgtLo  lowest target weight, in percent ("5" or 5), or blank
       tgtHi  highest target weight, in percent, or blank
     state.strategy = { horizon, sectorTargets }
       horizon        "short" | "long" | null (null = not chosen yet; no default assumes a user's setup)
       sectorTargets  { "Technology": [15, 25], ... }, percent, both ends given. Saved as anything but a
                      plain object (an array, a string), it loads as {}.
     window.PositionHelper.evaluate({ holdings, cash, limits, strategy })
       strategy is optional. Missing means { horizon: null, sectorTargets: {}, etfSplits: {} } (etfSplits added in step 3c).
       returns everything it returns today, plus:
         rows[].role     the role in lower case, or null when blank or not one of the five
         rows[].drift    "under" | "in" | "over", or null when the holding has no target at all
         sectorDrift     { sector: "under" | "in" | "over" } for every sector that has a target,
                         including a targeted sector the portfolio does not hold (weight 0)
         flags           one { lvl: "warn", k: "drift", t: ticker, msg } per holding that is under or over,
                         and one { lvl: "warn", k: "drift", s: sector, msg } per sector that is under or over.
                         No flag for "in" or null. The message names the ticker or sector, its weight and
                         the word "target".
     Rules
       - A target range includes both ends: 10% with a 10-20% target is "in".
       - Only tgtLo given: under or in. Only tgtHi given: in or over.
       - Weights are the ones evaluate() already computes (share of holdings plus cash).
       - Old saved state (no strategy, no roles) loads, works, and gains strategy { horizon: null,
         sectorTargets: {}, etfSplits: {} } the next time it is saved.
     Added after review (sections 9 and 10):
       - A target end below 0 or above 100 is read as 0 or 100. A reversed range (20-10) is read as 10-20.
       - A sector target matches a sector name without case or extra spaces ("health  care" is Health Care);
         sectorDrift and its flags use the data's name. A name that matches no sector in the price data gets
         one { lvl: "info", k: "sectorname", s: name, msg } and no drift.
       - Drift is a target, not a limit. The Balance panel lists drift under "Against your targets", and
         "Every limit you set is met" still shows when only targets are off. Decide on a stock shows its own
         drift and its sector's drift, and drift alone does not offer the "a balance limit is breached" branch.
       - Not pinned: rows[].tgt ({ lo, hi } after clamping and swapping) is also returned, for 2b's editor.

   HOW (one way)
     1. In evaluate(), after rows get their weights: read h.role, h.tgtLo, h.tgtHi for each row and set
        r.role and r.drift. A small helper drift(w, lo, hi) that returns null, "under", "in" or "over"
        serves both rows and sectors. Weights are fractions (0.4); targets are percent (40).
     2. Loop over p.strategy.sectorTargets for sectorDrift. Use d.sectors[s] || 0 for unheld sectors.
     3. Push the drift flags with the other flags. The Balance panel and the Decide tab already list
        every flag, so they show up there with no rendering change.
     4. derive() passes state.strategy. loadState() reads s.strategy, and state starts with a default.
   Things to decide:
     - A target whose low end is above its high end (20-10): treat as blank, swap the ends, or flag it?
       No test pins this.
     - Floating point: a weight of 0.1 against a 10% edge. Compare w * 100 with the target, or allow a
       tiny tolerance? The edge checks below must pass either way.
   2b adds the editing UI and the CSV columns (role, target_min, target_max). Not tested here. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const KEY = "position-helper-v2";

const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail: ok ? "" : detail });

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

// Roles and targets chosen so each rule is hit once. Weights: NVDA 40%, the rest 10%.
const PLAN = {
  NVDA: { role: "core", tgtLo: "5", tgtHi: "15" },      // 40% vs 5-15%: over
  AAPL: { role: "core", tgtLo: "10", tgtHi: "20" },     // 10% at the low edge: in
  MSFT: { role: "growth", tgtLo: "15", tgtHi: "" },     // only a minimum, 10% < 15%: under
  GOOGL: { role: "growth", tgtLo: "", tgtHi: "8" },     // only a maximum, 10% > 8%: over
  AMZN: { role: "income", tgtLo: 5, tgtHi: 10 },        // numbers, not strings; 10% at the high edge: in
  META: { role: "banana", tgtLo: "", tgtHi: "" },       // no target: null; unknown role: null
  TSLA: { role: "Speculative", tgtLo: "", tgtHi: "" },  // role in any case: "speculative"; no target: null
};
const planned = () => fixtureHoldings().map((h) => Object.assign({}, h, PLAN[h.t]));
const STRATEGY = { horizon: "long", sectorTargets: { Technology: [15, 25], Communication: [20, 30], "Health Care": [5, 15] } };

function evaluate(page, p) {
  return page.evaluate((p) => {
    const ph = window.PositionHelper;
    if (!ph || typeof ph.evaluate !== "function") return { missing: true };
    return JSON.parse(JSON.stringify(ph.evaluate(p)));
  }, p);
}

async function open(browser, base, saved) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  await page.goto(base);
  if (saved) {
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(saved)]);
    await page.reload();
  }
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  return page;
}
// Changing cash is an ordinary user action that saves state.
async function saveViaCash(page, v) {
  await page.fill("#cash", String(v));
  await page.dispatchEvent("#cash", "change");
  return page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
}

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();

  {
    const page = await open(browser, base);

    // 1. Position drift: one holding per rule.
    const r = await evaluate(page, { holdings: planned(), cash: 0, limits: LIMITS, strategy: STRATEGY });
    if (r.missing) check("evaluate exists", false, "window.PositionHelper.evaluate is missing");
    else {
      const row = Object.fromEntries(r.rows.map((x) => [x.t, x]));
      const want = { NVDA: "over", AAPL: "in", MSFT: "under", GOOGL: "over", AMZN: "in", META: null, TSLA: null };
      for (const t of Object.keys(want)) check("drift: " + t + " is " + want[t], row[t] && row[t].drift === want[t], "got " + (row[t] && JSON.stringify(row[t].drift)));
      check("role: NVDA is core", row.NVDA && row.NVDA.role === "core", "got " + (row.NVDA && JSON.stringify(row.NVDA.role)));
      check("role: Speculative is read as speculative", row.TSLA && row.TSLA.role === "speculative", "got " + (row.TSLA && JSON.stringify(row.TSLA.role)));
      check("role: an unknown role is null", row.META && row.META.role === null, "got " + (row.META && JSON.stringify(row.META.role)));

      // 2. One flag per holding that is under or over, none for in or no target.
      const pf = r.flags.filter((f) => f.k === "drift" && f.t);
      check("flags: drift flags for exactly NVDA, MSFT, GOOGL", JSON.stringify(pf.map((f) => f.t).sort()) === JSON.stringify(["GOOGL", "MSFT", "NVDA"]), "got " + JSON.stringify(pf.map((f) => f.t)));
      check("flags: drift flags are warnings", pf.length > 0 && pf.every((f) => f.lvl === "warn"), JSON.stringify(pf.map((f) => f.lvl)));
      const nv = pf.find((f) => f.t === "NVDA");
      check("flags: NVDA message names it, its 40.0% and the target", !!nv && /NVDA/.test(nv.msg) && /40\.0%/.test(nv.msg) && /target/i.test(nv.msg), nv ? nv.msg : "no NVDA flag");

      // 3. Sector drift, including a targeted sector the portfolio does not hold.
      const sd = r.sectorDrift || {};
      check("sector: Technology 60% vs 15-25% is over", sd.Technology === "over", "got " + JSON.stringify(sd.Technology));
      check("sector: Communication 20% at the low edge of 20-30% is in", sd.Communication === "in", "got " + JSON.stringify(sd.Communication));
      check("sector: Health Care, not held, vs 5-15% is under", sd["Health Care"] === "under", "got " + JSON.stringify(sd["Health Care"]));
      check("sector: no entry for a sector without a target", !!r.sectorDrift && !("Consumer Discretionary" in sd), JSON.stringify(r.sectorDrift));
      const sf = r.flags.filter((f) => f.k === "drift" && f.s);
      check("sector flags: exactly Technology and Health Care", JSON.stringify(sf.map((f) => f.s).sort()) === JSON.stringify(["Health Care", "Technology"]), "got " + JSON.stringify(sf.map((f) => f.s)));
      const tf = sf.find((f) => f.s === "Technology");
      check("sector flags: Technology message names it, its 60.0% and the target", !!tf && /Technology/.test(tf.msg) && /60\.0%/.test(tf.msg) && /target/i.test(tf.msg), tf ? tf.msg : "no Technology flag");

      // Existing measures are unchanged by a strategy.
      check("unchanged: total still $100,000", r.total === 100000, "got " + r.total);
    }

    // 4. No strategy and no targets: no drift anywhere.
    const n = await evaluate(page, { holdings: fixtureHoldings(), cash: 0, limits: LIMITS });
    if (!n.missing) {
      check("none: every row's drift is null", n.rows.every((x) => x.drift === null), JSON.stringify(n.rows.map((x) => [x.t, x.drift])));
      check("none: sectorDrift is empty", !!n.sectorDrift && Object.keys(n.sectorDrift).length === 0, JSON.stringify(n.sectorDrift));
      check("none: no drift flags", !n.flags.some((f) => f.k === "drift"), JSON.stringify(n.flags.filter((f) => f.k === "drift")));
    }

    // 5. Pure: the strategy and holdings given are not changed.
    const input = { holdings: planned(), cash: 0, limits: LIMITS, strategy: STRATEGY }, before = JSON.stringify(input);
    const after = await page.evaluate((p) => { const ph = window.PositionHelper; if (ph && ph.evaluate) ph.evaluate(p); return JSON.stringify(p); }, input);
    check("pure: input unchanged", after === before, "evaluate() changed its argument");

    check("evaluate checks: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  }

  // 6. Old saved state: no strategy, no roles. It loads, shows no drift, and gains a neutral strategy on save.
  {
    const old = { holdings: fixtureHoldings(), cash: 0, limits: LIMITS, pick: "", hidden: [] };
    const page = await open(browser, base, old);
    await page.waitForSelector("#balance .bars");
    const txt = await page.textContent("#balance");
    check("old state: no drift text on the Balance panel", !/target/i.test(txt), txt.slice(0, 300));
    const saved = await saveViaCash(page, 1000);
    check("old state: saved strategy is { horizon: null, sectorTargets: {}, etfSplits: {} }", JSON.stringify(saved.strategy) === JSON.stringify({ horizon: null, sectorTargets: {}, etfSplits: {} }), "got " + JSON.stringify(saved.strategy));
    check("old state: holdings kept", saved.holdings && saved.holdings.length === 7, "got " + JSON.stringify(saved.holdings && saved.holdings.length));
    check("old state: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  }

  // 7. Saved state with roles, targets and a strategy: the page shows the drift, and a save keeps all of it.
  {
    const mine = { holdings: planned(), cash: 0, limits: LIMITS, pick: "", hidden: [], strategy: STRATEGY };
    const page = await open(browser, base, mine);
    await page.waitForSelector("#balance .bars");
    const txt = await page.textContent("#balance");
    check("saved strategy: Balance shows NVDA's drift", /NVDA[^.]*40\.0%[^.]*target/i.test(txt), txt.slice(0, 400));
    check("saved strategy: Balance shows Technology's drift", /Technology[^.]*60\.0%[^.]*target/i.test(txt), txt.slice(0, 400));
    await page.click("#t-decide");
    await page.selectOption("#pick", { label: await page.$$eval("#pick option", (os) => os.map((o) => o.textContent).find((t) => /NVDA/.test(t))) });
    const af = await page.textContent("#autoflags");
    check("saved strategy: Decide on NVDA shows its drift flag", /NVDA[^.]*40\.0%[^.]*target/i.test(af), af.slice(0, 300));
    await page.click("#t-portfolio");
    const saved = await saveViaCash(page, 1000);
    const nv = (saved.holdings || []).find((h) => h.t === "NVDA") || {};
    check("saved strategy: a save keeps NVDA's role and target", nv.role === "core" && nv.tgtLo === "5" && nv.tgtHi === "15", JSON.stringify(nv));
    check("saved strategy: a save keeps the strategy", JSON.stringify(saved.strategy) === JSON.stringify(Object.assign({}, STRATEGY, { etfSplits: {} })), "got " + JSON.stringify(saved.strategy));
    check("saved strategy: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  }

  // 8. Saved sectorTargets that is an array, not an object (typeof [] is "object" too). It must not be read
  //    as sectors named "0", "1"...; it loads as {} and the next save writes {} back. The horizon is kept.
  {
    const bad = { holdings: fixtureHoldings(), cash: 0, limits: LIMITS, pick: "", hidden: [], strategy: { horizon: "long", sectorTargets: [[15, 25]] } };
    const page = await open(browser, base, bad);
    await page.waitForSelector("#balance .bars");
    const txt = await page.textContent("#balance");
    check("array targets: no drift text on the Balance panel", !/target/i.test(txt), txt.slice(0, 300));
    const saved = await saveViaCash(page, 1000);
    check("array targets: saved as { horizon: \"long\", sectorTargets: {}, etfSplits: {} }", JSON.stringify(saved.strategy) === JSON.stringify({ horizon: "long", sectorTargets: {}, etfSplits: {} }), "got " + JSON.stringify(saved.strategy));
    check("array targets: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  }

  // 9. Sector names match without case or extra spaces; a name that matches no sector is an info note, not drift.
  //    Target ends outside 0-100 are read as 0 or 100.
  {
    const page = await open(browser, base);
    const odd = { horizon: null, sectorTargets: { "technology ": [15, 25], "Health  care": [5, 15], Tech: [10, 20] } };
    const r = await evaluate(page, { holdings: fixtureHoldings(), cash: 0, limits: LIMITS, strategy: odd });
    if (!r.missing) {
      check("names: sectorDrift uses the data's names", JSON.stringify(r.sectorDrift) === JSON.stringify({ Technology: "over", "Health Care": "under" }), "got " + JSON.stringify(r.sectorDrift));
      const df = r.flags.filter((f) => f.k === "drift" && f.s).map((f) => f.s).sort();
      check("names: drift flags for Health Care and Technology only", JSON.stringify(df) === JSON.stringify(["Health Care", "Technology"]), "got " + JSON.stringify(df));
      const nf = r.flags.filter((f) => f.k === "sectorname");
      check("names: one info note for \"Tech\"", nf.length === 1 && nf[0].lvl === "info" && nf[0].s === "Tech" && /"Tech"/.test(nf[0].msg), JSON.stringify(nf));
    }
    const hold = fixtureHoldings().map((h) => h.t === "NVDA" ? Object.assign({}, h, { tgtLo: "", tgtHi: "-5" }) : h.t === "AAPL" ? Object.assign({}, h, { tgtLo: "150", tgtHi: "" }) : h);
    const c = await evaluate(page, { holdings: hold, cash: 0, limits: LIMITS });
    if (!c.missing) {
      const row = Object.fromEntries(c.rows.map((x) => [x.t, x]));
      const nf2 = c.flags.find((f) => f.k === "drift" && f.t === "NVDA");
      check("clamp: NVDA's -5% maximum is read as 0%", row.NVDA.drift === "over" && !!nf2 && /0% maximum target/.test(nf2.msg) && !/-5/.test(nf2.msg), nf2 ? nf2.msg : "no NVDA flag");
      const af = c.flags.find((f) => f.k === "drift" && f.t === "AAPL");
      check("clamp: AAPL's 150% minimum is read as 100%", row.AAPL.drift === "under" && !!af && /100% minimum target/.test(af.msg), af ? af.msg : "no AAPL flag");
    }
    check("names and clamp: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  }

  // 10. A portfolio whose only problems are drift: limits loose enough that none is broken.
  //     Balance must still say every limit is met and list drift under its own heading; Decide on NVDA must show
  //     Technology's drift (NVDA's sector) and must not offer the "a balance limit is breached" branch.
  {
    const loose = { maxStock: 100, maxSector: 100, maxCorr: 1, volBudget: 100, ddBudget: 100, addPct: 5 };
    const page = await open(browser, base, { holdings: planned(), cash: 0, limits: loose, pick: "", hidden: [], strategy: STRATEGY });
    await page.waitForSelector("#balance .bars");
    const heads = await page.$$eval("#balance h3", (hs) => hs.map((h) => h.textContent));
    const txt = await page.textContent("#balance");
    check("only drift: Balance still says every limit is met", /Every limit you set is met/.test(txt), txt.slice(0, 400));
    check("only drift: Balance has an \"Against your targets\" heading", heads.includes("Against your targets"), JSON.stringify(heads));
    await page.click("#t-decide");
    await page.selectOption("#pick", { label: await page.$$eval("#pick option", (os) => os.map((o) => o.textContent).find((t) => /NVDA/.test(t))) });
    const af = await page.textContent("#autoflags");
    check("only drift: Decide on NVDA shows Technology's drift", /Technology[^.]*60\.0%[^.]*target/.test(af), af.slice(0, 400));
    check("only drift: Decide offers no \"balance limit is breached\" branch", (await page.$("#go-balance")) === null, "the #go-balance button is there");
    check("only drift: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  }

  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
