/* Tests: the Decide tree never says Add when a limit leaves no room.
   Run: node tests/addroom.test.cjs   (needs Playwright, npm i -D playwright; no network)

   THE CONTRACT (bug found in step 9e, 2026-12-23; the owner asked for the fix)
     The tree used to ask "Would buying more keep every balance limit met?" and believe the answer, so a stock at 24% of a
       10% limit could get ADD with "$0, about 0 shares" under it. The app knows the answer, so it no longer asks.
     The answer is shown with the other steps, marked as the app's own, and follows any change to holdings or limits.
     Add needs room for one whole share under the per-stock and sector limits, and no broken limit that this stock counts
       toward: per stock (funds included), its sector, a correlated pair or group it is in, the portfolio's swing, or a
       margin call. A review point, a target or a filing flag is not a limit and doesn't block it.
     The swing doesn't block a buy that lowers it: adding bonds is one way to fix it.
     With no room the verdict is "Do not add", names each broken limit, and never says there is nothing to act on. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const KEY = "position-helper-v2", JKEY = "position-helper-journal-v1";
const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: ok ? "" : detail });
const like = (name, got, re) => check(name, re.test(got || ""), "got " + JSON.stringify(got) + ", want " + re);
const not = (name, got, re) => check(name, got && !re.test(got), "got " + JSON.stringify(got) + ", don't want " + re);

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
// Every price typed at $200 and $100,000 in all, so the weights are exact. The wide limits leave one limit to test at a time.
const H = (t, usd, o) => Object.assign({ t, sh: String(usd / 200), cost: "100", acq: "2025-01-02", acct: "taxable", ovr: "200", tgtLo: "", tgtHi: "" }, o);
const LIM = (o) => Object.assign({ maxStock: 10, maxSector: 100, maxCorr: 1, volBudget: 100, ddBudget: 99, addPct: 5 }, o);
const START = "What changed since you last decided?", ASK = /Would buying more keep every balance limit met\?/;
const YES = ["Only the price moved", "Yes, I would buy", "Yes, written down"];

let browser, base;
async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}
async function open(holdings, limits, extra) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = []; page.on("pageerror", (e) => page.errs.push(e.message)); page.setDefaultTimeout(4000);
  await page.goto(base);
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(Object.assign({ holdings, cash: 0, limits: LIM(limits), pick: "0", hidden: [] }, extra))]);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0 && document.querySelector("#tc-rows"));
  await page.click("#t-decide");
  return page;
}
/* Clicks the labels, then reads what is there. asked: the app still wants the user to answer the room question. */
async function walk(page, labels) {
  for (const l of labels || YES) await page.locator("#walk .opt", { hasText: l }).first().click();
  return page.evaluate(() => { const t = (s) => { const e = document.querySelector(s); return e ? e.innerText.replace(/\s+/g, " ") : ""; };
    return { asked: t("#walk .q"), tag: t("#walk .verdict .tag").toUpperCase(), title: t("#walk .verdict h2"), text: t("#walk .verdict"), path: t("#walk .path") }; });
}
const done = async (name, page) => { check(name + ": no page errors", !page.errs.length, page.errs.join("; ")); await page.context().close(); };
const blocked = (name, r) => { check(name + ": not Add", r.tag === "HOLD" && /^Do not add/.test(r.title), JSON.stringify([r.asked, r.tag, r.title])); };
const adds = (name, r) => check(name + ": Add", r.tag === "ADD" && /^Add in planned tranches/.test(r.title), JSON.stringify([r.asked, r.tag, r.title]));

(async () => {
  const s = await serve(); base = "http://localhost:" + s.address().port + "/";
  browser = await chromium.launch();
  const jobs = [];
  const job = (name, fn) => jobs.push(section(name, fn));

  job("over the per-stock limit", async () => {
    const page = await open([H("AAPL", 24000), H("JNJ", 76000)]);
    let r = await walk(page);
    check("the app doesn't ask what it knows", !r.asked, r.asked);
    blocked("AAPL at 24% of 10%", r);
    like("it names the broken limit", r.text, /AAPL is 24\.0% of the portfolio, over your 10% per-stock limit/);
    not("it doesn't name other stocks", r.text, /JNJ/);
    not("it never says there is nothing to act on", r.text, /no trigger to act on|limits have room/i);
    like("it points to the balance branch", r.text, /A balance limit is breached/);
    like("the step shows the answer and who gave it", r.path, /Would buying more keep every balance limit met\? → No \(checked by the app\)/);
    await page.fill("#because", "the thesis got stronger"); await page.click("#log-form button[type=submit]");
    const log = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), JKEY);
    like("the journal logs the verdict shown", log && log[0].a, /^Do not add/);
    await page.click("#restart");
    check("Start over goes to the first question", (await page.innerText("#walk .q")) === START, await page.innerText("#walk"));
    r = await walk(page, ["A thesis metric confirmed, and the price dropped anyway"]);
    blocked("the other way in", r);
    await done("per stock", page);
  });

  job("room", async () => {
    const page = await open([H("AAPL", 6000), H("JNJ", 94000)]);
    let r = await walk(page);
    check("the app doesn't ask with room either", !r.asked, r.asked);
    adds("AAPL at 6% of 10%", r);
    like("$4,000, about 20 shares", r.text, /Room under your limits: \$4,000, about 20 shares/);
    like("it says which limits the room counts", r.text, /per-stock and sector limits only/);
    like("the step says yes", r.path, /every balance limit met\? → Yes \(checked by the app\)/);
    not("another stock's breach doesn't block this one", r.text, /JNJ/);
    // The verdict follows the limits: it is worked out again, not remembered.
    await page.click("#t-portfolio"); await page.fill("#l-maxStock", "5"); await page.dispatchEvent("#l-maxStock", "change"); await page.click("#t-decide");
    r = await walk(page, []);
    blocked("lowering the limit to 5% afterwards", r);
    like("with the new limit", r.text, /over your 5% per-stock limit/);
    await done("room", page);
  });

  job("less than one share", async () => {
    const page = await open([H("AAPL", 9900), H("JNJ", 90100)]);
    const r = await walk(page);
    blocked("$100 of room at $200 a share", r);
    like("it says how much room there is", r.text, /Room under your limits: \$100, less than one share at \$200\.00/);
    not("it doesn't call a limit broken", r.text, /is breached|over your/);
    await done("less than one share", page);
  });

  job("sector", async () => {
    const page = await open([H("AAPL", 5000), H("MSFT", 35000), H("JNJ", 60000)], { maxSector: 30 });
    const r = await walk(page);
    blocked("Technology at 40% of 30%", r);
    like("it names the sector", r.text, /Technology is 40\.0% of the portfolio, over your 30% sector limit/);
    not("not the other sector", r.text, /Health Care/);
    await done("sector", page);
  });

  job("moves together", async () => {
    const page = await open([H("AAPL", 3000), H("MSFT", 3000), H("JNJ", 94000)], { maxCorr: 0 });
    const flags = await page.evaluate(() => window.PositionHelper.evaluate(Object.assign({ strategy: {} }, JSON.parse(localStorage.getItem("position-helper-v2")))).flags.filter((f) => f.k === "corr" && (f.t === "AAPL" || f.t2 === "AAPL")).map((f) => f.msg));
    check("the setup has a pair with AAPL over the limit", flags.length > 0, JSON.stringify(flags));
    const r = await walk(page);
    blocked("a pair over the correlation limit", r);
    check("it names the pair", flags.length && r.text.includes(flags[0]), r.text);
    await done("moves together", page);
  });

  job("swing", async () => {
    // 1% is broken from the start. AAPL and JNJ swing by different amounts, so buying one raises the total and the other lowers it.
    let page = await open([H("AAPL", 5000), H("JNJ", 95000)], { volBudget: 1 });
    const pv = await page.evaluate(() => {
      const st = JSON.parse(localStorage.getItem("position-helper-v2")), P = window.PositionHelper, e = (h) => P.evaluate({ holdings: h, cash: 0, limits: st.limits, strategy: {} }).pv;
      const more = (i) => st.holdings.map((x, j) => (j === i ? Object.assign({}, x, { sh: String(+x.sh + 1) }) : x));
      return [e(st.holdings), e(more(0)), e(more(1))];
    });
    const up = pv[1] >= pv[0] ? 0 : 1;   // which of the two raises the swing depends on the demo prices
    check("the setup has one buy that raises the swing and one that lowers it", (pv[1] >= pv[0]) !== (pv[2] >= pv[0]), JSON.stringify(pv));
    await page.context().close();
    const at = (i) => open([H("AAPL", 5000), H("JNJ", 95000)], { volBudget: 1, maxStock: 100 }, { pick: String(i) });
    page = await at(up); let r = await walk(page);
    blocked("a buy that raises a swing already over the limit", r);
    like("it names the swing", r.text, /typical swing is [\d.]+% a year, over your 1% limit/);
    await done("raises the swing", page);
    page = await at(1 - up); r = await walk(page);
    adds("a buy that lowers it", r);
    like("the step doesn't claim every limit is met", r.path, /every balance limit met\? → No, but buying this lowers the swing \(checked by the app\)/);
    like("the verdict says so too", r.text, /typical swing is [\d.]+% a year, over your 1% limit\. Buying this lowers it/);
    await done("lowers the swing", page);
  });

  job("margin", async () => {
    let page = await open([H("AAPL", 5000), H("JNJ", 95000)], { maxStock: 1000, maxSector: 1000 }, { margin: { loan: "80000", maint: 30, rate: "" } });
    let r = await walk(page);
    blocked("a margin call now", r);
    like("it says so", r.text, /this is a margin call now/);
    await done("margin call", page);
  });

  job("not limits", async () => {
    const page = await open([H("AAPL", 6000, { tgtLo: "1", tgtHi: "2" }), H("JNJ", 94000)], { ddBudget: 1 });
    like("the setup shows a review point and a target", await page.innerText("#autoflags"), /review point[\s\S]*target|target[\s\S]*review point/);
    adds("a review point and a target don't block it", await walk(page));
    await done("not limits", page);
  });

  job("no price", async () => {
    const page = await open([H("ZZZQ", 0, { sh: "10", cost: "", ovr: "" }), H("JNJ", 94000)]);
    const r = await walk(page);
    check("nothing to check against: Wait, not Add", r.tag === "WAIT" && /no price or cost/i.test(r.text), JSON.stringify([r.asked, r.tag, r.text]));
    not("and no made-up answer", r.path, /Yes \(checked|No \(checked/);
    await done("no price", page);
  });

  job("starting limits", async () => {
    const page = await open([H("AAPL", 9900), H("JNJ", 90100)], {}, { setup: "skipped" });
    like("limits you haven't confirmed aren't called yours", (await walk(page)).text, /Room under the starting limits/);
    await done("starting limits", page);
  });

  await Promise.all(jobs);
  await browser.close(); s.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
