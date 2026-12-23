/* Tests: "Bring in your holdings", the guide beside Import CSV (step 9c).
   Run: node tests/guide.test.cjs   (needs Playwright, npm i -D playwright; no network, no broker, no AI app)

   THE CONTRACT (plan approved by the owner, 2026-12-23)
     #guide is a closed section on the Portfolio tab. Robinhood: steps, a prompt to copy, and a box for the answer. Any
       other broker: download the positions file and use Import CSV.
     The prompt asks for stock and ETF positions only, in this app's own columns, with no account numbers, no trades, and
       blanks rather than guesses. It is the same for everyone: nothing you typed is in it.
     A pasted answer always goes through the import preview, even into an empty portfolio. Nothing is saved before Apply.
     A row with more values than the header is left out with a reason: a comma inside a number would shift every column.
     It warns that holdings pass through the AI company, that connecting also sets up an account the AI can trade in, and
       to check every number against the broker.
   Not tested: the Robinhood connection itself, or what a real AI app answers. The answers here are made up. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const KEY = "position-helper-v2";
const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: ok ? "" : detail });
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); check(name, a === b, "got " + a + ", want " + b); };
const like = (name, got, re) => check(name, re.test(got || ""), "got " + JSON.stringify(got) + ", want " + re);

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
const H = (t, sh, cost, o) => Object.assign({ t, sh: String(sh), cost: String(cost), acq: "2025-01-02", acct: "taxable", ovr: "", role: "", tgtLo: "", tgtHi: "" }, o);
const HEAD = "ticker,shares,cost,acquired,account";
const ROWS = ["NVDA,12.345678,80.12,2025-01-02,taxable", "NVDA,3,95.5,,ira", "VTI,0.5,,,taxable", "KO,20,60,,ira"];
const REPLY = "Here are your holdings:\n\n```csv\n" + [HEAD].concat(ROWS).join("\n") + "\n```\n\nRows: 2 taxable, 2 IRA.\n";

async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}
let browser, base;
async function open(holdings, o) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 1000 }, permissions: ["clipboard-read", "clipboard-write"] }, o)), page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = []; page.on("pageerror", (e) => page.errs.push(e.message)); page.setDefaultTimeout(3000);
  page.out = []; page.on("request", (r) => { if (r.url().indexOf(base) !== 0 && !/^(data|blob):|fonts\.g/.test(r.url())) page.out.push(r.url()); });
  await page.goto(base);
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify({ holdings, cash: 4321, limits: { maxStock: 12, maxSector: 40, maxCorr: 0.8, volBudget: 20, ddBudget: 35, addPct: 5 }, pick: "0", hidden: [] })]);
  await page.reload(); await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  return page;
}
const done = async (name, page) => { check(name + ": no page errors", !page.errs.length, page.errs.join("; ")); eq(name + ": nothing was sent anywhere", page.out, []); await page.context().close(); };
const saved = async (page) => JSON.parse(await page.evaluate((k) => localStorage.getItem(k), KEY)).holdings;
const paste = async (page, text) => { if (!(await page.$eval("#guide", (d) => d.open))) await page.click("#guide > summary"); await page.fill("#guide-text", text); await page.click("#guide-read"); };
const plan = (page, h, text) => page.evaluate(([h, t]) => window.PositionHelper.planImport(h, t, {}), [h, text]);

(async () => {
  const s = await serve(); base = "http://localhost:" + s.address().port + "/";
  browser = await chromium.launch();

  await section("the guide", async () => {
    const page = await open([H("SECRT", 777, 55)]);
    eq("it starts closed", await page.$eval("#guide", (d) => d.open), false);
    await page.click("#guide > summary"); const text = await page.innerText("#guide");
    like("it says the holdings go through the AI company", text, /holdings.*(go|pass).*AI/is);
    like("and that it can read every account, not only what is asked", text, /all your Robinhood accounts/i); like("including account numbers", text, /account numbers/i);
    like("and that connecting sets up an account it can trade in", text, /account.*trade/is); like("without asking you first, by default", text, /approv.*off/is);
    like("and to check every number", text, /check every number/i);
    like("any other broker: the positions file and Import CSV", text, /other broker.*positions.*Import CSV/is);
    eq("Robinhood's own steps open outside the app", await page.$eval("#guide a", (a) => [a.protocol, a.hostname, a.target, /noopener/.test(a.rel)]), ["https:", "robinhood.com", "_blank", true]);
    await page.click("#guide-copy"); await page.waitForFunction(() => /copied/i.test(document.getElementById("toast").textContent));
    const p = await page.evaluate(() => navigator.clipboard.readText());
    eq("Copy prompt copies what is shown", p.trim().replace(/\s+/g, " "), (await page.innerText("#guide-prompt")).trim().replace(/\s+/g, " "));
    check("the prompt has the header line", p.split("\n").includes(HEAD), p);
    like("stocks and ETFs only", p, /stock and ETF/i); like("no options, crypto or cash", p, /options.*crypto.*cash/is);
    like("no account numbers", p, /no account numbers/i); like("no trades", p, /not place, change or cancel/i);
    like("blanks, not guesses", p, /blank.*guess/is); like("no commas inside numbers", p, /no .*commas/i); like("and to say so if it can't read them", p, /can't read/i);
    check("nothing you typed is in it", !/SECRT|777|4321/.test(p), p);
    const exp = await page.evaluate(() => { let t; const o = URL.createObjectURL; return new Promise((ok) => { URL.createObjectURL = (b) => { b.text().then((x) => { URL.createObjectURL = o; ok(x.split("\n")[0]); }); return o(b); }; document.getElementById("export-csv").click(); }); });
    check("its columns are ones this app's own CSV has", HEAD.split(",").every((c) => exp.split(",").includes(c)), exp);
    await done("guide", page);
  });

  await section("the format", async () => {
    const page = await open([]);
    let p = await plan(page, [], [HEAD].concat(ROWS).join("\n"));
    eq("a sample goes through cleanly", [p.error, p.add.length, p.skipped, p.notes, p.unclear], [null, 4, [], [], []]);
    eq("fractional shares, blanks and both accounts", p.add.map((a) => [a.t, a.h.sh, a.h.cost, a.h.acq, a.h.acct]), [["NVDA", "12.345678", "80.12", "2025-01-02", "taxable"], ["NVDA", "3", "95.5", "", "ira"], ["VTI", "0.5", "", "", "taxable"], ["KO", "20", "60", "", "ira"]]);
    p = await plan(page, [H("NVDA", 10, 80), H("NVDA", 3, 95.5, { acct: "ira", acq: "2024-01-01" })], [HEAD].concat(ROWS).join("\n"));
    eq("it updates the right account, and a blank date keeps yours", [p.update.map((u) => [u.idx, Object.keys(u.changes)]), p.same.map((u) => u.idx)], [[[0, ["sh", "cost"]]], [1]]);
    p = await plan(page, [], HEAD + "\nNVDA,1,012.5,80,2025-01-02,taxable\nKO,20,60,,ira\n");
    eq("a comma inside a number: that row is left out, not misread", [p.add.map((a) => a.t), p.skipped.map((x) => [x.line, x.text])], [["KO"], [[2, "NVDA"]]]);
    like("with the reason", p.skipped[0] && p.skipped[0].why, /comma/);
    p = await plan(page, [], "Symbol,Quantity\nKO,20,\nNVDA,5,,\n"); eq("empty values at the end of a line are fine", [p.add.length, p.skipped.length], [2, 0]);
    await done("format", page);
  });

  await section("pasting the answer", async () => {
    const page = await open([]);
    await paste(page, REPLY); await page.waitForSelector("#import-box h3");
    like("an empty portfolio still gets the preview", await page.innerText("#import-box"), /4 new/); eq("and nothing is saved yet", await saved(page), []);
    check("the code marks are not listed as rows", !/```/.test(await page.innerText("#import-box")), await page.innerText("#import-box"));
    eq("the box is emptied", await page.inputValue("#guide-text"), "");
    await page.click("#im-apply"); eq("Apply saves them", (await saved(page)).map((h) => [h.t, h.sh, h.cost, h.acct]), [["NVDA", "12.345678", "80.12", "taxable"], ["NVDA", "3", "95.5", "ira"], ["VTI", "0.5", "", "taxable"], ["KO", "20", "60", "ira"]]);
    await page.click("#im-undo"); eq("Undo takes them out", await saved(page), []);
    await paste(page, "Sorry, I can't read your holdings."); like("an answer with no table says so", await page.innerText("#guide-msg"), /no ticker column/i);
    eq("and keeps the text", await page.inputValue("#guide-text"), "Sorry, I can't read your holdings."); eq("with no preview", await page.locator("#import-box h3").count(), 0);
    await paste(page, "  "); like("an empty box asks for the answer", await page.innerText("#guide-msg"), /paste/i);
    await page.setInputFiles("#import-file", { name: "h.csv", mimeType: "text/csv", buffer: Buffer.from(HEAD + ",price_override\nKO,20,60,,ira,\n") });
    await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k)).holdings.length === 1, KEY); check("this app's own file still imports straight away", true, "");
    await done("paste", page);
    const two = await open([H("NVDA", 10, 80, { role: "core" }), H("JNJ", 5, 150)]);
    await paste(two, "<img src=x onerror=alert(1)>\n" + REPLY); await two.waitForSelector("#import-box h3"); await two.click("#im-apply");
    eq("into a portfolio: updated, added, and the rest kept", (await saved(two)).map((h) => [h.t, h.sh, h.role]), [["NVDA", "12.345678", "core"], ["JNJ", "5", ""], ["NVDA", "3", ""], ["VTI", "0.5", ""], ["KO", "20", ""]]);
    await done("paste into a portfolio", two);
  });

  await section("phone and keyboard", async () => {
    const page = await open([H("KO", 20, 60)], { viewport: { width: 390, height: 844 } });
    await page.focus("#guide > summary"); await page.keyboard.press("Enter"); eq("it opens from the keyboard", await page.$eval("#guide", (d) => d.open), true);
    check("no sideways page scroll", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "");
    eq("the box has a label", await page.$eval("#guide-text", (e) => e.labels.length), 1);
    await done("phone", page);
  });

  await browser.close(); s.close();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)));
  console.log("\n" + (results.length - bad.length) + " passed, " + bad.length + " failed");
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
