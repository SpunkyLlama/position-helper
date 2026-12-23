/* Tests for the buy / sell ladder in the What if panel.
   Run: node tests/ladder.test.cjs   (needs Playwright). Fixture: AAPL, 100 shares, $100 price, $80 cost, 7 equal positions ($70,000, no cash).
   Expected numbers are worked by hand (comments show the arithmetic) or recomputed here with independent code. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const DEMO = JSON.parse(fs.readFileSync(path.join(DOCS, "data", "demo.json"), "utf8"));
const BUFFETT = { maxStock: 20, maxSector: 40, maxCorr: 0.85, volBudget: 20, ddBudget: 45 };
const results = [];
const check = (n, ok, d) => results.push({ name: n, ok, detail: ok ? "" : d });
const eq = (n, got, want) => check(n, got === want, "got " + JSON.stringify(got) + ", want " + JSON.stringify(want));
const phi = (z) => { const n = 20000, a = -10, h = (z - a) / n, f = (x) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI); let s = f(a) + f(z); for (let i = 1; i < n; i++) s += f(a + i * h) * (i % 2 ? 4 : 2); return s * h / 3; };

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
async function fresh(browser, base) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage(); page.errs = [];
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") page.errs.push(m.text()); });
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.setInputFiles("#import-file", { name: "h.csv", mimeType: "text/csv", buffer: fs.readFileSync(path.join(__dirname, "magnificent7.csv")) });
  await page.waitForSelector("#balance .bars");
  for (const k of Object.keys(BUFFETT)) { await page.fill("#l-" + k, String(BUFFETT[k])); await page.dispatchEvent("#l-" + k, "change"); }
  await page.click("#t-decide"); await page.selectOption("#pick", { label: "AAPL · 14.3%" });
  return page;
}
const setRange = (page, id, v) => page.evaluate(([i, x]) => { const e = document.getElementById(i); e.value = x; e.dispatchEvent(new Event("input", { bubbles: true })); }, [id, String(v)]);
async function level(page, i, side, px, sh) {
  const row = page.locator(".lad-row").nth(i);
  await row.locator(".lad-side").selectOption(side);
  await row.locator(".lad-px").fill(String(px)); await row.locator(".lad-sh").fill(String(sh));
}
const table = (page) => page.$$eval("#wi-lad-table tbody tr", (trs) => trs.map((tr) => [...tr.querySelectorAll("td")].map((t) => t.textContent)));
const dl = (page) => page.$$eval("#wi-lad-out dl dt", (dts) => Object.fromEntries(dts.map((dt) => [dt.textContent, dt.nextElementSibling.textContent])));
// Independent Monte Carlo for the touch chance: daily-ish steps, seeded generator, GBM with log drift m and volatility sd.
function mcTouch(L, sd, m, T, paths, steps) {
  let seed = 12345; const u = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const dt = T / steps, vs = sd * Math.sqrt(dt), b = Math.log(L / 100); let hit = 0;
  for (let p = 0; p < paths; p++) {
    let x = 0;
    for (let k = 0; k < steps; k++) { x += m * dt + vs * Math.sqrt(-2 * Math.log(u() || 1e-12)) * Math.cos(2 * Math.PI * u()); if (b < 0 ? x <= b : x >= b) { hit++; break; } }
  }
  return hit / paths;
}

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();
  const vol = DEMO.tickers.AAPL.vol;
  const page = await fresh(browser, base);

  eq("starts with one empty level", await page.locator(".lad-row").count(), 1);
  check("empty ladder shows a hint", /Enter a price and a number of shares/.test(await page.textContent("#wi-lad-out")), await page.textContent("#wi-lad-out"));

  await page.click("#wi-lad-add");
  eq("add a level: two rows", await page.locator(".lad-row").count(), 2);
  await level(page, 0, "buy", 90, 50);
  await level(page, 1, "sell", 120, 30);
  let t = await table(page);
  // Row 1, buy 50 at $90: cash out 4,500; shares 150; basis 8,000 + 4,500 = 12,500; average 83.33.
  eq("row 1: buy 50 @ 90 cash out $4,500, 150 shares, average cost $83.33", [t[0][5], t[0][6], t[0][7]].join("|"), "−$4,500|150|$83.33");
  eq("row 1: price is -10.0% vs today", t[0][3], "-10.0%");
  // Row 2, sell 30 at $120 at the average $83.33: cash in 3,600; shares 120; average unchanged.
  eq("row 2: sell 30 @ 120 cash in $3,600, 120 shares, average cost unchanged", [t[1][5], t[1][6], t[1][7]].join("|"), "+$3,600|120|$83.33");
  const s = await dl(page);
  eq("summary: bought / sold", s["Shares bought / sold"], "50 / 30");
  eq("summary: spent / received", s["Spent on buys / received from sells"], "$4,500 / $3,600");
  eq("summary: shares held 100 -> 120", s["Shares held"], "100 → 120");
  eq("summary: realised gain = 30 x (120 - 83.33) = $1,100", s["Gain realised by the sells (vs average cost, before tax)"], "$1,100");
  // Remaining basis 12,500 - 30 x 83.33 = 10,000; value 120 x 100 = 12,000; gain 2,000 = +20.0%.
  eq("summary: remaining position vs cost at today's price", s["Remaining position vs cost, at today's price"], "$2,000 (+20.0%)");
  // Total = 70,000 + 50x100 - 30x100 + 3,600 = 75,600; weight = 12,000 / 75,600 = 15.87%.
  eq("summary: weight 14.3% -> 15.9%", s["Weight in portfolio"], "14.3% → 15.9% of 20% max");
  eq("summary: volume share = 80 shares / adv", s["All levels vs. a normal day's trading"], (function (v) { return v >= 0.01 ? (v * 100).toFixed(1) + "%" : v >= 0.0001 ? (v * 100).toFixed(2) + "%" : "<0.01%"; })(80 / DEMO.tickers.AAPL.adv));

  // Touch chance, 12 months, no drift: 2 x Phi(ln(P_level / 100) / vol) for a level below, 2 x (1 - Phi(...)) above.
  eq("touch: buy @ 90 within 12 mo = 2 x Phi(ln .9 / vol)", t[0][8], Math.round(2 * phi(Math.log(0.9) / vol) * 100) + "%");
  eq("touch: sell @ 120 within 12 mo = 2 x (1 - Phi(ln 1.2 / vol))", t[1][8], Math.round(2 * (1 - phi(Math.log(1.2) / vol)) * 100) + "%");
  await setRange(page, "wi-mo", 3);
  t = await table(page);
  eq("touch: 3-month horizon shrinks the chance (buy @ 90)", t[0][8], Math.round(2 * phi(Math.log(0.9) / (vol * 0.5)) * 100) + "%");
  check("touch: column header names the horizon", /within 3 mo/.test(await page.textContent("#wi-lad-table thead")), "header");
  await setRange(page, "wi-mo", 12);
  // With a +10% a year assumed return the formula changes; check it against a simulation (tolerance 3 points).
  await setRange(page, "wi-dr", 10);
  t = await table(page);
  const mc = mcTouch(90, vol, Math.log(1.1), 1, 6000, 2000) * 100, got = parseInt(t[0][8], 10);
  check("touch with +10% drift: buy @ 90 within 3 points of a simulation (sim " + mc.toFixed(1) + "%)", Math.abs(got - mc) <= 3, "got " + got + "%, sim " + mc.toFixed(1) + "%");
  const mc2 = mcTouch(120, vol, Math.log(1.1), 1, 6000, 2000) * 100, got2 = parseInt(t[1][8], 10);
  check("touch with +10% drift: sell @ 120 within 3 points of a simulation (sim " + mc2.toFixed(1) + "%)", Math.abs(got2 - mc2) <= 3, "got " + got2 + "%, sim " + mc2.toFixed(1) + "%");
  await setRange(page, "wi-dr", 0);

  // Over-selling is cut to what is held, with a warning.
  await level(page, 1, "sell", 120, 500);
  t = await table(page);
  eq("oversell: after buying 50, a sell of 500 is cut to 150 and leaves 0 shares", t[1][4] + "|" + t[1][6], "150|0");
  check("oversell: warning shown", /cut to what is left/.test(await page.textContent("#wi-lad-out")), "no warning");
  await level(page, 1, "sell", 120, 30);

  // Weight limit flag: buy 300 at $100 pushes AAPL far over the 20% limit.
  await level(page, 0, "buy", 100, 300);
  check("limit flag: over the per-stock limit", /over your 20% per-stock limit/.test(await page.textContent("#wi-lad-out")), (await page.textContent("#wi-lad-out")).slice(0, 300));
  await level(page, 0, "buy", 90, 50);

  // Incomplete row, removing a row, typing keeps focus.
  await page.click("#wi-lad-add");
  t = await table(page);
  check("incomplete row is labelled", /incomplete/.test(t[2].join(" ")), t[2].join("|"));
  await page.locator(".lad-row").nth(2).locator(".lad-del").click();
  eq("remove a level: back to two rows", await page.locator(".lad-row").count(), 2);
  const px = page.locator(".lad-row").nth(0).locator(".lad-px");
  await px.focus(); await page.keyboard.press("End"); await page.keyboard.type("5");
  check("typing in a level keeps focus on the field", await px.evaluate((e) => document.activeElement === e), "lost focus");
  check("ladder: no console errors", page.errs.length === 0, page.errs.join("; "));
  await page.context().close();

  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
