/* Tests for step 2b of the portfolio strategy design: editing roles, targets and the strategy, and the CSV columns.
   Run: node tests/strategy2b.test.cjs   (needs Playwright, npm i -D playwright)
   Uses the committed demo bundle and the drift fixture (tests/magnificent7-drift.csv): $100,000, NVDA 40%, every
   other stock 10%; Technology (AAPL, MSFT, NVDA) 60%.

   THE CONTRACT
     Holdings table (Portfolio tab), two new columns after Weight, so columns 0-9 keep their places:
       Role    a <select data-f="role">: blank, core, growth, income, diversifier, speculative. A saved role in any
               case ("Speculative") shows as selected.
       Target  two inputs, data-f="tgtLo" and data-f="tgtHi", percent. Stored as typed, like shares and cost.
     Strategy panel (Portfolio tab, beside Balance limits):
       #horizon            a <select>: "" (not chosen), "short", "long". "" saves horizon: null.
       #st-pick, #st-add   pick a sector and add a target for it. The choices are the sectors in the price data
                           and the sectors held, without "Unknown" and without sectors that already have a target.
       #sector-targets     one row per targeted sector: inputs [data-st-lo] and [data-st-hi] (percent, saved as
                           numbers, or "" when blank) and a remove button [data-st-del]. data-s holds the sector.
     CSV (Export CSV and Import CSV):
       Header: ticker,shares,cost,acquired,account,price_override,role,target_min,target_max
       Import reads the three new columns. Into an empty portfolio, an old CSV without them imports with them blank;
       over holdings you have, it keeps yours (step 6, tests/import.test.cjs). A role that is
       not one of the five is left blank and the toast says how many.
       Sector targets and horizon are not in the holdings CSV: they stay with the strategy in this browser.
   Not in 2b: presets (Long-term growth, Balanced, Income, Short-term trading), and anything that uses the horizon. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const KEY = "position-helper-v2";
const DRIFT = fs.readFileSync(path.join(__dirname, "magnificent7-drift.csv"));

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

async function open(browser, base, csv) {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.setDefaultTimeout(5000); // a missing control fails its section quickly instead of hanging
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  if (csv) await importCSV(page, csv);
  return page;
}
// Waits for this import's own toast. Waiting for a holdings row is not enough after the first import: the old rows
// are still there, and FileReader finishes later, so the checks would read the previous import (seen on CI).
async function importCSV(page, buf) {
  await page.evaluate(() => { document.getElementById("toast").textContent = ""; });
  await page.setInputFiles("#import-file", { name: "h.csv", mimeType: "text/csv", buffer: Buffer.from(buf) });
  // Returns the message as it appeared: an earlier toast's clear timer could blank it before a later read.
  const h = await page.waitForFunction(() => { const t = document.getElementById("toast").textContent; return /^Imported \d+ holdings/.test(t) && t; });
  return h.jsonValue();
}
const saved = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const holding = async (page, t) => ((await saved(page)).holdings || []).find((h) => h.t === t) || {};
const rowOf = (page, t) => page.locator("#holdings tbody tr", { has: page.locator(`input[data-f="t"][value="${t}"]`) });
async function setField(loc, v) { await loc.fill(String(v)); await loc.dispatchEvent("change"); }
const balance = (page) => page.textContent("#balance");
async function exportText(page) {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#export-csv")]);
  return fs.readFileSync(await dl.path(), "utf8");
}

// Each section runs on its own: an exception fails that section by name and the next one still runs.
async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();

  // 1. Role and target columns in the Holdings table.
  await section("holdings columns", async () => {
    const page = await open(browser, base, DRIFT);
    const heads = await page.$$eval("#holdings thead th", (t) => t.map((x) => x.textContent.trim()));
    check("columns: Weight keeps its place (column 9)", heads[9] === "Weight", JSON.stringify(heads));
    check("columns: Role and Target follow Weight", heads[10] === "Role" && /^Target/.test(heads[11] || ""), JSON.stringify(heads));
    const nv = rowOf(page, "NVDA");
    const opts = await nv.locator('select[data-f="role"] option').evaluateAll((os) => os.map((o) => o.value));
    check("role: choices are blank and the five roles", JSON.stringify(opts) === JSON.stringify(["", "core", "growth", "income", "diversifier", "speculative"]), JSON.stringify(opts));
    await nv.locator('select[data-f="role"]').selectOption("growth");
    check("role: choosing growth saves it", (await holding(page, "NVDA")).role === "growth", JSON.stringify(await holding(page, "NVDA")));
    await setField(nv.locator('input[data-f="tgtLo"]'), 5);
    await setField(nv.locator('input[data-f="tgtHi"]'), 15);
    const h = await holding(page, "NVDA");
    check("target: 5 and 15 are saved", h.tgtLo === "5" && h.tgtHi === "15", JSON.stringify(h));
    check("target: Balance shows NVDA over its 5-15% target", /NVDA[^.]*40\.0%[^.]*over your 5–15% target/.test(await balance(page)), (await balance(page)).slice(0, 400));
    const w = await page.$eval("#holdings tbody tr:nth-child(5) td:nth-child(10)", (e) => e.textContent);
    await page.fill("#cash", "100000"); await page.dispatchEvent("#cash", "change");
    const w2 = await page.$eval("#holdings tbody tr:nth-child(5) td:nth-child(10)", (e) => e.textContent);
    check("columns: the weight cell still updates after a cash change (40.0% to 20.0%)", w === "40.0%" && w2 === "20.0%", w + " then " + w2);
    check("holdings: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  // 2. A saved role in another case shows as selected.
  await section("saved role case", async () => {
    const page = await open(browser, base);
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify({ holdings: [{ t: "TSLA", sh: "10", cost: "100", role: "Speculative", tgtLo: "", tgtHi: "3" }], cash: 0, limits: {}, pick: "", hidden: [] })]);
    await page.reload();
    await page.waitForSelector("#holdings tbody tr td input");
    check("role: saved \"Speculative\" shows as speculative", (await page.$eval('select[data-f="role"]', (s) => s.value)) === "speculative", "");
    check("target: a saved maximum shows in its input", (await page.$eval('input[data-f="tgtHi"]', (i) => i.value)) === "3", "");
    await page.context().close();
  });

  // 3. Strategy panel: horizon and sector targets.
  await section("strategy panel", async () => {
    const page = await open(browser, base, DRIFT);
    const hz = await page.$$eval("#horizon option", (os) => os.map((o) => o.value));
    check("horizon: choices are not chosen, day, short, long", JSON.stringify(hz) === JSON.stringify(["", "day", "short", "long"]), JSON.stringify(hz));
    await page.selectOption("#horizon", "long");
    check("horizon: long is saved", (await saved(page)).strategy.horizon === "long", JSON.stringify((await saved(page)).strategy));
    await page.selectOption("#horizon", "");
    check("horizon: not chosen saves null", (await saved(page)).strategy.horizon === null, JSON.stringify((await saved(page)).strategy));

    const picks = await page.$$eval("#st-pick option", (os) => os.map((o) => o.value).filter(Boolean));
    check("sector picker: lists sectors from the data, such as Health Care", picks.includes("Health Care") && picks.includes("Technology"), JSON.stringify(picks));
    check("sector picker: no Unknown", !picks.includes("Unknown"), JSON.stringify(picks));
    await page.selectOption("#st-pick", "Technology");
    await page.click("#st-add");
    const row = page.locator('#sector-targets [data-s="Technology"]');
    check("sector targets: adding Technology makes a row", (await row.count()) === 1, "no row with data-s=Technology");
    const picks2 = await page.$$eval("#st-pick option", (os) => os.map((o) => o.value));
    check("sector picker: a targeted sector is no longer offered", !picks2.includes("Technology"), JSON.stringify(picks2));
    await setField(row.locator("[data-st-lo]"), 15);
    await setField(row.locator("[data-st-hi]"), 25);
    check("sector targets: 15-25 saved as numbers", JSON.stringify((await saved(page)).strategy.sectorTargets) === JSON.stringify({ Technology: [15, 25] }), JSON.stringify((await saved(page)).strategy.sectorTargets));
    check("sector targets: Balance shows Technology over its target", /Technology[^.]*60\.0%[^.]*over your 15–25% target/.test(await balance(page)), (await balance(page)).slice(0, 400));
    await setField(row.locator("[data-st-hi]"), "");
    check("sector targets: a cleared end is saved as \"\"", JSON.stringify((await saved(page)).strategy.sectorTargets) === JSON.stringify({ Technology: [15, ""] }), JSON.stringify((await saved(page)).strategy.sectorTargets));
    await page.locator('#sector-targets [data-s="Technology"] [data-st-del]').click();
    check("sector targets: remove deletes it", JSON.stringify((await saved(page)).strategy.sectorTargets) === "{}", JSON.stringify((await saved(page)).strategy.sectorTargets));
    check("sector targets: Balance no longer mentions a target", !/target/i.test(await balance(page)), (await balance(page)).slice(0, 400));
    check("strategy panel: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  // 4. CSV: export with the new columns, import them back, and an old CSV still imports.
  await section("csv", async () => {
    const page = await open(browser, base, DRIFT);
    const nv = rowOf(page, "NVDA");
    await nv.locator('select[data-f="role"]').selectOption("core");
    await setField(nv.locator('input[data-f="tgtLo"]'), 5);
    await setField(nv.locator('input[data-f="tgtHi"]'), 15);
    const out = await exportText(page);
    const lines = out.trim().split(/\r?\n/);
    check("export: header has role,target_min,target_max", lines[0] === "ticker,shares,cost,acquired,account,price_override,role,target_min,target_max", lines[0]);
    const nvLine = lines.find((l) => l.startsWith('"NVDA"') || l.startsWith("NVDA"));
    check("export: NVDA row ends core,5,15", !!nvLine && /,core,5,15$/.test(nvLine), nvLine);
    const aaLine = lines.find((l) => l.startsWith('"AAPL"') || l.startsWith("AAPL"));
    check("export: a holding without role or target ends with three blanks", !!aaLine && /,,,$/.test(aaLine), aaLine);

    // Step 6 (owner's decision, 2026-12-22): an import updates holdings and never blanks what the file doesn't have.
    await page.setInputFiles("#import-file", { name: "h.csv", mimeType: "text/csv", buffer: DRIFT });
    await page.waitForSelector("#im-sum");
    check("import: an old CSV of the same holdings changes nothing", /^0 changed, 0 new, 7 the same/.test(await page.innerText("#im-sum")), await page.innerText("#im-sum"));
    await page.click("#im-cancel");
    check("import: all 7 holdings are still there", (await saved(page)).holdings.length === 7, "got " + (await saved(page)).holdings.length);
    const old = await holding(page, "NVDA");
    check("import: an old CSV keeps role and targets", old.role === "core" && +old.tgtLo === 5 && +old.tgtHi === 15, JSON.stringify(old));
    check("csv: no page errors before the round trip", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();

    const other = await open(browser, base, out);
    const back = await holding(other, "NVDA");
    check("round trip: NVDA comes back as core, 5, 15", back.role === "core" && back.tgtLo === "5" && back.tgtHi === "15", JSON.stringify(back));
    check("round trip: the export of the import is the same file", (await exportText(other)) === out, "the second export differs");
    await other.context().close();

    const third = await open(browser, base);
    const toast = await importCSV(third, "ticker,shares,cost,acquired,account,price_override,role,target_min,target_max\nAAPL,10,100,2025-01-02,taxable,,Growth,,\nMSFT,10,100,2025-01-02,taxable,,banana,2,\nTSLA,10,100,2025-01-02,taxable,,moonshot,,\n");
    check("import: \"Growth\" is read as growth", (await holding(third, "AAPL")).role === "growth", JSON.stringify(await holding(third, "AAPL")));
    check("import: an unknown role is left blank, its target kept", (await holding(third, "MSFT")).role === "" && (await holding(third, "MSFT")).tgtLo === "2", JSON.stringify(await holding(third, "MSFT")));
    check("import: the toast counts the 2 roles left blank", /2 roles?/.test(toast) && /blank/i.test(toast), toast);
    check("csv: no page errors", third.errs.length === 0, third.errs.join("; "));
    await third.context().close();
  });

  // 5. Add holding starts a row with blank role and targets, and the strategy survives a reload.
  await section("add holding and reload", async () => {
    const page = await open(browser, base, DRIFT);
    await page.selectOption("#horizon", "short");
    await page.selectOption("#st-pick", "Health Care"); await page.click("#st-add");
    await setField(page.locator('#sector-targets [data-s="Health Care"] [data-st-lo]'), 5);
    await page.click("#add-row");
    const last = (await saved(page)).holdings.slice(-1)[0];
    check("add holding: the new row has role and targets blank", last.role === "" && last.tgtLo === "" && last.tgtHi === "", JSON.stringify(last));
    await page.reload();
    await page.waitForSelector("#holdings tbody tr td input");
    check("reload: horizon shows short", (await page.$eval("#horizon", (s) => s.value)) === "short", "");
    check("reload: Health Care's target row is back with 5", (await page.$eval('#sector-targets [data-s="Health Care"] [data-st-lo]', (i) => i.value).catch(() => null)) === "5", "");
    check("reload: Balance shows Health Care under its target", /Health Care[^.]*0\.0%[^.]*under your 5% minimum target/.test(await balance(page)), (await balance(page)).slice(0, 500));
    check("reload: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
