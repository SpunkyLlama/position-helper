/* Tests: the Profile and the report you can email, copy or print.
   Run: node tests/profile.test.cjs   (needs Playwright, npm i -D playwright; no network)

   THE CONTRACT (answers from the owner, 2026-12-24)
     Profile, by the title: name, email and how you invest. All optional, saved in this browser and in backups. A bad email is
       refused in the form, and left out and counted when it is in a backup.
     "How do you invest?" is the horizon the app already had, not a second setting. Day trading is new: the tests open at 1 month,
       and the app says that its end-of-day prices can't help with a trade opened and closed the same day.
     Report, by the title: what the page says, as text. It is never affected by a purchase being tried. Percentages only, unless
       "Include dollar amounts" is ticked, which is never remembered. Made-up prices are named as made up.
     Email opens a draft in the user's own mail app (a mailto link). The page itself sends nothing. A long report is cut to fit
       a draft, and says so; Copy and Print have all of it. */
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
const saved = (page) => page.evaluate((k) => localStorage.getItem(k), KEY);
const top = async (page, sel) => { const b = await page.locator(sel).first().boundingBox(); return b ? Math.round(b.y) : null; };
const flat = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

(async () => {
  const s = await serve(); base = "http://localhost:" + s.address().port + "/";
  browser = await chromium.launch();
  const jobs = [], job = (name, fn) => jobs.push(section(name, fn));

  const val = (page) => page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); return [s.name, s.email, s.strategy.horizon].map((x) => x == null ? null : x); }, KEY);
  const fill = async (page, o) => { if (!(await page.isVisible("#who-form"))) await page.click("#who-edit"); if ("n" in o) await page.fill("#who-name", o.n); if ("e" in o) await page.fill("#who-email", o.e); if ("s" in o) await page.selectOption("#who-style", o.s); await page.click("#who-save"); };
  const report = async (page) => { if (!(await page.isVisible("#rp-text"))) await page.click("#rp-open"); return page.innerText("#rp-text"); };
  const mail = async (page) => { const u = new URL(await page.getAttribute("#rp-mail", "href")); return { len: u.href.length, proto: u.protocol, to: decodeURIComponent(u.pathname), subject: u.searchParams.get("subject"), body: u.searchParams.get("body"), keys: [...u.searchParams.keys()] }; };

  job("profile", async () => {
    const page = await open(st(TWO)); eq("the button", await page.innerText("#who-edit"), "Profile"); check("closed to begin with", !(await page.isVisible("#profile")), "");
    await fill(page, { n: "Chris", e: " chris@example.com ", s: "long" }); eq("saved, trimmed", await val(page), ["Chris", "chris@example.com", "long"]); check("and closed", !(await page.isVisible("#profile")), "");
    eq("the horizon box shows it", await page.inputValue("#horizon"), "long"); eq("and the tests open there", await page.inputValue("#tc-mo"), "36");
    await page.reload(); await page.waitForSelector("#balance .bars"); await page.click("#who-edit"); eq("kept, and shown again", [await page.inputValue("#who-name"), await page.inputValue("#who-email"), await page.inputValue("#who-style")], ["Chris", "chris@example.com", "long"]);
    for (const e of ["chris", "chris@", "@example.com", "a b@example.com", "a@example", "a@example.com,b@example.com", "a@example.com?bcc=b@example.com", "<a@example.com>"]) { await page.fill("#who-name", "Other"); await page.fill("#who-email", e); await page.click("#who-save"); like("refused: " + e, await page.innerText("#who-err"), /email/i); }
    eq("a refusal saves nothing", await val(page), ["Chris", "chris@example.com", "long"]); eq("and takes you to the box", await page.evaluate(() => document.activeElement.id), "who-email");
    await page.click("#who-cancel"); await page.click("#who-edit"); eq("Cancel forgets what was typed", [await page.inputValue("#who-name"), await page.inputValue("#who-email"), await page.innerText("#who-err")], ["Chris", "chris@example.com", ""]);
    await page.selectOption("#who-style", "day"); like("day trading: it says what the app can't do", await page.innerText("#who-note"), /end-of-day prices[^.]*can't help with a trade you open and close the same day/); await page.click("#who-save");
    eq("saved", await val(page), ["Chris", "chris@example.com", "day"]); eq("the tests open at 1 month", await page.inputValue("#tc-mo"), "1"); eq("the horizon box shows it too", await page.inputValue("#horizon"), "day");
    await page.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; })); await page.selectOption("#horizon", "short"); await page.click("#who-edit"); eq("one setting, two places", await page.inputValue("#who-style"), "short");
    await fill(page, { n: "", e: "", s: "" }); eq("all optional", await val(page), [null, null, null]); await page.click("#t-decide"); check("hidden on Decide", !(await page.isVisible("#who-edit")) && !(await page.isVisible("#rp-open")), ""); await done("profile", page);
  });

  job("backup and junk", async () => {
    const page = await open(st(Object.assign({ name: "Chris", email: "chris@example.com" }, TWO, { strategy: { horizon: "day", sectorTargets: {}, etfSplits: {} } }))); eq("day trading survives a load", (await val(page))[2], "day");
    const r = await page.evaluate(() => { const P = window.PositionHelper, b = P.makeBackup(), read = (e) => { const x = P.readBackup(JSON.stringify(Object.assign({}, b, { state: Object.assign({}, b.state, { email: e }) }))); return [x.error, x.state.email || null, x.dropped, x.state.strategy.horizon]; }; return [b.state.email, read("chris@example.com"), read(undefined), read(7), read("nope")]; });
    eq("in the file, and read back", r.slice(0, 2), ["chris@example.com", [null, "chris@example.com", 0, "day"]]); eq("a file from before", r[2], [null, null, 0, "day"]); eq("bad ones are left out and counted", [r[3], r[4]], [[null, null, 1, "day"], [null, null, 1, "day"]]); await done("backup", page);
    for (const v of [5, {}, "nope", "a@b.com\r\nBcc: x@y.com"]) { const p = await open(st(Object.assign({ email: v }, TWO))); await report(p); eq("saved junk " + JSON.stringify(v) + ": no address", (await mail(p)).to, ""); await done("junk", p); }
  });

  job("the report", async () => {
    const page = await open(st(Object.assign({ name: "Chris", email: "chris+p@example.com" }, TWO))), sent = []; page.on("request", (r) => /fonts\.(gstatic|googleapis)\.com/.test(r.url()) || sent.push(r.url())); const before = await saved(page), r = await report(page);
    like("title", r, /^Chris's Portfolio\n/); like("today's date", r, new RegExp(await page.evaluate(() => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }))); like("made-up prices are named", r, /made-up prices/i);
    for (const s of [await page.innerText("#sum-h"), ...(await page.$$eval("#summary p", (l) => l.map((x) => x.textContent)))]) check("it says what the summary says: " + s.slice(0, 30), r.includes(s), r);
    for (const re of [/AAPL\s+40\.0%\s+over/, /JPM\s+20\.0%\s+over/, /XOM\s+5\.0%\n/, /Cash\s+35\.0%/, /Technology\s+40\.0%\s+over/, /Yearly swing: \d+\.\d% \(limit 60%\)/, /Acts like 2\.\d holdings/, /Decision tool, not financial advice/]) like("it has " + re, r, re);
    const flags = await page.$$eval("#balance .flags li.bad", (l) => l.map((x) => x.textContent).filter((x) => /, over your/.test(x))); check("every broken limit is listed", flags.length === 3 && flags.every((f) => r.includes("- " + f)), JSON.stringify(flags));
    not("no dollars by default", r, /\$|10,000/); let m = await mail(page); eq("the draft", [m.proto, m.to, m.subject, m.keys], ["mailto:", "chris+p@example.com", "Chris's Portfolio", ["subject", "body"]]); eq("the draft is the report", m.body.replace(/\r\n/g, "\n").trim(), r.trim()); not("and has no dollars", m.body, /\$/);
    await page.check("#rp-usd"); const u = await page.innerText("#rp-text"); like("ticked: dollars", u, /AAPL\s+40\.0%\s+\$4,000\s+over/); like("the total", u, /Value: \$10,000/); like("in the draft too", (await mail(page)).body, /\$4,000/); eq("nothing is saved", await saved(page), before);
    await page.fill("#buy-t", "XOM"); await page.fill("#buy-amt", "2000"); eq("a purchase being tried changes nothing", await page.innerText("#rp-text"), u);
    await page.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; })); await page.fill("#l-maxStock", "50"); await page.press("#l-maxStock", "Tab"); like("it follows a changed limit", await page.innerText("#rp-text"), /You're over 1 of your limits/); not("so does the draft", (await mail(page)).body, /AAPL\s+40\.0%\s+\$4,000\s+over/); await page.fill("#l-maxStock", "10"); await page.press("#l-maxStock", "Tab");
    await page.click("#rp-close"); await page.click("#rp-open"); check("the tick is not remembered", !(await page.isChecked("#rp-usd")), ""); eq("the page sends nothing", sent, []); like("it says who sends it", await page.innerText("#report"), /Nothing is sent until you press Send/);
    await done("report", page);
  });

  job("copy and print", async () => {
    const page = await open(st(TWO)); await page.evaluate(() => { window.got = []; Object.defineProperty(navigator, "clipboard", { value: { writeText: (t) => { window.got.push(t); return Promise.resolve(); } } }); window.print = () => { window.got.push("print " + document.body.classList.contains("print-report")); window.dispatchEvent(new Event("afterprint")); }; });
    const r = await report(page); await page.click("#rp-copy"); await page.click("#rp-print"); const g = await page.evaluate(() => [window.got[0], window.got[1], document.body.classList.contains("print-report")]); eq("copies the report, prints only it, and tidies up", [g[0].trim(), g[1], g[2]], [r.trim(), "print true", false]);
    await page.evaluate(() => document.body.classList.add("print-report")); await page.emulateMedia({ media: "print" }); eq("on paper: the report and nothing else", [await page.isVisible("#rp-text"), await page.isVisible("#rp-copy"), await page.isVisible(".band"), await page.isVisible("#balance"), await page.isVisible("#sec-holdings"), await page.isVisible(".disclaimer")], [true, false, false, false, false, false]);
    await page.evaluate(() => document.body.classList.remove("print-report")); check("printing the page itself is unchanged", (await page.isVisible(".band")) && (await page.isVisible("#balance")), ""); await done("copy", page);
  });

  job("no email, a long list, a loan", async () => {
    let page = await open(st(TWO)); await report(page); let m = await mail(page); eq("no address: the draft has none, and a neutral subject", [m.to, m.subject], ["", "Your Portfolio"]); like("and it says where to add one", await page.innerText("#report"), /No email is saved[^.]*Profile/); await done("no email", page);
    const many = Array.from({ length: 60 }, (_, i) => h("ZZ" + String.fromCharCode(65 + (i % 26)) + String.fromCharCode(65 + Math.floor(i / 26)), 100 - i)); page = await open(st({ name: "Zo\u00eb & Co? #1 \ud83d\ude00", holdings: many, cash: 100 })); const r = await report(page); m = await mail(page);
    check("60 holdings: the report has them all", many.every((x) => r.includes(x.t)), ""); check("the draft is short enough for a mail link", m.len <= 1900, m.len); like("says what it left out", m.body, /and \d+ more/); like("the page says so too", await page.innerText("#report"), /The draft is shortened/); eq("odd characters survive", m.subject, "Zo\u00eb & Co? #1 \ud83d\ude00's Portfolio"); like("largest first", m.body, /ZZAA[\s\S]*ZZBA/); like("and it still ends with the notice", m.body.trim(), /not financial advice[^\n]*$/); await done("long", page);
    page = await open(st({ holdings: TWO.holdings, cash: 0, margin: { loan: 6000, maint: 30, rate: "" } })); like("a loan: weights are of equity", await report(page), /share of your equity/); not("still no dollars", await page.innerText("#rp-text"), /\$/); await done("loan", page);
    page = await open(st({ holdings: TWO.holdings, cash: 0, margin: { loan: 9000, maint: 30, rate: "" } })); const x = await report(page); like("negative equity is said", x, /more than your holdings plus cash/); not("without dollars", x, /\$/); not("and weights aren't called equity", x, /share of your equity/); await done("negative equity", page);
    page = await open(st({ holdings: [h("ZZZZ", 5, { cost: "", ovr: "" })], cash: 0 })); check("nothing checked: no report button", !(await page.isVisible("#rp-open")), ""); await done("nothing", page); page = await open(); check("empty: none either", !(await page.isVisible("#rp-open")) && (await page.isVisible("#who-edit")), ""); await done("empty", page);
    page = await open(st({ holdings: [h("<IMG SRC=X ONERROR=ALERT(1)>", 5)], cash: 0 })); await report(page); eq("a ticker is text, never markup", await page.locator("#report img").count(), 0); await done("markup", page);
  });

  job("on a phone", async () => {
    for (const w of [320, 360, 390]) { const page = await open(st(Object.assign({ name: "Christopher", email: "a.very.long.address.indeed.for.a.phone@subdomain.example.com" }, TWO)), { viewport: { width: w, height: 740 }, isMobile: true, hasTouch: true });
      await page.click("#who-edit"); check(w + ": profile fits", await flat(page), ""); await page.click("#who-cancel"); await report(page); check(w + ": report fits", await flat(page), "");
      const s = await page.$$eval("#rp-mail, #rp-copy, #rp-print, #rp-close", (l) => l.map((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.height >= 24; })); eq(w + ": every button in view", s, [true, true, true, true]); await done("phone " + w, page); }
  });

  await Promise.all(jobs);
  await browser.close(); s.close();
  results.forEach((r) => console.log((r.ok ? "ok    " : "FAIL  ") + r.name + (r.ok ? "" : "\n      " + r.detail)));
  const bad = results.filter((r) => !r.ok).length;
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
