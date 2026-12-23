/* Tests: the Portfolio tab opens with where you stand; everything else sits in sections below it.
   Run: node tests/summary.test.cjs   (needs Playwright, npm i -D playwright; no network)

   THE CONTRACT (redesign PR 1, plan agreed with the owner 2026-12-23)
     #summary heads the Portfolio tab: how many limits are broken, which is furthest over, and value, swing and how many
       holdings it acts like. It is hidden on the other tabs.
     A broken limit is one line under "Limit flags" about a stock, a sector, a correlated pair or group, the swing or a margin
       call. A review point, a target, a filing and a missing price are not limits. "Furthest over" is the largest multiple of its limit; a margin call comes first.
     The summary never claims more than was checked: with no prices, or a holding left out, it says so.
     The purchase box (see buybox.test.cjs) and the bars come next; both lists of bars share one scale. Then the setup card, then the sections.
     Sections start closed when there are holdings. With none, Holdings is open. A section opens by itself when something
       inside needs you. Which ones are open is not saved, and nothing saved changes.
     An empty portfolio gets two buttons: add a holding, or look around with the example. */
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
/* AAPL 40%, JPM 20%, XOM 5%, cash 35%: over on two stocks and on Technology. AAPL is 4 times its limit, Technology 1.33. */
const TWO = { holdings: [h("AAPL", 40), h("JPM", 20), h("XOM", 5)], cash: 3500 };
const CALM = { holdings: [h("AAPL", 5), h("JPM", 5), h("XOM", 5)], cash: 8500 };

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
const sum = (page) => page.innerText("#summary");
const head = (page) => page.innerText("#summary h2");
const saved = (page) => page.evaluate((k) => localStorage.getItem(k), KEY);
const opened = (page) => page.$$eval("details.sec", (l) => l.filter((d) => d.open).map((d) => d.id));
const top = async (page, sel) => { const b = await page.locator(sel).first().boundingBox(); return b ? Math.round(b.y) : null; };
const flat = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

(async () => {
  const s = await serve(); base = "http://localhost:" + s.address().port + "/";
  browser = await chromium.launch();
  const jobs = [], job = (name, fn) => jobs.push(section(name, fn));

  job("what it says", async () => {
    let page = await open(st(TWO));
    eq("it counts the broken limits", await head(page), "You're over 3 of your limits");
    like("it names the one furthest over", await sum(page), /Furthest over: AAPL is 40\.0% of the portfolio, over your 10% per-stock limit/);
    like("value and cash", await sum(page), /\$10,000[\s\S]*\$3,500 in cash/);
    like("the swing and its limit", await sum(page), /\d+\.\d%\s*limit 60%/);
    like("how many holdings it acts like", await sum(page), /2\.\d holdings\s*you own 3/);
    eq("the count is the number of limits listed below", await page.$$eval("#balance .flags li", (l) => l.filter((x) => /, over your/.test(x.textContent)).length), 3);
    await page.evaluate(() => { document.querySelectorAll("details.sec").forEach((d) => { d.open = true; }); });
    await page.fill("#l-maxStock", "50"); await page.press("#l-maxStock", "Tab");
    eq("it follows a changed limit", await head(page), "You're over 1 of your limits");
    like("with one broken, it just says which", await sum(page), /Technology is 40\.0% of the portfolio, over your 30% sector limit/); not("and doesn't compare", await sum(page), /Furthest/);
    for (const t of ["decide", "screen", "journal"]) { await page.click("#t-" + t); check("hidden on " + t, !(await page.isVisible("#summary")), "shown"); }
    await page.click("#t-portfolio"); check("back on Portfolio", await page.isVisible("#summary"), "hidden");
    await done("two over", page);

    page = await open(st(CALM));
    eq("nothing broken", await head(page), "You're within every limit you set"); await done("calm", page);
    page = await open(st(Object.assign({ setup: "skipped" }, CALM)));
    eq("limits you haven't confirmed aren't called yours", await head(page), "You're within the starting limits"); not("anywhere in it", await sum(page), /your limit|your 10%/); await done("calm, starting", page);
    page = await open(st(Object.assign({ setup: "skipped" }, TWO)));
    eq("nor when they are broken", await head(page), "You're over 3 of the starting limits"); like("nor in the sentence", await sum(page), /over the starting 10% per-stock limit/); await done("over, starting", page);
  });

  job("what counts as a limit", async () => {
    let page = await open(st(Object.assign({}, CALM, { limits: Object.assign({}, LIMITS, { ddBudget: 1 }), strategy: { horizon: null, sectorTargets: { Energy: [20, 30] } } })));
    check("the page does list a review point and a target", await page.$$eval("#balance .flags li", (l) => l.some((x) => /review point/.test(x.textContent)) && l.some((x) => /target/.test(x.textContent))), "");
    eq("neither is a broken limit", await head(page), "You're within every limit you set"); await done("review point", page);
    // $6,500 of stock on a $6,000 loan: 7.7% equity against 30%.
    page = await open(st({ holdings: TWO.holdings, margin: { loan: 6000, maint: 30, rate: "" } }));
    like("a margin call is said first", await sum(page), /margin call now/); not("without a comparison", await sum(page), /Furthest/); await done("margin call", page);
    page = await open(st(Object.assign({}, CALM, { limits: Object.assign({}, LIMITS, { volBudget: 1 }) })));
    eq("too much swing counts", await head(page), "You're over 1 of your limits"); like("and is named", await sum(page), /typical swing is .* over your 1% limit/); await done("swing", page);
    // MSFT and JPM correlate at 0.55 in the demo data: one pair over 0.5 (1.1 times), and one group of 16% (1.6 times).
    page = await open(st({ holdings: [h("MSFT", 8), h("JPM", 8)], cash: 8400, limits: Object.assign({}, LIMITS, { maxCorr: 0.5 }) }));
    eq("a pair and its group both count", await head(page), "You're over 2 of your limits"); like("the group is further over", await sum(page), /Furthest over: (MSFT, JPM|JPM, MSFT) move together .* add up to 16\.0%/); await done("group", page);
  });

  job("no more than was checked", async () => {
    let page = await open(st({ holdings: [h("ZZZZ", 5, { cost: "", ovr: "" })], cash: 0 }));
    not("holdings with no value: no claim about limits", await head(page), /within|over/i); like("it says why", await sum(page), /price/i); await done("no value", page);
    page = await open(st({ holdings: CALM.holdings.concat([h("ZZZZ", 5, { cost: "", ovr: "" })]), cash: 8500 }));
    like("one left out is said", await sum(page), /ZZZZ has no price or cost, so it isn't counted/); await done("one left out", page);
    page = await open(st({ holdings: [h("ZZZZ", 5)], cash: 9500 }));
    like("no price history: the swing isn't claimed", await sum(page), /swing[\s\S]*n\/a/i); like("and the sentence says so", await sum(page), /swing can't be checked/); await done("no history", page);
    page = await open(st({ holdings: [h("<IMG SRC=X ONERROR=ALERT(1)>", 5)], cash: 0 }));
    eq("a ticker is text, never markup", await page.locator("#summary img, #balance img").count(), 0); await done("markup", page);
  });

  job("the order of things", async () => {
    for (const [name, o, max] of [["desktop", {}, 640], ["phone", { viewport: { width: 390, height: 664 } }, 664]]) {
      const page = await open(st(TWO), o), y = {};
      for (const k of ["#summary h2", "#balance .bars", "#sec-holdings", "#sec-changes", "#sec-limits"]) y[k] = await top(page, k);
      const v = Object.values(y); check(name + ": summary, bars, Holdings, Test changes, limits", v.every((x) => x != null) && v.every((x, i) => !i || x > v[i - 1]), JSON.stringify(y));
      check(name + ": the bars start on the first screen", y["#balance .bars"] < max, "at " + y["#balance .bars"]);
      check(name + ": no sideways page scroll", await flat(page), ""); not(name + ": no script names on it", await page.innerText("body"), /\.py\b|scripts\//);
      await page.evaluate(() => { document.querySelectorAll("details").forEach((d) => { d.open = true; }); }); check(name + ": nor with everything open", await flat(page), "");
      await done(name, page);
    }
  });

  job("the bars", async () => {
    let page = await open(st(TWO), { colorScheme: "dark" });
    const m = await page.$$eval("#balance .bars", (l) => l.map((b) => { const r = b.querySelector(".bar-row"), t = r.querySelector(".bar-track").getBoundingClientRect(), f = r.querySelector(".bar-fill").getBoundingClientRect(), k = r.querySelector(".bar-limit").getBoundingClientRect(); return { fill: f.width / t.width, lim: (k.left - t.left) / t.width }; }));
    check("the longest bar uses more than half its track", m[0] && m[0].fill > 0.5 && m[0].fill <= 1, JSON.stringify(m));
    check("the limit is drawn to the same scale: 10 of 40", m[0] && Math.abs(m[0].lim / m[0].fill - 0.25) < 0.02, JSON.stringify(m));
    check("both lists share one scale", m.length === 2 && Math.abs(m[0].fill - m[1].fill) < 0.02, JSON.stringify(m));
    const t = await page.innerText("#balance"); not("no \"black\" line in dark mode", t, /black/i); like("the line is explained", t, /line[^.]*your limit/i);
    eq("a bar over its limit says so in words", await page.$eval("#balance .bars", (b) => [...b.querySelectorAll(".bar-row")].map((r) => /over/.test(r.innerText))), [true, true, false]);
    await done("bars", page);
    page = await open(st({ holdings: [h("AAPL", 100)], cash: 0 }));
    check("a holding at 100% stays inside its track", await page.$eval("#balance .bar-row", (r) => r.querySelector(".bar-fill").getBoundingClientRect().right <= r.querySelector(".bar-track").getBoundingClientRect().right + 1), ""); await done("100%", page);
  });

  job("sections", async () => {
    let page = await open(st(TWO)); const before = await saved(page);
    eq("with holdings, they start closed", await opened(page), []);
    const names = await page.$$eval("#p-portfolio details.sec > summary", (l) => l.map((x) => x.innerText.trim())); check("each has a name, and Holdings says how many", names.length >= 4 && names.every(Boolean) && /Holdings\s*3/.test(names[0]), JSON.stringify(names));
    await page.focus("#sec-holdings > summary"); await page.keyboard.press("Enter"); check("the keyboard opens one", await page.isVisible("#holdings"), "");
    eq("opening one saves nothing", await saved(page), before);
    await page.reload(); await page.waitForSelector("#balance .bars"); eq("and a reload starts closed again", await opened(page), []);
    await page.setInputFiles("#import-file", { name: "h.csv", mimeType: "text/csv", buffer: Buffer.from("ticker,shares,cost\nAAPL,41,100\n") });
    await page.waitForSelector("#im-table"); check("an import preview opens its section", await page.isVisible("#im-table"), "");
    await done("closed", page);
    page = await open(st(TWO)); await page.click("#t-screen"); await page.click("#cands button.tc-test");
    check("Test on the Screen tab opens Test changes", await page.isVisible("#tc-table"), "hidden"); await done("test button", page);
  });

  job("an empty portfolio", async () => {
    let page = await open();
    eq("it asks for the one thing it needs", await head(page), "What do you own?"); eq("only Holdings is open", await opened(page), ["sec-holdings"]);
    check("no empty Balance panel", !(await page.isVisible("#balance")), "shown"); like("it says where your numbers stay", await sum(page), /stay in this browser/i);
    check("the setup card comes before Holdings", (await top(page, "#setup .panel")) < (await top(page, "#sec-holdings")), "");
    await page.evaluate(() => { document.getElementById("sec-holdings").open = false; }); await page.click("#sum-add");
    eq("Add a holding opens the section, adds a row and puts you in it", await page.evaluate(() => [document.getElementById("sec-holdings").open, document.querySelectorAll("#holdings tbody tr").length, !!document.activeElement.closest("#holdings tbody tr")]), [true, 1, true]);
    await done("add", page);
    page = await open(); await page.click("#sum-example"); await page.waitForSelector("#balance .bars");
    like("the example loads in one click", await head(page), /over \d+ of the starting limits/); eq("and the keyboard lands on the answer", await page.evaluate(() => document.activeElement.id), "sum-h"); check("the bars come before the setup card", (await top(page, "#balance .bars")) < (await top(page, "#setup .panel")), "");
    await page.click("#su-ok"); check("answering the card puts you somewhere you can see", await page.evaluate(() => document.activeElement !== document.body && !!document.activeElement.offsetParent), "focus lost");
    eq("and the limits become yours", /of your limits/.test(await head(page)), true); await done("example", page);
    page = await open(st({ cash: 700 })); await page.evaluate(() => { document.getElementById("sec-holdings").open = false; }); await page.click("#sum-example");
    check("with only cash to lose, it still asks, where you can see it", await page.isVisible("#ex-apply"), ""); await done("cash only", page);
    page = await open(st(TWO)); await page.evaluate(() => { document.getElementById("sec-holdings").open = true; }); await page.click("#load-example"); await page.click("#ex-apply");
    await page.evaluate(() => { document.getElementById("sec-holdings").open = false; }); await page.click("#t-decide"); await page.click("#t-portfolio");
    eq("a closed section stays closed when you change tabs", await opened(page), []); await done("stays closed", page);
  });

  await Promise.all(jobs);
  await browser.close(); s.close();
  results.forEach((r) => console.log((r.ok ? "ok    " : "FAIL  ") + r.name + (r.ok ? "" : "\n      " + r.detail)));
  const bad = results.filter((r) => !r.ok).length;
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
