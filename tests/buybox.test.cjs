/* Tests: "Thinking of buying?" on the Portfolio tab: a stock and an amount, a verdict, and the purchase on the bars.
   Run: node tests/buybox.test.cjs   (needs Playwright, npm i -D playwright; no network)

   THE CONTRACT (redesign PR 2, plan agreed with the owner 2026-12-23)
     #buy sits above the bars when something is held. It takes a ticker, dollars, and cash or new money. Dollars are rounded
       down to whole shares, as Decide counts them. Cash runs out first; the rest is new money, and it says so.
     The verdict looks at the portfolio after the purchase. It says no when Decide would (a broken limit this stock counts
       toward), and also when the purchase breaks another limit or makes one worse. If fewer shares would fit, it says how many.
     A swing over its limit doesn't count against a purchase that lowers it.
     It never claims more than was checked: no price, no price history and no sector are each said.
     The bars show the purchase as its own piece, the bought stock first. The summary, the flags and Risk stay as they are today.
     Nothing is saved, except that "Get a price" adds the ticker to "Others you are considering".
     "See the full comparison" puts the same purchase in Test changes, once, and keeps the other rows there. */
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
const out = (page) => page.innerText("#buy-out");
const title = (page) => page.innerText("#buy-out .buy-title");
const facts = (page) => page.innerText("#buy-facts");
const pieces = (page) => page.$$eval("#balance .bar-row", (l) => l.filter((r) => r.querySelector(".bar-buy")).map((r) => r.querySelector(".bar-label").textContent));
/* Decide's own answer for a holding, reached by clicking through its questions. */
const YES = ["Only the price moved", "Yes, I would buy", "Yes, written down"];
async function decide(page, i) {
  await page.click("#t-decide"); await page.selectOption("#pick", String(i));
  for (const l of YES) await page.locator("#walk .opt", { hasText: l }).first().click();
  const v = await page.innerText("#walk .verdict"); await page.click("#restart"); await page.click("#t-portfolio"); return v;
}

(async () => {
  const s = await serve(); base = "http://localhost:" + s.address().port + "/";
  browser = await chromium.launch();
  const jobs = [], job = (name, fn) => jobs.push(section(name, fn));

  job("a purchase that fits", async () => {
    const page = await open(st(CALM)), before = await saved(page), flags = await page.innerText("#balance .flags"), top0 = await page.innerText("#summary");
    like("it starts by asking", await out(page), /Pick a stock/i); eq("nothing on the bars yet", await pieces(page), []);
    await buy(page, "aapl", 350);
    eq("it fits", await title(page), "This fits your limits."); like("where the stock goes", await out(page), /AAPL would go from 5\.0% to 8\.0%/);
    like("whole shares only", await facts(page), /3 shares[\s\S]*\$300/); like("cash pays for it", await facts(page), /\$8,500 → \$8,200/);
    eq("drawn on its stock and its sector", await pieces(page), ["AAPL", "Technology"]);
    like("the bar says what it was", await page.innerText("#balance .bar-row >> nth=0"), /8\.0%\s*was 5\.0%/);
    const g = await page.$eval("#balance .bar-row", (r) => { const x = (q) => r.querySelector(q).getBoundingClientRect(); return [x(".bar-fill").width, x(".bar-buy").width, x(".bar-buy").left - x(".bar-fill").right]; });
    check("the piece is to scale: 3 beside 5", Math.abs(g[1] / g[0] - 0.6) < 0.06 && g[2] >= 0 && g[2] < 4, JSON.stringify(g));
    eq("today's flags stay", await page.innerText("#balance .flags"), flags); eq("and so does the summary", await page.innerText("#summary"), top0);
    eq("the typing isn't lost", [await page.inputValue("#buy-t"), await page.inputValue("#buy-amt")], ["aapl", "350"]);
    await page.click("#sec-limits > summary"); check("one click after typing is enough", await page.isVisible("#l-maxStock"), "");
    eq("nothing is saved", await saved(page), before);
    await page.click("#buy-clear"); eq("Clear takes it off the bars", await pieces(page), []); eq("and empties the box", [await page.inputValue("#buy-t"), await page.inputValue("#buy-amt")], ["", ""]);
    await done("fits", page);
  });

  job("a purchase that is too big", async () => {
    let page = await open(st(CALM));
    await buy(page, "AAPL", 500); eq("exactly at the limit fits", await title(page), "This fits your limits.");
    await buy(page, "AAPL", 600);
    eq("one share more doesn't, and it says what would", await title(page), "Too much. Up to 5 shares fit."); like("in dollars", await out(page), /about \$500/); like("and where it is now", await out(page), /AAPL is 5\.0% of the portfolio now/); like("the limit is named", await out(page), /AAPL would be 11\.0% of the portfolio, over your 10% per-stock limit/);
    like("the bar is marked over", await page.innerText("#balance .bar-row >> nth=0"), /over/);
    await done("too big", page);
    page = await open(st(Object.assign({}, CALM, { limits: Object.assign({}, WIDE, { maxStock: 50 }) }))); await buy(page, "AAPL", 6000);
    eq("cash: 45 more shares reach half", await title(page), "Too much. Up to 45 shares fit."); await page.selectOption("#buy-fund", "new");
    eq("new money makes the portfolio bigger, so more fits", await title(page), "This fits your limits."); like("cash is left alone", await facts(page), /Cash\s*\$8,500(?! →)/); await done("new money", page);

    page = await open(st({ holdings: [h("AAPL", 10), h("JPM", 5)], cash: 8500 })); await buy(page, "AAPL", 100);
    eq("no share fits", await title(page), "Do not add. There is no room."); not("so it offers no number", await out(page), /Up to/); await done("full", page);

    page = await open(st(Object.assign({}, CALM, { limits: Object.assign({}, LIMITS, { maxStock: 50, maxSector: 8 }) }))); await buy(page, "AAPL", 500);
    eq("a sector limit counts too", await title(page), "Too much. Up to 3 shares fit."); like("and is named", await out(page), /Technology would be 10\.0%/); await done("sector", page);
  });

  job("already over", async () => {
    let page = await open(st(TWO)); await buy(page, "AAPL", 200);
    eq("the same words as Decide", await title(page), "Do not add. There is no room."); like("both limits are named", await out(page), /AAPL would be 42\.0%[\s\S]*Technology would be 42\.0%/);
    await buy(page, "XOM", 200); eq("a stock with room still fits", await title(page), "This fits your limits."); like("and the others are mentioned", await out(page), /3 limits you're already over don't get worse/);
    await done("over", page);
    page = await open(st(Object.assign({}, TWO, { setup: "skipped" }))); await buy(page, "XOM", 200); eq("limits not confirmed aren't called yours", await title(page), "This fits the starting limits."); await done("starting", page);
  });

  job("it agrees with Decide", async () => {
    const page = await open(st({ holdings: [h("AAPL", 40), h("JPM", 5), h("XOM", 10), h("AGG", 7)], cash: 3800 }));
    for (const [i, t] of [[0, "AAPL"], [1, "JPM"], [2, "XOM"], [3, "AGG"]]) {
      const v = await decide(page, i); await buy(page, t, 100, "cash"); const b = await title(page), add = /\bADD\b/i.test(v) && !/Do not add/.test(v);
      check(t + ": Decide reached a verdict", /Do not add|ADD/i.test(v), v.slice(0, 300)); eq(t + ": one more share, same answer", /fits/.test(b), add);
    }
    await done("agrees", page);
  });

  job("the swing", async () => {
    const s = { holdings: [h("AAPL", 40), h("AGG", 5)], cash: 500, limits: Object.assign({}, WIDE, { volBudget: 20 }) };
    let page = await open(st(s)); await buy(page, "AGG", 500, "new");
    eq("a purchase that lowers it isn't blocked", await title(page), "This fits your limits, and lowers the swing."); like("but it's still over", await out(page), /still over your 20% limit/);
    await page.selectOption("#buy-fund", "cash"); eq("spending cash on it raises it", await title(page), "Do not add. There is no room."); like("it says new money would lower it", await out(page), /new money would lower it/);
    await done("swing", page);
    page = await open(st(Object.assign({}, CALM, { limits: Object.assign({}, WIDE, { volBudget: 10 }) }))); await buy(page, "AAPL", 8000);
    like("a new breach of the swing blocks", await title(page), /^Too much\. Up to \d+ shares fit\.$/); like("and is named", await out(page), /typical swing would be \d+\.\d% a year, over your 10% limit/); await done("new swing", page);
  });

  job("what it can't check", async () => {
    let page = await open(st(CALM));
    await buy(page, "AAPL", 50); eq("less than a share", await title(page), "Not enough for one share."); like("with the price", await out(page), /\$100\.00/); eq("nothing on the bars", await pieces(page), []);
    await buy(page, "AAPL", -5); like("a negative amount is no amount", await out(page), /amount/i); eq("still nothing", await pieces(page), []);
    await buy(page, "ZZZZ", 500); eq("no price", await title(page), "No price for ZZZZ yet."); eq("no guess on the bars", await pieces(page), []);
    await page.click("#buy-price"); await page.waitForSelector("#pp-extra"); like("one click puts it on the price list", await page.inputValue("#pp-extra"), /ZZZZ/); check("and shows the panel", await page.isVisible("#pp-key"), "");
    await buy(page, "<img src=x onerror=alert(1)>", 500); eq("a ticker is text, never markup", await page.locator("#buy img, #balance img").count(), 0); like("and it says what to type", await out(page), /ticker/i); eq("with no button", await page.locator("#buy-price").count(), 0);
    await done("can't", page);
    page = await open(st({ holdings: [h("AAPL", 5), h("ZZZZ", 5)], cash: 9000 })); await buy(page, "ZZZZ", 100);
    eq("no history or sector: it claims less", await title(page), "This fits the limits that could be checked."); like("it says which weren't", await out(page), /sector[\s\S]*swing/i); await done("unknown", page);
    page = await open(st({})); check("nothing held: no box", !(await page.isVisible("#buy")), ""); await done("empty", page);
  });

  job("a stock you don't hold, and cash that runs out", async () => {
    let page = await open(st(CALM)); await buy(page, "JNJ", 500);
    eq("it is a new bar, first", await pieces(page), ["JNJ", "Health Care"]); like("it starts from nothing", await out(page), /JNJ would start at 4\.1%/); await done("new stock", page);
    page = await open(st({ holdings: [h("AAPL", 5), h("JPM", 5)], cash: 200, limits: WIDE })); await buy(page, "AAPL", 500);
    like("the rest is new money, and it says so", await out(page), /cash covers \$200 of the \$500; the other \$300 is treated as new money/); like("cash is used up", await facts(page), /\$200 → \$0/); await done("short", page);
    page = await open(st({ holdings: [h("AAPL", 5)], cash: 0, limits: WIDE })); eq("no cash: new money to begin with", await page.inputValue("#buy-fund"), "new"); await done("no cash", page);
  });

  job("one stock in two rows", async () => {
    let page = await open(st({ holdings: [h("AAPL", 3), h("AAPL", 3, { acct: "ira" }), h("JPM", 5)], cash: 8900 })); await buy(page, "AAPL", 500);
    eq("two accounts count together", await title(page), "Too much. Up to 4 shares fit."); eq("as one bar", await pieces(page), ["AAPL", "Technology"]); await done("accounts", page);
    page = await open(st({ holdings: [h("GOOG", 5), h("GOOGL", 5)], cash: 9000 })); await buy(page, "GOOG", 100);
    eq("GOOG and GOOGL are one stock", await title(page), "Do not add. There is no room."); await done("classes", page);
  });

  job("a target and a fund", async () => {
    let page = await open(st({ holdings: [h("AAPL", 5, { tgtLo: 4, tgtHi: 7 }), h("JPM", 5)], cash: 9000 })); await buy(page, "AAPL", 300);
    eq("a target isn't a limit", await title(page), "This fits your limits."); like("but passing it is mentioned", await out(page), /over your .*7% target/); await done("target", page);
    page = await open(st({ holdings: [h("NVDA", 9), h("SPY", 1)], cash: 9000, limits: Object.assign({}, WIDE, { maxStock: 10 }) }));
    await page.setInputFiles("#data-file", { name: "etf-holdings.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ generated: new Date().toISOString(), source: "SEC Form N-PORT", funds: { SPY: { asOf: new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 10), holdings: { NVDA: 20 }, matched: 1, count: 500 } } })) });
    await page.waitForFunction(() => /SPY/.test(document.getElementById("etf-badge").textContent)); await buy(page, "SPY", 800);
    like("a fund that takes a stock past its limit is too much", await title(page), /^Too much\. Up to 4 shares fit\.$/); like("and the stock is named", await out(page), /NVDA would be 10\.8%/); await done("fund", page);
  });

  job("the full comparison", async () => {
    const page = await open(st(CALM)); await page.click("#sec-changes > summary"); await page.fill("#tc-t-0", "JPM"); await page.fill("#tc-amt-0", "2"); await page.click("#sec-changes > summary");
    await buy(page, "AAPL", 350); await page.click("#buy-full"); check("it opens Test changes", await page.isVisible("#tc-table"), "");
    const rows = () => page.$$eval("#tchanges .tc-row", (l) => l.map((r) => ["tc-t", "tc-side", "tc-amt", "tc-unit", "tc-fund"].map((c) => r.querySelector("." + c).value).join(" ")));
    eq("with the same purchase, after what was there", await rows(), ["JPM buy 2 shares new", "AAPL buy 3 shares cash"]);
    await page.fill("#buy-amt", "200"); await page.click("#buy-full"); eq("pressed again, it is updated, not repeated", await rows(), ["JPM buy 2 shares new", "AAPL buy 2 shares cash"]);
    await done("full", page);
  });

  job("on a phone", async () => {
    for (const [name, w, hh] of [["iPhone 13", 390, 664], ["small Android", 360, 640]]) {
      const page = await open(st(TWO), { viewport: { width: w, height: hh }, isMobile: true, hasTouch: true });
      const y = await page.$$eval(".sum-fact dd:not(.sum-sub)", (l) => l.map((d) => Math.round(d.getBoundingClientRect().top))); eq(name + ": the three figures share a row", new Set(y).size, 1);
      const r = await page.$$eval("#data-badge, #get-prices", (l) => l.map((d) => { const b = d.getBoundingClientRect(); return (b.top + b.bottom) / 2; })); check(name + ": the demo notice and its button share a row", Math.abs(r[0] - r[1]) < 6, JSON.stringify(r));
      const f = await page.locator("#buy-amt").boundingBox(); check(name + ": the box is on the first screen", f.y + f.height < hh, JSON.stringify(f));
      if (w === 390) { const b = await page.locator("#balance .bar-row").first().boundingBox(); check(name + ": and so is the first bar", b.y + b.height <= hh, JSON.stringify(b)); }
      await buy(page, "AAPL", 600); check(name + ": no sideways scroll", await flat(page), ""); await done(name, page);
    }
  });

  await Promise.all(jobs);
  await browser.close(); s.close();
  results.forEach((r) => console.log((r.ok ? "ok    " : "FAIL  ") + r.name + (r.ok ? "" : "\n      " + r.detail)));
  const bad = results.filter((r) => !r.ok).length;
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
