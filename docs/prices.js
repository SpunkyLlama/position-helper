/* PRICES: real end-of-day prices without Python. Loaded before app.js; nothing here touches the page.

   Two parts:
     1. The same figures scripts/fetch_data.py works out, to the last digit. If you change a constant or a formula in
        one, change the other: tests/prices.test.cjs runs both on the same rows and compares.
     2. The price provider. Everything specific to it is in one object under providers, so another can be added beside
        it. Each user brings their own key. Only tickers, dates and that key are sent. */
(function () {
  "use strict";
  var WINDOW = 252, MIN_OBS = 60, MIN_SHORT = 10, MIN_COMMON = 120, ADV_DAYS = 30, KEEP = WINDOW + 5;

  /* ============ the figures, as in fetch_data.py ============ */
  /* Python's round(): to the nearest, an exact half to the even digit. toFixed() rounds a half away from zero. */
  function round(x, d) {
    var a = Math.abs(x), r = +a.toFixed(d);
    if (/^50*$/.test(a.toFixed(d + 40).split(".")[1].slice(d))) { var k = Math.pow(10, d), n = Math.floor(a * k); r = (n % 2 ? n + 1 : n) / k; }
    return x < 0 ? -r : r;
  }
  function sum(a) { return a.reduce(function (s, x) { return s + x; }, 0); }
  function logReturns(rows) {
    var out = [];
    for (var i = 1; i < rows.length; i++) if (rows[i - 1][2] > 0 && rows[i][2] > 0) out.push([rows[i][0], Math.log(rows[i][2] / rows[i - 1][2])]);
    return out;
  }
  function riskStats(rows) {
    var w = rows.slice(-(WINDOW + 1));
    if (w.length < MIN_SHORT) return null;
    var rets = logReturns(w).map(function (r) { return r[1]; }), m = sum(rets) / rets.length;
    var vol = Math.sqrt(sum(rets.map(function (r) { return (r - m) * (r - m); })) / rets.length) * Math.sqrt(252);
    var last = w[w.length - 1][2], hi = Math.max.apply(null, w.map(function (r) { return r[2]; }));
    // A recent listing: volatility from the days there are, flagged. No 1-year return or drawdown.
    if (w.length < MIN_OBS) return { vol: round(vol, 4), ddHigh: round(last / hi - 1, 4), n: w.length, "short": true };
    var peak = w[0][2], maxdd = 0;
    w.forEach(function (r) { peak = Math.max(peak, r[2]); maxdd = Math.min(maxdd, r[2] / peak - 1); });
    return { ret1y: round(last / w[0][2] - 1, 4), vol: round(vol, 4), maxdd: round(maxdd, 4), ddHigh: round(last / hi - 1, 4), n: w.length };
  }
  function avgVolume(rows) {
    var v = rows.slice(-ADV_DAYS).map(function (r) { return r[3]; }).filter(Boolean);
    return v.length >= Math.floor(ADV_DAYS / 2) ? round(sum(v) / v.length, 0) : null;
  }
  function pearson(a, b) {
    var ma = sum(a) / a.length, mb = sum(b) / b.length, cov = 0, va = 0, vb = 0;
    for (var i = 0; i < a.length; i++) { cov += (a[i] - ma) * (b[i] - mb); va += (a[i] - ma) * (a[i] - ma); vb += (b[i] - mb) * (b[i] - mb); }
    return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : null;
  }
  function correlation(histories) {
    var names = Object.keys(histories).filter(function (t) { return histories[t].length >= MIN_SHORT; });
    var rets = names.map(function (t) { return logReturns(histories[t].slice(-(WINDOW + 1))); });
    var by = rets.map(function (l) { var o = {}; l.forEach(function (r) { o[r[0]] = r[1]; }); return o; });
    var m = names.map(function (_, i) { return names.map(function (_, j) { return i === j ? 1 : null; }); });
    for (var i = 0; i < names.length; i++) for (var j = i + 1; j < names.length; j++) {
      var a = [], b = [], need = Math.min(MIN_COMMON, rets[i].length, rets[j].length);   // a short history uses every day it has
      rets[i].forEach(function (r) { var y = by[j][r[0]]; if (y !== undefined) { a.push(r[1]); b.push(y); } });
      if (a.length < Math.max(need, MIN_SHORT - 1)) continue;
      var c = pearson(a, b); m[i][j] = m[j][i] = c == null ? null : round(c, 3);
    }
    return { tickers: names, matrix: m };
  }
  /* list: [{ ticker, sector, name }]. histories: { T: [[date, close, adjusted close, volume or null]] }, oldest first. */
  function buildBundle(list, histories, failed, now) {
    var tickers = {}, history = {}, asOf = "";
    list.forEach(function (r) {
      var rows = histories[r.ticker]; if (!rows || !rows.length) return;
      var last = rows[rows.length - 1], e = Object.assign({ sector: r.sector, name: r.name, close: last[1], date: last[0] }, riskStats(rows)), adv = avgVolume(rows);
      if (adv != null) e.adv = adv;
      tickers[r.ticker] = e; if (last[0] > asOf) asOf = last[0];
    });
    Object.keys(histories).forEach(function (t) { if (tickers[t]) history[t] = histories[t].slice(-KEEP); });
    return { demo: false, asOf: asOf, generated: new Date(now).toISOString().slice(0, 19) + "+00:00", window: WINDOW, failed: failed, tickers: tickers, corr: correlation(histories), history: history };
  }
  /* bars [[date, close, volume]] and dividends [{ ex, cash }] to rows with an adjusted close. The closes already allow
     for splits. Every price before an ex-date is scaled by 1 - cash / the close before that date. */
  function adjust(bars, divs) {
    var f = 1, out = [], left = divs.filter(function (d) { return d.cash > 0; }).sort(function (a, b) { return a.ex < b.ex ? 1 : a.ex > b.ex ? -1 : 0; });
    var last = bars.length ? bars[bars.length - 1][0] : "";
    left = left.filter(function (d) { return d.ex <= last; });          // announced, but not gone ex yet
    for (var i = bars.length - 1; i >= 0; i--) {
      while (left.length && left[0].ex > bars[i][0]) { var d = left.shift(); if (d.cash < bars[i][1]) f *= 1 - d.cash / bars[i][1]; }
      out.unshift([bars[i][0], round(bars[i][1], 4), round(bars[i][1] * f, 4), bars[i][2]]);
    }
    return out;
  }

  /* ============ the provider ============ */
  function day(ms) { return new Date(ms).toISOString().slice(0, 10); }
  function back(iso, days) { return day(Date.parse(iso + "T12:00:00Z") - days * 86400000); }
  /* Yesterday in New York. Massive's free plan has nothing for today, and today's price isn't final anyway. */
  function lastDay(now) {
    var p = {}; new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(now)).forEach(function (x) { p[x.type] = x.value; });
    return back(p.year + "-" + p.month + "-" + p.day, 1);
  }
  var massive = {
    id: "massive", name: "Massive", signup: "https://massive.com/",
    calls: 5, windowMs: 61000, retryMs: 61000,                         // the free plan: 5 calls a minute, and a second to spare
    api: "https://api.massive.com",
    symbol: function (t) { return t.replace(/-/g, "."); },              // BRK-B here is BRK.B there
    barsUrl: function (t, to) {                                         // 400 days hold the 257 trading days the app keeps
      return this.api + "/v2/aggs/ticker/" + encodeURIComponent(this.symbol(t)) + "/range/1/day/" + back(to, 400) + "/" + to + "?adjusted=true&sort=asc&limit=50000";
    },
    readBars: function (b) {                                            // t is midnight in New York, so its UTC date is the trading day
      return (Array.isArray(b.results) ? b.results : []).filter(function (r) { return r.c > 0 && r.t > 0; }).map(function (r) { return [day(r.t), r.c, r.v == null ? null : Math.floor(r.v)]; });
    },
    divsUrl: function (list, to) {
      return this.api + "/stocks/v1/dividends?ticker.any_of=" + list.map(this.symbol).map(encodeURIComponent).join(",") + "&ex_dividend_date.gte=" + back(to, 400) + "&ex_dividend_date.lte=" + to + "&limit=5000";
    },
    readDivs: function (b, list) {                                      // dollars only: another currency can't be set against a dollar price
      var out = {}, back = {}, sym = this.symbol; list.forEach(function (t) { back[sym(t)] = t; });
      (Array.isArray(b.results) ? b.results : []).forEach(function (r) {
        var t = back[r.ticker], cash = r.split_adjusted_cash_amount != null ? r.split_adjusted_cash_amount : r.cash_amount;
        if (t && cash > 0 && r.ex_dividend_date && (!r.currency || r.currency.toUpperCase() === "USD")) (out[t] = out[t] || []).push({ ex: r.ex_dividend_date, cash: cash });
      });
      return out;
    },
    /* For a quick refresh. The splits after one date, up to and including another: { T: true }. */
    splitsUrl: function (list, after, upto) {
      return this.api + "/stocks/v1/splits?ticker.any_of=" + list.map(this.symbol).map(encodeURIComponent).join(",") + "&execution_date.gt=" + after + "&execution_date.lte=" + upto + "&limit=5000";
    },
    readSplits: function (b, list) {
      var got = {}, out = {}, sym = this.symbol; (Array.isArray(b.results) ? b.results : []).forEach(function (r) { got[r.ticker] = true; });
      list.forEach(function (t) { if (got[sym(t)]) out[t] = true; });
      return out;
    },
    /* One whole trading day, every ticker. A holiday has no results. Tickers traded over the counter are missing. */
    dayUrl: function (d) { return this.api + "/v2/aggs/grouped/locale/us/market/stocks/" + d + "?adjusted=true"; },
    readDay: function (b, d, list) {                                    // the date is the one asked for: t is the close here, not midnight
      var got = {}, out = {}, sym = this.symbol; (Array.isArray(b.results) ? b.results : []).forEach(function (r) { if (r.c > 0) got[r.T] = r; });
      list.forEach(function (t) { var r = got[sym(t)]; if (r) out[t] = [d, r.c, r.v == null ? null : Math.floor(r.v)]; });
      return out;
    }
  };
  var TICKER = /^[A-Z][A-Z0-9]{0,6}([.-][A-Z0-9]{1,3})?$/, recent = [];
  /* Seconds that n calls take, for the estimate on screen. */
  function seconds(p, n) { return Math.max(0, Math.ceil(n / p.calls) - 1) * p.windowMs / 1000 + n * 0.5; }

  function lastBar(bars) { return bars[bars.length - 1]; }
  /* How to get from o.old to o.to: o is load()'s. Quick means one call per weekday since the last saved day, that day
     included, plus one for splits, and is used only when that is fewer calls than asking for each ticker again. */
  function plan(o) {
    var have = o.have || {}, was = o.old && o.old.bars || {}, todo = o.tickers.filter(function (t) { return TICKER.test(t) && !have[t]; });
    var keep = todo.filter(function (t) { return was[t] && was[t].length; }), from = "", days = [];
    keep.forEach(function (t) { var d = lastBar(was[t])[0]; if (d > from) from = d; });
    if (keep.length) for (var d = from; d <= o.to && days.length < keep.length; d = back(d, -1)) if (new Date(d + "T12:00:00Z").getUTCDay() % 6) days.push(d);
    var quick = days.length > 0 && days.length + 1 < keep.length;
    return { quick: quick, from: from, days: quick ? days : [], keep: quick ? keep : [], calls: 1 + (quick ? 1 + days.length + todo.length - keep.length : todo.length) };
  }

  /* Fetches dividends once, then the missing days if plan() says so, then one ticker at a time for the rest.
     o: { provider, key, tickers, to, have, old, and optionally onBars(t, bars), onDay(through, bars), onProgress(done, of),
     stopped(), fetch, now, wait }. have holds finished bars from an earlier try, by ticker; old is { to, bars }, unrounded
     bars from an earlier day. onDay gets every kept ticker's bars, complete up to a date. Returns { end: "done" | "stop" |
     "network" | "key" | "limit", bars, divs, noDivs, days: new days kept, failed: [{ t, why }] }. */
  async function load(o) {
    var p = o.provider, now = o.now || Date.now, stopped = o.stopped || function () { return false; };
    var wait = o.wait || function (ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }, get = o.fetch || function (u, i) { return window.fetch(u, i); };
    var out = { end: "done", bars: {}, divs: {}, noDivs: false, days: 0, failed: [] }, log = o.now ? [] : recent;
    var pause = async function (until) { while (now() < until) { if (stopped()) throw { end: "stop" }; await wait(Math.min(250, until - now())); } };
    var call = async function (url) {
      for (var tries = 1, odd = 0; ; ) {
        if (stopped()) throw { end: "stop" };
        if (log.length >= p.calls) await pause(log[log.length - p.calls] + p.windowMs);
        log.push(now()); if (log.length > 50) log.splice(0, 25);
        var r, body = null;
        try {
          r = await get(url, { headers: { Authorization: "Bearer " + o.key }, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", signal: AbortSignal.timeout(30000) });
          if (r.ok) body = await r.json();
        } catch (e) { throw { end: "network" }; }
        if (r.ok) return { status: 200, body: body || {} };
        if (r.status === 401) throw { end: "key" };
        if (r.status === 429) { if (++tries > 3) throw { end: "limit" }; await pause(now() + p.retryMs); continue; }
        if (r.status >= 500 && !odd++) { await pause(now() + Math.min(2000, p.retryMs)); continue; }
        return { status: r.status, body: {} };
      }
    };
    var ok = o.tickers.filter(function (t) { return TICKER.test(t); }), n = 0, of = ok.length, step = function () { if (o.onProgress) o.onProgress(n, of); };
    o.tickers.forEach(function (t) { if (!TICKER.test(t)) out.failed.push({ t: t, why: "not a ticker symbol" }); });
    var have = o.have || {}, todo = ok.filter(function (t) { if (!have[t]) return true; out.bars[t] = have[t]; n++; return false; });
    /* The quick part. Returns the bars it could bring up to date; the caller fetches every other ticker in full. */
    var quick = async function (pl) {
      var cur = {}, r = await call(p.splitsUrl(pl.keep, pl.from, back(o.to, -1))), split;    // a split counts from its own date, which can be today
      if (r.status !== 200) return {};
      split = p.readSplits(r.body, pl.keep);
      for (var i = 0; i < pl.days.length; i++) {
        var d = pl.days[i], got; r = await call(p.dayUrl(d));
        if (r.status !== 200) return {};
        got = p.readDay(r.body, d, pl.keep);
        pl.keep.forEach(function (t) {
          if (i) { if (cur[t] && got[t]) cur[t].push(got[t]); return; }
          // The last saved day again. A different close means the saved prices are out of date, by a split or a correction.
          var b = o.old.bars[t], z = lastBar(b);
          if (got[t] && !split[t] && z[0] === d && z[1] === got[t][1]) cur[t] = b.slice(0, -1).concat([got[t]]);
        });
        if (!Object.keys(cur).length) return {};
        n++; of = ready + pl.days.length + todo.length - Object.keys(cur).length; step();
        var end = i === pl.days.length - 1, copy = {}; Object.keys(cur).forEach(function (t) { copy[t] = cur[t].filter(function (b) { return b[0] >= back(o.to, 400); }); });
        if (o.onDay) o.onDay(end ? o.to : d, copy);
        out.days = i;
        if (end) return copy;
      }
    };
    var ready = n, pl = plan(o);
    try {
      if (pl.quick) of = n + pl.days.length + todo.length - pl.keep.length;
      step();
      if (ok.length) { var d = await call(p.divsUrl(ok, o.to)); if (d.status === 200) out.divs = p.readDivs(d.body, ok); else out.noDivs = true; }
      if (pl.quick) {
        var fresh = await quick(pl); Object.assign(out.bars, fresh); todo = todo.filter(function (t) { return !fresh[t]; });
        if (!Object.keys(fresh).length) { n = ready; of = ok.length; step(); }                // it didn't work out: load in full
      }
      for (var i = 0; i < todo.length; i++) {
        var t = todo[i], r = await call(p.barsUrl(t, o.to)), bars = r.status === 200 ? p.readBars(r.body) : [];
        if (bars.length) { out.bars[t] = bars; if (o.onBars) o.onBars(t, bars); }
        else out.failed.push({ t: t, why: r.status === 200 || r.status === 404 ? p.name + " has no prices for it" : r.status === 403 ? "your " + p.name + " plan doesn't cover it" : p.name + " had an error (" + r.status + ")" });
        n++; step();
      }
    } catch (e) { if (!e || !e.end) throw e; out.end = e.end; }
    return out;
  }

  window.PRICES = { buildBundle: buildBundle, adjust: adjust, load: load, plan: plan, seconds: seconds, lastDay: lastDay, providers: { massive: massive }, use: "massive" };
})();
