/* Tests: a holding with no average cost has an unknown cost, never $0.
   Run: node tests/nocost.test.cjs   (needs Playwright, npm i -D playwright)

   THE CONTRACT (plan approved by the owner, 2026-12-22)
     applyChanges(): buying more of a holding with shares and no cost leaves its cost blank. With no other price, the
       holding keeps the typed one as its price override, so its value doesn't drop to zero. A row with no shares takes
       the purchase price as its cost, as before.
     Test changes, the What if add box and the ladder say "cost unknown" or "n/a" for anything that needs the cost, and
       still show what doesn't: value, weights, the likely range, and what the change adds.
     In the ladder, selling every share clears the unknown cost, so later buys have a known average again.
     Export CSV writes a missing cost as a blank, not 0. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const KEY = "position-helper-v2";
const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: ok ? "" : detail });
const eq = (name, got, want) => check(name, got === want, "got " + JSON.stringify(got) + ", want " + JSON.stringify(want));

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
const H = (t, sh, cost, o) => Object.assign({ t, sh: String(sh), cost: String(cost), acq: "2025-01-02", acct: "taxable", ovr: "100" }, o);
async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}
let browser, base;
async function open(holdings) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = []; page.on("pageerror", (e) => page.errs.push(e.message)); page.setDefaultTimeout(4000);
  await page.goto(base);
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify({ holdings, cash: 0, pick: "0", hidden: [] })]);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.waitForSelector("#balance .bars");
  return page;
}
const done = async (name, page) => { check(name + ": no page errors", !page.errs.length, page.errs.join("; ")); await page.context().close(); };
// The value beside a label in a list of figures.
const stat = (page, box, re) => page.$$eval(box + " dt", (d, re) => { const x = d.find((y) => new RegExp(re).test(y.textContent)); return x ? x.nextElementSibling.textContent.trim() : null; }, re);
const cells = (page, table, k) => page.$$eval(table + ' tr[data-k="' + k + '"] td', (x) => x.map((y) => y.textContent.trim()).join(" | "));

(async () => {
  const s = await serve(); base = "http://localhost:" + s.address().port + "/";
  browser = await chromium.launch();

  await section("engine", async () => {
    const page = await open([H("NVDA", 10, "")]);
    const buy = (h, c) => page.evaluate(([h, c]) => window.PositionHelper.applyChanges([h], 0, null, [c]).holdings[0], [h, c]);
    const B = { t: "NVDA", side: "buy", shares: 10 };
    let r = await buy(H("NVDA", 10, ""), B);
    eq("engine: 10 of unknown cost plus 10 at $100 has an unknown cost", r.cost + "/" + r.sh, "/20");
    eq("engine: a cost of 0 is unknown too", (await buy(H("NVDA", 10, "0"), B)).cost, "");
    eq("engine: a known cost still averages", (await buy(H("NVDA", 10, "80"), B)).cost, "90");
    eq("engine: a row with no shares takes the purchase price", (await buy(H("NVDA", 0, ""), B)).cost, "100");
    r = await buy(H("ZZZ", 10, "", { ovr: "" }), { t: "ZZZ", side: "buy", shares: 10, px: 50 });
    eq("engine: with no other price, the typed one is kept", r.ovr + "/" + r.cost, "50/");
    eq("engine: a known price is not replaced", (await buy(H("NVDA", 10, "", { ovr: "" }), Object.assign({ px: 50 }, B))).ovr, "");
    await done("engine", page);
  });

  await section("Test changes", async () => {
    const page = await open([H("NVDA", 10, ""), H("JNJ", 10, 80)]);
    await page.fill(".tc-t", "NVDA"); await page.dispatchEvent(".tc-t", "change"); await page.fill(".tc-amt", "10");
    eq("Test changes: shares", await cells(page, ".tc-pos-table", "shares"), "10, cost unknown | 20, cost unknown | shown");
    eq("Test changes: break-even", await cells(page, ".tc-pos-table", "breakeven"), "n/a | n/a | unknown");
    eq("Test changes: chance above cost", await cells(page, ".tc-pos-table", "chance"), "n/a | n/a | unknown");
    check("Test changes: the likely range still shows", /^\$[\d,]+ to \$[\d,]+ \| \$[\d,]+ to /.test(await cells(page, ".tc-pos-table", "range")), await cells(page, ".tc-pos-table", "range"));
    eq("Test changes: no gain against an unknown cost, but what the change adds is known", await cells(page, ".tc-scen", "ok"), "$100.00 | n/a | n/a | $0");
    check("Test changes: says how to fix it", /average cost on the Portfolio tab/.test(await page.innerText(".tc-pos")), await page.innerText(".tc-pos"));
    await page.selectOption(".tc-side", "sell"); await page.fill(".tc-amt", "4");
    eq("Test changes: a sale too", (await cells(page, ".tc-scen", "ok")), "$100.00 | n/a | n/a | $0");
    await page.fill(".tc-t", "JNJ"); await page.dispatchEvent(".tc-t", "change");
    eq("Test changes: a known cost still shows its gain", await cells(page, ".tc-scen", "ok"), "$100.00 | $200 | $200 | $0");
    await done("Test changes", page);
    const two = await open([H("NVDA", 10, ""), H("NVDA", 5, 90, { acct: "ira" })]);
    await two.fill(".tc-t", "NVDA"); await two.dispatchEvent(".tc-t", "change");
    const opts = (await two.locator(".tc-acct option").allTextContents()).join("|");
    check("Test changes: the account list says cost unknown, not $0.00", /Taxable · 10 shares, cost unknown/.test(opts) && /IRA · 5 shares at \$90\.00/.test(opts) && !/\$0\.00/.test(opts), opts);
    await done("two accounts", two);
  });

  await section("What if", async () => {
    const page = await open([H("NVDA", 10, ""), H("JNJ", 10, 80)]);
    await page.click("#t-decide"); await page.fill("#wi-add", "10");
    const A = "#wi-addout", L = "#wi-lad-out";
    eq("add box: average cost", await stat(page, A, "^Average cost"), "unknown → unknown");
    eq("add box: whole position", await stat(page, A, "^Whole position"), "n/a");
    eq("add box: value still shows", await stat(page, A, "^Position value"), "$1,000 → $2,000");
    await page.selectOption(".lad-side", "sell"); await page.fill(".lad-px", "100"); await page.fill(".lad-sh", "5");
    eq("ladder: average cost", await stat(page, L, "^Average cost"), "unknown → unknown");
    eq("ladder: gain realised", await stat(page, L, "^Gain realised"), "n/a");
    eq("ladder: the rest vs cost", await stat(page, L, "^Remaining position vs cost, at today"), "n/a");
    check("ladder: the level's own average is unknown", /\bunknown\b/.test(await page.innerText("#wi-lad-table tbody")), await page.innerText("#wi-lad-table tbody"));
    // Sell all 10, then buy 4 at $90: only the 4 are left, and their cost is known.
    await page.fill(".lad-sh", "10"); await page.click("#wi-lad-add");
    const b = page.locator(".lad-row").nth(1); await b.locator(".lad-px").fill("90"); await b.locator(".lad-sh").fill("4");
    eq("ladder: selling out clears the unknown cost", await stat(page, L, "^Average cost"), "unknown → $90.00");
    eq("ladder: ... but that sale's gain stays unknown", await stat(page, L, "^Gain realised"), "n/a");
    eq("ladder: ... and what is left can be measured", await stat(page, L, "^Remaining position vs cost, at today"), "$40 (+11.1%)");
    await page.selectOption("#pick", "1"); await page.fill("#wi-add", "10");
    eq("add box: a known cost still averages", await stat(page, A, "^Average cost"), "$80.00 → $90.00");
    await done("What if", page);
  });

  await section("export", async () => {
    const page = await open([H("NVDA", 10, ""), H("JNJ", 10, 80)]);
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#export-csv")]);
    const lines = fs.readFileSync(await dl.path(), "utf8").split("\n");
    check("export: a missing cost is blank, not 0", /^"NVDA",10,,2025-01-02,/.test(lines[1]) && /^"JNJ",10,80,/.test(lines[2]), lines.join(" / "));
    await done("export", page);
  });

  await browser.close(); s.close();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)));
  console.log("\n" + (results.length - bad.length) + " passed, " + bad.length + " failed");
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
