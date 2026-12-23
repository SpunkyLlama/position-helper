/* Tests for the "?" definition icons and the Terms list.
   Run: node tests/tips.test.cjs   (needs Playwright, npm i -D playwright)

   THE CONTRACT
     window.PositionHelper.glossary = { key: { t, d, ex, use } }: term, definition, worked example, planning note.
     Any element with data-tip="key" gets a <button class="tip" aria-label="What is ...?">. Never inside a <label>
     (a label would name the button instead of its input): a label is wrapped in .lbl with the button beside it.
     The glyph is CSS, so the panels' text is unchanged.
     One shared popover #tip-pop (role="tooltip"): shows on hover and on keyboard focus, stays while the pointer
     moves onto it (WCAG 1.4.13), pins on click with aria-expanded="true", closes with Escape or a click
     elsewhere, and stays inside the viewport. While shown, the button has aria-describedby="tip-pop".
     #gloss-list lists every entry.
     The examples are checked against evaluate(): if the math changes, the text must change with it. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const KEY = "position-helper-v2";
const LIMITS = { maxStock: 10, maxSector: 30, maxCorr: 0.8, volBudget: 20, ddBudget: 35, addPct: 5 };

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

const H = (t, px) => ({ t, sh: "100", cost: "80", acq: "2025-01-02", acct: "taxable", ovr: String(px || 200) });
// The margin worked example: five holdings of $20,000, AAPL and MSFT are Technology.
const EXAMPLE = () => ["AAPL", "MSFT", "GOOGL", "META", "AMZN"].map((t) => H(t));
const SAVED = { holdings: EXAMPLE(), cash: 0, limits: LIMITS, pick: "0", hidden: [], margin: { loan: "50000", maint: 30, rate: "8" } };

async function open(browser, base, viewport) {
  const ctx = await browser.newContext({ viewport: viewport || { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.setDefaultTimeout(5000);
  await page.goto(base);
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(SAVED)]);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.waitForSelector("#balance .bars");
  return page;
}
async function section(name, fn) {
  try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); }
}
const popVisible = (page) => page.evaluate(() => { const p = document.getElementById("tip-pop"); return !!p && !p.hidden; });
const popText = (page) => page.evaluate(() => { const p = document.getElementById("tip-pop"); return p && !p.hidden ? p.textContent : ""; });
const tipFor = (page, k, within) => page.$((within || "") + ' .tip[data-k="' + k + '"]');

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();

  // 1. Every tagged element has an icon and an entry; no button sits inside a label.
  await section("coverage", async () => {
    const page = await open(browser, base);
    const G = await page.evaluate(() => window.PositionHelper.glossary);
    const keys = Object.keys(G || {});
    check("glossary: has entries", keys.length >= 20, "got " + keys.length);
    const thin = keys.filter((k) => !["t", "d", "ex", "use"].every((f) => typeof G[k][f] === "string" && G[k][f].length > (f === "t" ? 2 : 20)));
    check("glossary: every entry has a term, definition, example and planning note", thin.length === 0, thin.join(", "));
    // Draw every panel that carries icons: Portfolio (margin, balance, what if), then Decide (what if, ladder).
    await page.click("#t-decide"); await page.waitForSelector("#wi-add");
    await page.fill(".lad-px", "190"); await page.fill(".lad-sh", "10"); await page.waitForSelector("#wi-lad-table");
    const audit = await page.evaluate(() => {
      const G = window.PositionHelper.glossary, tagged = [...document.querySelectorAll("[data-tip]")];
      return {
        tagged: tagged.length,
        unknown: tagged.map((e) => e.getAttribute("data-tip")).filter((k) => !G[k]),
        missing: tagged.filter((e) => { const b = e.tagName === "LABEL" ? e.parentElement.querySelector(":scope > .tip") : e.querySelector(":scope > .tip"); return !b || b.getAttribute("data-k") !== e.getAttribute("data-tip"); }).map((e) => e.getAttribute("data-tip")),
        inLabel: document.querySelectorAll("label .tip").length,
        named: [...document.querySelectorAll(".tip")].every((b) => /^What is .+\?$/.test(b.getAttribute("aria-label")) && b.type === "button"),
        used: [...new Set(tagged.map((e) => e.getAttribute("data-tip")))],
      };
    });
    check("icons: 30 or more tagged labels across the tabs", audit.tagged >= 30, "got " + audit.tagged);
    check("icons: every data-tip names a glossary entry", audit.unknown.length === 0, audit.unknown.join(", "));
    check("icons: every tagged element has its own icon", audit.missing.length === 0, audit.missing.join(", "));
    check("icons: no icon sits inside a <label>", audit.inLabel === 0, "found " + audit.inLabel);
    check("icons: every icon is a button named \"What is ...?\"", audit.named, "");
    const unused = keys.filter((k) => audit.used.indexOf(k) < 0);
    check("icons: every glossary entry is used somewhere", unused.length === 0, unused.join(", "));
    check("terms list: one item per entry", (await page.$$eval("#gloss-list .gloss-item", (x) => x.length)) === keys.length, "");
    await page.click("#t-portfolio");
    check("icons: the Balance text is unchanged (Leverage 2.00x)", /Leverage\s*2\.00×/.test(await page.textContent("#balance")), "");
    check("icons: inputs keep their names", (await page.getAttribute("#m-maint", "id")) === "m-maint" && (await page.$('label[for="m-maint"]')) !== null && (await page.evaluate(() => document.getElementById("m-maint").labels[0].textContent)) === "Maintenance (%)", "");
    check("coverage: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  // 2. Hover, focus, pin, Escape.
  await section("behaviour", async () => {
    const page = await open(browser, base);
    const lev = await tipFor(page, "leverage", "#balance");
    await lev.hover();
    let txt = await popText(page);
    check("hover: shows the popover with the term and its example", /Leverage/.test(txt) && /2\.00×/.test(txt) && /For planning/.test(txt), txt);
    check("hover: role tooltip, and the button is described by it", (await page.getAttribute("#tip-pop", "role")) === "tooltip" && (await lev.getAttribute("aria-describedby")) === "tip-pop", "");
    const box = await page.$eval("#tip-pop", (p) => { const r = p.getBoundingClientRect(); return { x: r.left + 20, y: r.top + 20 }; });
    await page.mouse.move(box.x, box.y, { steps: 4 });
    check("hover: moving onto the popover keeps it open", await popVisible(page), "");
    await page.mouse.move(5, 5);
    check("hover: moving away closes it", !(await popVisible(page)), "");

    await page.focus('#balance .tip[data-k="cushion"]');
    check("focus: keyboard focus shows it", /Cushion before a call/.test(await popText(page)), await popText(page));
    await page.keyboard.press("Escape");
    check("focus: Escape closes it and focus stays on the icon", !(await popVisible(page)) && (await page.evaluate(() => document.activeElement.getAttribute("data-k"))) === "cushion", "");

    await (await tipFor(page, "maint")).click();
    await page.mouse.move(5, 5);
    check("click: pins it (stays open when the pointer leaves)", await popVisible(page) && /Maintenance requirement/.test(await popText(page)), "");
    check("click: aria-expanded is true while pinned", (await (await tipFor(page, "maint")).getAttribute("aria-expanded")) === "true", "");
    check("click: does not move focus into the maintenance box", (await page.evaluate(() => document.activeElement.id)) !== "m-maint", "");
    await (await tipFor(page, "maint")).click();
    check("click again: unpins and closes", !(await popVisible(page)), "");
    await (await tipFor(page, "loan")).click();
    await page.click("h2");
    check("click elsewhere: closes", !(await popVisible(page)), "");
    check("behaviour: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  });

  // 3. On a phone the popover stays on screen.
  await section("phone", async () => {
    const page = await open(browser, base, { width: 390, height: 800 });
    for (const k of ["maxStock", "interest"]) {
      const b = await tipFor(page, k); await b.scrollIntoViewIfNeeded(); await b.click();
      const r = await page.$eval("#tip-pop", (p) => { const x = p.getBoundingClientRect(); return [x.left, x.right, x.top, x.bottom, innerWidth, innerHeight]; });
      check("phone: the " + k + " popover is inside the screen", r[0] >= 0 && r[1] <= r[4] && r[2] >= 0 && r[3] <= r[5], JSON.stringify(r));
      await page.keyboard.press("Escape");
    }
    await page.context().close();
  });

  // 4. The examples match the app's math.
  await section("examples", async () => {
    const page = await open(browser, base);
    const v = await page.evaluate((L) => {
      const E = window.PositionHelper.evaluate, G = window.PositionHelper.glossary;
      const h = (t, px) => ({ t, sh: "100", cost: "80", acq: "2025-01-02", acct: "taxable", ovr: String(px) });
      const ex = ["AAPL", "MSFT", "GOOGL", "META", "AMZN"].map((t) => h(t, 200));
      const m = (loan, rate) => ({ loan: String(loan), maint: 30, rate: rate == null ? "" : String(rate) });
      const a = E({ holdings: ex, cash: 0, limits: L, margin: m(50000, 8) }), c = E({ holdings: ex, cash: 10000, limits: L, margin: m(50000) }), n = E({ holdings: ex, cash: 0, limits: L });
      const seven = E({ holdings: [h("NVDA", 400)].concat(["AAPL", "MSFT", "GOOGL", "AMZN", "META", "TSLA"].map((t) => h(t, 100))), cash: 0, limits: L });
      const seq = E({ holdings: ["NVDA", "AAPL", "MSFT", "GOOGL", "AMZN", "META", "TSLA"].map((t) => h(t, 100)), cash: 0, limits: L });
      return { G, a: a.margin, aw: a.rows[0].w, nw: n.rows[0].w, c: c.margin, eff: seven.effN, effEq: seq.effN };
    }, LIMITS);
    const G = v.G, pct = (x) => (x * 100).toFixed(1) + "%", usd = (x) => "$" + Math.round(x).toLocaleString("en-US");
    check("weight example: 20.0% without a loan, 40.0% with one", G.weight.ex.includes(pct(v.nw)) && G.weight.ex.includes(pct(v.aw)), pct(v.nw) + " / " + pct(v.aw));
    check("equity example: $50,000", G.equity.ex.includes(usd(v.a.equity)), usd(v.a.equity));
    check("leverage example: 2.00x", G.leverage.ex.includes(v.a.leverage.toFixed(2) + "×"), String(v.a.leverage));
    check("cushion example: $20,000, and $28,571 of fall", G.cushion.ex.includes(usd(v.a.cushion)) && G.cushion.ex.includes(usd(v.a.cushion / 0.7)), usd(v.a.cushion));
    check("drop to a call example: 28.6%, and 42.9% with $10,000 cash", G.dropToCall.ex.includes(pct(v.a.dropToCall)) && G.dropToCall.ex.includes(pct(v.c.dropToCall)), pct(v.a.dropToCall) + " / " + pct(v.c.dropToCall));
    check("index drop example: 28.6% / 1.20 = 23.8%", G.indexDrop.ex.includes(pct(v.a.dropToCall)) && G.indexDrop.ex.includes(pct(v.a.dropToCall / 1.2)), pct(v.a.dropToCall / 1.2));
    check("one sector example: tech 71.4%", G.sectorDrop.ex.includes(pct(v.a.sectorDropToCall.Technology)), pct(v.a.sectorDropToCall.Technology));
    check("interest example: $4,000", G.interest.ex.includes(usd(v.a.interest)), usd(v.a.interest));
    check("Reg T example: 45.5% of $110,000", G.regT.ex.includes(pct(50000 / 110000)) && G.regT.ex.includes("$110,000"), "");
    check("effective N example: 4.55 of 7, and 7.00 when equal", G.effN.ex.includes(v.eff.toFixed(2)) && G.effN.ex.includes(v.effEq.toFixed(2)), v.eff + " / " + v.effEq);
    check("stress example: 0.40 at 50% is 0.70", G.stress.ex.includes((0.4 + 0.5 * 0.6).toFixed(2)), "");
    await page.context().close();
  });

  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
