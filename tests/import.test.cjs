/* Tests: Import CSV updates your holdings instead of replacing them.
   Run: node tests/import.test.cjs   (needs Playwright, npm i -D playwright)

   THE CONTRACT (plan approved by the owner, 2026-12-22)
     Engine. planImport(holdings, text, { map, picks }) decides everything and changes nothing. It returns
       { error, own, head, map: { field: column }, update: [{ line, idx, t, changes: { field: [from, to] } }], same,
         add: [{ line, t, h }], missing: [idx], unclear: [{ t, files, idx }], skipped: [{ line, text, why }], notes }.
       mergeImport(holdings, plan, off, remove) gives the new list as [old position or null, holding].
     Only a value in the file changes anything: a blank cell, a missing column or a cost of 0 keeps what is there. Kill
       rules, sector targets, fund splits, limits and cash are never touched.
     Matching is by ticker and account type, then by acquired date for several lots. No account in the file and one
       holding of that ticker: that one. Still unclear: nothing changes until the user picks.
     Broker files. The header may sit under title lines. Common names are recognised; a total cost is divided by shares.
       $1,234.56, -- and 1/31/2025 are read. Every row left out is listed with its reason.
     Screen. Nothing is saved before Apply. Holdings not in the file stay unless Remove is ticked. Undo puts it all back.
       An empty portfolio and this app's own CSV import straight away.
   The broker files here are made up from common header names. They are not copies of any real broker's file. */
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
const RULE = [{ m: "gm", op: "below", lvl: "45", n: 2 }];
const H = (t, sh, cost, o) => Object.assign({ t, sh: String(sh), cost: String(cost), acq: "2025-01-02", acct: "taxable", ovr: "", role: "", tgtLo: "", tgtHi: "" }, o);
const NV = H("NVDA", 10, 80, { ovr: "100", role: "core", tgtLo: 5, tgtHi: 15, rules: RULE });
const STRAT = { horizon: "long", sectorTargets: { Technology: [15, 25] }, etfSplits: { SPY: { Technology: 30 } } };
const BROKER = ['"Positions for account Individual as of 12/22/2026"', "", '"Symbol","Description","Quantity","Last Price","Current Value","Average Cost Basis","Cost Basis Total","Account Name"',
  '"NVDA","NVIDIA CORP","1,012.5","$180.00","$182,250.00","$1,080.25","$1,093,753.13","Individual"', '"BRK.B","BERKSHIRE HATHAWAY","5","$500.00","$2,500.00","--","--","Individual"',
  '"KO","COCA COLA CO","20","$70.00","$1,400.00","$60.00","$1,200.00","Roth IRA"', '"SPAXX**","HELD IN MONEY MARKET","","","$3,210.55","","","Individual"', '"Account Total","","","","$189,360.55","","",""', "",
  '"The data in this file is provided for your information only, and may not be complete."'].join("\r\n");

async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}
let browser, base;
async function open(holdings, o) {
  const page = await (await browser.newContext(Object.assign({ viewport: { width: 1280, height: 1000 } }, o))).newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = []; page.on("pageerror", (e) => page.errs.push(e.message)); page.setDefaultTimeout(4000);
  await page.goto(base);
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify({ holdings, cash: 500, limits: { maxStock: 12, maxSector: 40, maxCorr: 0.8, volBudget: 20, ddBudget: 35, addPct: 5 }, strategy: STRAT, pick: "0", hidden: [] })]);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  return page;
}
const done = async (name, page) => { check(name + ": no page errors", !page.errs.length, page.errs.join("; ")); await page.context().close(); };
const raw = (page) => page.evaluate((k) => localStorage.getItem(k), KEY);
const saved = async (page) => JSON.parse(await raw(page));
const load = async (page, text) => { await page.setInputFiles("#import-file", { name: "h.csv", mimeType: "text/csv", buffer: Buffer.from(text) }); };
const preview = async (page, text) => { await load(page, text); await page.waitForSelector("#import-box h3"); };
const toast = (page, re) => page.waitForFunction((r) => new RegExp(r).test(document.getElementById("toast").textContent) && document.getElementById("toast").textContent, re).then((h) => h.jsonValue());

(async () => {
  const s = await serve(); base = "http://localhost:" + s.address().port + "/";
  browser = await chromium.launch();

  await section("engine", async () => {
    const page = await open([]);
    const plan = (h, text, o) => page.evaluate(([h, t, o]) => window.PositionHelper.planImport(h, t, o || {}), [h, text, o]);
    const merged = (h, text, off, rm) => page.evaluate(([h, t, off, rm]) => { const P = window.PositionHelper; return P.mergeImport(h, P.planImport(h, t, {}), off || {}, rm || {}); }, [h, text, off, rm]);
    const two = [NV, H("JNJ", 20, 150)];

    let p = await plan(two, "ticker,shares,cost\nNVDA,12,\n");
    eq("a changed share count, and nothing else", p.update.map((u) => [u.idx, u.changes]), [[0, { sh: ["10", "12"] }]]);
    eq("JNJ is not in the file", p.missing, [1]);
    let m = await merged(two, "ticker,shares,cost\nNVDA,12,\n");
    eq("merge: role, targets, date, price and kill rule kept; JNJ kept", m, [[0, Object.assign({}, NV, { sh: "12" })], [1, two[1]]]);
    eq("merge: a ticked Remove takes JNJ out", (await merged(two, "ticker,shares\nNVDA,12\n", {}, { 1: true })).map((x) => x[1].t), ["NVDA"]);
    eq("merge: an unticked change is left out", (await merged(two, "ticker,shares\nNVDA,12\n", { 2: true }))[0][1].sh, "10");
    p = await plan(two, "ticker,shares,cost,role\nNVDA,10,0,growth\nKO,5,60,\n");
    eq("a cost of 0 counts as blank; a role in the file is used", p.update[0].changes, { role: ["core", "growth"] });
    eq("a new holding", p.add.map((a) => a.h), [H("KO", 5, 60, { acq: "" })]);
    p = await plan(two, "ticker,shares,cost\nNVDA,10,80.004\n");
    check("a cost that differs only by rounding is the same", !p.update.length && p.same.length === 1, JSON.stringify(p.update));
    p = await plan(two, "ticker,shares,role\nNVDA,10,banana\n");
    check("an unknown role keeps yours, with a note", !p.update.length && /role/.test(p.notes.join()), JSON.stringify(p));
    p = await plan(two, "ticker,shares,cost\nNVDA,,90\nKO,,60\n");
    eq("no share count: updates a holding you have, skips one you don't", [p.update[0].changes, p.skipped.map((x) => x.why)], [{ cost: ["80", "90"] }, ["no share count"]]);

    // Accounts and lots.
    const tx = H("AAPL", 30, 100), ira = H("AAPL", 10, 150, { acct: "ira" });
    p = await plan([tx, ira], "ticker,shares,account\nAAPL,12,ira\n");
    eq("account: only the IRA changes", [p.update.map((u) => [u.idx, u.changes]), p.missing], [[[1, { sh: ["10", "12"] }]], [0]]);
    p = await plan([ira], "Symbol,Quantity\nAAPL,12\n");
    eq("no account column, one holding: that one", p.update.map((u) => u.idx), [0]);
    p = await plan([tx], "ticker,shares,account\nAAPL,12,ira\n");
    eq("a different account is a new holding", [p.update.length, p.add[0].h.acct, p.missing], [0, "ira", [0]]);
    p = await plan([tx, ira], "Symbol,Quantity\nAAPL,45\n");
    eq("no account column, two accounts: unclear, nothing changes", [p.update.length, p.add.length, p.missing.length, p.unclear.map((u) => [u.t, u.idx, u.files.map((f) => f.line)])], [0, 0, 0, [["AAPL", [0, 1], [2]]]]);
    eq("... until you pick a holding", (await plan([tx, ira], "Symbol,Quantity\nAAPL,45\n", { picks: { 2: "0" } })).update.map((u) => [u.idx, u.changes.sh]), [[0, ["30", "45"]]]);
    eq("... or say it is new", (await plan([tx, ira], "Symbol,Quantity\nAAPL,45\n", { picks: { 2: "new" } })).add.map((a) => a.h.sh), ["45"]);
    const a1 = H("KO", 10, 50, { acq: "2024-03-01" }), a2 = H("KO", 20, 60, { acq: "2025-05-01" });
    p = await plan([a1, a2], "ticker,shares,cost,acquired\nKO,25,60,5/1/2025\nKO,10,50,3/1/2024\n");
    eq("two lots match by date, whatever the order", [p.update.map((u) => [u.idx, u.changes]), p.unclear.length], [[[1, { sh: ["20", "25"] }]], 0]);
    p = await plan([a1, a2], "ticker,shares\nKO,30\n");
    eq("two lots, one undated row: unclear", [p.unclear.length, p.update.length], [1, 0]);
    p = await plan([a1], "ticker,shares\nKO,5\nKO,7\n");
    eq("one holding, two rows: unclear", p.unclear.map((u) => u.files.length), [2]);

    // A broker-style file.
    p = await plan([NV, H("BRK-B", 4, 300)], BROKER);
    eq("broker: columns found under the title line", [p.own, p.head[p.map.t], p.head[p.map.sh], p.head[p.map.cost], p.head[p.map.acct]], [false, "Symbol", "Quantity", "Average Cost Basis", "Account Name"]);
    eq("broker: $ and commas are read", p.update[0].changes, { sh: ["10", "1012.5"], cost: ["80", "1080.25"] });
    eq("broker: BRK.B is your BRK-B, and -- keeps your cost", p.update[1].changes, { sh: ["4", "5"] });
    eq("broker: Roth IRA is an IRA", p.add.map((a) => [a.t, a.h.acct, a.h.sh, a.h.cost]), [["KO", "ira", "20", "60"]]);
    eq("broker: every other row is listed", p.skipped.map((x) => x.line + ":" + x.why), ["7:cash or a money market fund", "8:not a ticker", "10:not a ticker"]);
    like("broker: says cash isn't imported", p.notes.join(" "), /Cash is not imported/);
    p = await plan([], "Symbol,Qty,Cost Basis\nKO,20,\"$1,200.00\"\n");
    eq("broker: a total cost is divided by shares", [p.add[0].h.cost, p.map.total], ["60", 2]);
    like("... and it says so", p.notes.join(" "), /divided by/);
    p = await plan([], "Symbol,Qty,Price,Paid\nKO,20,70,60\n", { map: { t: 0, sh: 1, cost: 3 } });
    eq("a column can be corrected", p.add[0].h.cost, "60");
    p = await plan([], "Symbol,Quantity\nKO,-20\nAAPL 01/15/2027 150 C,2\n");
    eq("a short position and an option are left out", p.skipped.map((x) => x.why), ["a short position", "not a ticker"]);
    p = await plan([], "ticker,shares,acquired\nKO,1,2025-02-30\nPG,1,12/31/2025\n");
    eq("an impossible date is left blank, with a note", [p.add.map((a) => a.h.acq), /date/.test(p.notes.join())], [["", "2025-12-31"], true]);
    check("no ticker column: an error, not a guess", !!(await plan([], "foo,bar\n1,2\n")).error && !!(await plan([], "")).error, "");
    await done("engine", page);
  });

  await section("screen", async () => {
    const page = await open([NV, H("JNJ", 20, 150), H("PG", 5, 100)]), before = await raw(page);
    const file = "ticker,shares,cost\nNVDA,12,85\nPG,5,100\nKO,7,60\n";
    await preview(page, file);
    like("the summary", await page.innerText("#im-sum"), /1 changed, 1 new, 1 the same, 1 not in the file/);
    like("old and new, side by side", await page.innerText('#import-box tr[data-line="2"]'), /10 → 12[\s\S]*\$80\.00 → \$85\.00/);
    eq("nothing is saved yet", await raw(page), before);
    await page.click("#im-cancel");
    eq("Cancel changes nothing and closes the preview", [await raw(page) === before, await page.innerText("#import-box")], [true, ""]);
    await preview(page, file);
    await page.click("#im-apply");
    like("Apply says what it did", await toast(page, "^Imported"), /1 updated, 1 added, 0 removed/);
    let st = await saved(page);
    eq("applied: updated in place, new one added, JNJ kept", st.holdings.map((h) => h.t + h.sh), ["NVDA12", "JNJ20", "PG5", "KO7"]);
    eq("applied: the kill rule, role and targets survive", [st.holdings[0].rules, st.holdings[0].role, st.holdings[0].tgtHi], [RULE, "core", 15]);
    eq("applied: strategy, limits and cash untouched", [st.strategy, st.limits.maxStock, st.cash], [STRAT, 12, 500]);
    check("applied: the holdings table shows it", await page.inputValue('#holdings input[data-f="sh"][data-i="0"]') === "12", "");
    await page.click("#im-undo");
    st = await saved(page);
    eq("Undo puts everything back", [st.holdings, st.pick, st.strategy, st.cash], (({ holdings, pick, strategy, cash }) => [holdings, pick, strategy, cash])(JSON.parse(before)));
    eq("... and then goes away", await page.innerText("#import-box"), "");

    await page.click("#t-decide"); await page.selectOption("#pick", "2"); await page.click("#t-portfolio");
    await preview(page, file);
    await page.uncheck('#import-box tr[data-line="4"] .im-on'); await page.check('#import-box tr[data-idx="1"] .im-rm');
    await page.click("#im-apply"); await toast(page, "0 added, 1 removed"); st = await saved(page);
    eq("an unticked row is left out, a ticked Remove goes", st.holdings.map((h) => h.t), ["NVDA", "PG"]);
    eq("the holding picked on Decide is still PG", st.holdings[+st.pick].t, "PG");
    await page.fill('#holdings input[data-f="sh"][data-i="1"]', "9"); await page.dispatchEvent('#holdings input[data-f="sh"][data-i="1"]', "change");
    await page.click("#im-undo");
    like("Undo after an edit asks once more", await page.innerText("#import-box"), /edited/i);
    eq("... and hasn't undone it yet", (await saved(page)).holdings[1].sh, "9");
    await page.click("#im-undo");
    eq("... then undoes both", (await saved(page)).holdings.map((h) => h.t + h.sh), ["NVDA10", "JNJ20", "PG5"]);
    await page.evaluate(() => window.scrollTo(0, 0));
    await preview(page, "ticker,shares\nPG,8\n");
    await page.check('#import-box tr[data-idx="1"] .im-rm');
    await page.locator("#holdings tbody tr").nth(0).locator("button").last().click();
    like("deleting a holding while the preview is open: it is read again", await page.innerText("#im-sum"), /1 changed, 0 new, 0 the same, 1 not in the file/);
    check("... and a Remove tick can't slide to another holding", (await page.locator("#import-box .im-rm:checked").count()) === 0, "");
    await page.click("#im-apply"); await toast(page, "1 updated, 0 added, 0 removed");
    eq("... so the right holding changes", (await saved(page)).holdings.map((h) => h.t + h.sh), ["JNJ20", "PG8"]);
    await done("screen", page);
  });

  await section("screen: broker file", async () => {
    const page = await open([H("AAPL", 30, 100), H("AAPL", 10, 150, { acct: "ira" })]), before = await raw(page);
    await preview(page, BROKER.replace('"KO","COCA COLA CO","20"', '"AAPL","APPLE INC","45"').replace("Roth IRA", "X1"));
    like("shows which column was read as what", await page.$eval('#im-map select[data-f="cost"]', (e) => e.selectedOptions[0].textContent), /Average Cost Basis/);
    like("lists the skipped rows with reasons", await page.innerText("#im-skipped"), /SPAXX\*\*[\s\S]*money market[\s\S]*Account Total[\s\S]*not a ticker/);
    eq("the unclear one starts left out", await page.inputValue('.im-pick[data-line="6"]'), "");
    await page.selectOption('.im-pick[data-line="6"]', "1");
    like("picking a holding shows its change", await page.innerText('#import-box tr[data-line="6"]'), /10 → 45/);
    await page.selectOption('#im-map select[data-f="cost"]', "");
    check("changing a column re-reads the file", !/1,080/.test(await page.innerText("#import-box")), await page.innerText("#import-box"));
    eq("still nothing saved", await raw(page), before);
    await done("screen: broker file", page);
    const more = await open([NV]);
    await preview(more, "ticker,shares,role,target_max\nNVDA,10,growth,20\n");
    like("other changes are listed too", await more.innerText('#import-box tr[data-line="2"]'), /role core → growth; target to 15 → 20/);
    await done("other changes", more);
    const phone = await open([NV, H("JNJ", 20, 150)], { viewport: { width: 390, height: 844 } });
    await preview(phone, BROKER);
    check("phone: no sideways page scroll", await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "");
    check("phone: no figure in the table is cut off", await phone.$eval("#im-table", (t) => t.closest(".table-scroll").scrollWidth <= t.closest(".table-scroll").clientWidth), "");
    check("phone: Remove is on screen without scrolling the table", await phone.$eval(".im-rm", (e) => { const r = e.getBoundingClientRect(), b = e.closest(".table-scroll").getBoundingClientRect(); return r.left >= b.left && r.right <= b.right; }), "");
    await done("phone", phone);
  });

  await section("round trips", async () => {
    const mine = [NV, H("AAPL", 30, 116.66666666666667), H("AAPL", 10, 150, { acct: "ira" }), H("KO", 10, 50), H("KO", 10, 50), H("PG", 0, "", { acq: "" }), H("JNJ", 3, "")];
    const page = await open(mine), before = await raw(page);
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#export-csv")]), out = fs.readFileSync(await dl.path(), "utf8");
    await preview(page, out);
    like("the app's own export changes nothing", await page.innerText("#im-sum"), /^0 changed, 0 new, 7 the same, 0 not in the file/);
    check("... so there is nothing to apply", await page.isDisabled("#im-apply"), "");
    eq("... and nothing is saved", await raw(page), before);
    await done("round trips", page);
    const empty = await open([]);
    await load(empty, out);
    like("an empty portfolio imports it straight away", await toast(empty, "^Imported"), /^Imported 7 holdings/);
    eq("... all of it", (await saved(empty)).holdings.map((h) => h.t), mine.map((h) => h.t));
    await done("empty", empty);
    const broker = await open([]);
    await preview(broker, BROKER);
    eq("an empty portfolio still previews a broker file", (await saved(broker)).holdings.length, 0);
    await broker.click("#im-apply"); await toast(broker, "3 added");
    await load(broker, "foo,bar\n1,2\n");
    like("a file with no ticker column says so", await toast(broker, "No ticker"), /ticker/);
    const x = await open([]); await preview(x, 'Symbol,Quantity\n<img src=x onerror=alert(1)>,5\nKO,1\n');
    check("text from the file is never run as HTML", !(await x.$("#import-box img")), "");
    await done("broker", broker); await done("html", x);
  });

  await browser.close(); s.close();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)));
  console.log("\n" + (results.length - bad.length) + " passed, " + bad.length + " failed");
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
