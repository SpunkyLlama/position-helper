/* Tests: Test changes lets you pick the account when a stock is held in more than one.
   Run: node tests/pickaccount.test.cjs   (needs Playwright, npm i -D playwright)

   THE CONTRACT (decided 2026-12-22: the owner picks the account; nothing is chosen for them)
     Engine. A change may carry row, and a swap fromRow: the holding's position in the holdings passed in. A ticker
       held in one row needs neither. Held in several with none given, the change is skipped with a note.
       An oversize sale is cut to the picked row, and the note says what the others hold. Each sell in trades has the
       row it came from. Pro rata never sells another row of the ticker being bought.
       IRA sale proceeds go to cash and never repay the margin loan. They are also returned as iraCash, which
       evaluate({ iraCash }) leaves out of the margin-call math (cushion, drop to a call) and nothing else.
     Panel. .tc-acct (Account) is on a change row only while its ticker is held in several rows. .tc-from lists such a
       stock once per row. The pick follows the holding: deleting another row doesn't move it, deleting the holding
       clears it. The position table is for the whole stock, at its blended average cost. One .tc-tax per account sold.
     Tax. Selling taxable shares of a stock also held in an IRA adds one .tc-tax-ira line (and one line in Decide's
       sell advice) with the IRA's shares and gain, unless the IRA shares are being sold too and so have their own line. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const KEY = "position-helper-v2";
const LIM = { maxStock: 10, maxSector: 100, maxCorr: 0.8, volBudget: 100, ddBudget: 100, addPct: 5 };
const LOAN = { loan: "20000", maint: 30, rate: "8" };

const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: ok ? "" : detail });
const near = (a, b) => typeof a === "number" && typeof b === "number" && Math.abs(a - b) < 1e-6;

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

// Every price typed at $200.
const H = (t, sh, acct, cost, acq) => ({ t, sh: String(sh), cost: String(cost || 100), acq: acq || "2025-01-02", acct: acct || "taxable", ovr: "200" });
const TWO = [H("AAPL", 30, "taxable", 100), H("AAPL", 30, "ira", 150), H("JNJ", 440)];

async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}
async function open(browser, base, holdings, margin) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.on("dialog", (d) => d.accept());
  page.setDefaultTimeout(4000);
  await page.goto(base);
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify({ holdings, cash: 0, margin, limits: LIM, pick: "0", hidden: [] })]);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.waitForSelector("#balance .bars");
  return page;
}
const row = (page, i) => page.locator(".tc-row").nth(i || 0);
async function set(page, o, i) {
  const r = row(page, i);
  if (o.t != null) await r.locator(".tc-t").fill(o.t);
  if (o.side) await r.locator(".tc-side").selectOption(o.side);
  if (o.fund) await r.locator(".tc-fund").selectOption(o.fund);
  if (o.amt != null) await r.locator(".tc-amt").fill(String(o.amt));
  if (o.acct) await r.locator(".tc-acct").selectOption({ label: await label(r.locator(".tc-acct"), o.acct) });
  if (o.from) await r.locator(".tc-from").selectOption({ label: await label(r.locator(".tc-from"), o.from) });
}
const labels = (sel) => sel.locator("option").allTextContents();
const label = async (sel, re) => { const l = (await labels(sel)).filter((x) => re.test(x)); if (l.length !== 1) throw new Error("no single option " + re + " in " + (await labels(sel)).join("|")); return l[0]; };
const notes = (page) => page.innerText("#tc-notes");
const pos = (page, k) => page.$$eval('.tc-pos tr[data-k="' + k + '"] td', (x) => x.map((y) => y.textContent));

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();

  await section("engine", async () => {
    const page = await open(browser, base, TWO);
    const run = (h, ch, m, cash) => page.evaluate(([hh, c, mm, ca]) => {
      const before = JSON.stringify(hh), a = window.PositionHelper.applyChanges(hh, ca || 0, mm, c);
      return { h: a.holdings.map((x) => x.t + " " + x.acct + " " + +(+x.sh).toFixed(4) + " @" + +(+x.cost).toFixed(4)), cash: a.cash, iraCash: a.iraCash, loan: a.margin.loan, trades: a.trades, notes: a.notes.map((n) => n.msg).join(" | "), pure: JSON.stringify(hh) === before };
    }, [h, ch, m || null, cash || 0]);
    const is = (name, r, h, extra) => check(name, r.h.join("; ") === h && extra !== false && r.pure, JSON.stringify(r));
    const ALL = "AAPL taxable 30 @100; AAPL ira 30 @150; JNJ taxable 440 @100";

    let r = await run(TWO, [{ t: "AAPL", side: "sell", shares: 10 }]);
    is("sell, no pick: skipped with a note", r, ALL, r.cash === 0 && r.trades.length === 0 && r.notes === "AAPL is in 2 accounts. Pick which one to use.");
    r = await run(TWO, [{ t: "AAPL", side: "buy", shares: 10 }]);
    is("buy, no pick: skipped with a note", r, ALL, r.notes === "AAPL is in 2 accounts. Pick which one to use.");
    r = await run(TWO, [{ t: "AAPL", side: "sell", shares: 10, row: 1 }]);
    is("sell 10 from the IRA", r, "AAPL taxable 30 @100; AAPL ira 20 @150; JNJ taxable 440 @100", r.cash === 2000 && r.trades[0].row === 1 && r.notes === "");
    r = await run(TWO, [{ t: "AAPL", side: "sell", shares: 50, row: 0 }]);
    is("sell 50 from 30 taxable: cut, naming the rest", r, "AAPL ira 30 @150; JNJ taxable 440 @100", r.notes === "AAPL: a sale of 50 shares was cut to the 30 in your taxable account. You hold 30 more in your IRA.");
    r = await run(TWO, [{ t: "AAPL", side: "sell", shares: 30, row: 0 }, { t: "AAPL", side: "sell", shares: 20, row: 1 }]);
    is("sell from both: 30 taxable then 20 IRA", r, "AAPL ira 10 @150; JNJ taxable 440 @100", r.cash === 10000 && r.notes === "" && r.trades.map((x) => x.row).join() === "0,1");
    r = await run(TWO, [{ t: "AAPL", side: "sell", shares: 30, row: 0 }, { t: "AAPL", side: "sell", shares: 5 }]);
    is("after one account is sold out, a second sale still needs its pick", r, "AAPL ira 30 @150; JNJ taxable 440 @100", /Pick which one/.test(r.notes));
    r = await run(TWO, [{ t: "AAPL", side: "sell", shares: 30, row: 1 }, { t: "AAPL", side: "buy", shares: 10, row: 1 }]);
    is("sold out, then bought back: stays in the IRA", r, "AAPL taxable 30 @100; JNJ taxable 440 @100; AAPL ira 10 @200");
    r = await run(TWO, [{ t: "AAPL", side: "buy", shares: 10, row: 1 }]);
    is("buy into the IRA: its own average cost moves", r, "AAPL taxable 30 @100; AAPL ira 40 @162.5; JNJ taxable 440 @100");
    r = await run(TWO, [{ t: "AAPL", side: "buy", shares: 44, row: 0, funding: "prorata" }]);
    is("pro rata: the other AAPL row is not sold", r, "AAPL taxable 74 @159.4595; AAPL ira 30 @150; JNJ taxable 396 @100");
    r = await run(TWO, [{ t: "MSFT", side: "buy", shares: 5, px: 400, funding: "swap", from: "AAPL", fromRow: 1 }]);
    check("swap from the IRA row: 10 of its shares pay", r.h.slice(0, 2).join("; ") === "AAPL taxable 30 @100; AAPL ira 20 @150", JSON.stringify(r));
    r = await run(TWO, [{ t: "MSFT", side: "buy", shares: 5, px: 400, funding: "swap", from: "AAPL" }]);
    is("swap, no pick: skipped with a note", r, ALL, /AAPL is in 2 accounts\. Pick which one to use\./.test(r.notes));
    const LOTS = [H("AAPL", 10, "taxable", 100, "2024-03-01"), H("AAPL", 20, "taxable", 180, "2026-06-01"), H("JNJ", 440)];
    r = await run(LOTS, [{ t: "AAPL", side: "sell", shares: 5 }]);
    check("two taxable lots, no pick: says rows, not accounts", r.notes === "AAPL is in 2 rows. Pick which one to use.", r.notes);
    r = await run(LOTS, [{ t: "AAPL", side: "sell", shares: 25, row: 1 }]);
    is("two taxable lots: the second one sells", r, "AAPL taxable 10 @100; JNJ taxable 440 @100", r.notes === "AAPL: a sale of 25 shares was cut to the 20 in your taxable lot from 2026-06-01. You hold 10 more in your taxable lot from 2024-03-01.");
    r = await run(TWO, [{ t: "AAPL", side: "sell", shares: 5, row: 2 }]);
    is("a pick that points at another ticker is not used", r, ALL, /Pick which one/.test(r.notes));
    r = await run([H("AAPL", 0), H("AAPL", 30, "ira", 150), H("JNJ", 440)], [{ t: "AAPL", side: "sell", shares: 10 }]);
    check("a row with no shares doesn't force a pick", r.notes === "" && r.cash === 2000, JSON.stringify(r));
    r = await run([H("AAPL", 30), H("JNJ", 440)], [{ t: "AAPL", side: "sell", shares: 50 }]);
    check("one row: the message is as before", r.notes === "AAPL: a sale of 50 shares was cut to the 30 you hold." && r.h.join() === "JNJ taxable 440 @100", JSON.stringify(r));

    r = await run(TWO, [{ t: "AAPL", side: "sell", shares: 30, row: 1 }], LOAN);
    check("IRA sale with a loan: the loan is unchanged, $6,000 to cash", +r.loan === 20000 && r.cash === 6000 && r.iraCash === 6000, JSON.stringify(r));
    r = await run(TWO, [{ t: "AAPL", side: "sell", shares: 30, row: 0 }], LOAN);
    check("taxable sale with a loan: still repays it", +r.loan === 14000 && r.cash === 0 && r.iraCash === 0, JSON.stringify(r));
    r = await run(TWO, [{ t: "AAPL", side: "sell", shares: 30, row: 1 }, { t: "JNJ", side: "buy", shares: 20, funding: "cash" }], null, 1000);
    check("cash spent: iraCash never passes the cash left", r.cash === 3000 && r.iraCash === 3000, JSON.stringify(r));
    const m = await page.evaluate(([h, l, mg]) => {
      const f = (x) => { const e = window.PositionHelper.evaluate(Object.assign({ holdings: h, limits: l, strategy: {}, margin: mg }, x)); return { d: e.margin.dropToCall, c: e.margin.cushion, eq: e.margin.equity, total: e.total }; };
      return { none: f({ cash: 0 }), ira: f({ cash: 6000, iraCash: 6000 }), cash: f({ cash: 6000 }) };
    }, [TWO, LIM, LOAN]);
    check("margin-call math: IRA cash is left out, total and equity count it", near(m.ira.d, m.none.d) && near(m.ira.c, m.none.c) && m.cash.d > m.none.d && m.ira.total === m.cash.total && m.ira.eq === m.cash.eq, JSON.stringify(m));
    check("engine: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  await section("panel", async () => {
    let page = await open(browser, base, TWO);
    const total = (k) => page.$$eval('#tc-table tr[data-k="' + k + '"] td', (x) => x.map((y) => y.textContent));
    await set(page, { t: "JNJ", side: "sell", amt: 10 });
    check("a stock in one row: no Account list", (await page.locator(".tc-acct").count()) === 0, "");
    await set(page, { t: "AAPL", amt: 50 });
    check("Account list: both accounts, nothing chosen", (await labels(row(page).locator(".tc-acct"))).join("|") === "choose|Taxable · 30 shares at $100.00|IRA · 30 shares at $150.00" && (await row(page).locator(".tc-acct").inputValue()) === "", (await labels(row(page).locator(".tc-acct"))).join("|"));
    check("Account list: has a label", (await row(page).getByLabel("Account", { exact: true }).count()) === 1, "");
    check("typing the ticker keeps the cursor in the box", await (async () => { await row(page).locator(".tc-t").focus(); await page.keyboard.press("End"); await page.keyboard.press("Backspace"); await page.keyboard.type("L"); return (await row(page).locator(".tc-t").inputValue()) === "AAPL" && (await page.locator(".tc-acct").count()) === 1; })(), "");
    check("no pick: the note asks", /AAPL is in 2 accounts\. Pick which one to use\./.test(await notes(page)), await notes(page));
    check("no pick: the portfolio is unchanged", (await total("cash")).join() === "$0,$0,shown", (await total("cash")).join());
    await set(page, { acct: /^Taxable/ });
    check("sell 50 taxable: cut to 30, 30 more in the IRA", /cut to the 30 in your taxable account\. You hold 30 more in your IRA\./.test(await notes(page)), await notes(page));
    check("position: 60 at $125.00 to 30 at $150.00", (await pos(page, "shares")).slice(0, 2).join("|") === "60 at $125.00|30 at $150.00", (await pos(page, "shares")).join("|"));
    let tax = await page.locator(".tc-tax").allInnerTexts();
    check("tax: one line, the taxable account's $3,000 gain", tax.length === 1 && /^Tax, taxable account: .*gain of \$3,000/.test(tax[0]), tax.join("|"));
    const also = () => page.locator(".tc-tax-ira").allInnerTexts();
    check("tax: the IRA shares are named too", (await also()).join("|") === "You also hold 30 shares in your IRA, up $1,500. They are not part of this sale, and selling them there would not be taxed.", (await also()).join("|"));
    await set(page, { acct: /^IRA/, amt: 10 });
    check("tax: selling from the IRA adds no such line", (await also()).length === 0, (await also()).join("|"));
    tax = await page.locator(".tc-tax").allInnerTexts();
    check("tax: the IRA sale is not taxed", tax.length === 1 && /^Tax, IRA: .*not taxed/.test(tax[0]), tax.join("|"));
    await page.click("#tc-add"); await set(page, { t: "AAPL", side: "sell", amt: 5, acct: /^Taxable/ }, 1);
    tax = await page.locator(".tc-tax").allInnerTexts();
    check("two sales: one position table, one tax line per account", (await page.locator(".tc-pos").count()) === 1 && tax.length === 2 && /gain of \$500/.test(tax.join()) && /not taxed/.test(tax.join()), tax.join("|"));
    check("two sales: the IRA has its own line, so it is not said twice", (await also()).length === 0, (await also()).join("|"));
    check("adding a change keeps the first pick", /^IRA/.test(await row(page).locator(".tc-acct option:checked").textContent()), "");

    await page.locator(".tc-del").nth(1).click();
    await set(page, { t: "JNJ", side: "buy", amt: 10, fund: "swap" });
    check("Holding to sell: AAPL once per account", (await labels(row(page).locator(".tc-from"))).join("|") === "choose|AAPL · Taxable · 30 shares|AAPL · IRA · 30 shares|JNJ", (await labels(row(page).locator(".tc-from"))).join("|"));
    await set(page, { from: /AAPL · IRA/ });
    check("swap from the IRA: AAPL 12% to 10%, no note", (await total("largest"))[1] === "JNJ 90.0%" && (await notes(page)).trim() === "", (await total("largest")).join() + " " + (await notes(page)));
    check("panel: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();

    page = await open(browser, base, [H("XOM", 10), ...TWO]);
    await set(page, { t: "AAPL", side: "sell", amt: 10, acct: /^IRA/ });
    await page.locator('[data-del="0"]').click();
    check("deleting another row: still the IRA", /^IRA/.test(await row(page).locator(".tc-acct option:checked").textContent()) && /^Tax, IRA/.test((await page.locator(".tc-tax").allInnerTexts()).join()), "");
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('[data-del="1"]').click();
    check("deleting the picked holding: one row left, no list, that row sells", (await page.locator(".tc-acct").count()) === 0 && /gain of \$1,000/.test((await page.locator(".tc-tax").allInnerTexts()).join()), (await page.locator(".tc-tax").allInnerTexts()).join());
    await page.context().close();

    page = await open(browser, base, [H("AAPL", 10, "taxable", 100, "2024-03-01"), H("AAPL", 20, "taxable", 250, "2026-06-01"), H("JNJ", 440)]);
    await page.locator("#tchanges summary").click(); await page.fill("#tc-paste", "AAPL,sell,5"); await page.click("#tc-paste-add");
    check("pasted line, two lots: listed with their dates, nothing chosen", (await labels(row(page).locator(".tc-acct"))).join("|") === "choose|Taxable · 10 shares at $100.00 · acquired 2024-03-01|Taxable · 20 shares at $250.00 · acquired 2026-06-01" && /AAPL is in 2 rows/.test(await notes(page)), (await labels(row(page).locator(".tc-acct"))).join("|"));
    await set(page, { acct: /2026-06-01/ });
    tax = await page.locator(".tc-tax").allInnerTexts();
    check("second lot: its own loss of $250 and wash-sale note", tax.length === 1 && /^Tax, taxable lot from 2026-06-01: .*loss of \$250 .*Wash-sale/.test(tax[0]), tax.join());
    await page.context().close();

    page = await open(browser, base, TWO, LOAN);
    await set(page, { t: "AAPL", side: "sell", amt: 30, acct: /^IRA/ });
    const drop = await page.$$eval('#tc-table tr[data-k="dropToCall"] td', (x) => x.map((y) => y.textContent));
    check("IRA sale with a loan: the drop to a margin call doesn't move", drop.length === 3 && drop[0] === drop[1] && drop[2] === "same", drop.join());
    check("the panel says IRA proceeds don't repay the loan", /IRA/.test(await page.locator("#tc-out > p.small-note").first().innerText()), "");
    await page.context().close();

    page = await open(browser, base, [H("AAPL", 30), H("JNJ", 440)]);
    await set(page, { t: "AAPL", side: "sell", amt: 10 });
    tax = await page.locator(".tc-tax").allInnerTexts();
    check("one row: no IRA line", (await page.locator(".tc-tax-ira").count()) === 0, "");
    check("one row: the tax line is as before", tax.length === 1 && /^Tax: This sale realises a gain of \$1,000/.test(tax[0]), tax.join());
    await page.context().close();
  });

  await section("decide", async () => {
    const trim = async (holdings, pick) => {
      const page = await open(browser, base, holdings);
      await page.click("#t-decide"); await page.selectOption("#pick", String(pick || 0));
      for (const x of ["A balance limit is breached", "Yes, intact"]) await page.locator("#walk .opt", { hasText: x }).first().click();
      const v = await page.innerText("#walk .verdict"); await page.context().close(); return v;
    };
    const A = (n, cost) => H("AAPL", n, "ira", cost);
    let v = await trim(TWO);
    check("decide, taxable row: names the IRA shares", /You also hold 30 shares in your IRA, up \$1,500\. They are not part of this sale, and selling them there would not be taxed\./.test(v), v);
    v = await trim(TWO, 1);
    check("decide, IRA row: no such line", !/You also hold/.test(v), v);
    v = await trim([H("AAPL", 30), A(10, 250), A(5, 260), H("JNJ", 440)]);
    check("two IRA rows are added up, and a loss reads as down", /You also hold 15 shares in your IRA, down \$800\./.test(v), v);
    v = await trim([H("AAPL", 30), Object.assign(A(1), { cost: "" }), H("JNJ", 440)]);
    check("one share, no cost: no gain claimed", /You also hold 1 share in your IRA\. It is not part of this sale, and selling it there would not be taxed\./.test(v), v);
  });

  await browser.close(); server.close();
  const failed = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.detail ? "\n        " + String(r.detail).slice(0, 460) : "")));
  console.log("\n" + (results.length - failed.length) + " passed, " + failed.length + " failed");
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
