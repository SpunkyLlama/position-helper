/* Dark-mode check. Run: node tests/darkmode.test.cjs   (needs Playwright, npm i -D playwright)
   Checks: the OS dark preference actually darkens the page, data-theme overrides it both ways, and every visible
   text element on every tab meets WCAG AA contrast (4.5:1; 3:1 for large text) against its effective background.
   It does NOT judge aesthetics, charts' colour-blind safety, or print styles. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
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

// Runs in the page: returns luminance of the body background and the list of low-contrast text elements.
function audit() {
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  const over = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 });
  const bgOf = (el) => {
    const stack = [];
    for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0) { stack.push(c); if (c.a >= 1) break; } }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = stack.length - 1; i >= 0; i--) base = over(stack[i], base);
    return base;
  };
  const bad = [];
  for (const el of document.querySelectorAll("body *")) {
    if (!el.offsetParent && getComputedStyle(el).position !== "fixed") continue;
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || +cs.opacity === 0) continue;
    const bg = bgOf(el), fg = over(parse(cs.color), bg);
    const a = lum(fg), b = lum(bg), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const size = parseFloat(cs.fontSize), large = size >= 24 || (size >= 18.66 && +cs.fontWeight >= 700);
    if (ratio < (large ? 3 : 4.5)) bad.push((el.id ? "#" + el.id : el.tagName.toLowerCase() + (el.className ? "." + String(el.className).split(" ")[0] : "")) + " " + ratio.toFixed(2) + ":1 \"" + el.textContent.trim().slice(0, 30) + "\"");
  }
  const bb = parse(getComputedStyle(document.body).backgroundColor);
  return { bodyLum: lum(bb), bad };
}

async function open(browser, base, opts) {
  // Reduced motion: .btn fades its colors over 0.12s, so contrast measured right after a theme switch could catch it mid-fade.
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 }, colorScheme: opts.scheme, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  if (opts.theme) await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), opts.theme);
  await page.setInputFiles("#import-file", { name: "h.csv", mimeType: "text/csv", buffer: fs.readFileSync(path.join(__dirname, "magnificent7.csv")) });
  await page.waitForSelector("#balance .bars");
  return page;
}

async function auditAllTabs(page) {
  const out = {};
  for (const [id, wait] of [["t-portfolio", null], ["t-decide", null], ["t-screen", "#cands tbody tr"], ["t-journal", null]]) {
    await page.click("#" + id);
    if (wait) await page.waitForSelector(wait);
    if (id === "t-screen") await page.evaluate(() => { document.getElementById("watch-toggle").open = true; });  // audit the checklist too
    if (id === "t-decide") { await page.selectOption("#pick", { index: 1 }); await page.click("#add-rule").catch(() => {}); }
    out[id] = await page.evaluate(audit);
  }
  return out;
}

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();

  const cases = [
    { name: "OS dark preference", scheme: "dark", theme: null, dark: true },
    { name: "OS light preference", scheme: "light", theme: null, dark: false },
    { name: "data-theme=dark beats OS light", scheme: "light", theme: "dark", dark: true },
    { name: "data-theme=light beats OS dark", scheme: "dark", theme: "light", dark: false },
  ];
  for (const c of cases) {
    const page = await open(browser, base, c);
    const tabs = await auditAllTabs(page);
    const lum = tabs["t-portfolio"].bodyLum;
    check(c.name + ": page is " + (c.dark ? "dark" : "light"), c.dark ? lum < 0.1 : lum > 0.6, "body luminance " + lum.toFixed(3));
    for (const [id, r] of Object.entries(tabs)) check(c.name + " / " + id + ": all visible text meets WCAG AA contrast", r.bad.length === 0, r.bad.slice(0, 6).join("; "));
    check(c.name + ": no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  }

  // Phone width: no tab is wider than the screen, with holdings loaded and the watchlist open.
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, colorScheme: "dark", reducedMotion: "reduce" });
    const page = await ctx.newPage(), wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; })));   // sections start closed: see summary.test.cjs
    await page.goto(base);
    await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
    let over = await wide();
    check("dark at 390px: no horizontal overflow", over <= 0, "overflow " + over + "px");
    await page.setInputFiles("#import-file", { name: "h.csv", mimeType: "text/csv", buffer: fs.readFileSync(path.join(__dirname, "magnificent7.csv")) });
    await page.waitForSelector("#balance .bars");
    for (const id of ["t-portfolio", "t-decide", "t-screen", "t-journal"]) {
      await page.click("#" + id);
      if (id === "t-screen") { await page.waitForSelector("#cands tbody tr"); await page.evaluate(() => { document.getElementById("watch-toggle").open = true; }); }
      over = await wide();
      check("390px / " + id + ": the page doesn't scroll sideways", over <= 0, "overflow " + over + "px");
    }
    await page.click("#t-screen");
    check("390px: the candidates table still scrolls inside its box", await page.$eval("#cands", (t) => { const b = t.closest(".table-scroll"); b.scrollLeft = 9999; const r = t.querySelector(".tc-test").getBoundingClientRect(); return b.scrollLeft > 0 && r.right <= innerWidth && r.width > 0; }), "the Test button can't be reached");
    await ctx.close();
  }

  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
