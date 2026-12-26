/* Tests: the "Do they move together?" grid, the price chart you can read values from, and the how-to.
   Run: node tests/charts.test.cjs   (needs Playwright, npm i -D playwright; no network)

   THE CONTRACT (redesign PR 3, plan agreed with the owner 2026-12-23; the how-to was asked for with it)
     #moves sits under the bars: stocks down and across (GOOG and GOOGL are one), each pair once, with its correlation in the cell and a
       darker fill for a higher one. A pair over the limit is outlined, not only coloured. It uses the same figures as the flags.
     A sentence names the closest and least alike pairs over ALL holdings. Pointing at or tapping a cell explains that pair.
     Over 12 stocks it opens with the 12 largest, and a button shows all. A stock typed in the purchase box joins the grid as the
       last row, so its figures read straight across, and the list beside the grid turns from the closest pairs to that stock's.
     A stock with no price history is named under the grid, never drawn as 0. With fewer than two stocks there is no grid.
     The price chart shows a date, a close and the change since then for the point under the mouse, a finger or the arrow keys;
       otherwise the latest. Its text is at least 12px on a desktop and on a phone. The outlook charts are readable on a phone.
     "How to use" in the header opens short directions on any tab, and each step can take you there. Nothing here is saved. */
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
/* Three stocks at 5% and 85% cash: 5 more shares of any of them reach the 10% limit exactly. */
const CALM = { holdings: [h("AAPL", 5), h("JPM", 5), h("XOM", 5)], cash: 8500 };
const TWO = { holdings: [h("AAPL", 40), h("JPM", 20), h("XOM", 5)], cash: 3500 };
const WIDE = Object.assign({}, LIMITS, { maxStock: 100, maxSector: 100, maxCorr: 1 });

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
const buy = async (page, t, amt, fund) => { await page.fill("#buy-t", t); await page.fill("#buy-amt", String(amt)); if (fund) await page.selectOption("#buy-fund", fund); };
const grid = (page) => page.$$eval("#mv-grid tr", (l) => l.map((r) => Array.from(r.children).map((c) => c.textContent.trim())));
const say = (page) => page.innerText("#mv-say");
const read = (page) => page.innerText("#chart .pc-read");
const demo = JSON.parse(fs.readFileSync(path.join(DOCS, "data", "demo.json"), "utf8"));
const rho = (a, b) => demo.corr.matrix[demo.corr.tickers.indexOf(a)][demo.corr.tickers.indexOf(b)];
const two = (x) => x.toFixed(2).replace(/^-0\.00$/, "0.00").replace("-", "\u2212");
const small = (page, sel) => page.$$eval(sel, (l) => l.map((t) => { const s = t.ownerSVGElement, k = s.getBoundingClientRect().width / s.viewBox.baseVal.width; return parseFloat(getComputedStyle(t).fontSize) * k; }));

(async () => {
  const s = await serve(); base = "http://localhost:" + s.address().port + "/";
  browser = await chromium.launch();
  const jobs = [], job = (name, fn) => jobs.push(section(name, fn));

  job("the grid", async () => {
    const four = { holdings: [h("AAPL", 8), h("MSFT", 6), h("JPM", 5), h("AGG", 4)], cash: 7700 };
    let page = await open(st(four)), before = await saved(page), g = await grid(page);
    eq("largest first, across", g[0], ["", "AAPL", "MSFT", "JPM"]); eq("and down", g.slice(1).map((r) => r[0]), ["MSFT", "JPM", "AGG"]);
    const cells = await page.$$eval("#mv-grid td[data-a]", (l) => l.map((c) => [c.dataset.a, c.dataset.b, c.textContent.trim()]));
    eq("each pair once", cells.length, 6); check("with the correlation from the price data", cells.length && cells.every((c) => c[2] === two(rho(c[0], c[1]))), JSON.stringify(cells));
    const pairs = cells.map((c) => [rho(c[0], c[1]), c[0], c[1]]).sort((a, b) => b[0] - a[0]);
    like("the closest pair is named", await say(page), new RegExp("Closest: (" + pairs[0][1] + " and " + pairs[0][2] + "|" + pairs[0][2] + " and " + pairs[0][1] + ") at " + two(pairs[0][0])));
    like("and the least alike", await say(page), /Least alike: \w+ and \w+ at/);
    const tone = await page.$$eval("#mv-grid td[data-a]", (l) => l.map((c) => [parseFloat(c.style.getPropertyValue("--r")), c.textContent.trim()]));
    check("a higher figure is a darker cell", tone.every((x) => tone.every((y) => (x[1] > y[1] && !/\u2212/.test(x[1] + y[1]) ? x[0] >= y[0] : true))), JSON.stringify(tone));
    await page.hover('#mv-grid td[data-a="MSFT"], #mv-grid td[data-b="MSFT"]'); like("pointing at a cell explains the pair", await say(page), /MSFT[\s\S]*\d\.\d\d[\s\S]*(same way|loosely|barely|step|opposite)/);
    await page.hover("h1"); like("then it goes back", await say(page), /Closest:/);
    check("the panel comes after the bars", (await page.locator("#moves").boundingBox()).y > (await page.locator("#balance .bars").first().boundingBox()).y, "");
    await buy(page, "JNJ", 300); g = await grid(page); eq("a stock being considered is the last row, against everything", [g[4][0], g[4].length], ["JNJ buying", 5]); like("with its closest beside it", await page.innerText(".mv-top"), /JNJ and what you own/); await page.click("#buy-clear"); eq("then leaves", (await grid(page)).length, 4); like("and the closest pairs are back", await page.innerText(".mv-top"), new RegExp("Closest pairs\\s*(" + pairs[0][1] + " and " + pairs[0][2] + "|" + pairs[0][2] + " and " + pairs[0][1] + ")"));
    eq("nothing is saved", await saved(page), before); await done("grid", page);

    page = await open(st(Object.assign({}, four, { limits: Object.assign({}, LIMITS, { maxCorr: 0.5 }) })));
    const over = await page.$$eval("#mv-grid td.over", (l) => l.map((c) => [c.dataset.a, c.dataset.b])), flagged = (await page.$$eval("#balance .flags li", (l) => l.map((x) => x.textContent))).filter((x) => /move together \(correlation/.test(x)).length;
    check("pairs over the limit are marked, the same ones as the flags", over.length > 0 && over.length === flagged, over.length + " marked, " + flagged + " flags"); like("the sentence says it's over", await say(page), /over your 0\.5 limit/);
    await page.hover("#mv-grid td.over"); like("so does the cell", await say(page), /closer to one bet/i); await done("over", page);
  });

  job("the grid's edges", async () => {
    let page = await open(st({ holdings: [h("AAPL", 5)], cash: 9500 })); check("one stock: no grid", !(await page.isVisible("#moves")), ""); await done("one", page);
    page = await open(st({ holdings: [h("GOOG", 5), h("GOOGL", 5), h("JPM", 5)], cash: 8500 })); eq("GOOG and GOOGL are one stock", await page.locator("#mv-grid td[data-a]").count(), 1); await done("classes", page);
    page = await open(st({ holdings: [h("AAPL", 5), h("JPM", 5), h("ZZZZ", 5)], cash: 8500 })); eq("no history: not in the grid", await page.locator("#mv-grid td[data-a]").count(), 1); like("but named", await page.innerText("#moves"), /ZZZZ[\s\S]*no price history/); await done("no history", page);
    page = await open(st({ holdings: [h("AAPL", 5), h("<img src=x onerror=alert(1)>", 5), h("JPM", 5)], cash: 8500 })); eq("a ticker is text, never markup", await page.locator("#moves img").count(), 0); await done("markup", page);
    const all = demo.corr.tickers.filter((t) => t !== "GOOG");
    page = await open(st({ holdings: all.map((t, i) => h(t, all.length - i)), cash: 0, limits: Object.assign({}, LIMITS, { maxCorr: 0.99 }) }));
    eq("many stocks: the 12 largest", (await grid(page)).slice(1).map((r) => r[0]), all.slice(1, 12)); let best = [-2];
    all.forEach((a, i) => all.forEach((b, j) => { if (j < i && rho(a, b) > best[0]) best = [rho(a, b), a, b]; }));
    like("the closest pair is over all of them", await say(page), new RegExp("(" + best[1] + " and " + best[2] + "|" + best[2] + " and " + best[1] + ")")); check("no sideways page scroll", await flat(page), "");
    await page.click("#mv-all"); eq("a button shows all", (await grid(page)).length, all.length); check("still no sideways page scroll", await flat(page), ""); await page.click("#mv-all"); eq("and back", (await grid(page)).length, 12); await done("many", page);
    page = await open(st({ holdings: all.map((t, i) => h(t, 40 - i)), cash: 0 }), { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); check("phone: no sideways page scroll", await flat(page), "");
    await page.locator("#mv-grid td[data-a]").first().tap(); like("phone: a tap explains a pair", await say(page), /\w+ and \w+[\s\S]*\d\.\d\d/); not("not the summary", await say(page), /Closest:/); await done("phone grid", page);
  });

  job("the price chart", async () => {
    const page = await open(st({ holdings: [h("AAPL", 5, { ovr: "", cost: 420 })], cash: 9000 })); await page.click("#t-decide"); await page.waitForSelector("#chart svg");
    const H = demo.history.AAPL.slice(-252), last = H[H.length - 1], usd = (x) => "$" + x.toFixed(2);
    like("at rest: the latest close", await read(page), new RegExp(usd(last[1]).replace(/[$.]/g, "\\$&"))); like("with its date in words", await read(page), /Dec 2, 2026/);
    const b = await page.locator("#chart .pc-plot").boundingBox(); await page.mouse.move(b.x + 1, b.y + b.height / 2); like("the left edge is the first day", await read(page), new RegExp(usd(H[0][1]).replace(/[$.]/g, "\\$&")));
    like("and the change since", await read(page), new RegExp("\\+?" + ((last[1] / H[0][1] - 1) * 100).toFixed(1).replace(".", "\\.") + "% since")); check("a line marks the day", await page.$eval("#chart .pc-at", (l) => getComputedStyle(l).display !== "none" && +l.getAttribute("x1") > 0), "");
    await page.mouse.move(b.x + b.width / 2, b.y + 20); const mid = await read(page); await page.mouse.move(5, 5); not("leaving puts the latest back", await read(page), new RegExp(mid.split("\n")[0].replace(/[$.]/g, "\\$&")));
    await page.focus("#chart .pc-plot"); await page.keyboard.press("Home"); like("the keyboard works too", await read(page), new RegExp(usd(H[0][1]).replace(/[$.]/g, "\\$&"))); await page.keyboard.press("ArrowRight"); like("a day at a time", await read(page), new RegExp(usd(H[1][1]).replace(/[$.]/g, "\\$&")));
    like("and is read out", await page.getAttribute("#chart .pc-plot", "aria-valuetext"), new RegExp(usd(H[1][1]).replace(/[$.]/g, "\\$&")));
    const text = await page.$$eval("#chart svg text", (l) => l.map((x) => x.textContent)); check("round dollar labels", text.filter((x) => /^\$\d+0$/.test(x)).length >= 3, text.join(" | ")); check("months, not raw dates", text.some((x) => /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/.test(x)) && !text.some((x) => /\d{4}-\d\d/.test(x)), text.join(" | "));
    check("your cost is labelled", text.some((x) => /420\.00/.test(x)), text.join(" | ")); const f = await small(page, "#chart svg text"); check("text is 12px or more", Math.min(...f) >= 11.9, String(Math.min(...f)));
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(200); const g = await small(page, "#chart svg text"); check("and on a phone", Math.min(...g) >= 11.9, String(Math.min(...g))); check("no sideways page scroll", await flat(page), "");
    const fan = await small(page, "#wi-fan svg text"); check("the outlook chart is readable on a phone", fan.length && Math.min(...fan) >= 9.9, String(Math.min(...fan))); await done("price chart", page);
  });

  job("a chart with little to show", async () => {
    const page = await open(st({ holdings: [h("ZZZZ", 5)], cash: 9000 })); await page.click("#t-decide"); like("no history: it says so", await page.innerText("#chart"), /No price history for ZZZZ/); await done("none", page);
  });

  job("the how-to", async () => {
    let page = await open(null); const before = await saved(page); check("closed to begin with", !(await page.isVisible("#howto")), "");
    await page.click("#how-open"); check("the header opens it", await page.isVisible("#howto"), ""); eq("and says so", await page.getAttribute("#how-open", "aria-expanded"), "true");
    const text = await page.innerText("#howto"); for (const re of [/limits/i, /Holdings/, /Get real prices/, /Save backup/, /Thinking of buying\?/, /Decide/, /Screen/, /Journal/, /not financial advice/i]) like("it covers " + re, text, re);
    check("it stays short", text.split(/\s+/).length < 330, text.split(/\s+/).length + " words"); eq("reading it saves nothing", await saved(page), before);
    await page.click('#howto [data-go="sec-holdings"]'); check("a step takes you there", await page.isVisible("#add-row"), ""); await page.click('#howto [data-go="prices"]'); check("prices too", await page.isVisible("#pp-key"), "");
    await page.click('#howto [data-go="screen"]'); check("and other tabs", await page.isVisible("#cands"), ""); check("it stays open for the next step", await page.isVisible("#howto"), "");
    await page.click("#how-close"); check("Close closes it", !(await page.isVisible("#howto")), ""); eq("the keyboard returns to the button", await page.evaluate(() => document.activeElement.id), "how-open"); await done("how-to", page);
    // Every place it names must exist, with the name it uses.
    page = await open(st(CALM)); await page.click("#how-open"); const names = await page.$$eval("#howto [data-go]", (l) => l.map((b) => [b.dataset.go, b.textContent.trim()]));
    const real = await page.evaluate((l) => l.map(([g]) => { const e = document.getElementById("t-" + g) || document.getElementById(g) || document.getElementById("get-" + g); return e ? (e.querySelector("h2") || e).textContent.trim() : null; }), names); eq("its names match the page", names.map((x) => x[1]), real);
    await done("names", page);
    page = await open(st(CALM), { viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true }); const r = await page.locator("#balance .bar-row").first().boundingBox(); check("phone: the first bar is still on the first screen", r.y + r.height <= 664, JSON.stringify(r)); await page.click("#how-open"); check("phone: no sideways scroll", await flat(page), ""); await done("phone how-to", page);
  });

  /* A longer sentence used to push the grid down, out from under a mouse, which wiped the sentence again. */
  job("the grid stays put", async () => {
    const S = st({ holdings: [h("AAPL", 8), h("MSFT", 6), h("JPM", 5), h("BRK-B", 4), h("GOOGL", 3)], cash: 7400, limits: Object.assign({}, WIDE, { maxCorr: 0.3 }) });
    await Promise.all([[1280], [700], [390], [320], [390, true]].map(async ([w, touch]) => {
      const page = await open(S, { viewport: { width: w, height: 900 }, isMobile: !!touch, hasTouch: !!touch }), n = w + (touch ? "px, tapping" : "px, a mouse"), bad = [];
      const cells = page.locator("#mv-grid td[data-a]"), N = await cells.count(); check(n + ": some pairs are over", await page.locator("#mv-grid td.over").count() > 1, "");
      await page.locator("#moves").scrollIntoViewIfNeeded(); await page.evaluate(() => document.getElementById("mv-say").scrollIntoView());
      const top = () => page.evaluate(() => document.getElementById("mv-grid").getBoundingClientRect().top + scrollY), y = await top();
      for (let i = 0; i < N; i++) { const c = cells.nth(i), want = await c.evaluate((e) => e.dataset.a + " and " + e.dataset.b); await (touch ? c.tap() : c.hover()); await page.waitForTimeout(40); const t = await say(page); if (!t.startsWith(want) || Math.abs(await top() - y) > 1) bad.push(want + ": " + t.slice(0, 30) + ", moved " + Math.round(await top() - y)); }
      eq(n + ": every pair explains itself and nothing moves", bad, []);
      await page.click("#t-decide"); await page.setViewportSize({ width: 390, height: 900 }); await page.click("#t-portfolio"); await page.waitForTimeout(60);
      const y2 = await top(); await page.locator("#mv-grid td.over").first().hover(); await page.waitForTimeout(40); check(n + ": also after a new width on another tab", Math.abs(await top() - y2) <= 1, "moved " + (await top() - y2));
      await done(n, page);
    }));
  });

  await Promise.all(jobs);
  await browser.close(); s.close();
  results.forEach((r) => console.log((r.ok ? "ok    " : "FAIL  ") + r.name + (r.ok ? "" : "\n      " + r.detail)));
  const bad = results.filter((r) => !r.ok).length;
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
