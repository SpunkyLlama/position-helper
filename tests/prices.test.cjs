/* Tests: docs/prices.js gives the same figures as scripts/fetch_data.py, and calls the price provider politely.
   Run: node tests/prices.test.cjs   (needs Python 3; no browser, no network, no key)

   THE CONTRACT (plan approved by the owner, 2026-12-23)
     PRICES.buildBundle() on some rows equals build_bundle() in fetch_data.py on the same rows, to the last digit.
     PRICES.adjust(): the provider's closes allow for splits but not dividends. Each price before an ex-dividend date is
       scaled by 1 - dividend / the close before that date.
     PRICES.load(): at most 5 calls in any window, a wait and retry on 429, the key only in the Authorization header,
       and an end reason of done, stop, network, key or limit. What was fetched before it ended is returned.
   Quick refresh (plan approved 2026-12-23): load({ old: { to, bars } }) with unrounded bars from an earlier load gives
     exactly what a full load gives, in fewer calls. One call holds every ticker's price for a day.
     PRICES.plan() picks it only when it takes fewer calls. The last saved day is asked for again: a ticker that split
     since then, is missing from that day, or has a different close is fetched in full. Any other trouble with those
     calls means a full load. onDay(through, bars) hands over what is complete up to a date, so Stop loses nothing. */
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

  /* A pretend market, answering all four kinds of call. As with the real one, closes allow for every split up to today,
     unrounded; a holiday has no results; and tickers traded over the counter are missing from the whole-day call. */
  const DAYS = []; for (let d = Date.UTC(2025, 9, 1); d <= Date.UTC(2026, 11, 31); d += 864e5) { const x = new Date(d); if (x.getUTCDay() % 6 && !["2026-11-26", "2026-12-25"].includes(x.toISOString().slice(0, 10))) DAYS.push(x.toISOString().slice(0, 10)); }
  const ALL = ["DIVS", "PLAIN", "SPLIT", "TODAY", "OTCX", "HALT", "FIXED", "BRK-B"];
  const SPLITS = [["SPLIT", "2026-12-17", 1, 3], ["TODAY", "2026-12-23", 7, 1], ["PLAIN", "2026-06-01", 1, 3], ["DIVS", "2027-01-15", 1, 2]];
  const PAYS = [["DIVS", "2026-12-18", 0.37], ["DIVS", "2026-09-18", 0.36], ["SPLIT", "2026-12-10", 0.9], ["SPLIT", "2026-12-21", 0.3], ["BRK-B", "2026-12-16", 1.11]];
  function market(today, o) {
    o = o || {}; const last = P.lastDay(Date.parse(today + "T15:00:00Z")), raw = {};
    const adj = (t, d) => SPLITS.reduce((f, x) => x[0] === t && x[1] > d && x[1] <= today ? f * x[2] / x[3] : f, 1);
    ALL.concat("NEW").forEach((t, k) => { const g = rng(100 + k); let p = 60 + 90 * g(); raw[t] = DAYS.map((d) => { p *= Math.exp((g() - 0.495) * 0.04); return [d, +p.toFixed(2), 1e5 * g()]; }).filter((r) => !(t === "HALT" && r[0] >= "2026-12-18") && r[0] <= last); });
    if (today >= "2026-12-16") raw.FIXED.forEach((r) => { if (r[0] === "2026-12-14") r[1] += 0.05; });   // corrected after the first load
    const bar1 = (t, r) => ({ t: ms(r[0]), T: t.replace("-", "."), c: r[1] * adj(t, r[0]), v: r[2] / adj(t, r[0]) });
    return (url) => {
      const q = new URL(url).searchParams, m = /ticker\/([^/]+)\/range\/1\/day\/([\d-]+)\/([\d-]+)/.exec(url), g = /grouped\/locale\/us\/market\/stocks\/([\d-]+)/.exec(url), list = (q.get("ticker.any_of") || "").replace(/\./g, "-").split(",");
      const ok = (results) => ({ status: 200, body: results.length ? { results } : { resultsCount: 0 } });
      if (g) return o.day && (!o.on || o.on === g[1]) ? { status: o.day, body: {} } : ok(ALL.concat("NEW").filter((t) => t !== "OTCX").flatMap((t) => raw[t].filter((r) => r[0] === g[1] && !(o.late === g[1])).map((r) => bar1(t, r))));
      if (m) return ok((raw[m[1].replace(".", "-")] || []).filter((r) => r[0] >= m[2] && r[0] <= m[3]).map((r) => bar1(m[1].replace(".", "-"), r)));
      if (/splits/.test(url)) return o.splits ? { status: o.splits, body: {} } : ok(SPLITS.filter((x) => list.includes(x[0]) && x[1] > (q.get("execution_date.gt") || "") && x[1] <= (q.get("execution_date.lte") || "9")).map((x) => ({ ticker: x[0], execution_date: x[1], split_from: x[2], split_to: x[3] })));
      return ok(PAYS.filter((x) => list.includes(x[0]) && x[1] >= q.get("ex_dividend_date.gte") && x[1] <= q.get("ex_dividend_date.lte")).map((x) => ({ ticker: x[0].replace("-", "."), ex_dividend_date: x[1], cash_amount: x[2], split_adjusted_cash_amount: x[2] * adj(x[0], x[1]), currency: "USD" })));
    };
  }
  async function loadAt(today, o, mk) {
    const x = rig(market(today, mk)); x.t = Date.parse(today + "T15:00:00Z");
    const saves = [], r = await P.load(x.opts(Object.assign({ tickers: ALL, to: P.lastDay(x.t), onDay: (d, b) => saves.push({ to: d, bars: JSON.parse(JSON.stringify(b)) }) }, o)));
    r.kinds = x.calls.map((c) => /splits/.test(c.url) ? "splits" : /dividends/.test(c.url) ? "divs" : (/stocks\/([\d-]{10})/.exec(c.url) || /ticker\/([^/]+)/.exec(c.url))[1]); r.saves = saves; r.urls = x.calls.map((c) => c.url); r.took = (x.t - Date.parse(today + "T15:00:00Z")) / 1000; return r;
  }
  const bundle = (r, L) => { const h = {}; (L || ALL).forEach((t) => { if (r.bars[t]) h[t] = P.adjust(r.bars[t], r.divs[t] || []); }); return JSON.parse(JSON.stringify(P.buildBundle((L || ALL).map((t) => ({ ticker: t, sector: "", name: "" })), h, [], T0))); };
  const twins = (name, a, b, L) => { const o = (x) => (L || ALL).map((t) => [t, x.bars[t]]); eq(name + ": the same bars as a full load", o(a), o(b)); eq(name + ": the same figures as a full load", bundle(a, L), bundle(b, L)); };
  const old = async (today, o) => { const r = await loadAt(today, o); return { to: P.lastDay(Date.parse(today + "T15:00:00Z")), bars: r.bars }; };

  await section("quick refresh", async () => {
    const base = await old("2026-12-15"), one = await old("2026-12-22"), was = JSON.stringify(base);
    let q = await loadAt("2026-12-23", { old: one }), f = await loadAt("2026-12-23");
    twins("one day", q, f);
    eq("one day: dividends, splits, the last day again, the new day, then only the tickers that need it", q.kinds, ["divs", "splits", "2026-12-21", "2026-12-22", "TODAY", "OTCX", "HALT"]);
    eq("a full load asks once per ticker", f.kinds, ["divs"].concat(ALL.map((t) => t.replace("-", "."))));
    q = await loadAt("2026-12-17", { old: base }); f = await loadAt("2026-12-17"); twins("a split today, and a corrected close", q, f);
    check("both are fetched in full, the untouched ones aren't", ["SPLIT", "FIXED"].every((t) => q.kinds.includes(t)) && !["DIVS", "PLAIN", "BRK.B"].some((t) => q.kinds.includes(t)), q.kinds.join());
    q = await loadAt("2026-12-18", { old: base }); twins("a split and a dividend in between", q, await loadAt("2026-12-18"));
    q = await loadAt("2026-12-22", { old: await old("2026-12-18") }); twins("a dividend, over a weekend", q, await loadAt("2026-12-22"));
    check("a weekend day is never asked for", !q.kinds.some((k) => /-(19|20)$/.test(k)), q.kinds.join());
    check("the made-up market has prices with more than 4 decimals", q.bars.PLAIN.some((b) => Math.abs(b[1] * 1e4 - Math.round(b[1] * 1e4)) > 1e-3), "");
    q = await loadAt("2026-12-29", { old: await old("2026-12-24") }); f = await loadAt("2026-12-29"); twins("a holiday", q, f);
    check("the holiday was asked for, and has no row", q.kinds.includes("2026-12-25") && !q.bars.PLAIN.some((b) => b[0] === "2026-12-25"), q.kinds.join());
    q = await loadAt("2026-12-26", { old: await old("2026-12-24") }); twins("ending on a holiday", q, await loadAt("2026-12-26"));
    q = await loadAt("2026-12-28", { old: { to: "2026-12-25", bars: q.bars } }); twins("and again from there", q, await loadAt("2026-12-28"));
    eq("what it was given isn't changed", JSON.stringify(base), was);
    q = await loadAt("2026-12-23", { old: one, tickers: ALL.concat("NEW") }); twins("a ticker added since", q, await loadAt("2026-12-23", { tickers: ALL.concat("NEW") }), ALL.concat("NEW"));
    const drop = ["DIVS", "PLAIN", "FIXED", "BRK-B"]; q = await loadAt("2026-12-23", { old: one, tickers: drop });
    eq("a ticker no longer wanted is left out", [Object.keys(q.bars).sort(), q.kinds], [drop.slice().sort(), ["divs", "splits", "2026-12-21", "2026-12-22"]]);
    check("four calls take seconds, not minutes", q.took < 10, q.took + "s");
    check("the key stays out of these addresses too", q.urls.every((u) => !/KEY123/.test(u)), "");
  });

  await section("quick refresh: when it isn't used, or fails", async () => {
    const one = await old("2026-12-22"), f = await loadAt("2026-12-23");
    const plan = (o) => { const p = P.plan(Object.assign({ tickers: ALL, to: "2026-12-22", old: one }, o)); return [p.quick, p.calls]; };
    eq("eight tickers, one day: 4 calls", plan(), [true, 4]);
    eq("no earlier prices: a full load", plan({ old: null }), [false, 9]);
    eq("three tickers: a full load is no slower", plan({ tickers: ALL.slice(0, 3) }), [false, 4]);
    eq("four tickers: quick", plan({ tickers: ALL.slice(0, 4) }), [true, 4]);
    eq("too many days missing: a full load", plan({ to: "2027-01-08" }), [false, 9]);
    eq("a clock set back: a full load", plan({ to: "2026-12-18" }), [false, 9]);
    eq("prices it already has aren't counted", plan({ old: null, have: one.bars }), [false, 1]);
    let q = await loadAt("2026-12-23", { old: { to: "2026-10-01", bars: Object.fromEntries(ALL.map((t) => [t, one.bars[t].filter((b) => b[0] < "2026-10-02")])) } });
    eq("after a long gap it loads in full", q.kinds, f.kinds); twins("long gap", q, f);
    for (const [name, mk] of [["the day call is refused", { day: 403 }], ["only the newest day is refused", { day: 403, on: "2026-12-22" }], ["the splits call is refused", { splits: 403 }], ["the last saved day comes back empty", { late: "2026-12-21" }]]) {
      q = await loadAt("2026-12-23", { old: one }, mk); eq(name + ": still done", q.end, "done"); twins(name, q, f);
    }
    // The newest day wasn't published yet. It has to be asked for next time, not taken for a holiday.
    q = await loadAt("2026-12-23", { old: one }, { late: "2026-12-22" }); eq("an unpublished day: nothing for it yet", q.bars.PLAIN[q.bars.PLAIN.length - 1][0], "2026-12-21");
    q = await loadAt("2026-12-24", { old: { to: "2026-12-22", bars: q.bars } }); twins("it is filled in next time", q, await loadAt("2026-12-24"));
  });

  await section("quick refresh: Stop and carry on", async () => {
    const start = await old("2026-12-15"), saves = [];
    let q = await loadAt("2026-12-18", { old: start, stopped: () => saves.length >= 2, onDay: (d, b) => saves.push({ to: d, bars: JSON.parse(JSON.stringify(b)) }) });
    eq("it ends as stopped, with one new day kept", [q.end, saves.length, saves[1].to, q.days], ["stop", 2, "2026-12-15", 1]);
    check("a ticker that split is not among the kept ones", !saves[1].bars.SPLIT && !!saves[1].bars.PLAIN, Object.keys(saves[1].bars).join());
    q = await loadAt("2026-12-18", { old: saves[1], tickers: ["DIVS", "PLAIN", "BRK-B", "HALT", "SPLIT"] });
    twins("carrying on", q, await loadAt("2026-12-18", { tickers: ["DIVS", "PLAIN", "BRK-B", "HALT", "SPLIT"] }), ["DIVS", "PLAIN", "BRK-B", "HALT", "SPLIT"]);
    const w = await loadAt("2026-12-28", { old: await old("2026-12-24") }); eq("the last save is good up to the day asked for", w.saves[w.saves.length - 1].to, "2026-12-27");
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
