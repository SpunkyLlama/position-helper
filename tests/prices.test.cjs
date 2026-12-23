/* Tests: docs/prices.js gives the same figures as scripts/fetch_data.py, and calls the price provider politely.
   Run: node tests/prices.test.cjs   (needs Python 3; no browser, no network, no key)

   THE CONTRACT (plan approved by the owner, 2026-12-23)
     PRICES.buildBundle() on some rows equals build_bundle() in fetch_data.py on the same rows, to the last digit.
     PRICES.adjust(): the provider's closes allow for splits but not dividends. Each price before an ex-dividend date is
       scaled by 1 - dividend / the close before that date.
     PRICES.load(): at most 5 calls in any window, a wait and retry on 429, the key only in the Authorization header,
       and an end reason of done, stop, network, key or limit. What was fetched before it ended is returned. */
const fs = require("fs"), path = require("path"), vm = require("vm"), { spawnSync } = require("child_process");
const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: ok ? "" : detail });
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); check(name, a === b, "got " + String(a).slice(0, 400) + ", want " + String(b).slice(0, 400)); };
async function section(name, fn) { try { await fn(); } catch (e) { check(name + ": stopped early", false, String(e.message || e).split("\n")[0]); } }

const FILE = path.join(__dirname, "..", "docs", "prices.js");
const ctx = { window: {}, AbortSignal, setTimeout, Date, Math, JSON, Promise, URL, Intl, console };
if (fs.existsSync(FILE)) vm.runInNewContext(fs.readFileSync(FILE, "utf8"), ctx);
const P = ctx.window.PRICES;

/* A repeatable random walk of weekday rows. */
function rng(seed) { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; }
function walk(n, seed, o) {
  o = o || {}; const r = rng(seed), out = [], d = new Date(Date.UTC(2026, 11, 22)), days = [];
  while (days.length < n) { if (d.getUTCDay() % 6) days.unshift(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() - 1); }
  let p = 40 + 300 * r();
  days.forEach((day, i) => {
    p *= Math.exp((r() - 0.495) * 0.05);
    const c = +p.toFixed(4), a = +(p * (i < n / 2 ? 0.985 : 1)).toFixed(4);
    if (!(o.skip && o.skip(i))) out.push([day, c, a, o.novol && o.novol(i) ? null : Math.floor(1e6 * (1 + r()))]);
  });
  return out;
}
function python(list, histories, failed) {
  const code = "import sys,json\nsys.path.insert(0,sys.argv[1])\nimport fetch_data as f\nx=json.load(sys.stdin)\nprint(json.dumps(f.build_bundle(x['l'],x['h'],x['f'],False)))";
  const r = spawnSync(process.platform === "win32" ? "python" : "python3", ["-c", code, path.join(__dirname, "..", "scripts")], { input: JSON.stringify({ l: list, h: histories, f: failed }), encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error("Python: " + (r.stderr || r.error));
  return JSON.parse(r.stdout);
}

(async () => {
  await section("same as Python", () => {
    const H = {
      LONG: walk(300, 11), YEAR: walk(253, 12), GAPS: walk(280, 13, { skip: (i) => i % 17 === 3 }), SHORT: walk(16, 14), SIXTY: walk(60, 15), FIFTY9: walk(59, 16),
      TINY: walk(9, 17), TEN: walk(10, 18), NOVOL: walk(260, 19, { novol: () => true }), HALFVOL: walk(260, 20, { novol: (i) => i % 2 }), FEWVOL: walk(260, 21, { novol: (i) => i % 3 }), MID: walk(130, 22),
      FLAT: walk(260, 23).map((r) => [r[0], 50, 50, 1000]),
      TIE: walk(260, 24).map((r, i) => [r[0], r[1], r[2], i % 2 ? 1000 : 1001]),       // mean volume 1000.5: Python rounds to even
      TIE2: walk(260, 25).map((r, i) => [r[0], r[1], r[2], i % 2 ? 1001 : 1002])       // 1001.5
    };
    const list = Object.keys(H).map((t, i) => ({ ticker: t, sector: i % 2 ? "Technology" : "Energy", name: t + " Inc" })).concat({ ticker: "GONE", sector: "Energy", name: "" });
    const want = python(list, H, ["GONE"]), got = JSON.parse(JSON.stringify(P.buildBundle(list, H, ["GONE"], Date.UTC(2026, 11, 23))));
    Object.keys(H).forEach((t) => eq("stats for " + t, got.tickers[t], want.tickers[t]));
    eq("correlation tickers", got.corr.tickers, want.corr.tickers);
    eq("correlation matrix", got.corr.matrix, want.corr.matrix);
    eq("history kept", got.history, want.history);
    eq("the rest", [got.demo, got.asOf, got.window, got.failed, Object.keys(got.tickers)], [want.demo, want.asOf, want.window, want.failed, Object.keys(want.tickers)]);
    eq("made at", got.generated, "2026-12-23T00:00:00+00:00");
    check("the made-up rows cover a correlation left out and one kept", want.corr.matrix.some((r) => r.includes(null)) && want.corr.matrix[0][1] != null, "one kind is missing");
  });

  await section("dividends", () => {
    // Worked by hand: $2 on a $100 close is a factor of 0.98; then $1 on $50 is another 0.98.
    const bars = [["2026-01-05", 100, 10], ["2026-01-06", 99, 10], ["2026-01-07", 50, 10], ["2026-01-08", 51, 10]];
    eq("no dividends: adjusted equals the close", P.adjust(bars, []).map((r) => r[2]), [100, 99, 50, 51]);
    eq("one dividend scales only the days before it", P.adjust(bars, [{ ex: "2026-01-06", cash: 2 }]), [["2026-01-05", 100, 98, 10], ["2026-01-06", 99, 99, 10], ["2026-01-07", 50, 50, 10], ["2026-01-08", 51, 51, 10]]);
    eq("two dividends multiply, in any order", P.adjust(bars, [{ ex: "2026-01-08", cash: 1 }, { ex: "2026-01-06", cash: 2 }]).map((r) => r[2]), [96.04, 97.02, 49, 51]);
    eq("an ex-date that is not a trading day uses the close before it", P.adjust([["2026-01-02", 100, 1], ["2026-01-05", 90, 1]], [{ ex: "2026-01-04", cash: 10 }]).map((r) => r[2]), [90, 90]);
    eq("a dividend that hasn't gone ex yet changes nothing", P.adjust(bars, [{ ex: "2026-01-09", cash: 5 }]).map((r) => r[2]), [100, 99, 50, 51]);
    eq("one from before the first price changes nothing", P.adjust(bars, [{ ex: "2026-01-05", cash: 5 }]).map((r) => r[2]), [100, 99, 50, 51]);
    eq("a nonsense amount is ignored", P.adjust(bars, [{ ex: "2026-01-06", cash: 500 }, { ex: "2026-01-06", cash: -1 }, { ex: "2026-01-06", cash: NaN }]).map((r) => r[2]), [100, 99, 50, 51]);
  });

  /* A pretend provider and clock. answer(url, n) gives { status, body } or throws. */
  const T0 = Date.UTC(2026, 11, 23, 15);
  function rig(answer) {
    const x = { t: T0, calls: [] };
    x.opts = (o) => Object.assign({
      provider: P.providers.massive, key: "KEY123", tickers: ["AAA"], to: "2026-12-22", now: () => x.t, wait: async (ms) => { x.t += ms; },
      fetch: async (url, init) => {
        x.calls.push({ url: String(url), at: x.t, init }); x.t += 40;
        const a = await answer(String(url), x.calls.length); return { ok: a.status === 200, status: a.status, json: async () => a.body };
      }
    }, o);
    return x;
  }
  const ms = (d) => Date.parse(d + "T05:00:00Z");
  const bar = (d, c, v) => ({ t: ms(d), c, v });
  const good = (url) => /dividends/.test(url) ? { status: 200, body: { results: [{ ticker: "AAA", ex_dividend_date: "2026-12-22", cash_amount: 4, split_adjusted_cash_amount: 1, currency: "USD" }] } }
    : { status: 200, body: { results: [bar("2026-12-21", 100, 5.7), bar("2026-12-22", 101, 6)] } };

  await section("one load", async () => {
    const x = rig(good), seen = [], r = await P.load(x.opts({ tickers: ["AAA", "BRK-B"], onProgress: (n, of) => seen.push(n + "/" + of), }));
    eq("it ends as done", r.end, "done");
    eq("closes and whole-number volumes come back by ticker", r.bars.AAA, [["2026-12-21", 100, 5], ["2026-12-22", 101, 6]]);
    eq("the split-adjusted dividend is the one used", r.divs.AAA, [{ ex: "2026-12-22", cash: 1 }]);
    eq("one call per ticker plus one for dividends", x.calls.length, 3);
    eq("progress counts tickers", seen[seen.length - 1], "2/2");
    check("the key is never in an address", x.calls.every((c) => !/KEY123/.test(c.url)), "found in a url");
    check("it is in the Authorization header", x.calls.every((c) => c.init.headers.Authorization === "Bearer KEY123"), JSON.stringify(x.calls[0].init));
    check("every call goes to Massive", x.calls.every((c) => c.url.indexOf("https://api.massive.com/") === 0), x.calls.map((c) => c.url).join());
    check("BRK-B is asked for as BRK.B", x.calls.some((c) => /\/ticker\/BRK\.B\//.test(c.url)) && x.calls.some((c) => /dividends.*BRK\.B/.test(c.url)), x.calls.map((c) => c.url).join());
    check("prices are asked for to the day given, adjusted for splits", x.calls.some((c) => /\/2025-1\d-\d\d\/2026-12-22\?.*adjusted=true/.test(c.url)), x.calls.map((c) => c.url).join());
  });

  await section("polite", async () => {
    const T = Array.from({ length: 14 }, (_, i) => "T" + String.fromCharCode(65 + i)), x = rig(good), r = await P.load(x.opts({ tickers: T }));
    eq("15 calls end as done", [r.end, x.calls.length], ["done", 15]);
    let most = 0; x.calls.forEach((c) => { most = Math.max(most, x.calls.filter((d) => d.at >= c.at && d.at < c.at + 60000).length); });
    eq("never more than 5 calls in a minute", most, 5);
    const took = (x.t - T0) / 1000, said = P.seconds(P.providers.massive, 15);
    check("the estimate is close to the time taken", Math.abs(took - said) < 15 && took < 150, "took " + took + "s, estimated " + said + "s");
    const y = rig((u, n) => n === 2 ? { status: 429, body: {} } : good(u)), r2 = await P.load(y.opts());
    eq("too many calls: it waits a minute and asks again", [r2.end, y.calls.length, y.calls[2].at - y.calls[1].at >= 60000, y.calls[2].url === y.calls[1].url], ["done", 3, true, true]);
    const z = rig((u) => /dividends/.test(u) ? good(u) : { status: 429, body: {} }), r3 = await P.load(z.opts());
    eq("still too many after a few tries: it gives up and says so", [r3.end, z.calls.length < 6], ["limit", true]);
  });

  await section("what can go wrong", async () => {
    let x = rig(() => ({ status: 401, body: { error: "Unknown API Key" } })), r = await P.load(x.opts({ tickers: ["AAA", "BBB"] }));
    eq("a rejected key stops at the first call", [r.end, x.calls.length], ["key", 1]);
    x = rig((u) => /\/NOPE\//.test(u) ? { status: 200, body: { resultsCount: 0 } } : /\/HMM\//.test(u) ? { status: 404, body: {} } : good(u)); r = await P.load(x.opts({ tickers: ["AAA", "NOPE", "HMM"] }));
    eq("an unknown ticker is named and the rest load", [r.end, r.failed.map((f) => f.t), Object.keys(r.bars)], ["done", ["NOPE", "HMM"], ["AAA"]]);
    check("with a reason", r.failed.every((f) => /no prices/i.test(f.why)), JSON.stringify(r.failed));
    x = rig(good); r = await P.load(x.opts({ tickers: ["AAA", "MY FUND?", "<B>"] }));
    eq("text that can't be a ticker is never sent", [r.failed.map((f) => f.t), x.calls.some((c) => /FUND|%3C/i.test(c.url))], [["MY FUND?", "<B>"], false]);
    x = rig((u) => { if (/\/BBB\//.test(u)) throw new TypeError("Failed to fetch"); return good(u); }); r = await P.load(x.opts({ tickers: ["AAA", "BBB", "CCC"] }));
    eq("a lost connection stops it and keeps what came", [r.end, Object.keys(r.bars), r.failed], ["network", ["AAA"], []]);
    x = rig((u, n) => /\/AAA\//.test(u) && n === 2 ? { status: 503, body: {} } : good(u)); r = await P.load(x.opts());
    eq("a server error is tried once more", [r.end, Object.keys(r.bars)], ["done", ["AAA"]]);
    x = rig((u) => /\/AAA\//.test(u) ? { status: 500, body: {} } : good(u)); r = await P.load(x.opts({ tickers: ["AAA", "BBB"] }));
    eq("then the ticker is named and the rest load", [r.end, r.failed.map((f) => f.t), Object.keys(r.bars)], ["done", ["AAA"], ["BBB"]]);
    x = rig((u) => /dividends/.test(u) ? { status: 403, body: {} } : good(u)); r = await P.load(x.opts());
    eq("a plan without dividends still loads prices, and says so", [r.end, r.noDivs, r.divs], ["done", true, {}]);
    x = rig(good); let n = 0; r = await P.load(x.opts({ tickers: ["AAA", "BBB", "CCC"], stopped: () => n >= 1, onBars: () => { n++; } }));
    eq("Stop keeps what came", [r.end, Object.keys(r.bars)], ["stop", ["AAA"]]);
    x = rig(good); r = await P.load(x.opts({ tickers: ["AAA", "BBB"], have: { AAA: [["2026-12-22", 9, 9]] } }));
    eq("prices it already has are not asked for again", [r.end, r.bars.AAA, x.calls.some((c) => /\/AAA\//.test(c.url))], ["done", [["2026-12-22", 9, 9]], false]);
  });

  await section("dates", () => {
    eq("the last day asked for is yesterday in New York", P.lastDay(Date.UTC(2026, 11, 23, 15)), "2026-12-22");
    eq("late evening in New York is still the same day", P.lastDay(Date.UTC(2026, 11, 24, 3)), "2026-12-22");
    eq("after midnight there it moves on", P.lastDay(Date.UTC(2026, 11, 24, 6)), "2026-12-23");
  });

  results.forEach((r) => console.log((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.ok ? "" : "\n        " + r.detail)));
  const bad = results.filter((r) => !r.ok).length;
  console.log("\n" + (results.length - bad) + " passed, " + bad + " failed");
  process.exit(bad ? 1 : 0);
})();
