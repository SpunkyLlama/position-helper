/* Tests for the Decide tab's decision tree.
   Run: node tests/tree.test.cjs   (needs Playwright, npm i -D playwright)
   Uses the committed demo bundle and the Magnificent 7 fixture.

   SKELETON. The harness and one regression check are done. Two parts are left for you, marked TODO:
     1. walkAll: visit every path from the first question to every verdict and fail on any page error.
     2. The fix in docs/app.js that makes check 1 pass.
   Check 1 fails on main today. That is on purpose: see it fail, fix the app, see it pass. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");

const DOCS = path.join(__dirname, "..", "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };

const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail: ok ? "" : detail });

// Same static server as the other test files: the app fetches docs/data/*.json, which a file:// URL cannot do.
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

// A fresh page with the Magnificent 7 holdings, on the Decide tab. page.errs collects uncaught errors.
async function fresh(browser, base) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") page.errs.push(m.text()); });
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById("data-badge").textContent.indexOf("Loading") < 0);
  await page.setInputFiles("#import-file", { name: "h.csv", mimeType: "text/csv", buffer: fs.readFileSync(path.join(__dirname, "magnificent7.csv")) });
  await page.waitForSelector("#balance .bars");
  await page.click("#t-decide");
  await page.waitForSelector("#walk .opt");
  return page;
}

// Building blocks for walkAll. The tree is read from the page, not from app.js internals.
const options = (page) => page.$$eval("#walk .opt", (bs) => bs.map((b) => b.textContent.replace(/^→/, "").trim()));
const atVerdict = (page) => page.$("#walk .verdict").then((el) => !!el);
const verdictTitle = (page) => page.textContent("#walk .verdict h2");
async function choose(page, label) {
  const before = await page.innerHTML("#walk");
  await page.locator("#walk .opt", { hasText: label }).first().click();
  // A crash leaves #walk unchanged, so wait briefly for a change and carry on either way.
  await page.waitForFunction((b) => document.getElementById("walk").innerHTML !== b, before, { timeout: 1000 }).catch(() => {});
}

/* TODO (yours): walk every path and return a list of { path: [labels...], verdict, errors }.
   One way: depth-first search. At each question, read options(page); for each option, start a fresh page
   (or use "Start over" and replay the path so far), click through, and recurse until atVerdict(page).
   Things to decide:
     - "Back to the first question" loops to the start. How do you stop the walk going round forever?
     - Some options lead to the same node (two paths reach "size"). Walk both, or only the first?
     - What else should a verdict show? Ideas: a title, at least one fact line, no "undefined" or "NaN" in the text.
   Then add one check per path, named after the labels clicked, so a failure tells you exactly where. */
async function walkAll(browser, base) {
  return [];
}

(async () => {
  const server = await serve(), base = "http://localhost:" + server.address().port + "/";
  const browser = await chromium.launch();

  // 1. Regression: "A thesis metric broke" > "One quarter, inside my tolerance" should reach a verdict.
  //    On main it throws "c is not defined" and the panel stays on the question.
  {
    const page = await fresh(browser, base);
    await choose(page, "A thesis metric broke");
    await choose(page, "One quarter, inside my tolerance");
    check("thesis broke > one quarter: reaches a verdict", await atVerdict(page), "still on a question");
    check("thesis broke > one quarter: no page errors", page.errs.length === 0, page.errs.join("; "));
    await page.context().close();
  }

  // 2. Every path. Passes trivially until walkAll is written.
  {
    const paths = await walkAll(browser, base);
    for (const p of paths) check("path: " + p.path.join(" > "), p.errors.length === 0 && !!p.verdict, p.errors.join("; ") || "no verdict");
  }

  await browser.close(); server.close();
  let bad = 0;
  for (const r of results) { if (!r.ok) bad++; console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)); }
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
