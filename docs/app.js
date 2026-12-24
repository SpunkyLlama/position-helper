(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var KEY = "position-helper-v2";
  var JKEY = "position-helper-journal-v1";

  /* ============ state ============ */
  var DEFAULT_LIMITS = { maxStock: 10, maxSector: 30, maxCorr: 0.8, volBudget: 20, ddBudget: 35, addPct: 5 };
  var ROLES = ["core", "growth", "income", "diversifier", "speculative"];
  function defaultStrategy() { return { horizon: null, sectorTargets: {}, etfSplits: {} }; }
  /* A role in any case and with spaces ("Speculative ") as one of the five, or null. */
  function roleOf(v) { var r = String(v == null ? "" : v).trim().toLowerCase(); return ROLES.indexOf(r) >= 0 ? r : null; }
  /* Definitions for the "?" icons and the Terms list. Each has a definition (d), a worked example (ex) that matches
     the app's own math (tests/tips.test.cjs checks the numbers against evaluate()), and a planning note (use). */
  var GLOSSARY = {
    weight: { t: "Weight", d: "A holding's value as a share of the portfolio (holdings plus cash). With a margin loan it is a share of your equity instead, so the weights add up to more than 100%.", ex: "$20,000 of AAPL in a $100,000 portfolio is 20.0%. With a $50,000 loan, equity is $50,000 and the same AAPL is 40.0%.", use: "Weights are what every limit and target is checked against." },
    role: { t: "Role", d: "What a holding is for: core (the long-term base), growth, income, diversifier (behaves differently from the rest) or speculative (small and high-risk).", ex: "TSLA as speculative with a 0–3% target keeps a high-risk bet small on purpose.", use: "Give each holding a job, then size it for that job. Roles are saved now and will be used by later steps." },
    target: { t: "Target range", d: "The weight you plan for a holding or sector, as a low–high range in percent. A target is your plan, not a hard rule: being outside it shows under \"Against your targets\" and as a dashed box on the Balance bars.", ex: "NVDA at 40.0% with a 5–15% target is over it; Health Care at 0.0% with a 5% minimum is under it.", use: "Targets say where new money should go: to what is under target, not to what is over." },
    horizon: { t: "Horizon", d: "How long you plan to hold: day trading, short term or long term.", ex: "A long horizon suits core holdings you would keep through a 30% fall; a short one suits money you need within a few years.", use: "It sets where the tests open: day trading at 1 month, short term at 6, long term at 36, not chosen at 12. The prices are end of day, so it can't help with a trade opened and closed the same day. You can change the months each time." },
    maxStock: { t: "Max per stock", d: "Your hard limit on any one holding, as a share of the portfolio (of your equity when you have a margin loan). GOOG and GOOGL count as one stock. A broad index fund skips it once its holdings file is loaded, because the stocks inside it are checked instead.", ex: "With a 10% limit, NVDA at $40,000 of $100,000 is 40.0% and is flagged. Trimming it to $10,000 clears the flag.", use: "It caps what one company's bad news can cost you: with a 10% limit, losing a whole position costs at most 10%." },
    maxSector: { t: "Max per sector", d: "Your hard limit on all holdings in one sector combined.", ex: "Technology at $60,000 of $100,000 is 60.0%, over a 30% limit.", use: "Stocks in one sector often fall together, so this caps a sector-wide slump." },
    corr: { t: "Move together (correlation)", d: "How closely two stocks' daily returns moved together over the last year: from −1 (opposite) through 0 (unrelated) to 1 (in lockstep). Pairs above your \"two stocks count as one bet\" setting are flagged.", ex: "AAPL and MSFT at 0.90 mostly rise and fall on the same days, so holding both is closer to one bet than two.", use: "Lower is more diversification. Weigh a new stock partly by its correlation with what you already hold." },
    vol: { t: "Typical swing (volatility)", d: "How much a price, or the whole portfolio, typically swings in a year (the annualised standard deviation of returns). The portfolio figure combines each stock's volatility with the correlations between them.", ex: "20% volatility on $100,000 means a typical year ends within about ±$20,000 of where it started, and about one year in three ends outside that.", use: "Set the budget to the swing you could sit through without selling." },
    drawdown: { t: "Fall from a peak (drawdown)", d: "The fall from a peak to the lowest point after it. Your review point is the largest fall in one stock you accept before reviewing it.", ex: "MSFT fell 37% peak to trough in the last year: past a 35% review point, so it is flagged.", use: "Decide ahead of time which fall makes you re-check the thesis, so the decision is not made in a panic." },
    etfSplit: { t: "ETF sector split", d: "How a fund's money is spread across sectors, typed from the fund's fact sheet. The app spreads the fund's weight over those sectors; any part you leave out stays in the fund's own sector.", ex: "SPY at 20% of the portfolio with 30% in Technology adds 6% to Technology; the other 14% stays in Broad Index.", use: "Type the biggest sectors from the fund's fact sheet, so your sector limits and targets see the tech inside an index fund. Fact sheets change, so check them now and then." },
    through: { t: "Stocks inside your funds (look-through)", d: "A fund's holdings count as yours: a stock's combined weight is what you hold directly plus each fund's weight times the share of that fund in the stock. Your per-stock limit is checked on the combined weight. Load out/etf-holdings.json to see it.", ex: "NVDA at 8%, SPY at 50% with 8% of it in NVDA, and QTUM at 20% with 5% in NVDA: 8% + 4% + 1% = 13.0%, over a 10% limit.", use: "Buying a second fund can be mostly more of what you already own. Fund holdings are a few months old, and only watchlist stocks are counted, so treat the figure as a minimum. Sectors still use the split you typed." },
    lens: { t: "Investor lens", d: "A set of rules that simplifies a known investor's style, checked against your portfolio. Each rule is a pass, a miss, or unknown when data is missing.", ex: "The Buffett-style lens asks for 5 to 15 holdings. With 7 holdings that rule passes; with a margin loan the no-loan rule is a miss.", use: "Use it to see how your portfolio differs from a style and whether a trade moves you toward or away from it. A miss is a difference, not a mistake." },
    effN: { t: "Acts like N equal holdings (effective number of positions)", d: "How many equal-sized holdings your portfolio behaves like: 1 ÷ the sum of each holding's squared weight. Cash is left out.", ex: "NVDA at 40% and six holdings at 10%: 1 ÷ (0.4² + 6 × 0.1²) = 4.55 of 7. Seven equal holdings would give 7.00.", use: "Well below your number of holdings means one or two positions dominate. Adding small new names barely helps until the big one is trimmed." },
    cluster: { t: "Groups that move together", d: "Holdings linked by a correlation over your \"two stocks count as one bet\" setting, chained: if A moves with B and B with C, all three are one group even when A and C are not linked. A group over your per-stock limit is flagged as one bet.", ex: "AAPL–MSFT at 0.90 and MSFT–NVDA at 0.85 make NVDA + AAPL + MSFT one group at 60.0%, over a 10% limit.", use: "Size a group as one position: buying more of any member adds to the same bet." },
    loan: { t: "Margin loan", d: "Money borrowed from your broker against your holdings (the debit balance). Leave it blank if you do not borrow.", ex: "Buying $100,000 of stock with $50,000 of your own money means a $50,000 loan.", use: "With a loan, the Balance check adds a Margin section and every weight becomes a share of your equity." },
    maint: { t: "Maintenance requirement", d: "The share of your taxable holdings' value that your equity must stay above, or the broker makes a margin call. FINRA's minimum is 25%; many brokers ask 30% or more, and more for volatile stocks.", ex: "At 30%, $100,000 of holdings needs at least $30,000 of equity in the account.", use: "Use your broker's rate. If it differs by stock, enter the highest to be safe." },
    interest: { t: "Margin interest", d: "The yearly interest on the loan, at the rate you type.", ex: "$50,000 at 8% is $4,000 a year, so the borrowed part has to earn 8% just to break even.", use: "Compare it with the return you expect from what the loan bought." },
    equity: { t: "Equity", d: "What is yours: holdings + cash − margin loan. With a loan, every weight in the app is a share of equity.", ex: "$100,000 of holdings, no cash and a $50,000 loan: equity is $50,000.", use: "Limits on equity show how much of your own money each position puts at risk." },
    leverage: { t: "Leverage", d: "Holdings ÷ equity. 1.00× means no borrowing.", ex: "$100,000 of holdings on $50,000 of equity is 2.00×: a 10% fall in the holdings cuts equity by 20%.", use: "Every gain and loss on your own money is multiplied by this." },
    cushion: { t: "Cushion before a call", d: "Account equity minus the maintenance requirement: how much equity can shrink before a margin call.", ex: "$50,000 − 30% × $100,000 = $20,000. The holdings can fall $28,571 before a call ($20,000 ÷ 0.7), because the requirement shrinks as prices fall.", use: "A small cushion means an ordinary bad month could force a sale." },
    dropToCall: { t: "Market drop to a margin call", d: "The fall in all your taxable holdings at once that would bring a call: 1 − (loan − cash) ÷ ((1 − maintenance) × holdings). Cash offsets the loan.", ex: "Loan $50,000, maintenance 30%, holdings $100,000: 1 − 50,000 ÷ (0.7 × 100,000) = 28.6%. With $10,000 of cash it is 42.9%.", use: "The app warns when this is smaller than your drawdown budget. Treat it as a best case: brokers can raise requirements without notice." },
    indexDrop: { t: "Index (SPY) drop to a call", d: "The S&P 500 fall that would bring a call: the market drop to a call ÷ your taxable holdings' beta (how much they tend to move per 1% move in the index).", ex: "A 28.6% drop to a call with a beta of 1.20 means an index fall of about 23.8%.", use: "Read a headline like \"S&P down 20%\" straight against your account." },
    sectorDrop: { t: "One sector alone, drop to a call", d: "The fall in one sector, with everything else flat, that would bring a call. \"none\" means even losing the whole sector would not.", ex: "Tech $40,000 of $100,000, loan $50,000, maintenance 30%: tech alone would have to fall 71.4%.", use: "Shows which concentration your loan is most exposed to." },
    regT: { t: "Borrow on margin (Reg T)", d: "Adds the purchase cost to your margin loan. The Federal Reserve's Regulation T needs 50% initial margin; the app checks that your equity stays at least 50% of your taxable holdings after the buy.", ex: "Equity $50,000 on $100,000 of holdings: borrowing $10,000 more leaves equity at 45.5% of $110,000, so the broker would likely refuse it.", use: "If a buy only works on margin, test it here before placing it." },
    beta: { t: "Moves with the market (beta)", d: "How much a stock tends to move when the S&P 500 (SPY) moves: its correlation with SPY × (its volatility ÷ SPY's). The whole-market move reaches each stock as beta × the move.", ex: "A stock with a beta of 1.5 is modelled to fall 15% when the market falls 10%.", use: "Shows which holdings make a market fall hurt more. It understates crashes, when correlations rise." },
    stress: { t: "Move together in a crash (stress correlation)", d: "Pulls every pair of correlations toward 1, as happens in a crash, and re-estimates the portfolio's volatility.", ex: "At 50%, a pair at 0.40 is treated as 0.70 (0.40 + 0.5 × 0.60).", use: "Tests whether your diversification holds up when you need it most." },
    band: { t: "Range width (σ)", d: "How wide the shaded range on an outlook chart is, in standard deviations of the modelled return.", ex: "±1.0σ covers about 68% of outcomes and ±2.0σ about 95%.", use: "Plan against the low edge, not the middle line." },
    assumedReturn: { t: "Assumed return", d: "A yearly return you choose for the middle line. The app does not estimate it from past prices: with two years of data the error is about ±21% a year on a 30%-volatility stock.", ex: "At 0% the middle line stays at today's value; at +8% it ends 8% higher after a year.", use: "Try a cautious number and an optimistic one, not the one you hope for." },
    scenarios: { t: "Best, OK, Worst and Stress", d: "Four prices at your horizon for a stock you change in Test changes. Best and Worst are 1.28 standard deviations either side of the middle, so 1 outcome in 10 ends above Best and 1 in 10 below Worst. OK is the middle, at your assumed return. Stress is today's price less the stock's largest fall in the past year. Each row shows the position against its cost as held, after the change, and what the change adds.", ex: "ANT at $125 with 60% volatility, over 1 year: Best $269.68, OK $125.00, Worst $57.94, and Stress $87.50 after its 30% fall.", use: "Look at the Worst and Stress rows first: they show what the change costs you if you are wrong. Not a forecast." },
    touch: { t: "Chance price touches it", d: "The chance the price reaches a level at some point within the horizon, from the outlook sliders. It is an upper estimate: it assumes continuous trading and says nothing about whether an order of that size fills.", ex: "A level the price touches along the way is about twice as likely as the price ending beyond it.", use: "Use it to judge whether a buy-the-dip level is realistic in your time frame." }
  };
  function tipHtml(k) {
    var g = GLOSSARY[k];
    return g ? "<strong>" + esc(g.t) + "</strong><p>" + esc(g.d) + "</p><p><b>Example.</b> " + esc(g.ex) + "</p><p><b>For planning.</b> " + esc(g.use) + "</p>" : "";
  }
  /* "?" icons: any element with data-tip gets a button. Inside a <label> a button would be labelled by it, so a label
     is wrapped in a .lbl row with the button beside it. The glyph is CSS, so panels' text is unchanged. A watcher adds
     icons to panels that are redrawn. One shared popover shows on hover or focus, stays while the pointer is on it,
     pins on click or tap, and closes with Escape or a click elsewhere. */
  function addTips(root) {
    Array.prototype.forEach.call((root || document).querySelectorAll("[data-tip]:not([data-tipped])"), function (el) {
      var k = el.getAttribute("data-tip"); el.setAttribute("data-tipped", "");
      if (!GLOSSARY[k]) return;
      var b = document.createElement("button");
      b.type = "button"; b.className = "tip"; b.setAttribute("data-k", k); b.setAttribute("aria-label", "What is " + GLOSSARY[k].t.replace(/ \(.*\)$/, "") + "?"); b.setAttribute("aria-expanded", "false");
      if (el.tagName === "LABEL") { var w = document.createElement("span"); w.className = "lbl" + (el.classList.contains("check") ? " for-check" : ""); el.parentNode.insertBefore(w, el); w.appendChild(el); w.appendChild(b); }
      else el.appendChild(b);
    });
  }
  var tip = { pop: null, btn: null, pinned: false };
  function placeTip() {
    if (!tip.btn) return;
    var r = tip.btn.getBoundingClientRect(), p = tip.pop, w = p.offsetWidth, h = p.offsetHeight, top = r.bottom + 8;
    if (top + h > window.innerHeight - 8 && r.top - h - 8 > 8) top = r.top - h - 8;
    p.style.left = Math.max(8, Math.min(r.left - 12, window.innerWidth - w - 8)) + "px"; p.style.top = Math.max(8, top) + "px";
  }
  function showTip(b, pin) {
    if (!tip.pop) { tip.pop = document.createElement("div"); tip.pop.id = "tip-pop"; tip.pop.setAttribute("role", "tooltip"); tip.pop.hidden = true; document.body.appendChild(tip.pop); }
    if (tip.btn && tip.btn !== b) hideTip(true);
    tip.btn = b; tip.pinned = !!pin;
    tip.pop.innerHTML = tipHtml(b.getAttribute("data-k")); tip.pop.hidden = false;
    b.setAttribute("aria-describedby", "tip-pop"); b.setAttribute("aria-expanded", pin ? "true" : "false");
    placeTip();
  }
  function hideTip(force) {
    if (!tip.btn || (tip.pinned && !force)) return;
    tip.pop.hidden = true; tip.btn.removeAttribute("aria-describedby"); tip.btn.setAttribute("aria-expanded", "false"); tip.btn = null; tip.pinned = false;
  }
  function bindTips() {
    addTips(document);
    new MutationObserver(function () { addTips(document); }).observe(document.body, { childList: true, subtree: true });
    document.addEventListener("mouseover", function (e) { var b = e.target.closest && e.target.closest(".tip"); if (b && !tip.pinned) showTip(b, false); });
    document.addEventListener("mouseout", function (e) {
      if (!tip.btn || tip.pinned) return;
      var to = e.relatedTarget;
      if (to && (tip.btn.contains(to) || tip.pop.contains(to))) return;
      if (tip.btn.contains(e.target) || tip.pop.contains(e.target)) hideTip();
    });
    document.addEventListener("focusin", function (e) { var b = e.target.closest && e.target.closest(".tip"); if (b && !tip.pinned) showTip(b, false); });
    document.addEventListener("focusout", function (e) { if (tip.btn && e.target === tip.btn && !tip.pinned) hideTip(); });
    document.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest(".tip");
      if (b) { e.preventDefault(); if (tip.btn === b && tip.pinned) hideTip(true); else showTip(b, true); return; }
      if (tip.btn && !tip.pop.contains(e.target)) hideTip(true);
    });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && tip.btn) hideTip(true); });
    window.addEventListener("scroll", placeTip, true); window.addEventListener("resize", placeTip);
    var gl = $("gloss-list");
    if (gl) gl.innerHTML = Object.keys(GLOSSARY).map(function (k) { var g = GLOSSARY[k]; return '<div class="gloss-item" id="gloss-' + k + '"><dt>' + esc(g.t) + "</dt><dd>" + esc(g.d) + "<br><b>Example.</b> " + esc(g.ex) + "<br><b>For planning.</b> " + esc(g.use) + "</dd></div>"; }).join("");
  }

  /* Margin: loan and rate as typed ("" = none); maintenance in percent, 30 unless the user sets their own. */
  function defaultMargin() { return { loan: "", maint: 30, rate: "" }; }
  var state = { holdings: [], cash: 0, limits: Object.assign({}, DEFAULT_LIMITS), pick: "", hidden: [], strategy: defaultStrategy(), margin: defaultMargin() };
  var DATA = null, CORR = null, CIDX = {}, HIST = {}, FIL = null, ETF = null;
  var memStore = {};

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return memStore[k] || null; } }
  function lsSet(k, v) { memStore[k] = v; try { localStorage.setItem(k, v); } catch (e) { /* storage unavailable */ } }
  function lsDel(k) { delete memStore[k]; try { localStorage.removeItem(k); } catch (e) { /* storage unavailable */ } }
  function setupOf(v) { return v === "open" || v === "skipped" ? v : undefined; }
  function loadState() {
    // Nothing saved yet: a new user. "open" shows the setup card; saved data without setup counts as confirmed.
    state.setup = "open";
    try {
      var s = JSON.parse(lsGet(KEY) || "null");
      if (s && Array.isArray(s.holdings)) { state.setup = setupOf(s.setup); state.holdings = s.holdings; state.cash = +s.cash || 0; state.limits = Object.assign({}, DEFAULT_LIMITS, s.limits || {}); state.pick = s.pick || ""; state.hidden = Array.isArray(s.hidden) ? s.hidden : []; state.strategy = readStrategy(s.strategy); state.margin = readMargin(s.margin); state.prices = pricesOf(s.prices); state.name = nameOf(s.name); state.email = emailOf(s.email); }
    } catch (e) { /* ignore corrupt state */ }
  }
  /* The name in the title, or undefined when there is none, so nothing is saved for it. */
  function nameOf(x) { return typeof x === "string" && x.trim() ? x.replace(/\s+/g, " ").trim().slice(0, 40).trim() : undefined; }
  /* One email address, or undefined. Anything that could add a second address or a header is refused. */
  function emailOf(x) { x = typeof x === "string" ? x.trim() : ""; return x.length <= 254 && /^[^\s@,;:<>()[\]"\\?&]+@[^\s@,;:<>()[\]"\\?&.]+(\.[^\s@,;:<>()[\]"\\?&.]+)+$/.test(x) ? x : undefined; }
  function horizonOf(x) { return x === "day" || x === "short" || x === "long" ? x : null; }
  /* What was typed in the Get real prices panel: { sectors: { T: name }, funds: { T: true }, extra: [T] }, or undefined
     when nothing was. bad() is told about each value that can't be used. The provider key is never part of this. */
  function pricesOf(x, bad) {
    var isObj = function (v) { return !!v && typeof v === "object" && !Array.isArray(v); }, out = { sectors: {}, funds: {}, extra: [] }, no = bad || function () {};
    if (x == null) return undefined;
    if (!isObj(x)) { no(); return undefined; }
    [["sectors", function (v) { return typeof v === "string" && v; }], ["funds", function (v) { return v === true; }]].forEach(function (k) {
      if (isObj(x[k[0]])) Object.keys(x[k[0]]).forEach(function (t) { if (t !== "__proto__" && k[1](x[k[0]][t])) out[k[0]][t] = x[k[0]][t]; else no(); });
    });
    if (Array.isArray(x.extra)) x.extra.forEach(function (t) { if (typeof t === "string" && t) out.extra.push(t); else no(); });
    return out;
  }
  function readStrategy(x) {
    var out = defaultStrategy();
    if (!x || typeof x !== "object") return out;
    out.horizon = horizonOf(x.horizon);
    if (x.sectorTargets && typeof x.sectorTargets === "object" && !Array.isArray(x.sectorTargets)) out.sectorTargets = x.sectorTargets;
    if (x.etfSplits && typeof x.etfSplits === "object" && !Array.isArray(x.etfSplits))
      Object.keys(x.etfSplits).forEach(function (t) { var v = x.etfSplits[t]; if (v && typeof v === "object" && !Array.isArray(v)) out.etfSplits[t] = v; });
    return out;
  }
  /* Positions of a ticker's rows in a holdings list. Rows with no shares count only when there is nothing else. */
  function rowsOf(holdings, t) {
    var all = [];
    (holdings || []).forEach(function (h, i) { if (t && (h.t || "").toUpperCase() === t) all.push(i); });
    var live = all.filter(function (i) { return +holdings[i].sh > 0; });
    return live.length ? live : all.slice(0, 1);
  }
  /* What to call one of a stock's rows: "taxable account", "IRA", or "taxable lot from 2026-06-01" when two rows are
     in the same kind of account. */
  function rowPlace(holdings, i, ix) {
    var ira = function (k) { return holdings[k].acct === "ira"; }, kind = ira(i) ? "IRA" : "taxable";
    var twin = ix.some(function (k) { return k !== i && ira(k) === ira(i); });
    return twin ? kind + " lot" + (holdings[i].acq ? " from " + holdings[i].acq : " with no date") : ira(i) ? "IRA" : "taxable account";
  }
  /* Step 4a: apply a list of changes to a copy of the portfolio. Pure: the inputs are never changed. Prices follow
     evaluate(): a typed price, then the bundle's last close, then cost. See tests/changes.test.cjs for the contract. */
  function applyChanges(holdings, cash, margin, changes) {
    var H = (holdings || []).map(function (h) { return Object.assign({}, h); }), C = Math.max(0, +cash || 0);
    var M = Object.assign({ loan: "", maint: 30, rate: "" }, margin || {}), loan = Math.max(0, parseFloat(M.loan) || 0), notes = [], trades = [];
    // S[i] is the working copy of holdings[i], and stays put when a sold-out row leaves H. iraC is IRA sale money in C.
    var S = H.slice(), iraC = 0, src = holdings || [];
    var find = function (t) { for (var i = 0; i < H.length; i++) if ((H[i].t || "").toUpperCase() === t) return H[i]; return null; };
    // The row a change acts on: { h, i, ix }. h is null when it isn't held (or is sold out); ask when a pick is needed.
    var pick = function (t, row) {
      var ix = rowsOf(src, t);
      if (ix.length > 1) return ix.indexOf(row) < 0 ? { ask: true, ix: ix } : { h: H.indexOf(S[row]) >= 0 ? S[row] : null, i: row, ix: ix };
      var h = ix.length && H.indexOf(S[ix[0]]) >= 0 ? S[ix[0]] : find(t);
      return { h: h, i: S.indexOf(h), ix: ix };
    };
    var askNote = function (t, ix) {
      var kinds = {}; ix.forEach(function (i) { kinds[src[i].acct === "ira" ? "ira" : "taxable"] = 1; });
      note("warn", t + " is in " + ix.length + (Object.keys(kinds).length === ix.length ? " accounts" : " rows") + ". Pick which one to use.");
    };
    var mkt = function (h, t) { var d = DATA && DATA.tickers[t]; return h ? (+h.ovr > 0 ? +h.ovr : d ? d.close : +h.cost || 0) : d ? d.close : 0; };
    var drop = function () { H = H.filter(function (h) { return +h.sh > 1e-9; }); };
    var note = function (lvl, msg) { notes.push({ lvl: lvl, msg: msg }); };
    // Money can't leave an IRA to repay a margin loan, so IRA proceeds stay in cash.
    var receive = function (amt, ira) { var r = ira ? 0 : Math.min(loan, amt); loan -= r; C += amt - r; if (ira) iraC += amt; };
    (changes || []).forEach(function (c) {
      var t = (c.t || "").trim().toUpperCase(), pk = pick(t, c.row), h = pk.h || null, P = +c.px > 0 ? +c.px : mkt(h || (pk.ix.length > 1 ? src[pk.i] : null), t);
      if (!t) return;
      if (pk.ask) { askNote(t, pk.ix); return; }
      if (!(P > 0)) { note("bad", t + ": no price in your data, so this change was skipped. Type a price for it."); return; }
      var n = +c.shares > 0 ? +c.shares : +c.dollars > 0 ? +c.dollars / P : 0;
      if (!(n > 0)) { note("warn", t + ": no shares or dollars, so this change was skipped."); return; }
      if (c.side === "sell") {
        var split = pk.ix.length > 1;
        if (!h) { note("warn", split ? "No " + t + " is left in your " + rowPlace(src, pk.i, pk.ix) + ", so the sale was skipped." : "You don't hold " + t + ", so the sale was skipped."); return; }
        if (n > +h.sh + 1e-9) {
          var rest = split ? pk.ix.filter(function (i) { return i !== pk.i && H.indexOf(S[i]) >= 0; }) : [];
          note("warn", t + ": a sale of " + +n.toFixed(4) + " shares was cut to the " + +(+h.sh).toFixed(4) + (split ? " in your " + rowPlace(src, pk.i, pk.ix) + "." : " you hold.") +
            (rest.length ? " You hold " + +rest.reduce(function (a, i) { return a + +S[i].sh; }, 0).toFixed(4) + " more in " + (rest.length === 1 ? "your " + rowPlace(src, rest[0], pk.ix) : rest.length + " other rows") + "." : ""));
          n = +h.sh;
        }
        h.sh = String(+h.sh - n); receive(n * P, h.acct === "ira"); trades.push({ t: t, side: "sell", n: n, px: P, row: pk.i }); drop(); return;
      }
      var cost = n * P, f = c.funding || "new", from = (c.from || "").trim().toUpperCase(), sk = f === "swap" ? pick(from, c.fromRow) : null;
      if (sk && sk.ask) { askNote(from, sk.ix); return; }
      if (f === "cash") {
        if (cost > C + 1e-9) { note("warn", t + ": cash covers " + usd(C) + " of the " + usd(cost) + "; the other " + usd(cost - C) + " is treated as new money."); C = 0; }
        else C -= cost;
      } else if (f === "margin") loan += cost;
      else if (f === "prorata") {
        var other = function (x) { return x !== h && !sameStock((x.t || "").toUpperCase(), t); };   // never another row, or class, of what is being bought
        var pool = C; H.forEach(function (x) { if (other(x)) pool += +x.sh * mkt(x, (x.t || "").toUpperCase()); });
        var k = pool > 0 ? Math.min(1, cost / pool) : 0;
        if (cost > pool + 1e-9) note("warn", t + ": the rest of the portfolio is worth " + usd(pool) + ", less than the " + usd(cost) + "; the other " + usd(cost - pool) + " is treated as new money.");
        H.forEach(function (x) { if (other(x)) x.sh = String(+x.sh * (1 - k)); }); C *= 1 - k; iraC *= 1 - k; drop();
      } else if (f === "swap") {
        var s = sk.h;
        if (!s || s === h) note("warn", t + ": " + (from ? "you don't hold " + from : "no holding named to sell") + ", so the " + usd(cost) + " is treated as new money.");
        else {
          var sp = mkt(s, from), need = cost / sp;
          if (need > +s.sh + 1e-9) { note("warn", t + ": selling all of " + from + " raises " + usd(+s.sh * sp) + "; the other " + usd(cost - +s.sh * sp) + " is treated as new money."); need = +s.sh; }
          s.sh = String(+s.sh - need); drop();
        }
      }
      iraC = Math.min(iraC, C);
      trades.push({ t: t, side: "buy", n: n, px: P });
      if (h) {
        // Shares with no cost make the average unknown, not lower. With no other price, keep the one typed for this buy.
        var sh0 = +h.sh || 0, blind = sh0 > 0 && !(+h.cost > 0);
        if (blind && !(mkt(h, t) > 0)) h.ovr = String(P);
        h.cost = blind ? "" : String((sh0 * (+h.cost || 0) + cost) / (sh0 + n)); h.sh = String(sh0 + n);
      }
      else H.push(S[pk.ix.length > 1 ? pk.i : S.length] = { t: t, sh: String(n), cost: String(P), acq: new Date().toISOString().slice(0, 10), acct: pk.ix.length > 1 && src[pk.i].acct === "ira" ? "ira" : "taxable", ovr: DATA && DATA.tickers[t] ? "" : (+c.px > 0 ? String(P) : "") });
    });
    M.loan = loan > 0 ? String(loan) : (M.loan === "" ? "" : "0");
    return { holdings: H, cash: C, iraCash: iraC, margin: M, notes: notes, trades: trades };
  }
  function okMaint(v) { return v !== "" && v != null && isFinite(+v) && +v >= 0 && +v < 100; }
  function readMargin(x) {
    var out = defaultMargin();
    if (!x || typeof x !== "object") return out;
    if (x.loan != null) out.loan = String(x.loan);
    if (okMaint(x.maint)) out.maint = +x.maint;
    if (x.rate != null) out.rate = String(x.rate);
    return out;
  }
  /* Until a new user confirms the limits they were given, no message calls them "your" limits. */
  function whose(starting) { return starting ? "the starting " : "your "; }
  function mine() { return whose(state.setup); }
  function saveState() { lsSet(KEY, JSON.stringify(state)); }

  /* ============ helpers ============ */
  function esc(t) { return String(t == null ? "" : t).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function usd(n) { var a = Math.abs(n); return (n < 0 ? "-" : "") + "$" + a.toLocaleString("en-US", { maximumFractionDigits: 0 }); }
  function usd2(n) { return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function pct(n, d) { return (n * 100).toFixed(d == null ? 1 : d) + "%"; }
  function sgn(n, d) { return (n > 0 ? "+" : "") + pct(n, d); }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function compact(n) { if (n == null) return "n/a"; var a = Math.abs(n); return a >= 1e9 ? (n / 1e9).toFixed(2) + "B" : a >= 1e6 ? (n / 1e6).toFixed(2) + "M" : a >= 1e3 ? (n / 1e3).toFixed(1) + "K" : n.toFixed(0); }
  function pctSmall(v) { return v == null ? "n/a" : v === 0 ? "0%" : v >= 0.01 ? pct(v, 1) : v >= 0.0001 ? pct(v, 2) : "<0.01%"; }
  /* Normal CDF (Abramowitz and Stegun 7.1.26 for erf, error under 1.5e-7). */
  function erf(x) { var sg = x < 0 ? -1 : 1, t; x = Math.abs(x); t = 1 / (1 + 0.3275911 * x); return sg * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)); }
  function normCdf(z) { return 0.5 * (1 + erf(z / Math.SQRT2)); }
  /* Descriptive stats. SD is the sample standard deviation (divide by n - 1). labels (optional) name the min and max. */
  function describe(vals, labels) {
    var xs = [], ls = [], i, n, sum = 0, ss = 0, mean, imin = 0, imax = 0, sorted, mid;
    for (i = 0; i < vals.length; i++) if (vals[i] != null && isFinite(vals[i])) { xs.push(vals[i]); ls.push(labels ? labels[i] : ""); }
    n = xs.length; if (!n) return null;
    for (i = 0; i < n; i++) { sum += xs[i]; if (xs[i] < xs[imin]) imin = i; if (xs[i] > xs[imax]) imax = i; }
    mean = sum / n;
    for (i = 0; i < n; i++) ss += (xs[i] - mean) * (xs[i] - mean);
    sorted = xs.slice().sort(function (a, b) { return a - b; }); mid = Math.floor(n / 2);
    return { n: n, min: xs[imin], minL: ls[imin], max: xs[imax], maxL: ls[imax], med: n % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2, mean: mean, sd: n > 1 ? Math.sqrt(ss / (n - 1)) : null };
  }
  /* rows: [{ label, d: describe(...), f: formatter }] */
  function statsTable(rows, note) {
    var cell = function (v, f) { return v == null ? "n/a" : f(v); };
    return '<div class="table-scroll"><table class="stats-table"><thead><tr><th>Measure</th><th class="num">n</th><th class="num">Min</th><th class="num">Median</th><th class="num">Mean</th><th class="num">Max</th><th class="num">Std dev</th></tr></thead><tbody>' +
      rows.map(function (r) {
        if (!r.d) return "<tr><td>" + esc(r.label) + '</td><td class="num" colspan="6">no data</td></tr>';
        var d = r.d, f = r.f;
        return "<tr><td>" + esc(r.label) + '</td><td class="num">' + d.n + '</td><td class="num">' + f(d.min) + (d.minL ? '<div class="sub">' + esc(d.minL) + "</div>" : "") + '</td><td class="num">' + f(d.med) + '</td><td class="num">' + f(d.mean) + '</td><td class="num">' + f(d.max) + (d.maxL ? '<div class="sub">' + esc(d.maxL) + "</div>" : "") + '</td><td class="num">' + cell(d.sd, f) + "</td></tr>";
      }).join("") + "</tbody></table></div>" + '<p class="small-note" style="margin-top:8px">' + note + " Std dev is the sample standard deviation (n \u2212 1). With few positions, treat these as a description of what you hold, not as a distribution.</p>";
  }
  var toastTimer = null;
  function toast(m) { var t = $("toast"); t.textContent = m; clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.textContent = ""; }, Math.max(2500, m.length * 60)); }
  function daysSince(iso) { if (!iso) return null; var d = Date.parse(iso); return isFinite(d) ? Math.max(0, Math.floor((Date.now() - d) / 86400000)) : null; }

  /* ============ data loading ============ */
  function getJSON(url) { return fetch(url, { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error(url + " " + r.status); return r.json(); }); }
  /* Market data is one bundle file (scripts/fetch_data.py). The real bundle is loaded from a file you
     pick and kept in this browser's IndexedDB; the repo only ships a synthetic demo bundle. */
  function idb(mode, fn) {
    return new Promise(function (resolve, reject) {
      var req;
      try { req = indexedDB.open("position-helper", 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = function () { req.result.createObjectStore("kv"); };
      req.onerror = function () { reject(req.error); };
      req.onsuccess = function () {
        var tx = req.result.transaction("kv", mode), st = tx.objectStore("kv"), r = fn(st);
        tx.oncomplete = function () { resolve(r && r.result); };
        tx.onerror = function () { reject(tx.error); };
      };
    });
  }
  function storedBundle() { return idb("readonly", function (s) { return s.get("bundle"); }).catch(function () { return memStore.bundle || null; }); }
  function storeBundle(b) { memStore.bundle = b; return idb("readwrite", function (s) { return s.put(b, "bundle"); }).catch(function () { /* kept in memory only */ }); }
  /* The provider's own unrounded bars, complete up to `to`: { to, at, bars: { T: bars } }. A load that was stopped carries
     on from them, even after a reload, and a quick refresh adds the days since. Prices from a Python file are never here. */
  function storedPart() { return idb("readonly", function (s) { return s.get("part"); }).catch(function () { return memStore.part || null; }); }
  function storePart(b) { memStore.part = b; return idb("readwrite", function (s) { return s.put(b, "part"); }).catch(function () { /* memory only */ }); }
  function clearPart() { delete memStore.part; return idb("readwrite", function (s) { return s["delete"]("part"); }).catch(function () { /* ignore */ }); }
  function clearBundle() { delete memStore.bundle; return idb("readwrite", function (s) { return s["delete"]("bundle"); }).catch(function () { /* ignore */ }); }
  function storedFilings() { return idb("readonly", function (s) { return s.get("filings"); }).catch(function () { return memStore.filings || null; }); }
  function storeFilings(b) { memStore.filings = b; return idb("readwrite", function (s) { return s.put(b, "filings"); }).catch(function () { /* memory only */ }); }
  function clearFilings() { delete memStore.filings; return idb("readwrite", function (s) { return s["delete"]("filings"); }).catch(function () { /* ignore */ }); }
  function storedEtf() { return idb("readonly", function (s) { return s.get("etf"); }).catch(function () { return memStore.etf || null; }); }
  function storeEtf(b) { memStore.etf = b; return idb("readwrite", function (s) { return s.put(b, "etf"); }).catch(function () { /* memory only */ }); }
  function clearEtf() { delete memStore.etf; return idb("readwrite", function (s) { return s["delete"]("etf"); }).catch(function () { /* ignore */ }); }
  function validEtf(b) { return !!b && !!b.funds && typeof b.funds === "object" && !Array.isArray(b.funds); }
  /* Fund holdings from scripts/fetch_etf_holdings.py. No sample ships, so without a file nothing is looked through. */
  function loadEtf() { return storedEtf().then(function (b) { ETF = validEtf(b) ? b : null; }).catch(function () { ETF = null; }); }
  function validFilings(f) { return f && f.companies && typeof f.companies === "object"; }
  function loadFilings() {
    return storedFilings().then(function (f) {
      if (validFilings(f)) { FIL = f; return; }
      return getJSON("data/demo-filings.json").then(function (d) { FIL = d; });
    }).catch(function () { FIL = null; });
  }
  function setData(b) {
    DATA = b; CORR = b.corr; HIST = b.history || {}; CIDX = {};
    CORR.tickers.forEach(function (t, i) { CIDX[t] = i; });
    applySectors();
  }
  /* The provider sends no sectors. A ticker the app already knew keeps its sector; the rest use the one typed in the panel. */
  function applySectors() {
    if (!DATA || !fromPanel()) return;
    var x = state.prices || { sectors: {}, funds: {} }, own = function (o, t) { return Object.prototype.hasOwnProperty.call(o, t) ? o[t] : null; };
    Object.keys(DATA.tickers).forEach(function (t) { var d = DATA.tickers[t]; d.sector = d.known || own(x.sectors, t) || "Unknown"; d.fund = !!own(x.funds, t); });
  }
  /* Where the loaded prices came from: the panel, or the user's own fetch_data.py file. Neither is true for the demo. */
  function fromPanel() { return !!DATA && DATA.source === "massive"; }
  function fromFile() { return !!DATA && !DATA.demo && !fromPanel(); }
  function validBundle(b) { return b && b.tickers && b.corr && Array.isArray(b.corr.tickers) && Array.isArray(b.corr.matrix); }
  function loadData() {
    return storedBundle().then(function (b) {
      if (validBundle(b)) { setData(b); return; }
      return getJSON("data/demo.json").then(setData);
    }).catch(function () { DATA = null; CORR = null; });
  }
  function importBundle(file) {
    var fr = new FileReader();
    fr.onload = function () {
      var b; try { b = JSON.parse(String(fr.result)); } catch (e) { b = null; }
      if (validBundle(b)) {
        stopPrices(); setData(b); storeBundle(b); renderBadge(); renderTickerList(); renderAll(); toast("Loaded " + Object.keys(b.tickers).length + " tickers, as of " + b.asOf + ".");
      } else if (validFilings(b)) {
        FIL = b; storeFilings(b); renderBadge(); renderAll(); toast("Loaded filings for " + Object.keys(b.companies).length + " companies.");
      } else if (validEtf(b)) {
        var nf = Object.keys(b.funds).length;
        ETF = b; storeEtf(b); renderBadge(); renderAll(); toast("Loaded holdings for " + nf + " fund" + (nf === 1 ? "" : "s") + ".");
      } else if (isBackup(b)) toast("This is a backup, not market data. Use Restore backup on the Portfolio tab.");
      else toast("Not a bundle from fetch_data.py, fetch_filings.py or fetch_etf_holdings.py.");
    };
    fr.readAsText(file);
  }
  function renderBadge() {
    var b = $("data-badge");
    renderFilBadge(); renderEtfBadge();
    if (!DATA) { b.className = "badge demo"; b.textContent = "No market data. Press Get real prices, or load a file under Prices and data."; return; }
    if (DATA.demo) { b.className = "badge demo"; b.textContent = "DEMO DATA: made-up prices"; return; }
    var age = daysSince(DATA.asOf), kept = Object.keys(DATA.tickers).filter(function (t) { return DATA.tickers[t].kept; }).map(function (t) { return t + " (" + DATA.tickers[t].date + ")"; });
    renderFilBadge();
    b.className = "badge" + (age != null && age <= 4 ? " ok" : "");
    b.textContent = "Prices as of " + DATA.asOf + (age > 4 ? (fromPanel() ? " (stale: get prices again)" : " (stale: run fetch_data.py again)") : "") + (DATA.failed && DATA.failed.length ? " · failed: " + DATA.failed.join(", ") : "") + (kept.length ? " · older prices kept: " + kept.join(", ") : "") + (DATA.noDivs ? " · dividends not counted" : "");
  }
  function renderFilBadge() {
    var b = $("fil-badge");
    if (!FIL) { b.className = "badge"; b.textContent = "Filings: none loaded. Run scripts/fetch_filings.py and load out/filings.json."; return; }
    var n = Object.keys(FIL.companies).length;
    if (FIL.sample) { b.className = "badge"; b.textContent = "Filings: sample of real SEC data for " + Object.keys(FIL.companies).join(", ") + " (snapshot " + String(FIL.generated).slice(0, 10) + "). Run scripts/fetch_filings.py for your tickers."; return; }
    b.className = "badge ok"; b.textContent = "Filings from SEC EDGAR for " + n + " companies, fetched " + String(FIL.generated).slice(0, 10);
  }
  function renderEtfBadge() {
    var b = $("etf-badge"), fs = ETF ? Object.keys(ETF.funds) : [], head = '<span data-tip="through">Fund holdings</span>: ';
    b.className = "badge" + (fs.length ? " ok" : "");
    b.innerHTML = head + (fs.length ? esc(fs.join(", ")) + ", from SEC N-PORT filings" + (ETF.generated ? ", fetched " + esc(String(ETF.generated).slice(0, 10)) : "") : "none loaded. Run scripts/fetch_etf_holdings.py and load out/etf-holdings.json.");
  }
  function rho(a, b) {
    if (a === b) return 1;
    var i = CIDX[a], j = CIDX[b];
    if (i == null || j == null) return null;
    var v = CORR.matrix[i][j];
    return v == null ? null : v;
  }

  /* ============ get real prices: the panel ============ */
  /* The fetching and the figures are in prices.js. The result has the shape of fetch_data.py's file plus source: "massive",
     so nothing else in the app needs to know where prices came from. The key has its own entry in this browser: it is
     not in state, so it can't end up in a backup. */
  var PP = window.PRICES.providers[window.PRICES.use], PKEY = "position-helper-key-" + PP.id, PART_HOURS = 6;
  var pr = { open: false, run: null, armed: false, have: {}, old: null, known: {} };   // run: { stop } while loading
  function heldTickers() { var seen = {}; state.holdings.forEach(function (h) { var t = String(h.t || "").trim().toUpperCase(); if (t) seen[t] = 1; }); return Object.keys(seen); }
  function wantTickers() { var seen = {}; heldTickers().concat("SPY", state.prices ? state.prices.extra : []).forEach(function (t) { seen[t] = 1; }); return Object.keys(seen); }
  /* { sector, name } for a ticker the app already has a sector for: from the prices loaded now, else from the demo list.
     BRK.B takes BRK-B's, and GOOG takes GOOGL's, unless one was typed for it. */
  function knownTicker(t) {
    var T = DATA ? DATA.tickers : {}, own = function (o, k) { return o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null; };
    var at = function (k) {
      var d = own(T, k), n = own(pr.known, k), s = d && (fromPanel() ? d.known : d.sector !== "Unknown" ? d.sector : null);
      return { sector: s || (n ? n.sector : null), name: (d && d.name) || (n ? n.name : "") };
    };
    var x = at(t);
    if (x.sector || own(state.prices && state.prices.sectors, t)) return x;
    var y = Object.keys(pr.known).concat(Object.keys(T)).filter(function (k) { return sameStock(k, t); }).map(at).filter(function (v) { return v.sector; })[0];
    return y ? { sector: y.sector, name: x.name || y.name } : x;
  }
  function takes(sec) { return sec < 20 ? "a few seconds" : sec < 70 ? "about a minute" : "about " + Math.round(sec / 60) + " minutes"; }
  function pricesMsg(m, bad) { var el = $("pp-msg"); el.textContent = m; el.className = bad ? "warn-line" : "small-note"; }
  function stopPrices() { if (pr.run) pr.run.stop = true; }
  function openPrices() {
    // The demo file is only read here for its ticker names and sectors, which the provider doesn't send.
    var part = storedPart().then(function (b) {
      var now = b && b.to === window.PRICES.lastDay(Date.now()) && Date.now() - b.at < PART_HOURS * 3600000;
      pr.have = now ? b.bars : {}; pr.old = b && !now ? { to: b.to, bars: b.bars } : null;
    });
    var names = Object.keys(pr.known).length ? null : getJSON("data/demo.json").then(function (d) { Object.keys(d.tickers).forEach(function (t) { pr.known[t] = { sector: d.tickers[t].sector, name: d.tickers[t].name }; }); }).catch(function () { /* sectors can still be typed */ });
    return Promise.all([part, names]);
  }
  function renderPrices() {
    var box = $("prices-panel"), el = $("pp-body"), act = document.activeElement && el.contains(document.activeElement) ? document.activeElement.id : "", typed = $("pp-key") ? $("pp-key").value : "";
    var ex = $("pp-extra"), half = ex && ex.value !== ex.defaultValue ? ex.value : null;   // being typed while a load ends
    box.hidden = !pr.open; $("get-prices").setAttribute("aria-expanded", pr.open ? "true" : "false");
    if (!pr.open) { el.innerHTML = ""; return; }
    var want = wantTickers(), left = want.filter(function (t) { return !pr.have[t]; }).length, x = state.prices || { sectors: {}, funds: {}, extra: [] }, held = heldTickers();
    var plan = window.PRICES.plan({ tickers: want, to: window.PRICES.lastDay(Date.now()), have: pr.have, old: pr.old }), time = takes(window.PRICES.seconds(PP, plan.calls));
    var ask = want.filter(function (t) { return !knownTicker(t).sector; }), names = {};
    Object.keys(pr.known).forEach(function (t) { names[pr.known[t].sector] = 1; }); Object.keys(x.sectors).forEach(function (t) { names[x.sectors[t]] = 1; });
    var opts = function (cur) { return '<option value="">Unknown</option>' + Object.keys(names).sort().map(function (n) { return '<option value="' + esc(n) + '"' + (n === cur ? " selected" : "") + ">" + esc(n) + "</option>"; }).join(""); };
    el.innerHTML = "<h2>Get real prices</h2>" +
      '<p class="small-note">End-of-day prices from ' + esc(PP.name) + ", using your own free key. Only the ticker symbols, dates and your key are sent to them: never your shares, costs or limits.</p>" +
      (lsGet(PKEY) ? '<p class="small-note pp-key">Your ' + esc(PP.name) + ' key is saved in this browser. <button class="btn ghost small" id="pp-forget" type="button">Forget key</button></p>'
        : '<div class="field pp-key"><label for="pp-key">Your ' + esc(PP.name) + ' key</label><input id="pp-key" type="password" autocomplete="off" spellcheck="false" aria-describedby="pp-key-note"></div>' +
          '<p class="small-note" id="pp-key-note"><a id="pp-signup" href="' + esc(PP.signup) + '" target="_blank" rel="noopener noreferrer">Get a free key from ' + esc(PP.name) + "</a>. It is kept in this browser until you press Forget key, and is never put in a backup. Anyone using this browser could read it, and so could any other page on the same github.io address.</p>") +
      '<p class="pp-list"><strong>Tickers:</strong> ' + esc(held.length ? held.join(", ") : "none held yet") + (held.indexOf("SPY") < 0 ? ", plus SPY to measure your holdings against the market" : "") + ".</p>" +
      '<div class="field pp-extra"><label for="pp-extra">Others you are considering</label><input id="pp-extra" type="text" autocomplete="off" placeholder="QQQ, KO" value="' + esc(x.extra.filter(function (t) { return held.indexOf(t) < 0; }).join(", ")) + '"></div>' +
      (ask.length ? "<h3>Sectors</h3>" + '<p class="small-note">' + esc(PP.name) + " doesn't send sectors, and the app doesn't know these. Left as Unknown, they aren't checked against your sector limit.</p>" +
        '<div class="pp-secs">' + ask.map(function (t, i) {
          return '<div class="pp-row"><label for="pp-s-' + i + '">' + esc(t) + '</label><select class="pp-sec" id="pp-s-' + i + '" data-t="' + esc(t) + '">' + opts(x.sectors[t]) + '</select><label class="check"><input type="checkbox" class="pp-fund" id="pp-f-' + i + '" data-t="' + esc(t) + '"' + (x.funds[t] ? " checked" : "") + "> This is a fund</label></div>";
        }).join("") + "</div>" : "") +
      '<div class="row-actions">' + (pr.run ? '<button class="btn ghost small" id="pp-stop" type="button">Stop</button><span id="pp-prog" class="small-note">' + esc(pr.run.text) + "</span>"
        : '<button class="btn small" id="pp-go" type="button">' + (pr.armed ? "Replace my file's prices" : "Get prices") + '</button><span class="small-note">' + (plan.quick ? "Fetches only what is new since " + plan.from + ", which takes " + time + "." : left ? "Takes " + time + " for " + count(left, "ticker") + ". The free plan allows " + PP.calls + " calls a minute." : "These were fetched in the last few hours, so it takes a few seconds.") + "</span>") + "</div>";
    if ($("pp-key")) $("pp-key").value = typed;
    if (half != null) $("pp-extra").value = half;
    if (act && $(act)) $(act).focus();
  }
  function getPrices() {
    var box = $("pp-key"), typed = box ? box.value.trim() : "", key = typed || lsGet(PKEY);
    if (!key) { pricesMsg("Paste your " + PP.name + " key first.", true); if (box) box.focus(); return; }
    if (!/^[\x21-\x7e]{8,200}$/.test(key)) { pricesMsg("That doesn't look like a key. Copy it again from your " + PP.name + " account.", true); if (box) box.focus(); return; }
    var want = wantTickers();
    if (fromFile() && !pr.armed) {
      pr.armed = true; renderPrices(); $("pp-go").focus();
      pricesMsg("You loaded " + count(Object.keys(DATA.tickers).length, "ticker") + " from your own file, as of " + DATA.asOf + ". Getting prices here replaces them with these " + want.length + ". Press again to go ahead.", true); return;
    }
    lsSet(PKEY, key); if (box) box.value = "";
    var run = pr.run = { stop: false, text: "Starting" }, to = window.PRICES.lastDay(Date.now()), part = null;
    pr.armed = false; pricesMsg(""); renderPrices(); $("pp-stop").focus();
    openPrices().then(function () {
      part = { to: to, at: Date.now(), bars: Object.assign({}, pr.have) };
      return window.PRICES.load({ provider: PP, key: key, tickers: want, to: to, have: pr.have, old: pr.old, stopped: function () { return run.stop; },
        onBars: function (t, bars) { if (part.to !== to) part = { to: to, at: Date.now(), bars: Object.assign({}, pr.have) }; pr.have[t] = part.bars[t] = bars; storePart(part); },
        onDay: function (through, bars) { part = { to: through, at: Date.now(), bars: Object.assign({}, bars, through === to ? pr.have : {}) }; if (through === to) pr.have = Object.assign({}, part.bars); storePart(part); },
        onProgress: function (n, of) { run.text = n + " of " + of + (n < of ? ", " + takes(window.PRICES.seconds(PP, of - n)) + " left" : ""); if ($("pp-prog")) $("pp-prog").textContent = run.text; } });
    }).then(function (got) { endPrices(run, want, got); }).catch(function (e) { endPrices(run, want, { end: "error", bars: {} }); if (window.console) console.error(e); });
  }
  function endPrices(run, want, got) {
    var n = Object.keys(got.bars).length, had = !!document.activeElement && document.activeElement.id === "pp-stop";
    var again = n ? " The " + count(n, "ticker") + " fetched so far " + (n === 1 ? "is" : "are") + " kept, so the next try starts from there." : got.days ? " The " + count(got.days, "day") + " fetched so far " + (got.days === 1 ? "is" : "are") + " kept, so the next try starts from there." : "", end = run.stop ? "stop" : got.end, bad = true, m;
    pr.run = null;
    if (end === "key") { lsDel(PKEY); m = PP.name + " didn't accept that key, so nothing changed. Check it and paste it again."; }
    else if (end === "stop") { m = "Stopped. Your prices haven't changed." + again; bad = false; }
    else if (end === "network") m = "The connection to " + PP.name + " was lost, so your prices haven't changed." + again;
    else if (end === "limit") m = PP.name + " kept answering \"too many calls\", so your prices haven't changed. Something else may be using the same key. Wait a few minutes and try again." + again;
    else if (end !== "done") m = "Something went wrong here, so your prices haven't changed." + again;
    else if (!n) m = "No prices came back, so nothing changed. " + got.failed.map(function (f) { return f.t + ": " + f.why; }).join("; ") + ".";
    else { m = usePrices(want, got); bad = got.failed.length > 0 || got.noDivs; }
    renderPrices(); pricesMsg(m, bad); if (had && $("pp-go")) $("pp-go").focus();
  }
  /* Builds the new bundle and swaps it in. A ticker that failed keeps the real prices it had before, with their date. */
  function usePrices(want, got) {
    var rows = {}, kept = [], gone = [], why = {}; got.failed.forEach(function (f) { why[f.t] = f.why; });
    want.forEach(function (t) {
      if (got.bars[t]) rows[t] = window.PRICES.adjust(got.bars[t], got.divs[t] || []);
      else if (DATA && !DATA.demo && DATA.tickers[t] && HIST[t] && HIST[t].length) { rows[t] = HIST[t]; kept.push(t); }
      else gone.push(t);
    });
    var b = window.PRICES.buildBundle(want.map(function (t) { var k = knownTicker(t); return { ticker: t, sector: "Unknown", name: k.name }; }), rows, gone, Date.now());
    Object.keys(b.tickers).forEach(function (t) { var s = knownTicker(t).sector; if (s) b.tickers[t].known = s; if (kept.indexOf(t) >= 0) b.tickers[t].kept = true; });
    b.source = PP.id; if (got.noDivs) b.noDivs = true;
    setData(b); storeBundle(b); renderBadge(); renderTickerList(); renderAll();
    var n = Object.keys(got.bars).length;
    return "Loaded " + count(n, "ticker") + ", as of " + b.asOf + "." +
      (gone.length ? " Not loaded: " + gone.map(function (t) { return t + " (" + why[t] + ")"; }).join(", ") + "." : "") +
      (kept.length ? " Older prices kept: " + kept.map(function (t) { return t + " from " + b.tickers[t].date + " (" + why[t] + ")"; }).join(", ") + "." : "") +
      (got.noDivs ? " " + PP.name + " didn't send dividends, so past returns leave them out." : "");
  }
  function showPrices() { if (!pr.run) openPrices().then(function () { if (pr.open) renderPrices(); }); }
  /* Opens the panel with t among "Others you are considering". A held ticker is on its list already. */
  function addPrice(t) {
    var x = state.prices || (state.prices = { sectors: {}, funds: {}, extra: [] });
    if (t !== "SPY" && heldTickers().indexOf(t) < 0 && x.extra.indexOf(t) < 0) { x.extra.push(t); saveState(); }
    pr.open = true; pr.armed = false; if (!pr.run) pricesMsg(""); renderPrices(); showPrices();
    $("prices-panel").scrollIntoView({ block: "start" }); ($("pp-key") || $("pp-extra")).focus({ preventScroll: true });
  }
  function bindPrices() {
    $("get-prices").addEventListener("click", function () {
      pr.open = !pr.open; pr.armed = false; if (!pr.run) pricesMsg(""); renderPrices();
      if (pr.open) showPrices();
    });
    var el = $("pp-body"), typed = function () { return state.prices || (state.prices = { sectors: {}, funds: {}, extra: [] }); };
    el.addEventListener("click", function (e) {
      if (e.target.id === "pp-go") getPrices(); else if (e.target.id === "pp-stop") { stopPrices(); $("pp-prog").textContent = "Stopping"; }
      else if (e.target.id === "pp-forget") { stopPrices(); lsDel(PKEY); renderPrices(); pricesMsg("Key forgotten. The prices you loaded stay."); if ($("pp-key")) $("pp-key").focus(); }
    });
    el.addEventListener("keydown", function (e) { if (e.key === "Enter" && e.target.id === "pp-key") getPrices(); });
    el.addEventListener("change", function (e) {
      var x = e.target, t = x.getAttribute("data-t");
      if (x.id === "pp-extra") {
        var held = heldTickers(), seen = {}; x.value.toUpperCase().split(/[\s,;]+/).forEach(function (v) { if (v && v !== "SPY" && held.indexOf(v) < 0) seen[v] = 1; });
        typed().extra = Object.keys(seen); x.defaultValue = x.value; saveState(); renderPrices();
      } else if (x.classList.contains("pp-sec")) { if (x.value) typed().sectors[t] = x.value; else delete typed().sectors[t]; applySectors(); saveState(); renderAll(true); }
      else if (x.classList.contains("pp-fund")) { if (x.checked) typed().funds[t] = true; else delete typed().funds[t]; applySectors(); saveState(); renderAll(true); }
    });
  }

  /* ============ filing metrics and thesis rules ============ */
  var METRICS = [
    { k: "gm", label: "Gross margin", unit: "%" }, { k: "opMargin", label: "Operating margin", unit: "%" },
    { k: "revenueYoY", label: "Revenue growth, year over year", unit: "%" }, { k: "ocfToNi", label: "Operating cash flow ÷ net income (12 months)", unit: "x" },
    { k: "fcfMarginAfterSbc", label: "Free cash flow after SBC ÷ revenue (12 months)", unit: "%" }, { k: "dilutionYoY", label: "Diluted share count change, year over year", unit: "%" },
    { k: "dso", label: "Days sales outstanding", unit: "days" }, { k: "rpoYoY", label: "Remaining performance obligations growth, year over year", unit: "%" },
    { k: "interestCover", label: "Operating income ÷ interest (12 months)", unit: "x" }
  ];
  function metricDef(k) { for (var i = 0; i < METRICS.length; i++) if (METRICS[i].k === k) return METRICS[i]; return null; }
  function mval(q, def) { var v = q && q.m ? q.m[def.k] : null; return v == null ? null : (def.unit === "%" ? v * 100 : v); }
  function fmtM(v, def) { return v == null ? "n/a" : (def.unit === "%" ? v.toFixed(1) + "%" : def.unit === "x" ? v.toFixed(2) + "x" : v.toFixed(0) + " days"); }
  function money(n) { if (n == null) return "n/a"; var a = Math.abs(n), s = n < 0 ? "-" : ""; return a >= 1e9 ? s + "$" + (a / 1e9).toFixed(1) + "B" : a >= 1e6 ? s + "$" + (a / 1e6).toFixed(0) + "M" : s + "$" + a.toFixed(0); }
  /* A fund, by any of: it is in etf-holdings.json, it has a typed sector split, it was ticked as a fund in the
     Get real prices panel, its name has the whole word ETF (the test fetch_etf_holdings.py uses, so Netflix is not one), or its sector is one no company is in (GLD's name has no ETF). */
  var FUND_SECTORS = ["Bonds", "Broad Index", "Commodities"];
  function isFund(t, splits) {
    var own = function (o) { return !!o && Object.prototype.hasOwnProperty.call(o, t); }, c = DATA && own(DATA.tickers) ? DATA.tickers[t] : null;
    return own(ETF && ETF.funds) || own(splits) || !!c && (!!c.fund || /\bETF\b/i.test(c.name || "") || FUND_SECTORS.indexOf(c.sector) >= 0);
  }
  /* Class shares: brokers write BRK.B or BRK/B, while SEC data and the files made here write BRK-B. */
  function dashed(t) { return String(t).replace(/[.\/]/g, "-"); }
  /* Two classes of one company that count as one stock (owner's choice, 2026-12-23): the limits, targets, pairs and
     clusters see Alphabet once. Prices, volatility, costs, taxes and trades stay per ticker. */
  var SAME_STOCK = { GOOG: "GOOGL" };
  function stockKey(t) { t = dashed(t); return Object.prototype.hasOwnProperty.call(SAME_STOCK, t) ? SAME_STOCK[t] : t; }
  function sameStock(a, b) { return a === b || !!a && !!b && stockKey(a) === stockKey(b); }
  function companyFor(t) {
    var C = FIL && FIL.companies;
    return C ? C[t] || C[dashed(t)] || C[Object.keys(C).filter(function (k) { return sameStock(k, t); })[0]] || null : null;
  }
  /* A rule is tripped when its test has held for the last n quarters in a row. */
  function evalRules(rules, company) {
    return (rules || []).map(function (r) {
      var def = metricDef(r.m), lvl = parseFloat(r.lvl), n = Math.max(1, +r.n || 1);
      var out = { rule: r, def: def, status: "nodata", latest: null, run: 0, label: "" };
      if (!def || !isFinite(lvl)) return out;
      out.label = def.label + (r.op === "above" ? " rises above " : " falls below ") + fmtM(lvl, def) + (n > 1 ? " for " + n + " quarters" : "");
      if (!company) return out;
      var qs = company.quarters, vals = qs.map(function (q) { return mval(q, def); });
      out.latest = vals[vals.length - 1];
      if (out.latest == null) return out;
      for (var i = vals.length - 1; i >= 0 && vals[i] != null && (r.op === "above" ? vals[i] > lvl : vals[i] < lvl); i--) out.run++;
      out.status = out.run >= n ? "tripped" : "ok";
      return out;
    });
  }

   /* ============ portfolio math ============ */
  function derive() { return evaluate({ holdings: state.holdings, cash: state.cash, limits: state.limits, strategy: state.strategy, margin: state.margin, starting: !!state.setup }); }
  /* Target ends are percent; blank or not a number means no end; an end below 0 or above 100 is read as 0 or 100.
     Reversed ends (20-10) are swapped. */
  function tgtNum(v) { if (v == null || String(v).trim() === "") return null; var n = +v; return isFinite(n) ? clamp(n, 0, 100) : null; }
  /* Sector names compare without case or extra spaces: "health  care " matches "Health Care". */
  function secKey(s) { return String(s).trim().replace(/\s+/g, " ").toLowerCase(); }
  function tgtRange(lo, hi) { lo = tgtNum(lo); hi = tgtNum(hi); if (lo != null && hi != null && lo > hi) { var x = lo; lo = hi; hi = x; } return { lo: lo, hi: hi }; }
  /* w is a fraction (0.4). Both ends are inside the range; the epsilon keeps a weight on an edge "in". */
  function drift(w, g) {
    if (g.lo == null && g.hi == null) return null;
    var x = w * 100, e = 1e-6;
    if (g.lo != null && x < g.lo - e) return "under";
    if (g.hi != null && x > g.hi + e) return "over";
    return "in";
  }
  function tgtText(g) { return g.lo != null && g.hi != null ? g.lo + "\u2013" + g.hi + "% target" : g.lo != null ? g.lo + "% minimum target" : g.hi + "% maximum target"; }
  /* Flags about your own targets, not your limits: drift, and a sector target whose name matches no sector. */
  function isTargetFlag(f) { return f.k === "drift" || f.k === "sectorname"; }
  function driftMsg(name, w, d, g, of) { return name + " is " + pct(w) + " " + (of || "of the portfolio") + ", " + (d === "under" ? "under" : "over") + " your " + tgtText(g) + "."; }
  /* Step 3c: an ETF's typed sector split, { Sector: percent }, for ticker t. Blank, negative and non-number shares are
     dropped; shares adding up to more than 100% are scaled down to 100%. Returns { parts: [[sector, fraction]], sum }
     (sum in percent, as typed), or null when the ticker has no usable split. */
  function splitOf(splits, t) {
    var x = splits && splits[t], parts = [], sum = 0;
    if (!x || typeof x !== "object") return null;
    Object.keys(x).forEach(function (k) { var v = parseFloat(x[k]); if (isFinite(v) && v > 0) { parts.push([k, v]); sum += v; } });
    if (!parts.length) return null;
    var div = Math.max(100, sum);
    return { parts: parts.map(function (q) { return [q[0], q[1] / div]; }), sum: sum };
  }
  /* Adds amount (a weight or a dollar value) to acc by sector: over the split's sectors when there is one, with the
     untyped rest in the holding's own sector. Every sector total in the app goes through here, so they agree. */
  function addSector(acc, sector, amount, sp) {
    var rest = 1;
    if (sp) sp.parts.forEach(function (q) { acc[q[0]] = (acc[q[0]] || 0) + amount * q[1]; rest -= q[1]; });
    if (rest > 1e-12) acc[sector] = (acc[sector] || 0) + amount * rest;
  }
  /* Step 3d: stocks held through funds. items: [{ t, value }]; base: what weights are a share of. Returns
     [{ t, name, direct, via: [{ f, w }], total }] for each stock at least one fund holds, largest total first. Rows of the
     same stock are added together, and t is the user's own spelling when they hold it. Every check of the combined weight goes through here, so the tabs agree. */
  function lookThrough(items, base) {
    if (!ETF || !(base > 0)) return [];
    var dir = Object.create(null), by = Object.create(null), names = Object.create(null);   // all by stockKey()
    items.forEach(function (x) {
      if (!x.t || !(x.value > 0)) return;
      var k = stockKey(x.t), n = names[k] = names[k] || [];
      dir[k] = (dir[k] || 0) + x.value / base; if (n.indexOf(x.t) < 0) n.push(x.t);
    });
    items.forEach(function (x) {
      if (!x.t || !(x.value > 0)) return;
      var f = Object.prototype.hasOwnProperty.call(ETF.funds, x.t) ? ETF.funds[x.t] : null, H = f && f.holdings;
      if (H && typeof H === "object") Object.keys(H).forEach(function (k) {
        var w = x.value / base * +H[k] / 100, t = stockKey(k);
        if (w > 0 && isFinite(w)) { names[t] = names[t] || [k]; by[t] = by[t] || Object.create(null); by[t][x.t] = (by[t][x.t] || 0) + w; }
      });
    });
    return Object.keys(by).map(function (k) {
      var via = Object.keys(by[k]).map(function (f) { return { f: f, w: by[k][f] }; }).sort(function (a, b) { return b.w - a.w || (a.f < b.f ? -1 : 1); });
      return { t: names[k][0], name: names[k].join(" + "), direct: dir[k] || 0, via: via, total: via.reduce(function (a, v) { return a + v.w; }, dir[k] || 0) };
    }).sort(function (a, b) { return b.total - a.total || (a.t < b.t ? -1 : 1); });
  }
  /* A broad fund: in the Broad Index sector, and its holdings file is loaded and shows mostly stocks. Its own weight then skips the
     per-stock limit, because the stocks inside it are counted against that limit instead (owner's rule, 2026-12-23). */
  function inFile(t) { var f = ETF && t && Object.prototype.hasOwnProperty.call(ETF.funds, t) ? ETF.funds[t] : null; return f && f.holdings && typeof f.holdings === "object" ? f : null; }
  function isBroad(t) {
    var f = inFile(t), c = f && DATA && Object.prototype.hasOwnProperty.call(DATA.tickers, t) ? DATA.tickers[t] : null; if (!c || c.sector !== "Broad Index") return false;
    return Object.keys(f.holdings).reduce(function (a, k) { return a + (+f.holdings[k] > 0 ? +f.holdings[k] : 0); }, +f.otherPct > 0 ? +f.otherPct : 0) >= 50;
  }
  /* The stocks inside a broad fund, each with what counts toward its limit now: [{ t, share of the fund, total weight }]. */
  function inside(d, t) {
    var H = inFile(t).holdings, by = Object.create(null);
    Object.keys(H).forEach(function (k) { var v = +H[k] / 100; if (v > 0 && isFinite(v)) by[stockKey(k)] = (by[stockKey(k)] || 0) + v; });
    return Object.keys(by).map(function (k) { var x = throughOf(d.through, k), s = stockOf(d, k); return { t: x ? x.t : s ? s.t : k, share: by[k], total: x ? x.total : s ? s.w : 0 }; });
  }
  /* Stocks held directly that a held fund may hold too, but that its file couldn't recognise: [{ t, name, funds, might }]. might: the
     largest stock the file couldn't name would be enough to take it over the limit. */
  function blindTo(d, L) {
    if (!ETF) return [];
    var known = Object.create(null), fs = byTicker(d.rows).filter(function (r) { var f = r.value > 0 ? inFile(r.t) : null; return f && +f.otherPct > 0; });
    if (!fs.length) return [];
    if (Array.isArray(ETF.canMatch)) ETF.canMatch.forEach(function (t) { known[stockKey(t)] = 1; });
    Object.keys(ETF.funds).forEach(function (t) { var f = inFile(t); if (f) Object.keys(f.holdings).forEach(function (k) { known[stockKey(k)] = 1; }); });
    return d.stocks.filter(function (s) { return s.t && s.value > 0 && !known[stockKey(s.t)] && !isFund(s.t, state.strategy.etfSplits); }).map(function (s) {
      var most = fs.reduce(function (a, r) { var f = inFile(r.t), top = Array.isArray(f.topOther) && f.topOther[0] ? +f.topOther[0][1] : NaN; return a + r.w * (top >= 0 ? top : +f.otherPct) / 100; }, s.w);
      return { t: s.t, name: s.name, funds: fs.map(function (r) { return r.t; }), might: !overStock(s.w, L.maxStock) && overStock(most, L.maxStock) };
    });
  }
  function blindMsg(x) { return x.name + " may also be inside " + x.funds.join(" or ") + ", and this file can't tell."; }
  /* "40.0% of 10% max", or for a broad fund only the weight. */
  function ofMax(t, w, max) { return pct(w) + (isBroad(t) ? " (broad fund, no per-stock limit)" : " of " + max + "% max"); }
  function throughOf(th, t) { return th.filter(function (x) { return sameStock(x.t, t); })[0] || null; }
  function throughParts(x) { return "(" + (x.direct > 0 ? [pct(x.direct) + " direct"] : []).concat(x.via.map(function (v) { return pct(v.w) + " via " + v.f; })).join(" + ") + ")"; }
  function overStock(w, max) { return w > max / 100 + 1e-9; }
  /* Added to a direct breach's message, so one stock is one breach. x may be null. */
  function throughAlso(x, be) { return x ? " Counting your funds it " + be + " " + pct(x.total) + " " + throughParts(x) + "." : ""; }
  function throughMsg(x, be, OF, max, YOUR) { return x.name + " " + be + " " + pct(x.total) + " " + OF + " counting your funds " + throughParts(x) + ", over " + YOUR + max + "% per-stock limit."; }
  /* Per-stock warnings for a what-if. rows: [{ t, name, w }] to check directly; th: lookThrough() after the change; only: a
     ticker, to keep to that stock and the stocks inside it. */
  function stockWarnings(rows, th, max, OF, only) {
    var out = [], seen = {};
    rows.forEach(function (r) {
      if (!overStock(r.w, max) || isBroad(r.t)) return;
      var k = stockKey(r.t);
      out.push(["bad", r.name + " would be " + pct(r.w) + " " + OF + ", over " + mine() + max + "% per-stock limit." + (seen[k] ? "" : throughAlso(throughOf(th, r.t), "would be"))]); seen[k] = 1;
    });
    th.forEach(function (x) {
      if (seen[stockKey(x.t)] || !overStock(x.total, max) || (only && !sameStock(x.t, only) && !x.via.some(function (v) { return v.f === only; }))) return;
      out.push(["bad", throughMsg(x, "would be", OF, max, mine())]);
    });
    return out;
  }
  /* One entry per stock, in order of first appearance: a stock held in a taxable account and an IRA is one stock, and so
     are GOOG and GOOGL. Weight, value and shares are added; rows keeps the parts. t is one real ticker, the first with
     price data, and name lists them all. Rows with no ticker yet stay separate. Anything that asks about the portfolio
     uses this; cost, gain, tax and margin stay per row. byTicker() is the same with one entry per ticker, for facts
     about a class: its price data, falls and trading volume. */
  function byTicker(rows) { return byStock(rows, String); }
  function byStock(rows, key) {
    key = key || stockKey;
    var by = Object.create(null), out = [];
    rows.forEach(function (r) {
      var s = r.t ? by[key(r.t)] : null;
      if (!s) {
        s = { t: r.t, name: r.t, w: 0, value: 0, sh: 0, vol: r.vol, maxdd: r.maxdd, hasData: r.hasData, short: r.short, n: r.n, adv: r.adv, sector: r.sector, rows: [] };
        if (r.t) by[key(r.t)] = s;
        out.push(s);
      } else if (r.t !== s.t) {
        if (s.name.split(" + ").indexOf(r.t) < 0) s.name += " + " + r.t;
        if (s.vol == null && r.vol != null) ["t", "vol", "maxdd", "hasData", "short", "n", "adv", "sector"].forEach(function (k) { s[k] = r[k]; });
      }
      s.w += r.w; s.value += r.value || 0; s.sh += r.sh || 0; s.rows.push(r);
    });
    out.forEach(function (s) { s.advPct = s.adv ? s.sh / s.adv : null; });
    // Shares of two classes don't add up to one share of volume: take the class that is the larger part of its own.
    if (key !== String) out.forEach(function (s) { if (s.name !== s.t) s.advPct = byTicker(s.rows).reduce(function (a, x) { return x.advPct != null && (a == null || x.advPct > a) ? x.advPct : a; }, null); });
    return out;
  }
  function stockOf(e, t) { return e.stocks.filter(function (s) { return sameStock(s.t, t); })[0] || null; }
  function tickerOf(e, t) { return byTicker(e.rows).filter(function (s) { return s.t === t; })[0] || null; }
  /* Whether a flag is about this holding. Facts about one class's prices are only about that class. */
  function flagIsFor(f, t) {
    var is = f.k === "dd" || f.k === "nodata" || f.k === "split" ? function (x) { return x === t; } : function (x) { return x != null && sameStock(x, t); };
    return is(f.t) || is(f.t2) || !!f.ts && f.ts.some(is);
  }
  /* " (6.0% taxable + 6.0% IRA)" for a stock held in both kinds of account, else "". Two classes are named as well. */
  function acctParts(s) {
    var tx = 0, ira = 0, by = {};
    s.rows.forEach(function (r) { if (r.acct === "ira") ira += r.w; else tx += r.w; });
    if (byTicker(s.rows).filter(function (x) { return x.w > 0; }).length > 1) {
      s.rows.forEach(function (r) { var k = r.t + (tx > 0 && ira > 0 ? r.acct === "ira" ? " IRA" : " taxable" : ""); if (r.w > 0) by[k] = (by[k] || 0) + r.w; });
      return " (" + Object.keys(by).map(function (k) { return pct(by[k]) + " " + k; }).join(" + ") + ")";
    }
    return tx > 0 && ira > 0 ? " (" + pct(tx) + " taxable + " + pct(ira) + " IRA)" : "";
  }
  /* For a taxable sale: the same stock's shares in an IRA, from one of evaluate()'s stocks. "" when there are none. */
  function iraAlso(s) {
    var x = s ? s.rows.filter(function (r) { return r.acct === "ira" && r.sh > 0; }) : [];
    if (!x.length) return "";
    var n = x.reduce(function (a, r) { return a + r.sh; }, 0), one = n === 1;
    var g = x.every(function (r) { return r.cost > 0; }) ? x.reduce(function (a, r) { return a + r.value - r.sh * r.cost; }, 0) : 0;
    return "You also hold " + +n.toFixed(4) + (one ? " share" : " shares") + " in your IRA" + (Math.abs(g) >= 0.5 ? (g > 0 ? ", up " : ", down ") + usd(Math.abs(g)) : "") + ". " +
      (one ? "It is not part of this sale, and selling it" : "They are not part of this sale, and selling them") + " there would not be taxed.";
  }
  function evaluate(p) {
    var YOUR = whose(p.starting), L = Object.assign({}, DEFAULT_LIMITS, p.limits), rows = [], invested = 0;
    (p.holdings || []).forEach(function (h, idx) {
      var t = (h.t || "").toUpperCase(), d = DATA && DATA.tickers[t];
      var ovr = +h.ovr > 0 ? +h.ovr : 0, price = ovr || (d ? d.close : 0), sh = +h.sh || 0, cost = +h.cost || 0;
      var fallback = !price;
      var value = sh * (price || cost);
      invested += value;
      rows.push({ idx: idx, t: t, sh: sh, cost: cost, acq: h.acq, acct: h.acct || "taxable", price: price, fallback: fallback, value: value,
        // A typed price always wins; close keeps the bundle's latest close so the table can show it beside the typed one.
        close: d && d.close > 0 ? d.close : null, ovrUsed: ovr > 0, short: !!(d && d.short), n: d ? d.n : null,
        role: roleOf(h.role), tgt: tgtRange(h.tgtLo, h.tgtHi),
        rules: Array.isArray(h.rules) ? h.rules : [], sector: d ? d.sector : "Unknown", name: d ? d.name : "", adv: d && d.adv != null ? d.adv : null, advPct: d && d.adv ? sh / d.adv : null, vol: d && d.vol != null ? d.vol : null, maxdd: d && d.maxdd != null ? d.maxdd : null, hasData: !!d });
    });
    var total = invested + (+p.cash || 0), splits = (p.strategy || {}).etfSplits;
    rows.forEach(function (r) { r.split = splitOf(splits, r.t); });
    /* Equity everywhere: with a loan, every weight is a share of equity (holdings + cash - loan). With no loan, or
       when the loan is larger than everything (equity at or below 0), weights stay shares of holdings + cash. */
    var mg = p.margin || {}, loan = Math.max(0, parseFloat(mg.loan) || 0), maint = okMaint(mg.maint) ? +mg.maint / 100 : 0.3, rate = Math.max(0, parseFloat(mg.rate) || 0);
    var equity = total - loan, base = loan > 0 && equity > 0 ? equity : total;
    rows.forEach(function (r) { r.w = base ? r.value / base : 0; });
    var stocks = byStock(rows);
    // A target is for the whole stock, so each row's target is checked against the stock's total.
    stocks.forEach(function (s) { s.rows.forEach(function (r) { r.drift = drift(s.w, r.tgt); }); });
    var OF = base !== total ? "of your equity" : "of the portfolio";
    var sectors = {};
    rows.forEach(function (r) { addSector(sectors, r.sector, r.w, r.split); });
    var assumed = false;
    var pv = portVol(rows.map(function (r) { return { t: r.t, w: r.w, vol: r.vol }; }), function () { assumed = true; });
    var flags = [], through = lookThrough(rows, base), direct = {};
    stocks.forEach(function (r) {
      if (overStock(r.w, L.maxStock) && !isBroad(r.t)) {
        var f = { lvl: "bad", k: "stock", t: r.t, msg: r.name + " is " + pct(r.w) + " " + OF + acctParts(r) + ", over " + YOUR + L.maxStock + "% per-stock limit." }, x = throughOf(through, r.t);
        if (x) { f.msg += throughAlso(x, "is"); f.w = x.total; }
        direct[stockKey(r.t)] = 1; flags.push(f);
      }
      byTicker(r.rows).forEach(function (x) {
        if (x.maxdd != null && -x.maxdd > L.ddBudget / 100) flags.push({ lvl: "warn", k: "dd", t: x.t, msg: x.t + " fell " + pct(-x.maxdd, 0) + " peak to trough in the last year, past " + YOUR + L.ddBudget + "% review point." });
      });
    });
    through.forEach(function (x) { if (!direct[stockKey(x.t)] && overStock(x.total, L.maxStock)) flags.push({ lvl: "bad", k: "through", t: x.t, w: x.total, msg: throughMsg(x, "is", OF, L.maxStock, YOUR) }); });
    var splitSeen = {};
    rows.forEach(function (r) {
      if (r.split && r.split.sum > 100 && !splitSeen[r.t]) { splitSeen[r.t] = 1; flags.push({ lvl: "warn", k: "split", t: r.t, msg: r.t + "'s sector split adds up to " + +r.split.sum.toFixed(2) + "%, so each share is scaled down to make 100%. Check the split in the Strategy panel." }); }
    });
    // A broad fund with no split sits in a sector of its own, which says nothing about where its money is.
    var toSplit = function (s) { var f = byTicker(rows).filter(function (r) { return s === r.sector && r.w > 0 && isBroad(r.t) && !(splitOf(splits, r.t) && splitOf(splits, r.t).sum >= 100); }).map(function (r) { return r.t; }); return f.length ? " Type " + f.join(" and ") + "'s sector split under Limits and strategy, and the money counts in the sectors it is really in." : ""; };
    Object.keys(sectors).forEach(function (s) {
      if (s !== "Unknown" && sectors[s] > L.maxSector / 100) flags.push({ lvl: "bad", k: "sector", s: s, msg: s + " is " + pct(sectors[s]) + " " + OF + ", over " + YOUR + L.maxSector + "% sector limit." + toSplit(s) });
    });
    /* Margin-call math on taxable holdings only (an IRA cannot be margined). Cash in the account offsets the loan,
       as a broker's debit balance does. A call comes when account equity falls under maint x taxable holdings:
       mvT(1 - d)(1 - maint) = loan - cash, so d = 1 - debit / ((1 - maint) mvT). */
    var cashN = (+p.cash || 0) - (+p.iraCash || 0), mvT = 0, secT = {}, bSum = 0;
    rows.forEach(function (r) { if (r.acct !== "ira" && r.value > 0) { mvT += r.value; addSector(secT, r.sector, r.value, r.split); var b = r.hasData ? pwBeta(r.t) : null; bSum += r.value * (b == null ? 1 : b); } });
    var debit = loan - cashN, acctEquity = mvT + cashN - loan, cushion = acctEquity - maint * mvT;
    var dropToCall = loan > 0 && debit > 0 && mvT > 0 ? 1 - debit / ((1 - maint) * mvT) : null, beta = mvT > 0 ? bSum / mvT : null;
    var sectorDropToCall = {};
    Object.keys(sectors).forEach(function (s) {
      var S = secT[s] || 0, x = dropToCall == null || !(S > 0) ? null : (mvT - debit / (1 - maint)) / S;
      sectorDropToCall[s] = x == null || x > 1 ? null : x;
    });
    var margin = { loan: loan, maint: maint * 100, rate: rate, equity: equity, leverage: equity > 0 ? invested / equity : null, mvT: mvT, acctEquity: acctEquity, cushion: cushion,
      dropToCall: dropToCall, beta: beta, indexDropToCall: dropToCall != null && beta > 0 ? dropToCall / beta : null, sectorDropToCall: sectorDropToCall,
      sectorsOfEquity: Object.assign({}, sectors), interest: loan * rate / 100 };
    if (loan > 0 && equity <= 0) flags.push({ lvl: "bad", k: "margin", msg: "Your margin loan of " + usd(loan) + " is more than your holdings plus cash, so your equity is negative (" + usd(equity) + "). Weights here use holdings plus cash." });
    else if (loan > 0 && mvT > 0 && cushion < 0) flags.push({ lvl: "bad", k: "margin", msg: "Account equity is " + pct(acctEquity / mvT) + " of your taxable holdings, under " + YOUR + margin.maint + "% maintenance requirement: this is a margin call now." });
    else if (dropToCall != null && dropToCall < L.ddBudget / 100) flags.push({ lvl: "warn", k: "margin", msg: "A " + pct(dropToCall) + " fall in your taxable holdings would bring a margin call, less than the " + L.ddBudget + "% fall at which you review a stock." });
    stocks.forEach(function (s) {
      var said = {};
      s.rows.forEach(function (r) {
        if (r.drift !== "under" && r.drift !== "over") return;
        var msg = driftMsg(s.name, s.w, r.drift, r.tgt, OF);
        if (!said[msg]) { said[msg] = 1; flags.push({ lvl: "warn", k: "drift", t: s.t, msg: msg }); }
      });
    });
    var st = p.strategy || {}, targets = st.sectorTargets || {}, sectorDrift = {}, sectorTgt = {}, known = {};
    // Sector names a target can match: the ones held, then every one in the price data. "Unknown" is not a sector.
    Object.keys(sectors).concat(DATA ? Object.keys(DATA.tickers).map(function (t) { return DATA.tickers[t].sector; }) : []).forEach(function (s) {
      if (s && s !== "Unknown" && !(secKey(s) in known)) known[secKey(s)] = s;
    });
    Object.keys(targets).forEach(function (name) {
      var s = known[secKey(name)];
      if (!s) {
        // Without price data no unheld sector is known, so say nothing rather than call every target a typo.
        if (DATA) flags.push({ lvl: "info", k: "sectorname", s: name, msg: "Your sector target \"" + name + "\" matches no sector in the price data, so it is not checked. Use a name from the By sector list, such as Technology." });
        return;
      }
      if (s in sectorDrift) return; // the same sector targeted twice ("Technology" and "technology"): the first one counts
      var a = Array.isArray(targets[name]) ? targets[name] : [], g = tgtRange(a[0], a[1]), w = sectors[s] || 0, d = drift(w, g);
      if (d == null) return;
      sectorDrift[s] = d; sectorTgt[s] = g;
      if (d !== "in") flags.push({ lvl: "warn", k: "drift", s: s, msg: driftMsg(s, w, d, g, OF) });
    });
    var pairs = [], parent = stocks.map(function (_, k) { return k; });
    var root = function (k) { while (parent[k] !== k) { parent[k] = parent[parent[k]]; k = parent[k]; } return k; };
    for (var i = 0; i < stocks.length; i++) for (var j = i + 1; j < stocks.length; j++) {
      var c = stocks[i].t && stocks[j].t ? rho(stocks[i].t, stocks[j].t) : null;
      if (c != null && c > L.maxCorr) { if (!isBroad(stocks[i].t) && !isBroad(stocks[j].t)) parent[root(i)] = root(j); pairs.push({ a: stocks[i].t, b: stocks[j].t, c: c }); flags.push({ lvl: "warn", k: "corr", t: stocks[i].t, t2: stocks[j].t, msg: stocks[i].t + " and " + stocks[j].t + " move together (correlation " + c.toFixed(2) + ", limit " + L.maxCorr + "). Holding both is closer to one bet." }); }
    }
    /* Correlated clusters: holdings linked by a correlation over maxCorr, chained (A-B and B-C make A, B, C one
       group). A group of two or more whose combined weight passes the per-stock limit is one bet in disguise.
       A broad fund is in no group: the stocks it shares with the group are already counted one by one. */
    var groups = {}, clusters = [];
    stocks.forEach(function (r, k) { if (r.t) (groups[root(k)] = groups[root(k)] || []).push(r); });
    Object.keys(groups).forEach(function (g) {
      var m = groups[g]; if (m.length < 2) return;
      m.sort(function (a, b) { return b.w - a.w || (a.t < b.t ? -1 : a.t > b.t ? 1 : 0); });
      clusters.push({ ts: m.map(function (r) { return r.t; }), w: m.reduce(function (a, r) { return a + r.w; }, 0) });
    });
    clusters.sort(function (a, b) { return b.w - a.w; });
    clusters.forEach(function (cl) {
      if (cl.w > L.maxStock / 100) flags.push({ lvl: "warn", k: "cluster", ts: cl.ts, msg: cl.ts.join(", ") + " move together (linked by correlations over " + L.maxCorr + ") and add up to " + pct(cl.w) + " " + OF + ", over " + YOUR + L.maxStock + "% per-stock limit. Size them as one position." });
    });
    // Effective number of positions over holdings only: each weight is a share of the invested amount, so cash does not count.
    var ss = 0; stocks.forEach(function (r) { if (invested > 0 && r.value > 0) { var x = r.value / invested; ss += x * x; } });
    var effN = ss > 0 ? 1 / ss : null;
    if (pv != null && pv > L.volBudget / 100) flags.push({ lvl: "bad", k: "vol", msg: "The portfolio's typical swing is " + pct(pv) + " a year, over " + YOUR + L.volBudget + "% limit." });
    stocks.forEach(function (r) {
      var co = companyFor(r.t), said = {};
      if (!co) return;
      r.rows.forEach(function (x) {
        evalRules(x.rules, co).forEach(function (e) {
          var msg = r.t + ": your rule \"" + e.label + "\" is true (latest " + fmtM(e.latest, e.def) + ").";
          if (e.status === "tripped" && !said[msg]) { said[msg] = 1; flags.push({ lvl: "bad", k: "rule", t: r.t, msg: msg }); }
        });
      });
      co.flags.forEach(function (f) { flags.push({ lvl: f.lvl === "info" ? "info" : "warn", k: "filing", t: r.t, msg: r.t + ": " + f.msg }); });
    });
    byTicker(rows).forEach(function (r) { if (!r.hasData && r.t) flags.push({ lvl: "warn", k: "nodata", t: r.t, msg: r.t + " has no price data. " + (fromFile() ? "Add it to watchlist.csv" : "Use Get real prices at the top of the page") + ", or enter a price override." }); });
    return { rows: rows, stocks: stocks, total: total, invested: invested, sectors: sectors, pv: pv, assumed: assumed, flags: flags, pairs: pairs, sectorDrift: sectorDrift, sectorTgt: sectorTgt, clusters: clusters, effN: effN, base: base, margin: margin, through: through, splits: splits || {} };
  }
  /* stress (0 to 1) moves every pairwise correlation that far toward 1: rho' = rho + stress x (1 - rho). */
  function stressRho(r, stress) { return r + (stress || 0) * (1 - r); }
  function portVol(items, onAssume, stress) {
    var use = items.filter(function (x) { return x.vol != null && x.w > 0; });
    if (!use.length) return null;
    var s = 0;
    for (var i = 0; i < use.length; i++) for (var j = 0; j < use.length; j++) {
      var r = rho(use[i].t, use[j].t);
      if (r == null) { r = 0.5; if (onAssume) onAssume(); }
      s += use[i].w * use[j].w * stressRho(r, stress) * use[i].vol * use[j].vol;
    }
    return Math.sqrt(Math.max(0, s));
  }

  /* ============ tabs ============ */
  var TABS = ["portfolio", "decide", "screen", "journal"];
  function showTab(name) {
    if (TABS.indexOf(name) < 0) name = "portfolio";
    TABS.forEach(function (t) {
      $("p-" + t).hidden = t !== name;
      $("t-" + t).setAttribute("aria-selected", t === name ? "true" : "false");
    });
    $("summary").hidden = $("who").hidden = name !== "portfolio";
    try { history.replaceState(null, "", "#" + name); } catch (e) { /* ignore */ }
    if (name === "decide") renderDecide();
    if (name === "screen") renderScreen();
    if (name === "journal") renderJournal();
  }

  /* Sections of the page. They start closed when there are holdings, so whatever needs the user inside one opens it first. */
  function openSec(id) { $(id).open = true; }

  /* ============ portfolio tab ============ */
  function renderTickerList() {
    $("tickers").innerHTML = DATA ? Object.keys(DATA.tickers).map(function (t) { return '<option value="' + esc(t) + '">' + esc(DATA.tickers[t].name) + "</option>"; }).join("") : "";
  }
  function renderHoldings() {
    var d = derive(), t = $("holdings");
    /* On a narrow screen the table is drawn as cards, and each cell shows its own label. The roles keep it a table for a screen reader. */
    var cell = function (label, cls) { return '<td role="cell"' + (cls ? ' class="' + cls + '"' : "") + (label ? ' data-label="' + label + '"' : "") + ">"; };
    if (!state.holdings.length) { t.innerHTML = '<tbody><tr><td class="empty">No holdings yet. Add one, import a CSV, or load the example (made-up positions on demo or real tickers, not yours).</td></tr></tbody>'; return; }
    t.innerHTML = "<thead role=\"rowgroup\"><tr role=\"row\"><th role=\"columnheader\">Ticker</th><th role=\"columnheader\" class=\"num\">Shares</th><th role=\"columnheader\" class=\"num\" title=\"Shares x price. Type a value to set the share count at today's price.\">Market value $</th><th role=\"columnheader\" class=\"num\">Avg cost $</th><th role=\"columnheader\">Acquired</th><th role=\"columnheader\">Account</th><th role=\"columnheader\" class=\"num\">Price $</th><th role=\"columnheader\" class=\"num\" title=\"Mean daily shares traded over the last 30 trading days\">Avg daily vol (30d)</th><th role=\"columnheader\" class=\"num\" title=\"Your shares as a share of one typical day's volume\">Position % of vol</th><th role=\"columnheader\" class=\"num\" data-tip='weight'>Weight</th><th role=\"columnheader\" data-tip='role'>Role</th><th role=\"columnheader\" data-tip='target'>Target %</th><th role=\"columnheader\"></th></tr></thead><tbody role=\"rowgroup\">" +
      state.holdings.map(function (h, i) {
        var r = d.rows[i];
        return "<tr role=\"row\">" + cell("Ticker") + "<input class=\"holdings-input\" list=\"tickers\" data-f=\"t\" data-i=\"" + i + "\" value=\"" + esc(h.t) + "\" aria-label=\"Ticker\"></td>" +
          cell("Shares", "num") + "<input class=\"holdings-input\" type=\"number\" min=\"0\" step=\"any\" data-f=\"sh\" data-i=\"" + i + "\" value=\"" + esc(h.sh) + "\" aria-label=\"Shares\"></td>" +
          cell("Market value $", "num") + "<input class=\"holdings-input mv\" type=\"number\" min=\"0\" step=\"0.01\" data-f=\"mv\" data-i=\"" + i + "\" value=\"" + (r.value ? r.value.toFixed(2) : "") + "\" aria-label=\"Market value\"></td>" +
          cell("Avg cost $", "num") + "<input class=\"holdings-input\" type=\"number\" min=\"0\" step=\"0.01\" data-f=\"cost\" data-i=\"" + i + "\" value=\"" + esc(h.cost) + "\" aria-label=\"Average cost\"></td>" +
          cell("Acquired") + "<input class=\"holdings-input wide\" type=\"date\" data-f=\"acq\" data-i=\"" + i + "\" value=\"" + esc(h.acq) + "\" aria-label=\"Acquired\"></td>" +
          cell("Account") + "<select data-f=\"acct\" data-i=\"" + i + "\" aria-label=\"Account\"><option value=\"taxable\"" + (h.acct !== "ira" ? " selected" : "") + ">Taxable</option><option value=\"ira\"" + (h.acct === "ira" ? " selected" : "") + ">IRA / 401k</option></select></td>" +
          cell("Price $", "num") + "<input class=\"holdings-input\" type=\"number\" min=\"0\" step=\"0.01\" data-f=\"ovr\" data-i=\"" + i + "\" value=\"" + esc(h.ovr) + "\" placeholder=\"" + (r.price && !(+h.ovr > 0) ? r.price.toFixed(2) : "none") + "\" aria-label=\"Price override\">" +
            ovrNote(r) + "</td>" +
          cell("Daily vol (30d)", "num") + compact(r.adv) + "</td>" + cell("% of daily vol", "num") + pctSmall(r.advPct) + "</td>" + cell("Weight", "num") + pct(r.w) + "</td>" +
          cell("Role") + "<select data-f=\"role\" data-i=\"" + i + "\" aria-label=\"Role\">" + roleOptions(roleOf(h.role)) + "</select></td>" +
          cell("Target %", "tgt-pair") + "<input class=\"holdings-input tgt\" type=\"number\" min=\"0\" max=\"100\" step=\"any\" data-f=\"tgtLo\" data-i=\"" + i + "\" value=\"" + esc(h.tgtLo == null ? "" : h.tgtLo) + "\" aria-label=\"Lowest target weight %\"> \u2013 " +
          "<input class=\"holdings-input tgt\" type=\"number\" min=\"0\" max=\"100\" step=\"any\" data-f=\"tgtHi\" data-i=\"" + i + "\" value=\"" + esc(h.tgtHi == null ? "" : h.tgtHi) + "\" aria-label=\"Highest target weight %\"></td>" +
          cell("", "hold-x") + "<button class=\"btn ghost small\" type=\"button\" data-del=\"" + i + "\" aria-label=\"Remove " + (esc(h.t) || "holding") + "\">×</button></td></tr>";
      }).join("") + "</tbody>";
    Array.prototype.forEach.call(t.querySelectorAll("[data-f]"), function (el) {
      el.addEventListener("change", function () {
        var i = +el.getAttribute("data-i"), f = el.getAttribute("data-f");
        if (f === "mv") {
          /* A typed market value sets the share count at the current price (or your cost when there is no price). */
          var row = derive().rows[i], px = row.price || row.cost, v = parseFloat(el.value);
          if (!(v >= 0) || !px) { toast("Needs a price or a cost to turn a market value into shares."); renderHoldings(); return; }
          state.holdings[i].sh = String(Math.round(v / px * 10000) / 10000);
        } else state.holdings[i][f] = f === "t" ? el.value.trim().toUpperCase() : el.value;
        saveState(); renderAll(true);
      });
    });
    Array.prototype.forEach.call(t.querySelectorAll("[data-del]"), function (el) {
      el.addEventListener("click", function () { state.holdings.splice(+el.getAttribute("data-del"), 1); saveState(); renderAll(); });
    });
  }
  function roleOptions(sel) {
    return '<option value=""' + (sel ? "" : " selected") + ">\u2014</option>" + ROLES.map(function (r) { return '<option value="' + r + '"' + (r === sel ? " selected" : "") + ">" + r.charAt(0).toUpperCase() + r.slice(1) + "</option>"; }).join("");
  }

  /* ============ strategy panel: horizon and sector targets ============ */
  /* Sectors a target can name: every sector in the price data and every sector held, without "Unknown" and
     without the ones already targeted (compared as evaluate() compares them, ignoring case and spaces). */
  function sectorChoices() {
    var taken = {}, seen = {}, out = [];
    Object.keys(state.strategy.sectorTargets).forEach(function (s) { taken[secKey(s)] = 1; });
    var all = (DATA ? Object.keys(DATA.tickers).map(function (t) { return DATA.tickers[t].sector; }) : []).concat(Object.keys(derive().sectors));
    all.forEach(function (s) { var k = s && secKey(s); if (s && s !== "Unknown" && !taken[k] && !seen[k]) { seen[k] = 1; out.push(s); } });
    return out.sort();
  }
  function renderStPick() {
    var el = $("st-pick"), keep = el.value, ch = sectorChoices();
    el.innerHTML = '<option value="">Choose\u2026</option>' + ch.map(function (s) { return '<option value="' + esc(s) + '">' + esc(s) + "</option>"; }).join("");
    if (ch.indexOf(keep) >= 0) el.value = keep;
  }
  /* Rebuilt only when a target is added or removed, or on load: rebuilding on every edit would move the cursor. */
  function renderStrategy() {
    var t = state.strategy.sectorTargets, names = Object.keys(t).sort(), v = function (x) { return esc(x == null ? "" : x); };
    $("horizon").value = state.strategy.horizon || "";
    $("sector-targets").innerHTML = names.length ? '<div class="table-scroll"><table class="st-table"><thead><tr><th>Sector</th><th class="num">Min %</th><th class="num">Max %</th><th></th></tr></thead><tbody>' +
      names.map(function (s) {
        var a = Array.isArray(t[s]) ? t[s] : [];
        return '<tr data-s="' + esc(s) + '"><td>' + esc(s) + '</td><td class="num"><input type="number" min="0" max="100" step="any" data-st-lo value="' + v(a[0]) + '" aria-label="' + esc(s) + ' lowest target %"></td>' +
          '<td class="num"><input type="number" min="0" max="100" step="any" data-st-hi value="' + v(a[1]) + '" aria-label="' + esc(s) + ' highest target %"></td>' +
          '<td><button class="btn ghost small" type="button" data-st-del aria-label="Remove the ' + esc(s) + ' target">\u00d7</button></td></tr>';
      }).join("") + "</tbody></table></div>" : '<p class="small-note">No sector targets yet.</p>';
    renderStPick();
    renderSplits();
  }
  /* Step 3c: ETF sector splits, one per ticker. Rebuilt only when a sector is added or removed, or on load. */
  function renderSplits() {
    var S = state.strategy.etfSplits, ts = Object.keys(S).sort(), rows = "";
    ts.forEach(function (t) {
      var x = S[t];
      Object.keys(x).sort().forEach(function (s) {
        rows += '<tr data-t="' + esc(t) + '" data-s="' + esc(s) + '"><td>' + esc(t) + "</td><td>" + esc(s) + '</td><td class="num"><input type="number" min="0" max="100" step="any" data-sp-pct value="' + esc(x[s] == null ? "" : x[s]) + '" aria-label="' + esc(t) + " share in " + esc(s) + ' %"></td>' +
          '<td><button class="btn ghost small" type="button" data-sp-del aria-label="Remove ' + esc(s) + " from the " + esc(t) + ' split">\u00d7</button></td></tr>';
      });
    });
    $("etf-splits").innerHTML = ts.length ? '<div class="table-scroll"><table class="st-table"><thead><tr><th>Fund</th><th>Sector</th><th class="num">Share %</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div><ul class="small-note">' + splitNotes() + "</ul>" :
      '<p class="small-note">No ETF splits yet.</p>';
    renderSpPick();
  }
  /* The fund choice lists held tickers; the sector choice lists every sector in the price data. */
  function renderSpPick() {
    var tk = $("sp-ticker"), sc = $("sp-sector"), keepT = tk.value, keepS = sc.value, seen = {}, held = [], secs = {};
    state.holdings.forEach(function (h) { var t = (h.t || "").toUpperCase(); if (t && !seen[t]) { seen[t] = 1; held.push(t); } });
    held.sort();
    if (DATA) Object.keys(DATA.tickers).forEach(function (t) { var s = DATA.tickers[t].sector; if (s && s !== "Unknown") secs[s] = 1; });
    tk.innerHTML = '<option value="">Choose\u2026</option>' + held.map(function (t) { return '<option value="' + esc(t) + '">' + esc(t) + "</option>"; }).join("");
    sc.innerHTML = '<option value="">Choose\u2026</option>' + Object.keys(secs).sort().map(function (s) { return '<option value="' + esc(s) + '">' + esc(s) + "</option>"; }).join("");
    if (held.indexOf(keepT) >= 0) tk.value = keepT;
    if (secs[keepS]) sc.value = keepS;
  }
  function bindSplits() {
    var S = function () { return state.strategy.etfSplits; };
    $("sp-add").addEventListener("click", function () {
      var t = $("sp-ticker").value, s = $("sp-sector").value, v = stEnd($("sp-pct").value);
      if (!t || !s) { toast("Choose a fund and a sector first."); return; }
      if (v === "" || !(v > 0)) { toast("Type a share above 0%."); return; }
      (S()[t] = S()[t] || {})[s] = Math.min(v, 100); $("sp-pct").value = ""; saveState(); renderSplits(); renderAll(true);
    });
    var box = $("etf-splits");
    box.addEventListener("change", function (e) {
      var tr = e.target.closest("tr[data-t]"); if (!tr || !e.target.hasAttribute("data-sp-pct")) return;
      var t = tr.getAttribute("data-t"), s = tr.getAttribute("data-s"); if (!S()[t]) return;
      S()[t][s] = stEnd(e.target.value); saveState(); renderAll(true);
      /* Only the notes are redrawn, so the cursor stays in its input. */
      var ul = box.querySelector("ul"); if (ul) ul.innerHTML = splitNotes();
    });
    box.addEventListener("click", function (e) {
      var b = e.target.closest("[data-sp-del]"); if (!b) return;
      var tr = b.closest("tr[data-t]"), t = tr.getAttribute("data-t");
      if (S()[t]) { delete S()[t][tr.getAttribute("data-s")]; if (!Object.keys(S()[t]).length) delete S()[t]; }
      saveState(); renderSplits(); renderAll(true);
    });
  }
  /* One line per fund: how much is typed, and where the rest stays. */
  function splitNotes() {
    var S = state.strategy.etfSplits;
    return Object.keys(S).sort().map(function (t) {
      var own = DATA && DATA.tickers[t] ? DATA.tickers[t].sector : "Unknown", sp = splitOf(S, t), sum = sp ? +sp.sum.toFixed(2) : 0;
      return "<li>" + esc(t) + ": " + sum + "% typed" + (sum < 100 ? "; the other " + +(100 - sum).toFixed(2) + "% stays in " + esc(own) + "." : sum > 100 ? ", more than 100%, so each share is scaled down." : ".") + "</li>";
    }).join("");
  }
  /* A typed end is saved as a number, or "" when blank or not a number. */
  function stEnd(v) { v = String(v).trim(); var n = parseFloat(v); return v === "" || !isFinite(n) ? "" : n; }
  function bindStrategy() {
    $("horizon").addEventListener("change", function () { state.strategy.horizon = horizonOf($("horizon").value); startMonths(); saveState(); renderAll(true); });
    $("st-add").addEventListener("click", function () {
      var s = $("st-pick").value; if (!s) { toast("Choose a sector first."); return; }
      state.strategy.sectorTargets[s] = ["", ""]; saveState(); renderStrategy(); renderAll(true);
    });
    var box = $("sector-targets");
    box.addEventListener("change", function (e) {
      var tr = e.target.closest("tr[data-s]"), lo = e.target.hasAttribute("data-st-lo"); if (!tr || !(lo || e.target.hasAttribute("data-st-hi"))) return;
      var s = tr.getAttribute("data-s"), a = (state.strategy.sectorTargets[s] || ["", ""]).slice(0, 2);
      while (a.length < 2) a.push("");
      a[lo ? 0 : 1] = stEnd(e.target.value); state.strategy.sectorTargets[s] = a; saveState(); renderAll(true);
    });
    box.addEventListener("click", function (e) {
      var b = e.target.closest("[data-st-del]"); if (!b) return;
      delete state.strategy.sectorTargets[b.closest("tr[data-s]").getAttribute("data-s")]; saveState(); renderStrategy(); renderAll(true);
    });
  }
  /* Every bar in the Balance check is drawn to one scale: BAR_TOP is the weight at the right edge. Positions inside .bar-in stay
     in percent of the portfolio, and .bar-in is stretched to fit. */
  var BAR_TOP = 1;
  function barTop(ws) { return clamp(Math.ceil(Math.max.apply(null, ws) * 11) / 10, 0.1, 1); }
  /* g = a target range { lo, hi } in percent, or null. Drawn as a dashed band over the track; a missing end runs to 0 or 100. */
  /* was = the weight before a purchase being tried, or null. The purchase is its own piece at the end of the bar. */
  function bar(label, w, limit, over, g, was) {
    var band = g && (g.lo != null || g.hi != null) ? (function () { var a = g.lo == null ? 0 : g.lo, b = g.hi == null ? 100 : g.hi; return '<div class="bar-band" style="left:' + a + "%;width:" + (b - a) + '%" title="target ' + a + "\u2013" + b + '%"></div>'; })() : "";
    var end = clamp(w * 100, 0, 100), old = was == null ? end : clamp(was * 100, 0, end), red = over ? " over" : "";
    return '<div class="bar-row"><div class="bar-label">' + esc(label) + '</div><div class="bar-track"><div class="bar-in" style="width:' + 100 / BAR_TOP + '%"><div class="bar-fill' + red + '" style="width:' + old + '%"></div>' +
      (was == null ? "" : '<div class="bar-buy" style="left:' + old + "%;width:" + (end - old) + '%"></div>') + band +
      (limit ? '<div class="bar-limit" style="left:' + clamp(limit * 100, 0, 100) + '%" title="limit"></div>' : "") + '</div></div><div class="bar-val">' + pct(w) + (was == null ? "" : '<span class="bar-was">' + (was > 0 ? "was " + pct(was) : "new") + "</span>") + '</div><div class="bar-note">' + (over ? "over" : "") + "</div></div>";
  }
  /* Under the stock bars: why a broad fund has no limit line, or what its holdings file would change. */
  function broadNote(d, L) {
    var held = d.stocks.filter(function (s) { return s.value > 0 && s.sector === "Broad Index"; }), yes = held.filter(function (s) { return isBroad(s.t); }), no = held.filter(function (s) { return !isBroad(s.t) && overStock(s.w, L.maxStock); });
    var say = function (l, one, many) { return l.length ? l.map(function (s) { return s.name; }).join(" and ") + (l.length > 1 ? many : one) : ""; };
    var t = [say(yes, " is a broad fund, so the stocks inside it are checked against the limit instead.", " are broad funds, so the stocks inside them are checked against the limit instead."),
      say(no, " is a broad index fund. Load its holdings file under Prices and data, and the stocks inside it are checked against the limit instead.", " are broad index funds. Load their holdings file under Prices and data, and the stocks inside them are checked against the limit instead.")].filter(Boolean).join(" ");
    return t ? '<p class="small-note" id="broad-note">' + esc(t) + "</p>" : "";
  }
  /* Stocks inside your funds: the ten largest (and any over the limit), then each held fund's date. */
  function throughHtml(d, L) {
    if (!ETF) return "";
    var held = {}, skip = ETF.skipped && typeof ETF.skipped === "object" ? ETF.skipped : {}, own = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
    d.rows.forEach(function (r) { if (r.t) held[r.t] = 1; });
    var fs = Object.keys(held).filter(function (t) { return own(ETF.funds, t) && ETF.funds[t]; }), no = Object.keys(held).filter(function (t) { return own(skip, t); });
    if (!fs.length && !no.length) return "";
    var show = d.through.filter(function (x, i) { return i < 10 || overStock(x.total, L.maxStock); }), more = d.through.length - show.length;
    var h = "<h3 data-tip='through'>Stocks inside your funds</h3>";
    if (show.length) h += '<div class="table-scroll"><table id="through-table"><thead><tr><th>Stock</th><th class="num">Direct</th><th>Through funds</th><th class="num">In all</th></tr></thead><tbody>' +
      show.map(function (x) { return '<tr data-t="' + esc(x.t) + '"><th scope="row">' + esc(x.name) + '</th><td class="num">' + (x.direct > 0 ? pct(x.direct) : "none") + "</td><td>" + esc(x.via.map(function (v) { return pct(v.w) + " " + v.f; }).join(", ")) + '</td><td class="num' + (overStock(x.total, L.maxStock) ? " neg" : "") + '">' + pct(x.total) + "</td></tr>"; }).join("") + "</tbody></table></div>";
    return h + '<p class="small-note" id="through-asof">' + (more > 0 ? more + " smaller ones are not shown. " : "") + "Holdings as of: " + fs.map(function (t) {
      var f = ETF.funds[t], age = daysSince(f.asOf);
      return esc(t + ": " + (f.asOf || "no date") + (f.count > 0 ? " (" + (+f.matched || 0) + " of " + f.count + " are on your watchlist)" : "") + (age > 200 ? ", old: run scripts/fetch_etf_holdings.py again" : ""));
    }).concat(no.map(function (t) { return esc(t + ": none (" + skip[t] + ")"); })).join("; ") + ". Only watchlist stocks listed in etf_isins.csv are counted, so you hold at least this much. Sectors use your typed split, not this list.</p>" + blindHtml(d, L);
  }
  function blindHtml(d, L) {
    var l = blindTo(d, L); if (!l.length) return "";
    return '<p class="small-note" id="through-blind">' + esc(l.map(function (x) { return x.name; }).join(", ") + " may also be inside " + l[0].funds.join(" or ") + ", and this file can't tell. To count " + (l.length > 1 ? "them" : "it") + ", add " + (l.length > 1 ? "their ISINs" : "its ISIN") + " to etf_isins.csv and run scripts/fetch_etf_holdings.py again.") + "</p>";
  }
  /* The holdings that are more than an empty row from Add holding. */
  function filled() { return state.holdings.filter(function (h) { return h.t || +h.sh || +h.cost || +h.ovr; }); }
  function renderBalance() {
    var d = derive(), L = state.limits, el = $("balance"), b = renderBuy(d), e = b ? b.e : d;   // e: with the purchase, for the bars only
    renderWho(); renderSummary(d); renderReport(d); renderMoves(e, b); el.hidden = !filled().length; $("n-holdings").textContent = filled().length || "";
    if (!d.rows.length) { el.innerHTML = "<h2>Balance check</h2><p class=\"empty\">Add holdings to see how they sit against " + mine() + "limits.</p>"; return; }
    var anyBand = d.rows.some(function (r) { return r.tgt.lo != null || r.tgt.hi != null; }) || Object.keys(d.sectorTgt).length > 0;
    var h = "<h2>Balance check</h2><p class=\"small-note bar-key\">The line across each bar is " + mine() + "limit." + (anyBand ? " Dashed box = your target range." : "") +
      (b ? ' <span class="key"><span class="key-buy"></span>Your purchase. It is on the bars only.</span>' : "") + "</p>";
    var ends = function (g) { return !g || (g.lo == null && g.hi == null) ? 0 : (g.hi == null ? g.lo : g.hi) / 100; };
    BAR_TOP = barTop([L.maxStock / 100, L.maxSector / 100].concat(e.stocks.map(function (x) { return x.w; }), Object.keys(e.sectors).map(function (k) { return e.sectors[k]; }), d.rows.map(function (r) { return ends(r.tgt); }), Object.keys(d.sectorTgt).map(function (k) { return ends(d.sectorTgt[k]); })));
    // What the purchase adds to comes first, so it is in view however many bars there are.
    var was = function (now, old) { return b && now > old + 1e-9 ? old : null; }, first = function (x, y) { return (y.was != null) - (x.was != null) || y.w - x.w; };
    var stocks = e.stocks.map(function (s) { var o = stockOf(d, s.t); return { s: s, w: s.w, was: b && sameStock(s.t, b.t) ? was(s.w, o ? o.w : 0) : null }; }).sort(first);
    h += "<div class=\"grid even\"><div><h3>By stock</h3><div class=\"bars\">" + stocks.map(function (x) {
      var s = x.s; return bar(s.name || "?", s.w, isBroad(s.t) ? 0 : L.maxStock / 100, overStock(s.w, L.maxStock) && !isBroad(s.t), (s.rows.filter(function (r) { return r.tgt.lo != null || r.tgt.hi != null; })[0] || s.rows[0]).tgt, x.was);
    }).join("") + "</div>" + broadNote(e, L);
    // Held sectors, then targeted sectors you do not hold (at 0%), so every target has a bar to show against.
    var secs = Object.keys(e.sectors).concat(Object.keys(e.sectorTgt).filter(function (s) { return !(s in e.sectors); })).map(function (s) { var w = e.sectors[s] || 0; return { s: s, w: w, was: was(w, d.sectors[s] || 0) }; }).sort(first);
    h += "</div><div><h3>By sector</h3><div class=\"bars\">" + secs.map(function (x) { return bar(x.s, x.w, L.maxSector / 100, x.s !== "Unknown" && x.w > L.maxSector / 100, e.sectorTgt[x.s], x.was); }).join("") + "</div>";
    if ((+state.cash) > 0) h += "<p class=\"small-note\">Cash is " + pct((+state.cash) / d.base) + " of the portfolio and counts as zero volatility.</p>";
    h += "</div></div>" + throughHtml(d, L);
    var lim = d.flags.filter(function (f) { return f.k !== "filing" && f.k !== "rule" && !isTargetFlag(f); }), fl = d.flags.filter(function (f) { return f.k === "filing" || f.k === "rule"; }), tg = d.flags.filter(isTargetFlag);
    h += "<div class=\"grid even\"><div><h3>Limit flags</h3>";
    h += lim.length ? '<ul class="flags">' + lim.map(function (f) { return '<li class="' + f.lvl + '">' + esc(f.msg) + "</li>"; }).join("") + "</ul>" : '<ul class="flags"><li class="good">Every limit you set is met.</li></ul>';
    if (tg.length) h += "<h3 style=\"margin-top:14px\" data-tip='target'>Against your targets</h3><ul class=\"flags\">" + tg.map(function (f) { return '<li class="' + f.lvl + '">' + esc(f.msg) + "</li>"; }).join("") + "</ul>";
    h += "</div><div><h3>Risk</h3><dl class=\"stats\" style=\"margin-top:10px\"><dt data-tip='vol'>Typical swing in a year</dt><dd class=\"" + (d.pv != null && d.pv > L.volBudget / 100 ? "neg" : "") + "\">" + (d.pv != null ? pct(d.pv) + " vs " + mine() + L.volBudget + "% limit" : "n/a") + "</dd>" +
      "<dt data-tip='corr'>Pairs over correlation limit</dt><dd class=\"" + (d.pairs.length ? "amb" : "") + "\">" + d.pairs.length + "</dd>" +
      "<dt data-tip='effN'>Acts like this many equal holdings</dt><dd>" + (d.effN != null ? d.effN.toFixed(2) + " of " + d.stocks.filter(function (r) { return r.value > 0; }).length : "n/a") + "</dd>" +
      "<dt data-tip='cluster'>Groups that move together</dt><dd class=\"" + (d.clusters.some(function (c) { return c.w > L.maxStock / 100; }) ? "amb" : "") + "\">" + (d.clusters.length ? d.clusters.map(function (c) { return esc(c.ts.join(" + ")) + " (" + pct(c.w) + ")"; }).join("; ") : "none") + "</dd></dl>";
    if (d.margin.loan > 0) {
      var m = d.margin, secs2 = Object.keys(m.sectorDropToCall).filter(function (s) { return s !== "Unknown"; });
      h += "<h3 style=\"margin-top:14px\">Margin</h3><dl class=\"stats\" style=\"margin-top:10px\">" +
        "<dt data-tip='equity'>Equity</dt><dd class=\"" + (m.equity <= 0 ? "neg" : "") + "\">" + usd(m.equity) + "</dd>" +
        "<dt data-tip='leverage'>Leverage</dt><dd>" + (m.leverage != null ? m.leverage.toFixed(2) + "\u00d7" : "n/a") + "</dd>" +
        "<dt data-tip='cushion'>Cushion before a call</dt><dd class=\"" + (m.cushion < 0 ? "neg" : "") + "\">" + usd(m.cushion) + "</dd>" +
        "<dt data-tip='dropToCall'>Market drop to a margin call</dt><dd class=\"" + (m.dropToCall != null && m.dropToCall < state.limits.ddBudget / 100 ? "amb" : "") + "\">" + (m.dropToCall == null ? "none: cash covers the loan" : m.dropToCall < 0 ? "a call now" : pct(m.dropToCall)) + "</dd>" +
        "<dt data-tip='indexDrop'>Index (SPY) drop to a call</dt><dd>" + (m.indexDropToCall == null ? "n/a" : m.indexDropToCall < 0 ? "a call now" : (m.indexDropToCall >= 1 ? "more than 100%: the index alone cannot bring a call" : pct(m.indexDropToCall)) + " (beta " + m.beta.toFixed(2) + ")") + "</dd>" +
        "<dt data-tip='sectorDrop'>One sector alone, drop to a call</dt><dd>" + (secs2.length ? secs2.map(function (s) { var x = m.sectorDropToCall[s]; return esc(s) + " " + (x == null ? "none" : x < 0 ? "a call now" : pct(x)); }).join(", ") : "n/a") + "</dd>" +
        (m.rate > 0 ? "<dt data-tip='interest'>Interest a year</dt><dd>" + usd(m.interest) + " at " + m.rate + "%</dd>" : "") + "</dl>" +
        "<p class=\"small-note\">With a loan, every weight above is a share of your equity (" + usd(m.equity) + "), so they add up to more than 100%. The margin-call math uses taxable holdings only (" + usd(m.mvT) + "), and cash offsets the loan. It assumes one " + m.maint + "% maintenance rate and no forced sales before the call; brokers can raise requirements without notice, so treat the drop to a call as a best case.</p>";
    }
    if (d.assumed) h += "<p class=\"small-note\">Some pairs had no correlation data and were assumed at 0.5.</p>";
    byTicker(d.rows).forEach(function (r) {
      if (r.short) h += "<p class=\"small-note\">" + esc(r.t) + "'s volatility is from " + r.n + " days of trading since it listed, so treat it as rough.</p>";
      if (r.w > 0 && r.vol == null) h += "<p class=\"small-note\">" + esc(r.t) + " is left out of the portfolio volatility estimate (no volatility figure yet).</p>";
    });
    if (fl.length) h += "<h3 style=\"margin-top:14px\">From filings and your thesis rules</h3><ul class=\"flags\">" + fl.map(function (f) { return '<li class="' + f.lvl + '">' + esc(f.msg) + "</li>"; }).join("") + "</ul>";
    h += "</div></div>";
    el.innerHTML = h;
  }

  /* ============ how to use ============ */
  function bindHowTo() {
    var btn = $("how-open"), box = $("howto"), set = function (on) { box.hidden = !on; btn.setAttribute("aria-expanded", on ? "true" : "false"); };
    btn.addEventListener("click", function () { set(box.hidden); if (!box.hidden) { box.scrollIntoView({ block: "nearest" }); $("how-h").focus({ preventScroll: true }); } });
    box.addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      if (b.id === "how-close") { set(false); btn.focus(); return; }
      var to = b.getAttribute("data-go"); if (!to) return;
      if (to === "prices") { if (!pr.open) $("get-prices").click(); $("prices-panel").scrollIntoView({ block: "start" }); return; }
      if (TABS.indexOf(to) >= 0) { showTab(to); $("p-" + to).scrollIntoView({ block: "start" }); $("t-" + to).focus({ preventScroll: true }); return; }
      showTab("portfolio"); openSec(to); $(to).scrollIntoView({ block: "start" }); $(to).querySelector("summary").focus({ preventScroll: true });
    });
  }

  /* ============ do they move together? ============ */
  var mv = { all: false, html: null, rest: "", max: 1 }, MV_MAX = 12;
  function rTxt(r) { return (Math.abs(r) < 0.005 ? 0 : r).toFixed(2).replace("-", "\u2212"); }
  /* In words. These describe the figure; they are not limits. */
  function rWords(r) { return r >= 0.8 ? "they move nearly in step" : r >= 0.5 ? "they often move the same way" : r >= 0.2 ? "they are loosely linked" : r > -0.2 ? "they barely move together" : "they tend to move in opposite directions"; }
  /* e: the portfolio the bars show, so a purchase being tried has its row. The figures are the ones the flags use. */
  function renderMoves(e, b) {
    var el = $("moves"), lim = state.limits.maxCorr, name = function (s) { return s.name || s.t; }, held = e.stocks.filter(function (s) { return s.t && s.value > 0; });
    var on = held.filter(function (s) { return CIDX[s.t] != null; }), off = held.filter(function (s) { return CIDX[s.t] == null; });
    el.hidden = on.length < 2; if (el.hidden) { el.innerHTML = ""; mv.html = null; return; }
    var isBuy = function (s) { return !!b && sameStock(s.t, b.t); };
    on.sort(function (x, y) { return y.w - x.w; });
    var ps = [], me = on.filter(isBuy);
    on.forEach(function (x, i) { on.slice(0, i).forEach(function (y) { var r = rho(x.t, y.t); if (r != null) ps.push({ r: r, a: name(y), b: name(x), buy: isBuy(x) || isBuy(y) }); }); });
    ps.sort(function (x, y) { return y.r - x.r; });
    // The stock being bought is the last row, so its figures against everything else read straight across.
    var hi = ps[0], lo = ps[ps.length - 1], L = mine() + lim + " limit", rest = on.filter(function (s) { return !isBuy(s); }), rows = (mv.all ? rest : rest.slice(0, MV_MAX)).concat(me), tight = rows.length > MV_MAX + 1;
    var top = ps.filter(function (p) { return !me.length || p.buy; }).slice(0, 5);
    mv.max = lim; mv.rest = !hi ? "No pair has enough shared price history to compare." : "Closest: " + hi.a + " and " + hi.b + " at " + rTxt(hi.r) + ", " + (hi.r > lim ? "over " : "within ") + L + "." + (lo.a !== hi.a || lo.b !== hi.b ? " Least alike: " + lo.a + " and " + lo.b + " at " + rTxt(lo.r) + "." : "");
    var h = '<h2 data-tip="corr">Do they move together?</h2><p id="mv-say" class="mv-say" role="status">' + esc(mv.rest) + "</p>" +
      '<div class="mv-cols"><div class="mv-left"><div class="table-scroll" id="mv-scroll" tabindex="0" role="region" aria-label="Correlation between your holdings"><table id="mv-grid"' + (tight ? ' class="tight"' : "") + "><tbody><tr><td></td>" + rows.slice(0, -1).map(function (s) { return '<th scope="col"><span>' + esc(name(s)) + "</span></th>"; }).join("") + "</tr>" +
      rows.map(function (s, k) {
        return !k ? "" : '<tr><th scope="row">' + esc(name(s)) + (isBuy(s) ? ' <span class="mv-buy">buying</span>' : "") + "</th>" + rows.slice(0, k).map(function (o) {
          var r = rho(s.t, o.t); if (r == null) return '<td class="none" title="Not enough shared price history">n/a</td>';
          return '<td data-a="' + esc(s.t) + '" data-b="' + esc(o.t) + '"' + (r > lim ? ' class="over"' : "") + ' style="--r:' + Math.round(clamp(r, 0, 1) * 100) + '"><span>' + rTxt(r) + "</span></td>";
        }).join("") + "</tr>";
      }).join("") + "</tbody></table></div>" +
      '<p class="small-note mv-key"><span>0 unrelated</span><span class="mv-ramp" aria-hidden="true"></span><span>1 in lockstep</span><span class="mv-over"><span aria-hidden="true"></span>over ' + L + "</span></p>" +
      (rest.length > MV_MAX ? '<button class="btn ghost small" id="mv-all" type="button">' + (mv.all ? "Show the " + MV_MAX + " largest" : "Show all " + rest.length) + "</button>" : "") +
      '</div><div class="mv-top"><h3>' + (me.length ? esc(name(me[0])) + " and what you own" : "Closest pairs") + "</h3><ol>" + top.map(function (p) { return "<li><span>" + esc(!me.length ? p.a + " and " + p.b : p.a === name(me[0]) ? p.b : p.a) + "</span><b" + (p.r > lim ? ' class="neg"' : "") + ">" + rTxt(p.r) + (p.r > lim ? " over" : "") + "</b></li>"; }).join("") + "</ol></div></div>" +
      (off.length ? '<p class="small-note">Not in the grid: ' + esc(off.map(name).join(", ")) + ", because there is no price history.</p>" : "");
    if (h !== mv.html) { mv.html = h; el.innerHTML = h; holdSay(); }   // drawn again only when something changed
  }
  function pairSay(a, b) {
    var r = rho(a, b); if (r == null) return mv.rest;
    return a + " and " + b + ", " + rTxt(r) + ": " + rWords(r) + "." + (r > mv.max ? " Over " + mine() + mv.max + " limit, so holding both is closer to one bet." : "");
  }
  /* Room for the longest sentence, so changing it never moves the grid under a mouse or a finger. */
  function holdSay() {
    var p = $("mv-say"); if (!p || !p.offsetWidth) return;
    var all = Array.prototype.map.call($("mv-grid").querySelectorAll("td[data-a]"), function (c) { return pairSay(c.getAttribute("data-a"), c.getAttribute("data-b")); }).concat(mv.rest);
    all.sort(function (x, y) { return y.length - x.length; });
    var t = document.createElement("p"); t.className = "mv-say"; t.setAttribute("aria-hidden", "true"); t.style.cssText = "position:absolute;visibility:hidden;width:" + p.getBoundingClientRect().width + "px"; p.parentNode.appendChild(t);
    var most = all.slice(0, 4).reduce(function (m, x) { t.textContent = x; return Math.max(m, t.getBoundingClientRect().height); }, 0);
    t.remove(); p.style.minHeight = Math.ceil(most) + "px";
  }
  function bindMoves() {
    var wide = 0;
    if (window.ResizeObserver) new ResizeObserver(function () { var w = $("moves").offsetWidth; if (w !== wide) { wide = w; holdSay(); } }).observe($("moves"));
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(holdSay);
    var el = $("moves"), tell = function (c) {
      var p = $("mv-say"); if (!p) return;
      var t = c ? pairSay(c.getAttribute("data-a"), c.getAttribute("data-b")) : mv.rest;
      if (p.textContent !== t) p.textContent = t;
    };
    var cell = function (e) { return e.target.closest && e.target.closest("td[data-a]"); };
    el.addEventListener("pointerover", function (e) { tell(cell(e)); });
    el.addEventListener("pointerleave", function (e) { if (e.pointerType === "mouse") tell(null); });
    el.addEventListener("click", function (e) { if (e.target.id === "mv-all") { mv.all = !mv.all; renderBalance(); $("mv-all").focus(); } else tell(cell(e)); });
  }

  /* ============ the summary at the top ============ */
  /* How many times over its limit a broken limit is, so the furthest over can be named. */
  function timesOver(f, d, L) {
    if (f.k === "margin") return Infinity;
    if (f.k === "vol") return d.pv / (L.volBudget / 100);
    if (f.k === "sector") return d.sectors[f.s] / (L.maxSector / 100);
    if (f.k === "corr") return rho(f.t, f.t2) / L.maxCorr;
    if (f.k === "cluster") return d.clusters.filter(function (c) { return c.ts.join() === f.ts.join(); })[0].w / (L.maxStock / 100);
    var s = stockOf(d, f.t), x = throughOf(d.through, f.t); return Math.max(s ? s.w : 0, x ? x.total : 0) / (L.maxStock / 100);
  }
  /* The flags that are broken limits. Review points, targets, filings, kill rules and missing prices are not. */
  function brokenLimits(d) { return d.flags.filter(function (f) { return f.k === "margin" ? f.lvl === "bad" : ["stock", "through", "sector", "corr", "cluster", "vol"].indexOf(f.k) >= 0; }); }
  var STYLE = { "": "The tests open at 12 months.", long: "The tests open at 36 months. For you, the limits, the spread of your holdings and your written reasons matter most.",
    short: "The tests open at 6 months. For you, Thinking of buying? and the Price outlook on Decide matter most. The app's prices are from the last market close.",
    day: "The tests open at 1 month, the shortest there is. This app uses end-of-day prices, so it can't help with a trade you open and close the same day. It can still check what you hold overnight." };
  function title() { return (state.name ? state.name + "'s" : "Your") + " Portfolio"; }
  function renderWho() { $("who-h").textContent = title(); }
  function showProfile(on) {
    $("profile").hidden = !on; $("who-edit").setAttribute("aria-expanded", on ? "true" : "false"); if (!on) return;
    $("who-name").value = state.name || ""; $("who-email").value = state.email || ""; $("who-style").value = state.strategy.horizon || ""; mailErr(""); styleNote();
  }
  function mailErr(m) { $("who-err").textContent = m; $("who-email").setAttribute("aria-invalid", m ? "true" : "false"); }
  function styleNote() { $("who-note").textContent = STYLE[$("who-style").value]; }
  function bindWho() {
    var done = function () { showProfile(false); $("who-edit").focus(); };
    $("who-edit").addEventListener("click", function () { if (!$("profile").hidden) { done(); return; } showReport(false); showProfile(true); $("profile").scrollIntoView({ block: "nearest" }); $("who-name").focus({ preventScroll: true }); });
    $("who-cancel").addEventListener("click", done);
    $("who-form").addEventListener("keydown", function (e) { if (e.key === "Escape") done(); });
    $("who-style").addEventListener("change", styleNote);
    $("who-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var typed = $("who-email").value.trim(), mail = emailOf(typed), hz = horizonOf($("who-style").value);
      if (typed && !mail) { mailErr("That doesn't look like one email address, such as name@example.com."); $("who-email").focus(); return; }
      state.name = nameOf($("who-name").value); state.email = mail;
      if (hz !== state.strategy.horizon) { state.strategy.horizon = hz; startMonths(); $("horizon").value = hz || ""; if ($("su-horizon")) $("su-horizon").value = hz || ""; }
      saveState(); done(); renderAll(true);
    });
  }

  /* ============ the report ============ */
  /* What the page says, as text. max: the most lines in each list. dollars: false leaves every amount out. */
  function reportText(d, max, dollars) {
    var L = state.limits, x = standing(d), loan = d.margin.loan > 0, base = d.base !== d.total ? "share of your equity" : "share of the portfolio";
    // Only a margin message carries amounts; without them it is said in words.
    var plain = function (m) { return !dollars && m.indexOf("$") >= 0 ? "Your margin loan is more than your holdings plus cash, so your equity is negative. Weights here use holdings plus cash." : m; };
    var list = function (a) { return a.length > max ? a.slice(0, max).concat("...and " + (a.length - max) + " more") : a; };
    var row = function (name, w, note) { return name + "  " + pct(w) + (dollars ? "  " + usd(w * d.base) : "") + (note ? "  " + note : ""); };
    var stocks = d.stocks.filter(function (s) { return s.value > 0; }).sort(function (a, b) { return b.w - a.w; }).map(function (s) { return row(s.name, s.w, isBroad(s.t) ? "broad fund, no per-stock limit" : overStock(s.w, L.maxStock) ? "over" : ""); });
    var secs = Object.keys(d.sectors).sort(function (a, b) { return d.sectors[b] - d.sectors[a]; }).map(function (k) { return row(k, d.sectors[k], k !== "Unknown" && d.sectors[k] > L.maxSector / 100 ? "over" : ""); });
    return [title(), localDay(new Date()) + ". " + $("data-badge").textContent, "", x.say].concat(x.more.map(plain), "",
      dollars ? ["Value: " + usd(d.total) + ", " + (+state.cash > 0 ? usd(+state.cash) : "nothing") + " in cash" + (loan ? ", " + usd(d.margin.loan) + " margin loan" : "")] : [],
      "Yearly swing: " + (d.pv == null ? "n/a" : pct(d.pv)) + " (limit " + L.volBudget + "%)", "Acts like " + (d.effN == null ? "n/a" : d.effN.toFixed(1) + (d.effN.toFixed(1) === "1.0" ? " holding" : " holdings")) + ", you own " + x.held, "",
      "OVER A LIMIT", x.bad.length ? list(x.bad.map(function (f) { return "- " + plain(f.msg); })) : "None.", "",
      "BY STOCK (limit " + L.maxStock + "%, " + base + ")", list(stocks), +state.cash > 0 ? row("Cash", +state.cash / d.base) : [], "",
      "BY SECTOR (limit " + L.maxSector + "%)", list(secs), "", "Decision tool, not financial advice. From Position Decision Helper.").join("\n") + "\n";
  }
  /* A link that opens a draft in the user's own mail app. Some mail apps cut a long link, so the lists are shortened until it fits. */
  var MAIL_MAX = 1900;
  function mailLink(d, dollars) {
    // Half of an emoji can't be put in a link.
    var enc = function (t) { return encodeURIComponent(Array.from(t).filter(function (c) { return !/^[\uD800-\uDFFF]$/.test(c); }).join("")); };
    var all = Math.max(d.stocks.length, d.flags.length, Object.keys(d.sectors).length, 1), max, url;
    for (max = all; max > 0; max--) {
      url = "mailto:" + enc(state.email || "").replace("%40", "@") + "?subject=" + enc(title()) + "&body=" + enc(reportText(d, max, dollars).replace(/\n/g, "\r\n"));
      if (url.length <= MAIL_MAX) break;
    }
    return { url: url, cut: max < all };
  }
  function renderReport(d) {
    var ok = d.invested > 0; $("rp-open").hidden = !ok; if (!ok) showReport(false);
    if ($("report").hidden) return;
    var dollars = $("rp-usd").checked, m = mailLink(d, dollars);
    $("rp-text").textContent = reportText(d, Infinity, dollars); $("rp-mail").setAttribute("href", m.url);
    $("rp-note").textContent = "Email opens a draft in your own mail app. Nothing is sent until you press Send, and then your mail provider has a copy. If no draft opens, use Copy." +
      (m.cut ? " The draft is shortened to fit; Copy and Print have all of it." : "") + (state.email ? "" : " No email is saved, so fill in the address there, or add yours under Profile.");
  }
  function showReport(on) { $("report").hidden = !on; $("rp-open").setAttribute("aria-expanded", on ? "true" : "false"); $("rp-usd").checked = false; }
  function bindReport() {
    var done = function () { showReport(false); $("rp-open").focus(); };
    $("rp-open").addEventListener("click", function () { if (!$("report").hidden) { done(); return; } showProfile(false); showReport(true); renderReport(derive()); $("report").scrollIntoView({ block: "nearest" }); $("rp-h").focus({ preventScroll: true }); });
    $("rp-close").addEventListener("click", done);
    $("rp-usd").addEventListener("change", function () { renderReport(derive()); });
    $("rp-copy").addEventListener("click", function () { copyText($("rp-text").textContent, "Report copied."); });
    $("rp-print").addEventListener("click", function () { document.body.classList.add("print-report"); window.print(); });
    window.addEventListener("afterprint", function () { document.body.classList.remove("print-report"); });
  }

  /* Where the portfolio stands, in words: the headline, the lines under it, the broken limits and how many holdings. The summary and the report share it. */
  function standing(d) {
    var L = state.limits, mineOf = state.setup ? "the starting limits" : "your limits";
    var bad = brokenLimits(d), worst = bad.slice().sort(function (a, b) { return timesOver(b, d, L) - timesOver(a, d, L); })[0], say, more = [];
    var out = byTicker(d.rows).filter(function (r) { return r.t && !(r.value > 0); }).map(function (r) { return r.t; }), held = d.stocks.filter(function (x) { return x.value > 0; }).length;
    if (!(d.invested > 0)) { say = "Nothing to check yet"; more.push("Each holding needs shares, and a price or what you paid."); }
    else {
      say = bad.length ? "You're over " + bad.length + " of " + mineOf : state.setup ? "You're within the starting limits" : "You're within every limit you set";
      if (worst) more.push((bad.length > 1 && worst.k !== "margin" ? "Furthest over: " : "") + worst.msg);
      if (out.length) more.push(out.join(", ") + (out.length > 1 ? " have no shares, price or cost, so they aren't counted." : (heldShares(out[0]) ? " has no price or cost" : " has no shares") + ", so it isn't counted."));
      var maybe = blindTo(d, L).filter(function (x) { return x.might; });
      if (maybe.length) more.push(maybe.map(function (x) { return x.name; }).join(", ") + " could be over " + mine() + L.maxStock + "% per-stock limit: " + maybe[0].funds.join(" or ") + " may hold " + (maybe.length > 1 ? "them" : "it") + " too, and the file can't tell.");
      if (d.pv == null) more.push("The yearly swing can't be checked without price history.");
    }
    return { say: say, more: more, bad: bad, held: held };
  }
  function renderSummary(d) {
    var L = state.limits, el = $("summary"), n = filled().length, html;
    var fact = function (k, v, sub) { return '<div class="sum-fact"><dt>' + k + "</dt><dd>" + v + "</dd><dd class=\"sum-sub\">" + sub + "</dd></div>"; };
    if (!n) {
      html = '<div class="sum-say"><h3 id="sum-h" tabindex="-1">What do you own?</h3><p>Add your holdings to see how your money is spread, what is over your limits, and what a purchase would change. They stay in this browser.</p>' +
        '<div class="row-actions"><button class="btn" id="sum-add" type="button">Add a holding</button><button class="btn ghost" id="sum-example" type="button">Look around with an example</button></div></div>';
    } else {
      var x = standing(d), say = x.say, more = x.more, held = x.held;
      html = '<h2 class="sum-title">Summary</h2><div class="sum-say"><h3 id="sum-h" tabindex="-1">' + say + "</h3>" + more.map(function (m) { return "<p>" + esc(m) + "</p>"; }).join("") + "</div>" +
        (d.invested > 0 ? '<dl class="sum-facts">' + fact("Portfolio", usd(d.total), d.margin.loan > 0 ? usd(d.margin.loan) + " margin loan" : (+state.cash > 0 ? usd(+state.cash) : "nothing") + " in cash") +
          fact("Yearly swing", d.pv == null ? "n/a" : pct(d.pv), "limit " + L.volBudget + "%") +
          fact("Acts like", d.effN == null ? "n/a" : d.effN.toFixed(1) + '<span class="sum-unit">' + (d.effN.toFixed(1) === "1.0" ? " holding" : " holdings") + "</span>", "you own " + held) + "</dl>" : "");
    }
    // Redrawn only when it changes: a click that starts by leaving an edited box would otherwise lose its button.
    if (el.getAttribute("data-html") !== html) { el.innerHTML = html; el.setAttribute("data-html", html); }
  }
  function heldShares(t) { return state.holdings.some(function (h) { return h.t === t && +h.sh > 0; }); }
  function bindSummary() {
    $("summary").addEventListener("click", function (e) {
      if (e.target.id === "sum-add") {
        openSec("sec-holdings"); if (!state.holdings.length) addRow();
        var rows = $("holdings").querySelectorAll('[data-f="t"]'); rows[rows.length - 1].focus();
      } else if (e.target.id === "sum-example") { loadExample(); if (document.activeElement === document.body) $("sum-h").focus(); }
    });
  }

  /* ============ thinking of buying? ============ */
  /* What is typed in the box. Kept in memory only: nothing here is saved. fund: "" until picked, then "cash" or "new". */
  var buy = { t: "", amt: "", fund: "" };
  /* The portfolio after buying n shares, and which broken limits speak against it: those Decide would count, before or after,
     and any other limit the purchase breaks or makes worse. A swing that the purchase lowers doesn't count. */
  function tryBuy(d, t, n, fund) {
    var ix = rowsOf(state.holdings, t), tx = ix.filter(function (i) { return state.holdings[i].acct !== "ira"; });
    var a = applyChanges(state.holdings, state.cash, state.margin, [{ t: t, side: "buy", shares: n, funding: fund, row: (tx.length ? tx : ix)[0] }]);
    var e = evaluate({ holdings: a.holdings, cash: a.cash, iraCash: a.iraCash, margin: a.margin, limits: state.limits, strategy: state.strategy, starting: !!state.setup });
    var L = state.limits, me = tickerOf(e, t), id = function (f) { return [f.k, f.t, f.t2, f.s, (f.ts || []).slice().sort().join()].join("|"); }, old = {};
    brokenLimits(d).forEach(function (f) { old[id(f)] = timesOver(f, d, L); });
    var against = function (f) { return f.k === "vol" ? !(d.pv != null && e.pv < d.pv) : countsFor(f, t, me.sector) || !(id(f) in old) || timesOver(f, e, L) > old[id(f)] + 1e-9; };
    var why = brokenLimits(e).filter(against).map(function (f) { return f.k === "margin" ? "Your margin loan would be in a margin call." : f.msg.replace(/ (is|add up to) (?=-?[\d.]+%)/, function (m, v) { return " would " + (v === "is" ? "be" : v) + " "; }); });
    if (!why.length) why = brokenLimits(d).filter(function (f) { return f.k !== "vol" && countsFor(f, t, me.sector); }).map(function (f) { return f.msg; });
    return { t: t, n: n, e: e, cash: a.cash, notes: a.notes, me: me, why: why };
  }
  /* Most whole shares, up to n, that nothing speaks against. */
  function mostThatFit(d, t, n, fund) {
    var lo = 0, hi = n;
    while (hi - lo > 1) { var m = Math.floor((lo + hi) / 2); if (tryBuy(d, t, m, fund).why.length) hi = m; else lo = m; }
    return lo;
  }
  function buyPrice(t) {
    var h = state.holdings[rowsOf(state.holdings, t)[0]], x = DATA && Object.prototype.hasOwnProperty.call(DATA.tickers, t) ? DATA.tickers[t] : null;
    return h && +h.ovr > 0 ? +h.ovr : x && x.close > 0 ? x.close : h && +h.cost > 0 ? +h.cost : 0;
  }
  function buyFund() { return buy.fund || (+state.cash > 0 ? "cash" : "new"); }
  /* Draws the verdict and returns the purchase for the bars, or null when there is none to show. */
  function renderBuy(d) {
    var t = buy.t.trim().toUpperCase(), amt = +buy.amt > 0 ? +buy.amt : 0, fund = buyFund(), r = null, title = "", lvl = "", text = [], list = [], btn = [], facts = [];
    $("buy").hidden = !(d.invested > 0); $("buy-fund").value = fund;
    var ok = /^[A-Z0-9][A-Z0-9.\-]{0,9}$/.test(t), price = ok ? buyPrice(t) : 0, n = price > 0 ? Math.floor(amt / price + 1e-9) : 0;
    if (!(d.invested > 0)) return null;
    if (!t) text.push("Pick a stock and an amount. Nothing is saved.");
    else if (!ok) text.push("Type a ticker symbol, such as AAPL.");
    else if (!(price > 0)) { title = "No price for " + t + " yet."; text.push("The app can't check a purchase without one."); btn.push(["buy-price", "Get a price for " + t]); }
    else if (!amt) text.push(t + " is " + usd2(price) + " a share. Type an amount in dollars.");
    else if (!n) { title = "Not enough for one share."; text.push("One share of " + t + " is " + usd2(price) + ". This counts whole shares, as Decide does."); }
    else {
      r = tryBuy(d, t, n, fund);
      var L = state.limits, s0 = stockOf(d, t), s1 = stockOf(r.e, t), w0 = s0 ? s0.w : 0, OF = r.e.base !== r.e.total ? " of your equity" : " of the portfolio", fit = 0;
      // The list below names the new weight when the stock's own limit is the reason, so then say only where it is now.
      var own = r.why.some(function (m) { return m.indexOf(s1.name + " would be ") === 0; });
      text.push(s1.name + (own ? (w0 > 0 ? " is " + pct(w0) + OF + " now" : " isn't held now") : w0 > 0 ? " would go from " + pct(w0) + " to " + pct(s1.w) + OF : " would start at " + pct(s1.w) + OF) + ".");
      if (r.why.length) {
        lvl = "bad"; fit = n > 1 && !tryBuy(d, t, 1, fund).why.length ? mostThatFit(d, t, n, fund) : 0; list = r.why;
        title = fit ? "Too much. Up to " + count(fit, "share fits", "shares fit") + "." : "Do not add. There is no room.";
        if (fit) text.push(count(fit, "share is", "shares are") + " about " + usd(fit * price) + ".");
        else if (fund === "cash" && d.pv != null && d.pv > L.volBudget / 100 && !tryBuy(d, t, n, "new").why.length) text.push("Spending cash on it raises the swing; new money would lower it.");
      } else {
        var left = brokenLimits(r.e), vol = left.filter(function (f) { return f.k === "vol"; }).length, others = left.length - vol, gaps = [];
        if (r.me.sector === "Unknown") gaps.push("your sector limit, because the app doesn't know its sector");
        if (r.e.pv == null || r.me.vol == null) gaps.push("the swing and what it moves with, because there is no price history");
        lvl = "good"; title = "This fits " + (gaps.length ? "the limits that could be checked" : mine() + "limits") + (vol ? ", and lowers the swing" : "") + ".";
        if (gaps.length) text.push("Not checked: " + gaps.join("; ") + ".");
        if (vol) text.push("At " + pct(r.e.pv) + " a year, the swing is still over " + mine() + L.volBudget + "% limit.");
        if (others) text.push(others === 1 ? "The limit you're already over doesn't get worse." : "The " + others + " limits you're already over don't get worse.");
      }
      blindTo(r.e, L).filter(function (x) { return x.might && (sameStock(x.t, t) || x.funds.indexOf(t) >= 0); }).forEach(function (x) { text.push(blindMsg(x).slice(0, -1) + ", so it could be over " + mine() + "per-stock limit."); });
      r.notes.forEach(function (x) { text.push(x.msg); });
      var had = {}; d.flags.filter(isTargetFlag).forEach(function (f) { had[f.t + "|" + f.s] = 1; });
      r.e.flags.filter(function (f) { return f.k === "drift" && !had[f.t + "|" + f.s] && / over your /.test(f.msg); }).forEach(function (f) { text.push(f.msg.replace(" is ", " would be ")); });
      var go = function (a, b) { return a === b ? a : a + " \u2192 " + b; }, p = function (x) { return x == null ? "n/a" : pct(x); }, N = function (x) { return x == null ? "n/a" : x.toFixed(1); };
      facts = [["Buys", count(n, "share") + ", " + usd(n * price)], ["Yearly swing", go(p(d.pv), p(r.e.pv))], ["Acts like", go(N(d.effN), N(r.e.effN))], ["Cash", go(usd(+state.cash || 0), usd(r.cash))]];
      btn.push(["buy-full", "See the full comparison"]);
    }
    if (t || buy.amt) btn.push(["buy-clear", "Clear"]);
    var html = (title ? '<p class="buy-title ' + lvl + '">' + esc(title) + "</p>" : "") + "<p>" + esc(text.join(" ")) + "</p>" + (list.length ? '<ul class="flags">' + list.map(function (m) { return '<li class="bad">' + esc(m) + "</li>"; }).join("") + "</ul>" : "");
    var acts = btn.map(function (x) { return '<button class="btn ghost small" id="' + x[0] + '" type="button">' + esc(x[1]) + "</button>"; }).join("");
    var dl = facts.map(function (f) { return "<div><dt>" + f[0] + "</dt><dd>" + esc(f[1]) + "</dd></div>"; }).join("");
    // Redrawn only when something changed, so a click that ends typing isn't lost and nothing is read out twice.
    [["buy-out", html], ["buy-acts", acts], ["buy-facts", dl]].forEach(function (x) { var el = $(x[0]); if (el.buyHtml !== x[1]) { el.buyHtml = x[1]; el.innerHTML = x[1]; } });
    return r;
  }
  function bindBuy() {
    var el = $("buy"), read = function (e) { var k = { "buy-t": "t", "buy-amt": "amt", "buy-fund": "fund" }[e.target.id]; if (k && buy[k] !== e.target.value) { buy[k] = e.target.value; renderBalance(); } };
    el.addEventListener("input", read); el.addEventListener("change", read);
    el.addEventListener("click", function (e) {
      var t = buy.t.trim().toUpperCase();
      if (e.target.id === "buy-clear") { buy = { t: "", amt: "", fund: buy.fund }; $("buy-t").value = $("buy-amt").value = ""; renderBalance(); $("buy-t").focus(); }
      else if (e.target.id === "buy-price") addPrice(t);
      else if (e.target.id === "buy-full") {
        tc.rows = tc.rows.filter(function (r) { return r.t.trim() && !r.box; });
        tc.rows.push(Object.assign(tcBlank(), { t: t, amt: String(Math.floor(+buy.amt / buyPrice(t) + 1e-9)), fund: buyFund(), box: true }));
        renderChanges(); openSec("sec-changes"); $("sec-changes").scrollIntoView({ block: "start" }); $("sec-changes").querySelector("summary").focus({ preventScroll: true });
      }
    });
  }

  /* ============ screen tab ============ */
  function renderScreen() {
    var el = $("cands");
    renderWatchPicker(false); renderWStats();
    if (!DATA) { el.innerHTML = '<tbody><tr><td class="empty">No market data loaded.</td></tr></tbody>'; return; }
    var L = state.limits, d = derive(), held = {};
    d.rows.forEach(function (r) { held[stockKey(r.t)] = true; });
    var sectors = {};
    Object.keys(DATA.tickers).forEach(function (t) { sectors[DATA.tickers[t].sector] = 1; });
    var sf = $("sectorf"), cur = sf.value;
    sf.innerHTML = '<option value="">All sectors</option>' + Object.keys(sectors).sort().map(function (s) { return '<option value="' + esc(s) + '">' + esc(s) + "</option>"; }).join("");
    sf.value = cur;
    var hid = hiddenSet();
    var a = clamp((+L.addPct || 5) / 100, 0.001, 1), q = $("textf").value.trim().toLowerCase(), invested = d.rows.filter(function (r) { return r.w > 0 && r.hasData; });
    var base = d.rows.map(function (r) { return { t: r.t, w: r.w, vol: r.vol }; });
    var pv0 = d.pv;
    var out = [];
    Object.keys(DATA.tickers).forEach(function (t) {
      var c = DATA.tickers[t];
      if (held[stockKey(t)] || hid[t]) return;
      if (sf.value && c.sector !== sf.value) return;
      if (q && t.toLowerCase().indexOf(q) < 0 && (c.name || "").toLowerCase().indexOf(q) < 0) return;
      var secW = d.sectors[c.sector] || 0, room = clamp((L.maxSector / 100 - secW) / (L.maxSector / 100), 0, 1);
      var wsum = 0, csum = 0;
      invested.forEach(function (r) { var x = rho(t, r.t); if (x != null) { wsum += r.w; csum += r.w * x; } });
      var avgC = wsum ? csum / wsum : null, div = avgC == null ? 0.5 : clamp((1 - avgC) / 2, 0, 1);
      var pvNew = null, riskScore = 0.5;
      if (c.vol != null) {
        var items = base.map(function (b) { return { t: b.t, w: b.w * (1 - a), vol: b.vol }; }).concat([{ t: t, w: a, vol: c.vol }]);
        pvNew = portVol(items);
        if (pv0 != null && pvNew != null && pv0 > 0) riskScore = clamp(0.5 + 2 * (pv0 - pvNew) / pv0, 0, 1);
      }
      var score = 0.4 * room + 0.4 * div + 0.2 * riskScore, notes = [];
      if (a > L.maxStock / 100 && !isBroad(t)) notes.push("test size over per-stock limit");
      lookThrough(d.rows.map(function (r) { return { t: r.t, value: r.value * (1 - a) }; }).concat([{ t: t, value: a * d.base }]), d.base).forEach(function (x) {
        if (!overStock(x.total, L.maxStock) || (sameStock(x.t, t) && a > L.maxStock / 100)) return;
        if (sameStock(x.t, t)) notes.push("over per-stock limit counting your funds");
        else if (x.via.some(function (v) { return v.f === t; })) notes.push(x.t + " over per-stock limit counting this fund");
      });
      if (secW + a > L.maxSector / 100) notes.push(c.sector === "Unknown" ? "" : "would breach sector limit");
      if (c.maxdd != null && -c.maxdd > L.ddBudget / 100) notes.push("fell past " + mine() + "review point");
      if (pvNew != null && pvNew > L.volBudget / 100) notes.push("portfolio over its swing limit");
      var co = companyFor(t), nf = co ? co.flags.filter(function (f) { return f.lvl === "warn"; }).length : 0;
      if (nf) notes.push(nf + " filing flag" + (nf > 1 ? "s" : ""));
      out.push({ t: t, c: c, room: room, avgC: avgC, pvNew: pvNew, score: score, notes: notes.filter(Boolean) });
    });
    out.sort(function (x, y) { return y.score - x.score; });
    if (!out.length) { el.innerHTML = '<tbody><tr><td class="empty">' + (Object.keys(hid).length ? "No candidates match. Some tickers are switched off under \"Choose watchlist tickers\"." : "No candidates match.") + "</td></tr></tbody>"; return; }
    el.innerHTML = "<thead><tr><th>Ticker</th><th>Sector</th><th class=\"num\">Sector room</th><th class=\"num\">Corr to holdings</th><th class=\"num\">1y vol</th><th class=\"num\">1y max drawdown</th><th class=\"num\">Portfolio vol if added</th><th class=\"num\">Score</th><th>Flags</th><th><span class=\"visually-hidden\">Test</span></th></tr></thead><tbody>" +
      out.slice(0, 60).map(function (r) {
        return "<tr><td><strong>" + esc(r.t) + "</strong><div class=\"sub\" style=\"font-size:12px;color:var(--muted)\">" + esc(r.c.name) + "</div></td><td>" + esc(r.c.sector) + "</td><td class=\"num\">" + pct(r.room, 0) + "</td><td class=\"num\">" + (r.avgC == null ? "n/a" : r.avgC.toFixed(2)) + "</td><td class=\"num\">" + (r.c.vol != null ? pct(r.c.vol, 0) : "n/a") + "</td><td class=\"num\">" + (r.c.maxdd != null ? pct(r.c.maxdd, 0) : "n/a") + "</td><td class=\"num\">" + (r.pvNew != null ? pct(r.pvNew) : "n/a") + "</td><td class=\"num\"><strong>" + (r.score * 100).toFixed(0) + "</strong></td><td class=\"sub\">" + esc(r.notes.join("; ")) + "</td><td><button class=\"btn ghost small tc-test\" type=\"button\" data-t=\"" + esc(r.t) + "\" aria-label=\"Test buying " + esc(r.t) + " in Test changes\">Test</button></td></tr>";
      }).join("") + "</tbody>";
  }

  /* ============ Test changes (step 4b) ============
     Runs evaluate() on the portfolio as held and after applyChanges(), and shows each measure side by side with a
     better / worse / same / shown / unknown mark, never a blended score. Strategy-fit rows come first; the rest are
     ordered for the horizon. For each ticker changed: shares and cost, fall to break-even, range, chance above cost,
     and Best / OK / Worst / Stress. Nothing here is saved. Contract: tests/testchanges.test.cjs. */
  var tc = { rows: [], mo: 12, dr: 0, bad: [], sig: null };
  var Z10 = 1.2815515655446004; // 1 outcome in 10 lies beyond this many standard deviations
  function tcBlank() { return { t: "", side: "buy", amt: "", unit: "shares", px: "", fund: "new", from: "", hold: null, fromHold: null }; }
  tc.rows.push(tcBlank());
  /* The horizon sets the months that Test changes, What if and Compare plans open at. */
  function startMonths() { tc.mo = wi.months = { day: 1, short: 6, long: 36 }[state.strategy.horizon] || 12; tc.sig = null; }
  function farNote(mo) { return mo > 12 ? " Past 12 months, the ranges stretch one year of price history, so treat them as rough." : ""; }
  function tcMonths(mo) { return mo === 1 ? "1 month" : mo % 12 === 0 ? (mo === 12 ? "1 year" : mo / 12 + " years") : mo + " months"; }
  function tcHeld() { return state.holdings.map(function (h) { return (h.t || "").toUpperCase(); }).filter(Boolean); }
  /* What the lists on the change rows show; when it changes they are drawn again. */
  function tcSig() { return JSON.stringify(state.holdings.map(function (h) { var t = (h.t || "").toUpperCase(); return rowsOf(state.holdings, t).length > 1 ? [t, h.sh, h.cost, h.acct, h.acq] : t; })); }
  /* The picked row's position now, or -1. A pick is the holding itself, so removing another row can't move it. */
  function tcPicked(hold, t) { var i = hold ? state.holdings.indexOf(hold) : -1; return rowsOf(state.holdings, t).length > 1 && rowsOf(state.holdings, t).indexOf(i) >= 0 ? i : -1; }
  function tcRowName(i, ix, full) {
    var h = state.holdings[i], twin = ix.some(function (k) { return k !== i && (state.holdings[k].acct === "ira") === (h.acct === "ira"); });
    return (h.acct === "ira" ? "IRA" : "Taxable") + " · " + +(+h.sh).toFixed(4) + " shares" + (full ? costTxt(+h.cost) : "") + (twin ? " · " + (h.acq ? "acquired " + h.acq : "no date") : "");
  }
  /* The Account list, only for a stock held in more than one row. Nothing is chosen until the user does. */
  function tcAcctHtml(r, i) {
    var t = r.t.trim().toUpperCase(), ix = rowsOf(state.holdings, t), cur = tcPicked(r.hold, t);
    if (ix.length < 2) return "";
    return '<div class="field"><label for="tc-acct-' + i + '">Account</label><select id="tc-acct-' + i + '" class="tc-acct"><option value="">choose</option>' +
      ix.map(function (k) { return '<option value="' + k + '"' + (k === cur ? " selected" : "") + ">" + esc(tcRowName(k, ix, true)) + "</option>"; }).join("") + "</select></div>";
  }
  /* Holding to sell: one entry per ticker, or per row ("AAPL#1") when it is held in several. */
  function tcFromOpts() {
    var out = [["", "choose"]], seen = Object.create(null);
    tcHeld().forEach(function (t) {
      if (seen[t]) return; seen[t] = 1;
      var ix = rowsOf(state.holdings, t);
      if (ix.length < 2) out.push([t, t]); else ix.forEach(function (k) { out.push([t + "#" + k, t + " · " + tcRowName(k, ix, false)]); });
    });
    return out;
  }
  function tcRowHtml(r, i, from) {
    var sel = function (cls, label, v, opts) {
      return '<div class="field"><label for="' + cls + "-" + i + '">' + label + '</label><select id="' + cls + "-" + i + '" class="' + cls + '"' + (cls === "tc-from" && r.fund !== "swap" ? " disabled" : "") + ">" +
        opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === v ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("") + "</select></div>";
    };
    var inp = function (cls, label, v, type, ph) {
      return '<div class="field"><label for="' + cls + "-" + i + '">' + label + '</label><input id="' + cls + "-" + i + '" class="' + cls + '" type="' + type + '"' + (type === "number" ? ' min="0" step="any"' : ' autocomplete="off"') + ' value="' + esc(v) + '"' + (ph ? ' placeholder="' + esc(ph) + '"' : "") + "></div>";
    };
    return '<div class="tc-row" data-i="' + i + '">' + inp("tc-t", "Ticker", r.t, "text", "e.g. AAPL") +
      sel("tc-side", "Action", r.side, [["buy", "Buy"], ["sell", "Sell"]]) + inp("tc-amt", "Amount", r.amt, "number") +
      sel("tc-unit", "In", r.unit, [["shares", "shares"], ["dollars", "dollars"]]) + inp("tc-px", "At price ($)", r.px, "number", "today") +
      sel("tc-fund", "Pay with (buys)", r.fund, [["new", "New money"], ["cash", "Cash in the portfolio"], ["prorata", "Sell the rest pro rata"], ["swap", "Sell one holding"], ["margin", "Borrow on margin"]]) +
      sel("tc-from", "Holding to sell", tcPicked(r.fromHold, r.from) >= 0 ? r.from + "#" + tcPicked(r.fromHold, r.from) : r.from, from) +
      '<div class="field"><span class="field-gap" aria-hidden="true">&nbsp;</span><button class="btn ghost small tc-del" type="button" aria-label="Remove change ' + (i + 1) + '">Remove</button></div><div class="tc-acct-slot">' + tcAcctHtml(r, i) + "</div></div>";
  }
  function renderChanges() {
    var el = $("tchanges"); if (!el) return;
    var from = tcFromOpts(); tc.sig = tcSig();
    el.innerHTML = '<p class="small-note" style="margin:0 0 12px">List buys and sells to see the whole portfolio before and after, measure by measure, with a mark on each row instead of one blended score. For each stock you change it also shows <span data-tip="scenarios">Best, OK, Worst and Stress</span> outcomes. Nothing here is saved or placed.</p>' +
      '<div id="tc-rows">' + tc.rows.map(function (r, i) { return tcRowHtml(r, i, from); }).join("") + "</div>" +
      '<div class="row-actions tight" style="margin-top:8px"><button class="btn ghost small" id="tc-add" type="button">Add a change</button></div>' +
      '<details style="margin-top:10px"' + (tc.bad.length ? " open" : "") + '><summary class="small-note" style="cursor:pointer">Paste changes</summary><div class="field" style="margin-top:6px"><label for="tc-paste">One per line: ticker, buy or sell, shares (start the amount with $ for dollars)</label><textarea id="tc-paste" rows="3" placeholder="AAPL,buy,10&#10;NVDA,sell,$5000"></textarea></div><button class="btn ghost small" id="tc-paste-add" type="button" style="margin-top:6px">Add these</button><p id="tc-paste-msg" class="small-note" role="status">' + (tc.bad.length ? "Skipped, not ticker,side,amount: " + esc(tc.bad.join("; ")) + (tc.bad.some(function (l) { return /\$?\d{1,3},\d{3}/.test(l); }) ? ". Write amounts without commas, for example $1000: a comma starts a new field." : "") : "") + "</p></details>" +
      '<div class="fields" style="margin-top:10px"><div class="field"><label for="tc-mo">Horizon (months)</label><input id="tc-mo" type="number" min="1" max="120" step="1" value="' + tc.mo + '"><div class="row-actions tight">' +
      [[1, "1 month"], [6, "6 months"], [12, "1 year"]].map(function (h) { return '<button class="btn ghost small tc-h" type="button" data-mo="' + h[0] + '">' + h[1] + "</button>"; }).join("") + "</div></div>" +
      '<div class="field"><label for="tc-dr" data-tip="assumedReturn">Assumed return (%/yr)</label><input id="tc-dr" type="number" min="-50" max="50" step="1" value="' + tc.dr + '"></div></div>' +
      '<div id="tc-out" aria-live="polite"></div>';
    tcUpdate();
  }
  function tcRefresh() { if (!$("tchanges")) return; if (tcSig() !== tc.sig) renderChanges(); else tcUpdate(); }
  function tcChanges() {
    return tc.rows.filter(function (r) { return r.t.trim() && +r.amt > 0; }).map(function (r) {
      var c = { t: r.t.trim().toUpperCase(), side: r.side, px: +r.px > 0 ? +r.px : undefined, funding: r.fund, from: r.from };
      var k = tcPicked(r.hold, c.t), fk = tcPicked(r.fromHold, r.from);
      if (k >= 0) c.row = k;
      if (fk >= 0) c.fromRow = fk;
      if (r.unit === "dollars") c.dollars = +r.amt; else c.shares = +r.amt;
      return c;
    });
  }
  function tcMark(b, a, lowerBetter) { if (b == null || a == null) return "unknown"; if (Math.abs(a - b) < 1e-9) return "same"; return (a < b) === lowerBetter ? "better" : "worse"; }
  function tcMarkCls(k) { return k === "better" ? "pos" : k === "worse" ? "neg" : k === "unknown" ? "amb" : ""; }
  function tcMeasures(e, p, mo, dr) {
    var L = state.limits, m = { e: e }, has = function (r) { return r.value > 0; }, rows = e.stocks.filter(has), each = byTicker(e.rows).filter(has);
    m.broad = rows.some(function (r) { return isBroad(r.t); });
    m.largest = rows.filter(function (r) { return !isBroad(r.t); }).reduce(function (a, r) { return r.w > a.w ? r : a; }, { w: 0, name: "none" });
    m.avgCorr = avgCorr(rows.map(function (r) { return { t: r.t, w: r.w, vol: r.vol }; }), 0); m.maxPair = null;
    for (var i = 0; i < rows.length; i++) for (var j = i + 1; j < rows.length; j++) { var c = rho(rows[i].t, rows[j].t); if (c != null && (!m.maxPair || c > m.maxPair.c)) m.maxPair = { c: c, a: rows[i].t, b: rows[j].t }; }
    m.noVol = each.filter(function (r) { return r.vol == null; }).map(function (r) { return r.t; });
    m.start = e.margin.loan > 0 && e.margin.equity > 0 ? e.margin.equity : e.total;
    if (e.pv != null && !m.noVol.length) { var a = wiAt(m.start, e.pv, mo / 12, 1, 100, dr); m.lo = a.lo; m.hi = a.hi; }
    m.M = pw.mkt ? pw.mkt / 100 : -0.1;
    m.mktChg = each.reduce(function (s, r) { var b = r.hasData ? pwBeta(r.t) : null; return s + r.value * (b == null ? 1 : b) * m.M; }, 0);
    m.dd = each.filter(function (r) { return r.maxdd != null && -r.maxdd > L.ddBudget / 100; }).map(function (r) { return r.t; });
    m.liq = each.reduce(function (a, r) { return r.advPct != null && (!a || r.advPct > a.v) ? { v: r.advPct, t: r.t } : a; }, null);
    m.lim = []; m.over = 0;
    e.flags.forEach(function (f) {
      if (f.k === "stock") { m.lim.push(f.t); m.over += (f.w != null ? f.w : rows.filter(function (r) { return r.t === f.t; })[0].w) - L.maxStock / 100; }
      else if (f.k === "through") { m.lim.push(f.t); m.over += f.w - L.maxStock / 100; }
      else if (f.k === "sector") { m.lim.push(f.s); m.over += e.sectors[f.s] - L.maxSector / 100; }
      else if (f.k === "vol") { m.lim.push("volatility"); m.over += e.pv - L.volBudget / 100; }
      else if (f.k === "cluster") m.lim.push(f.ts.join("+"));
      else if (f.k === "margin" && f.lvl === "bad") m.lim.push("margin");
    });
    m.fil = e.flags.filter(function (f) { return f.k === "filing" && f.lvl !== "info"; }).length;
    m.secOff = Object.keys(e.sectorDrift).filter(function (s) { return e.sectorDrift[s] !== "in"; });
    m.tgtOff = e.stocks.filter(function (s) { return s.rows.some(function (r) { return r.drift === "under" || r.drift === "over"; }); }).map(function (r) { return r.t; });
    m.clus = e.clusters.filter(function (c) { return c.w > L.maxStock / 100; });
    m.cash = +p.cash || 0;
    return m;
  }
  /* Tax note for a sell of a holding: gain or loss vs average cost, and the holding period. A US gain is long-term
     when held more than one year, so it turns long-term the day after the one-year anniversary of the acquired date. */
  function tcLongTermOn(acq) { var d = new Date(acq + "T00:00:00Z"); d.setUTCFullYear(d.getUTCFullYear() + 1); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }
  /* Today's date in the user's own calendar, as YYYY-MM-DD. */
  function localIso(d) { d = d || new Date(); var p = function (n) { return (n < 10 ? "0" : "") + n; }; return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); }
  /* Holding period by calendar date, not by 365 days of clock time: { days held, on: the date it turns long-term,
     left: days until then, long, future: acquired after today }. Null with no usable date. today defaults to local today. */
  function holdPeriod(acq, today) {
    if (!acq || !/^\d{4}-\d{2}-\d{2}$/.test(acq) || !isFinite(Date.parse(acq))) return null;
    today = today || localIso();
    var dd = function (a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 86400000); }, on = tcLongTermOn(acq);
    return { days: dd(acq, today), on: on, left: Math.max(0, dd(today, on)), long: today >= on, future: acq > today };
  }
  /* One tax line per account sold, each with that row's own cost and date. */
  function tcTaxHtml(t, a, e0) {
    var by = {}, ix = rowsOf(state.holdings, t);
    a.trades.forEach(function (x) { if (x.t !== t || x.side !== "sell" || !state.holdings[x.row]) return; var b = by[x.row] = by[x.row] || { n: 0, R: 0 }; b.n += x.n; b.R += x.n * x.px; });
    var ira = function (k) { return state.holdings[k].acct === "ira"; }, ks = Object.keys(by), also = ks.length && !ks.some(ira) ? iraAlso(tickerOf(e0, t)) : "";
    return ks.map(function (k) { return by[k].n > 0 ? tcTaxLine(t, by[k].n, by[k].R, state.holdings[k], ix.length > 1 ? ", " + rowPlace(state.holdings, +k, ix) : "") : ""; }).join("") + (also ? '<p class="small-note tc-tax-ira">' + esc(also) + "</p>" : "");
  }
  /* Selling n shares of holding h0 for R dollars: { ira, gain (null with no cost), hp }. */
  function saleTax(n, R, h0) { return { ira: h0.acct === "ira", gain: +h0.cost > 0 ? R - n * +h0.cost : null, hp: holdPeriod(h0.acq) }; }
  function washSale(t) { return "Wash-sale rule: no " + t + " shares or options within 30 days before or after the sale, IRA included."; }
  function tcTaxLine(t, n, R, h0, place) {
    var f = [], x = saleTax(n, R, h0), hp = x.hp;
    if (x.ira) f.push("In an IRA or 401k, this sale is not taxed in the account.");
    else {
      if (x.gain == null) f.push("Add your average cost on the Portfolio tab to see the gain or loss.");
      else {
        var g = x.gain, loss = g < 0;
        f.push(loss ? "This sale realises a loss of " + usd(-g) + " against your average cost. It offsets capital gains plus up to $3,000 of ordinary income a year. " + washSale(t)
          : "This sale realises a gain of " + usd(g) + " against your average cost.");
      }
      if (!hp) f.push("Add the acquired date on the Portfolio tab to see whether it is short-term or long-term.");
      else if (hp.future) f.push("The acquired date, " + h0.acq + ", is in the future: check it on the Portfolio tab.");
      else if (hp.long) f.push("Held more than a year, so it is long-term.");
      else f.push(+h0.cost > 0 && g < 0 ? "Held under a year, so it is a short-term loss. It turns long-term on " + hp.on + "." :
        "Held under a year, so it is short-term and taxed as ordinary income. It turns long-term on " + hp.on + ", in " + hp.left + " day" + (hp.left === 1 ? "" : "s") + "; long-term rates are usually much lower.");
    }
    return '<p class="small-note tc-tax"><strong>Tax' + esc(place) + ':</strong> ' + esc(f.join(" ")) + " Uses one average cost and the acquired date; your broker's lots may differ.</p>";
  }
  /* Best, OK and Worst price in mo months: [key, name, what it means, price]. */
  function scenarios(P, vol, mo, dr) {
    var w = wiAt(P, vol, mo / 12, Z10, 100, dr);
    return [["best", "Best", "1 in 10 outcomes is better", w.hi], ["ok", "OK", "the middle, at your assumed return", w.mid], ["worst", "Worst", "1 in 10 outcomes is worse", w.lo]];
  }
  function shTxt(n) { return String(+n.toFixed(4)); }
  function costTxt(c) { return c > 0 ? " at " + usd2(c) : ", cost unknown"; }
  /* A stock over every row: all its shares, at their average cost (0, unknown, if any row's is). */
  function wholeOf(H, t) {
    var x = rowsOf(H, t).map(function (i) { return H[i]; }), sh = 0, paid = 0;
    if (x.length < 2) return x[0];
    x.forEach(function (h) { sh += +h.sh; paid += +h.sh * (+h.cost || 0); });
    return { sh: sh, cost: x.every(function (h) { return +h.cost > 0; }) ? paid / sh : 0 };
  }
  function tcPosHtml(t, a, e0, e1, h0, h1, mo) {
    var r = e1.rows.filter(function (x) { return x.t === t; })[0] || e0.rows.filter(function (x) { return x.t === t; })[0];
    if (!r) return "";
    var P = r.price || r.cost; if (!(P > 0)) return "";
    var vol = r.vol, mu = Math.log(1 + tc.dr / 100), sh0 = h0 ? +h0.sh : 0, c0 = h0 ? +h0.cost : 0, sh1 = h1 ? +h1.sh : 0, c1 = h1 ? +h1.cost : 0;
    var B = 0, R = 0; a.trades.forEach(function (x) { if (x.t === t) { if (x.side === "buy") B += x.n * x.px; else R += x.n * x.px; } });
    var held = function (sh, c) { return sh > 0 ? shTxt(sh) + costTxt(c) : "none"; }, blind = sh0 > 0 && !(c0 > 0);
    var be = function (sh, c) { return sh > 0 && c > 0 ? 1 - c / P : null; };
    var beTxt = function (sh, c) { var v = be(sh, c); return v == null ? "n/a" : v >= 0 ? pct(v) : "below cost: needs a " + pct(c / P - 1) + " rise"; };
    var chance = function (c, months) { var tt = months / 12; return normCdf((Math.log(P / c) + mu * tt) / (vol * Math.sqrt(tt))); };
    var chTxt = function (sh, c) { return sh > 0 && c > 0 && vol != null ? [1, 6, 12].map(function (k) { return pct(chance(c, k), 0); }).join(", ") : "n/a"; };
    var rng = function (sh) { if (!(sh > 0) || vol == null) return "n/a"; var w = wiAt(P, vol, mo / 12, 1, 100, tc.dr); return usd(sh * w.lo) + " to " + usd(sh * w.hi); };
    var rows = [["shares", "Shares and average cost", held(sh0, c0), held(sh1, c1), "shown"],
      ["breakeven", "Price fall to break-even", beTxt(sh0, c0), beTxt(sh1, c1), sh0 > 0 && sh1 > 0 ? tcMark(be(sh0, c0), be(sh1, c1), false) : "shown"],
      ["range", "Likely position range at " + tcMonths(mo) + " (about 2 in 3 chance)", rng(sh0), rng(sh1), "shown"],
      ["chance", "Chance it ends above average cost: 1 month, 6 months, 1 year", chTxt(sh0, c0), chTxt(sh1, c1), vol != null && sh0 > 0 && sh1 > 0 ? c0 > 0 && c1 > 0 ? tcMark(chance(c0, mo), chance(c1, mo), false) : "unknown" : "shown"]];
    var h = '<div class="tc-pos" data-t="' + esc(t) + '"><h3 style="margin-top:18px">' + esc(t) + " at " + usd2(P) + "</h3>" +
      (r.short && vol != null ? '<p class="small-note">' + esc(t) + "'s figures use " + pct(vol, 0) + " volatility from " + r.n + " days since listing, so treat them as rough.</p>" : "") + tcTaxHtml(t, a, e0) +
      '<div class="table-scroll"><table class="tc-pos-table"><thead><tr><th>' + esc(t) + '</th><th class="num">As held</th><th class="num">After the change</th><th>Mark</th></tr></thead><tbody>' +
      rows.map(function (x) { return '<tr data-k="' + x[0] + '"><th scope="row">' + esc(x[1]) + '</th><td class="num before">' + esc(x[2]) + '</td><td class="num after">' + esc(x[3]) + '</td><td class="mark ' + tcMarkCls(x[4]) + '">' + x[4] + "</td></tr>"; }).join("") + "</tbody></table></div>";
    if (vol == null) return h + '<p class="small-note">' + esc(t) + " is not in your price data, so there are no scenarios. " + (fromFile() ? "Add it to watchlist.local.csv and run fetch_data.py." : "Add it under Get real prices at the top of the page.") + "</p></div>";
    var basis0 = sh0 * c0, sc = scenarios(P, vol, mo, tc.dr);
    if (r.maxdd != null) sc.push(["stress", "Stress", "today's price less the past year's largest fall, " + pct(-r.maxdd, 0), P * (1 + r.maxdd)]);
    var cl = function (v) { return v < -0.5 ? "neg" : v > 0.5 ? "pos" : ""; };
    return h + '<h4 style="margin-top:12px"><span data-tip="scenarios">' + esc(t) + " in " + tcMonths(mo) + '</span>: as held, and after the change</h4><div class="table-scroll"><table class="tc-scen"><thead><tr><th>Scenario</th><th class="num">Price</th><th class="num">As held: vs cost</th><th class="num">After the change: vs cost</th><th class="num">What the change adds</th></tr></thead><tbody>' +
      sc.map(function (x) {
        var X = x[3], hold = sh0 * X - basis0, after = sh1 * X - basis0 - B + R, add = after - hold;
        return '<tr data-k="' + x[0] + '"><th scope="row">' + x[1] + '<span class="sub">' + esc(x[2]) + '</span></th><td class="num px">' + usd2(X) + '</td><td class="num hold ' + (blind ? "" : cl(hold)) + '">' + (blind ? "n/a" : usd(hold)) + '</td><td class="num after ' + (blind ? "" : cl(after)) + '">' + (blind ? "n/a" : usd(after)) + '</td><td class="num adds ' + cl(add) + '">' + usd(add) + "</td></tr>";
      }).join("") + '</tbody></table></div><p class="small-note">' + (blind ? "Add your average cost on the Portfolio tab to see gains and losses against it. " : "") + 'Gains and losses are against your cost, and "after" includes any gain the change realises. Best and Worst are 1.28σ either side of the middle on ' + (r.short ? "this short window's" : "the past year's") + " volatility, with your assumed return. Real falls can be larger, which is what Stress is for. Not a forecast. Taxes and trading costs are not included.</p></div>";
  }
  /* The before and after table's rows, for Test changes and for each plan in Compare plans, so the two can't disagree:
     [{ k: key, label, b: before, a: after, mark, wt: which horizon it matters to, tip }]. p0 and p1 are the portfolios, ts the
     tickers changed, and all every evaluate() result shown side by side, so each plan gets the same optional rows. */
  function tcRows(p0, p1, e0, e1, ts, mo, dr, all) {
    var L = state.limits, m0 = tcMeasures(e0, p0, mo, dr), m1 = tcMeasures(e1, p1, mo, dr), rows = [];
    var add = function (k, label, b, af, mark, wt, tip) { rows.push({ k: k, label: label, b: b, a: af, mark: mark, wt: wt, tip: tip }); };
    var list = function (xs) { return xs.length ? xs.length + ": " + xs.join(", ") : "none"; };
    // Strategy fit, always first.
    add("effN", "Acts like this many equal holdings", e0.effN != null ? e0.effN.toFixed(2) : "n/a", e1.effN != null ? e1.effN.toFixed(2) : "n/a", tcMark(e0.effN, e1.effN, false), "fit", "effN");
    var anySec = Object.keys(e0.sectorDrift).length > 0, anyTgt = all.some(function (e) { return e.rows.some(function (r) { return r.tgt.lo != null || r.tgt.hi != null; }); });
    add("sectorsOff", "Sectors outside their target", anySec ? list(m0.secOff) : "no sector targets", anySec ? list(m1.secOff) : "no sector targets", anySec ? tcMark(m0.secOff.length, m1.secOff.length, true) : "shown", "fit", "target");
    add("targetsOff", "Holdings outside their target", anyTgt ? list(m0.tgtOff) : "no holding targets", anyTgt ? list(m1.tgtOff) : "no holding targets", anyTgt ? tcMark(m0.tgtOff.length, m1.tgtOff.length, true) : "shown", "fit", "target");
    var cg = function (m) { return list(m.clus.map(function (c) { return c.ts.join("+") + " " + pct(c.w); })); };
    add("clusters", "Groups over " + mine() + "per-stock limit", cg(m0), cg(m1), tcMark(m0.clus.length, m1.clus.length, true), "fit", "cluster");
    // Measures.
    add("total", "Portfolio total", usd(e0.total), usd(e1.total), "shown", "both");
    add("largest", "Largest position" + (m0.broad || m1.broad ? ", broad funds aside" : "") + " (limit " + L.maxStock + "%)", m0.largest.name + " " + pct(m0.largest.w), m1.largest.name + " " + pct(m1.largest.w), tcMark(m0.largest.w, m1.largest.w, true), "long", "maxStock");
    var lim = L.maxStock / 100, seen = {};
    // "GOOGL + GOOG" when any of the portfolios side by side holds both.
    var named = function (t) { return all.reduce(function (n, e) { var x = stockOf(e, t); return x && x.name.length > n.length && x.name !== x.t ? x.name : n; }, t); };
    ts.forEach(function (t) {
      if (seen[stockKey(t)]) return; seen[stockKey(t)] = t;
      var w0 = (stockOf(e0, t) || { w: 0 }).w, w1 = (stockOf(e1, t) || { w: 0 }).w;
      if (isBroad(t)) { add("w:" + t, named(t) + " weight (broad fund, no per-stock limit)", pct(w0), pct(w1), "shown", "long"); return; }
      add("w:" + t, named(t) + " weight (limit " + L.maxStock + "%)", pct(w0), pct(w1), w1 > lim && w1 > w0 + 1e-9 ? "worse" : w0 > lim && w1 < w0 - 1e-9 ? "better" : "shown", "long");
    });
    // Stocks inside funds, before or after: the largest of them, then each changed ticker, direct and through funds added.
    var ths = {}; all.forEach(function (e) { e.through.forEach(function (x) { var k = stockKey(x.t); ths[k] = ths[k] || x.t; }); });
    var counted = function (e, t) { var x = throughOf(e.through, t); return x ? x.total : (stockOf(e, t) || { w: 0 }).w; };
    var topTh = function (e) { return Object.keys(ths).reduce(function (b, k) { var w = counted(e, k); return w > b.w ? { t: named(ths[k]), w: w } : b; }, { t: "none", w: 0 }); };
    if (Object.keys(ths).length) {
      var t0 = topTh(e0), t1 = topTh(e1);
      add("through", "Largest stock inside your funds, all counted (limit " + L.maxStock + "%)", t0.t + " " + pct(t0.w), t1.t + " " + pct(t1.w), tcMark(t0.w, t1.w, true), "long", "through");
      Object.keys(seen).forEach(function (k) {
        if (!ths[k]) return;
        var t = seen[k], b = counted(e0, t), af = counted(e1, t);
        add("through:" + t, named(t) + " counting your funds (limit " + L.maxStock + "%)", pct(b), pct(af), overStock(af, L.maxStock) && af > b + 1e-9 ? "worse" : overStock(b, L.maxStock) && af < b - 1e-9 ? "better" : "shown", "long");
      });
    }
    var secs = {}; all.forEach(function (e) { Object.keys(e.sectors).forEach(function (s) { secs[s] = 1; }); });
    Object.keys(secs).sort(function (x, y) { return (e1.sectors[y] || 0) - (e1.sectors[x] || 0); }).forEach(function (s) {
      var b = e0.sectors[s] || 0, af = e1.sectors[s] || 0, near = s !== "Unknown" && Math.max(b, af) >= 0.8 * L.maxSector / 100;
      add("s:" + s, s + " (limit " + L.maxSector + "%)", pct(b), pct(af), near ? tcMark(b, af, true) : "shown", "long");
    });
    var cTxt = function (m) { return (m.avgCorr != null ? "average " + m.avgCorr.toFixed(2) : "n/a") + (m.maxPair ? ", highest " + m.maxPair.c.toFixed(2) + " (" + m.maxPair.a + "–" + m.maxPair.b + ")" : ""); };
    var hiMark = tcMark(m0.maxPair ? m0.maxPair.c : null, m1.maxPair ? m1.maxPair.c : null, true);
    add("corr", "How much your holdings move together", cTxt(m0), cTxt(m1), hiMark === "same" ? tcMark(m0.avgCorr, m1.avgCorr, true) : hiMark, "long", "corr");
    var vTxt = function (m) { return m.noVol.length ? m.noVol.join(", ") + ": not in your price data" + (m.e.pv != null ? " (" + pct(m.e.pv) + " without)" : "") : m.e.pv != null ? pct(m.e.pv) + " of " + mine() + L.volBudget + "% limit" : "n/a"; };
    add("vol", "Typical swing in a year", vTxt(m0), vTxt(m1), m0.noVol.length || m1.noVol.length ? "unknown" : tcMark(m0.e.pv, m1.e.pv, true), "both", "vol");
    var rTxt = function (m) { return m.lo != null ? usd(m.lo) + " to " + usd(m.hi) : "not in your price data"; };
    add("range", "Likely range at " + tcMonths(mo) + " (about 2 in 3 chance)", rTxt(m0), rTxt(m1), m0.lo != null && m1.lo != null ? tcMark(m0.lo / m0.start, m1.lo / m1.start, false) : "unknown", "short", "band");
    var mf = function (m) { return m.start ? m.mktChg / m.start : 0; }, mk = function (m) { return usd(m.mktChg) + " (" + (mf(m) > 0 ? "+" : "") + pct(mf(m)) + ")"; };
    add("mkt", "On a " + (m0.M > 0 ? "+" : "") + pct(m0.M, 0) + " market move" + (pw.mkt ? "" : " (set your own in Portfolio what if)"), mk(m0), mk(m1), tcMark(mf(m0), mf(m1), false), "short", "beta");
    add("dd", "Holdings that fell more than " + mine() + "review point", list(m0.dd), list(m1.dd), tcMark(m0.dd.length, m1.dd.length, true), "short", "drawdown");
    add("liq", "Largest position vs. a normal day's trading", m0.liq ? m0.liq.t + " " + pctSmall(m0.liq.v) : "n/a", m1.liq ? m1.liq.t + " " + pctSmall(m1.liq.v) : "n/a", m0.liq && m1.liq ? tcMark(m0.liq.v, m1.liq.v, true) : "shown", "short");
    add("limits", "Limits you're over (on a tie, by how far over)", list(m0.lim), list(m1.lim), m0.lim.length !== m1.lim.length ? tcMark(m0.lim.length, m1.lim.length, true) : tcMark(m0.over, m1.over, true), "both");
    add("filings", "Filing warnings among holdings", String(m0.fil), String(m1.fil), tcMark(m0.fil, m1.fil, true), "long");
    lensesOn().forEach(function (l) { var b = checkLens(l, e0), af = checkLens(l, e1), f = b.co && all.some(function (e) { return checkLens(l, e).funds.length; }), t = function (x) { return lensCount(x) + (f ? ", " + pct(x.checked) + " checked" : ""); }; add("lens:" + l.id, l.name + " rules", t(b), t(af), lensMark(b, af), "both"); });
    add("cash", "Cash", usd(m0.cash), usd(m1.cash), "shown", "both");
    if (all.some(function (e) { return e.margin.loan > 0; })) {
      var lv = function (e) { return e.margin.leverage != null ? e.margin.leverage.toFixed(2) + "×" : "n/a"; };
      var dc = function (e) { return e.margin.dropToCall == null ? "none" : pct(e.margin.dropToCall); }, dv = function (e) { return e.margin.dropToCall == null ? 1 : e.margin.dropToCall; };
      add("equity", "Equity", usd(e0.margin.equity), usd(e1.margin.equity), "shown", "both", "equity");
      add("leverage", "Leverage", lv(e0), lv(e1), tcMark(e0.margin.leverage, e1.margin.leverage, true), "both", "leverage");
      add("dropToCall", "Market drop to a margin call", dc(e0), dc(e1), tcMark(dv(e0), dv(e1), false), "both", "dropToCall");
    }
    var first = mo <= 6 ? "short" : "long", rank = function (w) { return w === "fit" ? 0 : w === first ? 1 : w === "both" ? 2 : 3; };
    rows.forEach(function (r, i) { r.i = i; });
    rows.sort(function (x, y) { return rank(x.wt) - rank(y.wt) || x.i - y.i; });
    return rows;
  }
  function tcUpdate() {
    var out = $("tc-out"); if (!out) return;
    var ch = tcChanges(), L = state.limits;
    if (!ch.length) { out.innerHTML = '<p class="empty">Add a ticker and an amount to see the portfolio before and after.</p>'; return; }
    var p0 = { holdings: state.holdings, cash: state.cash, margin: state.margin, limits: L, strategy: state.strategy, starting: !!state.setup };
    var a = applyChanges(state.holdings, state.cash, state.margin, ch);
    var p1 = { holdings: a.holdings, cash: a.cash, margin: a.margin, limits: L, strategy: state.strategy, starting: !!state.setup, iraCash: a.iraCash };
    var e0 = evaluate(p0), e1 = evaluate(p1), mo = tc.mo, rows = tcRows(p0, p1, e0, e1, ch.map(function (c) { return c.t; }), mo, tc.dr, [e0, e1]);
    var first = mo <= 6 ? "short" : "long", pos = "", done = {};
    ch.forEach(function (c) { if (done[c.t]) return; done[c.t] = 1; pos += tcPosHtml(c.t, a, e0, e1, wholeOf(state.holdings, c.t), wholeOf(a.holdings, c.t), mo); });
    out.innerHTML = '<ul class="flags" id="tc-notes">' + a.notes.map(function (n) { return '<li class="' + (n.lvl === "bad" ? "bad" : "warn") + '">' + esc(n.msg) + "</li>"; }).join("") + "</ul>" +
      '<div class="table-scroll"><table id="tc-table"><thead><tr><th>Measure</th><th class="num">Before</th><th class="num">After</th><th>Mark</th></tr></thead><tbody>' +
      rows.map(function (r) { return '<tr data-k="' + esc(r.k) + '"' + (r.wt === "fit" ? ' class="tc-fit"' : "") + '><th scope="row"' + (r.tip ? ' data-tip="' + r.tip + '"' : "") + ">" + esc(r.label) + '</th><td class="num before">' + esc(r.b) + '</td><td class="num after">' + esc(r.a) + '</td><td class="mark ' + tcMarkCls(r.mark) + '">' + r.mark + "</td></tr>"; }).join("") + "</tbody></table></div>" +
      '<p class="small-note">The shaded rows are how the change fits your strategy. The rest are ordered for a ' + first + " horizon (" + tcMonths(mo) + "). Each mark compares one measure on its own; weighing them is your call. Sale proceeds repay any margin loan first, then go to cash." + (a.iraCash > 0 && e0.margin.loan > 0 ? " Money from an IRA sale stays in cash: an IRA can't repay the loan." : "") + farNote(mo) + "</p>" + pos;
  }
  function bindChanges() {
    var el = $("tchanges"); if (!el) return;
    var onEdit = function (e) {
      var id = e.target.id;
      if (id === "tc-mo") { var v = Math.round(+e.target.value); if (e.target.value !== "" && v >= 1 && v <= 120) { tc.mo = v; tcUpdate(); } else if (e.type === "change") e.target.value = tc.mo; return; }
      if (id === "tc-dr") { var d = +e.target.value; if (e.target.value !== "" && isFinite(d) && d > -100) { tc.dr = d; tcUpdate(); } return; }
      var row = e.target.closest(".tc-row"), f = (String(e.target.className).match(/\btc-(t|side|amt|unit|px|fund|from|acct)\b/) || [])[1];
      if (!row || !f) return;
      var i = +row.getAttribute("data-i"), R = tc.rows[i], v2 = e.target.value;
      if (f === "acct") R.hold = v2 === "" ? null : state.holdings[+v2];
      else if (f === "from") { R.from = v2.split("#")[0]; R.fromHold = v2.indexOf("#") > 0 ? state.holdings[+v2.split("#")[1]] : null; }
      else R[f] = v2;
      if (f === "t") row.querySelector(".tc-acct-slot").innerHTML = tcAcctHtml(R, i);
      if (f === "fund") row.querySelector(".tc-from").disabled = e.target.value !== "swap";
      tcUpdate();
    };
    el.addEventListener("input", onEdit); el.addEventListener("change", onEdit);
    el.addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b || !el.contains(b) || b.classList.contains("tip")) return;
      if (b.id === "tc-add") { tc.rows.push(tcBlank()); renderChanges(); var ts = el.querySelectorAll(".tc-t"); ts[ts.length - 1].focus(); }
      else if (b.classList.contains("tc-del")) { tc.rows.splice(+b.closest(".tc-row").getAttribute("data-i"), 1); if (!tc.rows.length) tc.rows.push(tcBlank()); renderChanges(); }
      else if (b.classList.contains("tc-h")) { tc.mo = +b.getAttribute("data-mo"); $("tc-mo").value = tc.mo; tcUpdate(); }
      else if (b.id === "tc-paste-add") {
        var addRows = []; tc.bad = [];
        $("tc-paste").value.split(/\r?\n/).forEach(function (line) {
          if (!line.trim()) return;
          var c = line.split(",").map(function (x) { return x.trim(); }), side = (c[1] || "").toLowerCase(), raw = c[2] || "", amt = raw.replace(/[$,\s]/g, "");
          if (c.length !== 3 || !/^[A-Za-z0-9.\-]{1,10}$/.test(c[0]) || (side !== "buy" && side !== "sell") || !(+amt > 0)) { tc.bad.push(line.trim()); return; }
          addRows.push({ t: c[0].toUpperCase(), side: side, amt: String(+amt), unit: raw.charAt(0) === "$" ? "dollars" : "shares", px: "", fund: "new", from: "" });
        });
        tc.rows = tc.rows.filter(function (r) { return r.t.trim(); }).concat(addRows);
        if (!tc.rows.length) tc.rows.push(tcBlank());
        renderChanges();
      }
    });
    /* Screen: "Test" adds a pro-rata buy of the test size, the same assumption the candidates table makes. */
    $("cands").addEventListener("click", function (e) {
      var b = e.target.closest("button.tc-test"); if (!b) return;
      var size = (+$("addpct").value || state.limits.addPct || 5) / 100;
      tc.rows = tc.rows.filter(function (r) { return r.t.trim(); });
      tc.rows.push({ t: b.getAttribute("data-t"), side: "buy", amt: String(Math.round(size * derive().total)), unit: "dollars", px: "", fund: "prorata", from: "" });
      showTab("portfolio"); renderChanges(); openSec("sec-changes"); $("sec-changes").scrollIntoView({ block: "start" });
    });
    renderChanges();
  }

  /* ============ investor lenses (step 7) ============
     The rules are in lenses.js, which the owner edits. Here is how each kind of rule is checked. needs: the numbers it
     must have. label: its wording. all: a check of the whole portfolio, returning { ok, txt }. each: a check of one
     holding, returning { ok, txt } or null when there is no data for it. co: it reads company filings, so funds are left
     out (the owner's decision) and the share checked is shown. Contract: tests/lenses.test.cjs. */
  function lensVals(co, f) { return co ? co.quarters.map(f) : []; }
  function lensSum4(co, k) { var v = lensVals(co, function (q) { return q[k]; }).slice(-4); return v.length === 4 && v.every(function (x) { return x != null; }) ? v[0] + v[1] + v[2] + v[3] : null; }
  function lensLast(co) { return co && co.quarters.length ? co.quarters[co.quarters.length - 1] : null; }
  /* Points the worst quarter fell below the company's own average. Needs two years of quarters. */
  function lensMargin(k) {
    return function (r, s, co) {
      var v = lensVals(co, function (q) { return q.m ? q.m[k] : null; }).filter(function (x) { return x != null; });
      if (v.length < 8) return null;
      var low = (v.reduce(function (a, x) { return a + x; }, 0) / v.length - Math.min.apply(null, v)) * 100;
      return { ok: low <= r.max + 1e-9, txt: low.toFixed(1) + " points" };
    };
  }
  var LENS_CHECKS = {
    holdings: { needs: ["min", "max"], label: function (r) { return r.min + " to " + r.max + " holdings"; },
      all: function (r, e, x) { return { ok: x.length >= r.min && x.length <= r.max, txt: x.length + (x.length === 1 ? " holding" : " holdings") }; } },
    topShare: { needs: ["n", "min"], label: function (r) { return "Largest " + r.n + " are " + r.min + "% or more of what you hold"; },
      all: function (r, e, x) { var w = x.map(function (s) { return s.value; }).sort(function (a, b) { return b - a; }).slice(0, r.n).reduce(function (a, v) { return a + v; }, 0) / e.invested; return { ok: w >= r.min / 100 - 1e-9, txt: pct(w) }; } },
    cash: { needs: ["min"], label: function (r) { return "Cash is " + r.min + "% or more of the portfolio"; },
      all: function (r, e) { var w = (e.total - e.invested) / e.total; return { ok: w >= r.min / 100 - 1e-9, txt: pct(w) }; } },
    noMargin: { needs: [], label: function () { return "No margin loan"; },
      all: function (r, e) { return { ok: !(e.margin.loan > 0), txt: e.margin.loan > 0 ? usd(e.margin.loan) + " loan" : "no loan" }; } },
    turnover: { needs: [], label: function () { return "Low turnover"; }, all: function () { return { txt: "The app does not record past trades." }; } },
    weightRange: { needs: ["min", "max"], label: function (r) { return "Each holding is " + r.min + "% to " + r.max + "%"; },
      each: function (r, s) { return { ok: s.w >= r.min / 100 - 1e-9 && s.w <= r.max / 100 + 1e-9, txt: pct(s.w) }; } },
    heldYears: { needs: ["min"], label: function (r) { return "Each holding held " + r.min + " years or more"; },
      each: function (r, s) {   // the oldest row counts; a row with no usable date could be older, so it can't be a miss
        var hp = s.rows.map(function (x) { return holdPeriod(x.acq); }), known = hp.filter(function (h) { return h && !h.future; });
        var y = known.length ? Math.max.apply(null, known.map(function (h) { return h.days; })) / 365.25 : 0, ok = y >= r.min;
        return ok || known.length === hp.length ? { ok: ok, txt: y.toFixed(1) + " years" } : null;
      } },
    fcf: { co: true, needs: [], label: function () { return "Free cash flow after stock pay is positive (12 months)"; },
      each: function (r, s, co) { var f = lensSum4(co, "fcfAfterSbc"); return f == null ? null : { ok: f > 0, txt: money(f) }; } },
    fcfSteady: { co: true, needs: ["min", "of"], label: function (r) { return "Free cash flow after stock pay was positive in " + r.min + " of the last " + r.of + " quarters"; },
      each: function (r, s, co) {
        var v = lensVals(co, function (q) { return q.fcfAfterSbc; }).slice(-r.of);
        if (v.length < r.of || v.some(function (x) { return x == null; })) return null;
        var n = v.filter(function (x) { return x > 0; }).length; return { ok: n >= r.min, txt: n + " of " + r.of };
      } },
    grossMargin: { co: true, needs: ["max"], label: function (r) { return "Gross margin never fell more than " + r.max + " points below its average (up to 3 years)"; }, each: lensMargin("gm") },
    opMargin: { co: true, needs: ["max"], label: function (r) { return "Operating margin never fell more than " + r.max + " points below its average (up to 3 years)"; }, each: lensMargin("opMargin") },
    shares: { co: true, needs: ["max"], label: function (r) { return "Share count up no more than " + r.max + "% in a year"; },
      each: function (r, s, co) { var q = lensLast(co), v = q && q.m ? q.m.dilutionYoY : null; return v == null ? null : { ok: v <= r.max / 100 + 1e-9, txt: sgn(v) }; } },
    interestCover: { co: true, needs: ["min"], label: function (r) { return "Operating income covers interest " + r.min + " times or more"; },
      each: function (r, s, co) { var q = lensLast(co), v = q && q.m ? q.m.interestCover : null; return v == null ? null : { ok: v >= r.min, txt: v.toFixed(1) + "×" }; } },
    debtYears: { co: true, needs: ["max"], label: function (r) { return "Debt less cash is " + r.max + " years of free cash flow or less"; },
      each: function (r, s, co) {
        var q = lensLast(co), f = lensSum4(co, "fcfAfterSbc");
        if (!q || q.debt == null || q.cash == null) return null;
        var net = q.debt - q.cash;
        if (net <= 0) return { ok: true, txt: "more cash than debt" };
        return f == null ? null : f <= 0 ? { ok: false, txt: "no free cash flow to repay it" } : { ok: net / f <= r.max, txt: (net / f).toFixed(1) + " years" };
      } },
    priceFcf: { co: true, needs: ["max"], label: function (r) { return "Price is " + r.max + " times free cash flow or less"; },
      each: function (r, s, co) {
        var q = lensLast(co), f = lensSum4(co, "fcfAfterSbc"), P = s.rows[0].price;
        if (f == null || !(q.dilutedShares > 0) || !(P > 0)) return null;
        if (f <= 0) return { ok: false, txt: "negative free cash flow" };
        var v = P * q.dilutedShares / f; return { ok: v <= r.max, txt: v.toFixed(1) + "×" };
      } },
    belowHigh: { needs: ["min"], label: function (r) { return "Price is " + r.min + "% or more below its 1-year high"; },
      each: function (r, s) { var d = DATA && DATA.tickers[s.t]; return !d || d.ddHigh == null ? null : { ok: -d.ddHigh >= r.min / 100 - 1e-9, txt: pct(-d.ddHigh) }; } }
  };
  function lensShare(x, e) { return e.invested > 0 ? x.reduce(function (a, s) { return a + s.value; }, 0) / e.invested : 0; }
  function lensRule(r, e, held) {
    var C = Object.prototype.hasOwnProperty.call(LENS_CHECKS, r.check) ? LENS_CHECKS[r.check] : null, out = { check: r.check, label: String(r.check), why: r.why || "", status: "unknown", detail: "" };
    if (!C) { out.detail = "The app has no check with this name. See the list at the top of lenses.js."; return out; }
    var gone = C.needs.filter(function (k) { return typeof r[k] !== "number" || !isFinite(r[k]); });
    if (gone.length) { out.detail = "This rule needs a number for " + gone.join(" and ") + " in lenses.js."; return out; }
    out.label = C.label(r);
    if (!held.length) { out.detail = "No holdings yet."; return out; }
    if (C.all) { var a = C.all(r, e, held); out.status = a.ok == null ? "unknown" : a.ok ? "pass" : "miss"; out.detail = a.txt; return out; }
    var miss = [], none = [], n = held.length;
    if (C.co) {
      held = held.filter(function (s) { return !isFund(s.t, e.splits); });
      if (!held.length) { out.detail = "Only funds held."; return out; }
      n = held.length;
    }
    held.forEach(function (s) { var v = C.each(r, s, companyFor(s.t)); if (!v) none.push(s.t); else if (!v.ok) miss.push(s.t + " " + v.txt); });
    out.status = miss.length ? "miss" : none.length ? "unknown" : "pass";
    out.detail = miss.join(", ") + (none.length ? (miss.length ? ". " : "") + "No data for " + none.join(", ") : "") ||
      (C.co ? (n === 1 ? "1 company" : "all " + n + " companies") + ", " + pct(lensShare(held, e)) + " of what you hold" : n === 1 ? "your 1 holding" : "all " + n + " holdings");
    return out;
  }
  function checkLens(lens, e) {
    var held = e.stocks.filter(function (s) { return s.t && s.value > 0; });
    var out = { id: lens.id, name: lens.name, pass: 0, miss: 0, unknown: 0, rules: (lens.rules || []).filter(function (r) { return r.on !== false; }).map(function (r) { return lensRule(r, e, held); }) };
    out.rules.forEach(function (r) { out[r.status]++; });
    out.funds = held.filter(function (s) { return isFund(s.t, e.splits); }).map(function (s) { return s.t; });
    out.checked = lensShare(held.filter(function (s) { return !isFund(s.t, e.splits) && companyFor(s.t); }), e);
    out.co = out.rules.some(function (r) { return Object.prototype.hasOwnProperty.call(LENS_CHECKS, r.check) && LENS_CHECKS[r.check].co; });
    return out;
  }
  function lensesOn() { return (Array.isArray(window.LENSES) ? window.LENSES : []).filter(function (l) { return l && l.on !== false; }); }
  function lensCount(x) { return x.pass + " pass, " + x.miss + " miss, " + x.unknown + " unknown"; }
  /* Toward or away from a style. When a rule goes in or out of unknown there is nothing fair to compare. */
  function lensMark(b, a) {
    if (b.unknown !== a.unknown) return "unknown";
    // More passes with less checked may only mean the failing stock became a fund, so that is not called better.
    if (a.pass > b.pass && a.co && (a.funds.length || b.funds.length) && a.checked < b.checked - 1e-9) return "shown";
    if (a.pass !== b.pass) return a.pass > b.pass ? "better" : "worse";
    return a.rules.every(function (r, i) { return r.status === b.rules[i].status; }) ? "same" : "shown";
  }
  function renderLenses() {
    var el = $("lenses"), ls = lensesOn(), h = '<h2 data-tip="lens">Investor lenses</h2>';
    if (!Array.isArray(window.LENSES)) { el.innerHTML = h + '<p class="empty">The rules in lenses.js did not load. If you just edited that file, look for a missing comma, quote or bracket.</p>'; return; }
    if (!ls.length) { el.innerHTML = h + '<p class="empty">Every lens is switched off in lenses.js.</p>'; return; }
    // Read which sections are open from the page itself: the browser's toggle event comes too late for a redraw in the same instant.
    var d = derive(), lensOpen = {};
    el.querySelectorAll("details[data-lens]").forEach(function (x) { lensOpen[x.getAttribute("data-lens")] = x.open; });
    el.innerHTML = h + '<p class="small-note" style="margin:6px 0 12px">How your portfolio compares with known investing styles, rule by rule. The rules are simplified versions of each style, with numbers you can edit in docs/lenses.js. They are not advice, and not what these investors hold or would do. Lenses never change your limits or targets.' + (FIL && !FIL.sample ? "" : " Rules about companies need your own out/filings.json, from scripts/fetch_filings.py.") + "</p>" +
      ls.map(function (l) {
        var x = checkLens(l, d);
        return '<details class="lens" data-lens="' + esc(l.id) + '"' + (lensOpen[l.id] ? " open" : "") + "><summary><strong>" + esc(l.name) + "</strong> <span class=\"lens-n\">" + lensCount(x) + '</span></summary><p class="small-note">' + esc(l.about) + (x.co ? " Company rules checked " + pct(x.checked) + " of what you hold." + (x.funds.length ? " Left out as funds: " + esc(x.funds.join(", ")) + "." : "") : "") + '</p><div class="table-scroll"><table><thead><tr><th>Rule</th><th>Result</th><th>Your portfolio</th></tr></thead><tbody>' +
          x.rules.map(function (r) { return '<tr><th scope="row">' + esc(r.label) + '<span class="sub">' + esc(r.why) + '</span></th><td class="mark ' + (r.status === "pass" ? "pos" : r.status === "miss" ? "neg" : "amb") + '">' + r.status + "</td><td>" + esc(r.detail) + "</td></tr>"; }).join("") +
          '</tbody></table></div><p class="small-note"><strong>What the app can\'t see:</strong> ' + esc(l.cannotSee) + "</p></details>";
      }).join("");
  }

  /* ============ decide tab: the tree ============ */
  /* "size" is not in here: addCheck() answers it, because the app knows the limits. */
  var T = {
    start: { q: "What changed since you last decided?", help: "Pick the closest match. If the honest answer is only the price, take the first option.",
      opts: [["Only the price moved", "cash"], ["A thesis metric broke (margin stalls, mix falls, retention drops)", "thesis_broke"], ["A thesis metric confirmed, and the price dropped anyway", "size"],
        ["The price now implies more growth than I believe", "valuation"], ["A balance limit is breached (size, sector, correlation, volatility)", "balance"],
        ["A scheduled event is coming (earnings, lock-up release)", "event"], ["I need this cash within about 3 years", "needcash"], ["I found a clearly better use of the money", "swap"]] },
    cash: { q: "If you held cash instead of these shares, would you buy at today's price?", help: "Cost basis matters for taxes. It tells you nothing about where the stock goes next.", opts: [["Yes, I would buy", "thesis"], ["No, I would not", "whyno"]] },
    thesis: { q: "Can you state a thesis that could be proven wrong, with 2 or 3 metrics and the level where you would change your mind?", help: "Cost basis never belongs in the thesis.", opts: [["Yes, written down", "size"], ["No, it is a feeling", "L_write"]] },
    whyno: { q: "Is that because of new information, or because the price moved?", help: "New information means a thesis metric, the valuation, or something in the filings.", opts: [["New information about the business or valuation", "L_exit"], ["Only the price, or the gain or loss I am sitting on", "L_bias"]] },
    thesis_broke: { q: "How long has the metric been broken?", help: "A common rule: a metric stalling for 2 or more quarters.", opts: [["Two or more quarters, or it crossed my kill level", "L_exit"], ["One quarter, inside my tolerance", "L_review"]] },
    valuation: { q: "Is the business still doing what you expected?", help: "The thesis can be right and the stock still overpriced.", opts: [["Yes, the business is fine", "L_trimval"], ["No, the business is slipping too", "L_exit"]] },
    balance: { q: "Is the thesis intact?", help: "Trimming for balance should come from the weakest thesis in the breached group, not automatically from this holding.", opts: [["Yes, intact", "L_balance"], ["No", "L_exit"]] },
    event: { q: "Is the event something you can prepare for rather than react to?", help: "Lock-ups, earnings and index changes move price for reasons unrelated to the thesis.", opts: [["Yes, it is on the calendar", "L_event"], ["It already happened and the price jumped", "cash"]] },
    needcash: { q: "Is the money needed in 3 years or less?", help: "Money needed that soon should not depend on an equity price.", opts: [["Yes", "L_needcash"], ["No, it is longer", "start_note"]] },
    start_note: { q: "Then the cash need is not a trigger. What else changed?", help: "Go back to the start and pick again.", opts: [["Back to the first question", "start"]] },
    swap: { q: "Is the alternative better after taxes and trading costs?", help: "A swap that only looks better before taxes is usually not better.", opts: [["Yes, clearly, after taxes", "L_swap"], ["Not sure", "L_hold"]] }
  };

  function ctxFor() {
    var d = derive(), h = d.rows[+state.pick] || null;
    if (!h) return null;
    var L = state.limits, hp = holdPeriod(h.acq), days = hp && !hp.future ? hp.days : null;
    var st = d.stocks.filter(function (x) { return x.rows.indexOf(h) >= 0; })[0];
    // weight and held are the whole stock, over every account and class; shares, cost, value and gain are this row's.
    return { d: d, h: h, s: { ticker: h.t, name: st.name, held: st.value, other: st.value - h.value, parts: acctParts(st), iraAlso: h.acct === "ira" ? "" : iraAlso(h.t ? tickerOf(d, h.t) : st), shares: h.sh, cost: h.cost, price: h.price || h.cost, value: h.value, basis: h.sh * h.cost, plUsd: h.value - h.sh * h.cost,
      pl: h.sh * h.cost ? (h.value - h.sh * h.cost) / (h.sh * h.cost) : 0, weight: st.w, maxw: L.maxStock / 100, days: days, hp: hp, hasCost: h.cost > 0, taxable: h.acct !== "ira", port: d.base, sector: h.sector, breakeven: (h.price || h.cost) ? h.cost / (h.price || h.cost) - 1 : 0 } };
  }
  /* Dollars that can be added before the per-stock limit (counting funds) or the sector limit is reached. */
  /* For a broad fund: up to where a stock inside it reaches the per-stock limit, or a sector it is split over the sector limit. */
  function broadRoom(c) {
    var d = c.d, L = state.limits, by = {}, best = { usd: Infinity, name: "" };
    var cap = function (left, share, name) { var u = Math.max(0, left * d.base / share); if (u < best.usd) best = { usd: u, name: name }; };
    inside(d, c.s.ticker).forEach(function (x) { cap(L.maxStock / 100 - x.total, x.share, L.maxStock + "% per-stock limit in " + x.t + ", which is inside it"); });
    addSector(by, c.s.sector, 1, c.h.split);
    Object.keys(by).forEach(function (k) { if (k !== "Unknown") cap(L.maxSector / 100 - (d.sectors[k] || 0), by[k], L.maxSector + "% " + k + " sector limit"); });
    return best;
  }
  /* The stock inside a broad fund that is over the per-stock limit and takes the most selling to fix: { t, total, n: shares of the fund
     to sell, fixes: whether you hold that many }, or null. */
  function broadOver(c) {
    var d = c.d, L = state.limits.maxStock, l = inside(d, c.s.ticker).filter(function (x) { return overStock(x.total, L); }).map(function (x) {
      var n = Math.ceil((x.total - L / 100) / x.share * d.base / c.s.price - 1e-6); return { t: x.t, total: x.total, n: n, fixes: n <= c.s.shares + 1e-9 };
    });
    return l.sort(function (a, b) { return b.fixes - a.fixes || b.n - a.n; })[0] || null;
  }
  function roomFor(c) {
    if (isBroad(c.s.ticker)) return broadRoom(c).usd;
    var s = c.s, d = c.d, x = throughOf(d.through, s.ticker), stock = Math.max(0, s.maxw * d.base - (x ? x.total * d.base : s.held));
    return s.sector === "Unknown" ? stock : Math.min(stock, Math.max(0, state.limits.maxSector / 100 * d.base - (d.sectors[s.sector] || 0) * d.base));
  }
  /* Is this flag a broken limit that a stock counts toward? The swing and a margin call are everyone's. */
  function countsFor(f, t, sector) {
    if (f.k === "stock" || f.k === "through" || f.k === "corr" || f.k === "cluster") return flagIsFor(f, t);
    return f.k === "sector" ? f.s === sector || isBroad(t) && !!(splitOf(state.strategy.etfSplits, t) || { parts: [] }).parts.some(function (q) { return q[0] === f.s; }) : f.k === "margin" ? f.lvl === "bad" : f.k === "vol";
  }
  /* Would buying more keep every balance limit met? Worked out each time it is shown, so it follows the holdings and limits.
     Returns { leaf, a: the answer, broken: flags, eased: the swing's flag if this buy lowers it, sh: whole shares that fit }.
     broken is only what this stock counts toward: review points, targets and filing flags are not limits. */
  function addCheck(c) {
    var s = c.s;
    if (!(s.price > 0)) return { leaf: "L_noprice", a: "Can't tell without a price", broken: [], eased: null, sh: 0 };
    var eased = null, has = isBroad(s.ticker) ? inside(c.d, s.ticker) : [], broken = c.d.flags.filter(function (f) { return countsFor(f, s.ticker, s.sector) || (f.k === "stock" || f.k === "through") && has.some(function (x) { return sameStock(x.t, f.t); }); });
    // A buy that lowers the swing is one way to fix it, so then the swing doesn't count against it.
    var vol = broken.filter(function (f) { return f.k === "vol"; })[0];
    if (vol) {
      var a = applyChanges(state.holdings, state.cash, state.margin, [{ t: s.ticker, side: "buy", shares: 1, row: c.h.idx, funding: "new" }]);
      var e = a.trades.length ? evaluate({ holdings: a.holdings, cash: a.cash, margin: a.margin, limits: state.limits, strategy: state.strategy, starting: !!state.setup }) : null;
      if (e && e.pv != null && e.pv < c.d.pv) { eased = vol; broken = broken.filter(function (f) { return f !== vol; }); }
    }
    var sh = Math.floor(roomFor(c) / s.price + 1e-9), ok = !broken.length && sh >= 1;
    return { leaf: ok ? "L_add" : "L_noroom", a: !ok ? "No" : eased ? "No, but buying this lowers the swing" : "Yes", broken: broken, eased: eased, sh: sh };
  }
  function roomCaps(c) {
    if (isBroad(c.s.ticker)) return "(up to the " + broadRoom(c).name + ")";
    var Lm = state.limits, x = throughOf(c.d.through, c.s.ticker);
    return "(the tighter of the " + Lm.maxStock + "% per-stock limit" + (x ? ", counting your funds " + throughParts(x) + "," : "") + " and the " + Lm.maxSector + "% " + c.s.sector + " sector limit)";
  }
  function taxLoss(s) {
    if (!s.taxable) return "In an IRA or 401k a loss gives no tax deduction, and the wash-sale rule can still apply across accounts.";
    return "Selling realizes a loss of " + usd(-s.plUsd) + ". It offsets capital gains plus up to $3,000 of ordinary income a year. " + washSale(s.ticker);
  }
  function taxGain(s) {
    if (!s.taxable) return ["In an IRA or 401k, selling a gain is not taxed in the account."];
    var f = ["Selling realizes a gain of " + usd(s.plUsd) + ". Pair it with realized losses elsewhere if you have them, and sell the highest-cost lots first."];
    var hp = s.hp;
    if (!hp) f.push("Add the acquired date on the Portfolio tab for a holding-period check.");
    else if (hp.future) f.push("The acquired date is in the future: check it on the Portfolio tab.");
    else if (!hp.long && hp.left <= 65) f.push("You are " + hp.left + " day" + (hp.left === 1 ? "" : "s") + " from long-term: it turns long-term on " + hp.on + ". Long-term rates are usually much lower, so waiting may be worth real money.");
    else if (!hp.long) f.push("Held " + hp.days + " days: this would be taxed as a short-term gain. It turns long-term on " + hp.on + ".");
    return f;
  }
  function exitTax(s) { return (s.pl < 0 ? [taxLoss(s)] : s.pl > 0 ? taxGain(s) : []).concat(s.iraAlso ? [s.iraAlso] : []); }

  function ruleLines(c) {
    return evalRules(c.h.rules, companyFor(c.h.t)).filter(function (e) { return e.status === "tripped"; }).map(function (e) { return "Your own rule has tripped: " + e.label + " (latest " + fmtM(e.latest, e.def) + ")."; });
  }
  var L = {
    L_hold: { kind: "hold", title: "Hold. No action.", text: "The thesis stands and there is no trigger to act on.", facts: function (c) {
      var f = ["Next check: thesis metrics at the next quarterly filing; size and valuation monthly."];
      c.d.flags.filter(function (x) { return flagIsFor(x, c.s.ticker); }).forEach(function (x) { f.push((isTargetFlag(x) ? "Target: " : "Balance flag: ") + x.msg); });
      return f; } },
    L_write: { kind: "wait", title: "Wait. Write the thesis first.", text: "Without a falsifiable thesis, a buy or a sell is a reaction to price.", facts: function () {
      return ["Write the thesis as one sentence you could prove wrong.", "Pick 2 or 3 metrics from the filings, each with a direction and a level where you would change your mind.", "Come back to the tree with those written down."]; } },
    L_bias: { kind: "wait", title: "Wait. This looks like anchoring or loss aversion.", text: "Your reasoning is about the price you paid, not about the business.", facts: function (c) {
      var s = c.s, f = ["The cash test said you would not buy at " + usd2(s.price) + ", and the reason is price only. Write the thesis and re-run the test with it in hand."];
      if (s.pl < 0) f.push("Getting back to " + usd2(s.cost) + " needs a " + pct(s.breakeven, 0) + " gain. The market does not know your cost.");
      if (s.pl > 0) f.push("Selling a winner early to lock in a good feeling is the disposition effect. Apply the same triggers you would apply to a loser.");
      return f; } },
    L_add: { kind: "add", title: "Add in planned tranches.", text: "You would buy at today's price, the thesis is written, and the limits have room.", facts: function (c) {
      var s = c.s, x = addCheck(c), sh = x.sh;
      var f = ["Room under " + mine() + "limits: " + usd(roomFor(c)) + ", about " + sh + " share" + (sh === 1 ? "" : "s") + " at " + usd2(s.price) + " " + roomCaps(c) + "."];
      if (x.eased) f.push(x.eased.msg + " Buying this lowers it.");
      blindTo(c.d, state.limits).filter(function (b) { return sameStock(b.t, s.ticker) || b.funds.indexOf(s.ticker) >= 0; }).forEach(function (b) { f.push(blindMsg(b) + " If it is, there is less room than this."); });
      f.push("That room counts the per-stock and sector limits only. Type the shares in Compare plans below to see the rest.");
      if (sh >= 3) f.push("Split it into 3 tranches of about " + Math.floor(sh / 3) + " share" + (sh < 6 ? "" : "s") + ", spaced around known events such as earnings or lock-up dates.");
      if (s.pl < 0 && s.shares > 0 && sh > 0) {
        var n = Math.min(s.shares, sh), avg = (s.shares * s.cost + n * s.price) / (s.shares + n);
        f.push("Averaging down by " + n + " shares moves your average cost from " + usd2(s.cost) + " to " + usd2(avg) + ", and the gain needed to break even from " + pct(s.breakeven, 0) + " to " + pct(avg / s.price - 1, 0) + ". Dollars at risk rise from " + usd(s.value) + " to " + usd(s.value + n * s.price) + ".");
        f.push("The lower average is a side effect. The thesis is the reason to buy.");
      }
      return f; } },
    L_noroom: { kind: "hold", title: "Do not add. There is no room.", text: "You may want more of it, but a balance limit leaves no room to buy.", facts: function (c) {
      var s = c.s, x = addCheck(c), f = x.broken.map(function (b) { return b.msg; });
      return f.length ? f.concat("A broken limit is a reason to act. Start over and pick \"A balance limit is breached\" to see what to trim.")
        : ["Room under " + mine() + "limits: " + usd(roomFor(c)) + ", less than one share at " + usd2(s.price) + " " + roomCaps(c) + "."]; } },
    L_noprice: { kind: "wait", title: "Wait. The app cannot check your limits.", text: "This holding has no price or cost yet, so its weight is unknown.", facts: function () {
      return ["Get real prices at the top of the page, or type a price for it on the Portfolio tab. Then come back to the tree."]; } },
    L_exit: { kind: "sell", title: "Re-evaluate. Reduce or exit.", text: "New information broke the case, or you would not buy it today for a reason that is not the price.", facts: function (c) {
      return ruleLines(c).concat(["Decide the exit size now, by thesis: all, or down to a smaller weight you would hold."], exitTax(c.s), ["Compare with a hedge: a protective put or a collar keeps the shares but floors the loss. Puts cost more when implied volatility is high."]); } },
    L_review: { kind: "wait", title: "Review at the next filing. Do not act mid-quarter.", text: "One bad quarter inside your stated tolerance is a flag, not a verdict.", facts: function (c) {
      return ruleLines(c).concat(["Note the metric, the level, and the date in the journal.", "Set the kill level now: the value at which a second miss means exit.", "Re-check at the next 10-Q."]); } },
    L_trimval: { kind: "sell", title: "Trim on valuation.", text: "The business is fine and the price implies more growth than you believe. Sell part, keep the thesis.", facts: function (c) {
      return ["Work backward from the price: what growth rate does " + usd2(c.s.price) + " assume, and do you believe it?", "Trim toward your target weight rather than all at once."].concat(exitTax(c.s)); } },
    L_balance: { kind: "sell", title: "Trim for balance.", text: "A limit you set is breached and the thesis is intact, so the fix is size, not conviction.", facts: function (c) {
      var s = c.s, d = c.d, Lm = state.limits, f = [];
      var x = throughOf(d.through, s.ticker), funds = x ? x.total - x.direct : 0;
      if (isBroad(s.ticker)) {
        var bo = broadOver(c);
        if (bo) f.push("Per-stock: " + bo.t + " is " + pct(bo.total) + " counting your funds, against a " + Lm.maxStock + "% limit. " + (bo.fixes ? "Selling about " + shTxt(bo.n) + " shares of " + s.ticker + " (" + usd(bo.n * s.price) + ") returns it to the limit. So does selling " + bo.t + ", if you hold it." : "Selling " + s.ticker + " can't bring " + bo.t + " under. Trimming " + bo.t + " would."));
      } else if (x && overStock(x.total, Lm.maxStock)) {
        var tx = (x.total - s.maxw) * d.base, head = "Per-stock: " + pct(x.total) + " counting your funds " + throughParts(x) + ", against a " + Lm.maxStock + "% limit. ";
        f.push(head + (overStock(funds, Lm.maxStock) ? "Your funds alone hold " + pct(funds) + ", so selling " + s.ticker + " cannot bring it under. Trimming a fund would." :
          "Selling about " + Math.ceil(tx / s.price - 1e-9) + " shares (" + usd(tx) + ") returns it to the limit."));
      } else if (overStock(s.weight, Lm.maxStock)) { var ex = s.held - s.maxw * d.base; f.push("Per-stock: " + pct(s.weight) + s.parts + " against a " + Lm.maxStock + "% limit. Selling about " + Math.ceil(ex / s.price) + " shares (" + usd(ex) + ") returns it to the limit."); }
      var secW = d.sectors[s.sector] || 0;
      if (s.sector !== "Unknown" && secW > Lm.maxSector / 100) { var sx = (secW - Lm.maxSector / 100) * d.base; f.push(s.sector + " is " + pct(secW) + " against a " + Lm.maxSector + "% limit, so " + usd(sx) + " has to come out of the sector. Take it from the holding with the weakest thesis, not automatically from " + s.ticker + "."); }
      d.pairs.filter(function (p) { return sameStock(p.a, s.ticker) || sameStock(p.b, s.ticker); }).forEach(function (p) { f.push("Correlation: " + p.a + " and " + p.b + " at " + p.c.toFixed(2) + ", over " + mine() + Lm.maxCorr + " limit. Keep the one with the stronger thesis and size the other down."); });
      d.clusters.filter(function (cl) { return cl.ts.some(function (t) { return sameStock(t, s.ticker); }) && cl.w > Lm.maxStock / 100; }).forEach(function (cl) { f.push("Cluster: " + cl.ts.join(", ") + " move together and add up to " + pct(cl.w) + ", over " + mine() + Lm.maxStock + "% per-stock limit. Treat them as one position: trim the one with the weakest thesis, not automatically " + s.ticker + "."); });
      if (d.pv != null && d.pv > Lm.volBudget / 100) f.push("The portfolio's typical swing is " + pct(d.pv) + " a year against " + mine() + Lm.volBudget + "% limit. Trimming the positions that swing most and move most with the rest lowers it fastest. The Screen tab shows what adding a low-correlation holding would do.");
      if (!f.length) f.push("This holding does not breach any limit you set. Check the limits on the Portfolio tab, or pick another branch.");
      return f.concat(exitTax(s)); } },
    L_event: { kind: "wait", title: "Review before the date. Do not react mid-event.", text: "Scheduled events move price for reasons separate from the thesis.", facts: function () {
      return ["Write your expectation for the event now: what number would confirm or break a thesis metric?", "Decide the size of any trade before the event, not during it.", "Lock-up releases add sellable shares. One option is to buy in tranches around each date."]; } },
    L_needcash: { kind: "sell", title: "Reduce. This money should not sit in equities.", text: "Cash needed within about 3 years can be forced out at a bad price.", facts: function (c) {
      return ["Sell enough to cover the need plus a buffer, starting with the lots that minimize tax."].concat(exitTax(c.s)); } },
    L_swap: { kind: "sell", title: "Swap, minding taxes.", text: "Only worth it when the new idea is clearly better after tax and costs.", facts: function (c) {
      return ["Write the new idea's thesis and kill metrics first. The old position deserves the same test.", "Use the Screen tab to see whether the new idea also improves balance."].concat(exitTax(c.s)); } }
  };
  var KIND_TAG = { hold: ["Hold", ""], wait: ["Wait", "wait"], add: ["Add", "add"], sell: ["Reduce or sell", "sell"] };

  var path = [], current = "start";

  function renderPick() {
    var d = derive(), sel = $("pick");
    if (!d.rows.length) { sel.innerHTML = '<option value="">No holdings yet</option>'; state.pick = ""; return; }
    if (state.pick === "" || !d.rows[+state.pick]) state.pick = "0";
    sel.innerHTML = d.rows.map(function (r, i) { return '<option value="' + i + '"' + (String(i) === String(state.pick) ? " selected" : "") + ">" + esc(r.t || "(blank)") + (r.t && d.rows.some(function (x) { return x !== r && x.t === r.t; }) ? r.acct === "ira" ? " (IRA)" : " (taxable)" : "") + " · " + pct(r.w) + "</option>"; }).join("");
  }
  function renderDecide() {
    renderPick();
    var c = ctxFor(), walk = $("walk");
    if (!c) { walk.innerHTML = '<p class="empty">Add a holding on the Portfolio tab first.</p>'; $("stats").innerHTML = ""; $("chart").innerHTML = ""; $("autoflags").innerHTML = ""; $("plans-panel").innerHTML = ""; $("whatif-panel").innerHTML = ""; $("dstats-panel").innerHTML = ""; return; }
    var mine = c.d.flags.filter(function (x) { return (x.k !== "filing") && (flagIsFor(x, c.s.ticker) || ((x.k === "sector" || x.k === "drift") && x.s && x.s === c.s.sector) || x.k === "vol" || x.k === "margin"); });
    var hasRule = mine.some(function (x) { return x.k === "rule"; }), hasBal = mine.some(function (x) { return x.k !== "rule" && x.k !== "dd" && x.k !== "nodata" && !isTargetFlag(x); });
    $("autoflags").innerHTML = mine.length ? '<ul class="flags" style="margin-top:12px">' + mine.map(function (f) { return '<li class="' + f.lvl + '">' + esc(f.msg) + "</li>"; }).join("") + '</ul><div class="row-actions" style="margin-top:10px">' +
      (hasRule ? '<button class="btn ghost small" type="button" id="go-thesis">Start from the thesis branch</button>' : "") + (hasBal ? '<button class="btn ghost small" type="button" id="go-balance">Start from the balance branch</button>' : "") + "</div>" : "";
    var gb = $("go-balance"); if (gb) gb.addEventListener("click", function () { path = [{ q: T.start.q, a: "A balance limit is breached", from: "start" }]; current = "balance"; renderWalk(); });
    var gt = $("go-thesis"); if (gt) gt.addEventListener("click", function () { path = [{ q: T.start.q, a: "A thesis metric broke", from: "start" }]; current = "thesis_broke"; renderWalk(); });
    renderStatsPanel(c); renderPlans(c); renderWhatIf(c); renderWalk(); renderChart(c); renderDStats(c); renderRules(c); renderFilings(c);
  }
  function renderStatsPanel(c) {
    var s = c.s, h = c.h, cls = s.pl < 0 ? "neg" : "pos";
    var rows = [["Position value", usd(s.value), ""], ["Cost basis", s.hasCost ? usd(s.basis) : "add your average cost", s.hasCost ? "" : "amb"], ["Gain or loss", s.hasCost ? usd(s.plUsd) + " (" + sgn(s.pl) + ")" : "n/a", s.hasCost ? cls : ""],
      ["Gain needed to break even", s.price && s.hasCost ? sgn(s.breakeven) : "n/a", s.breakeven > 0 ? "neg" : "pos"], ["Weight in portfolio", ofMax(s.ticker, s.weight, state.limits.maxStock) + s.parts, overStock(s.weight, state.limits.maxStock) && !isBroad(s.ticker) ? "amb" : ""],
      ["Sector", s.sector + (c.d.sectors[s.sector] ? " (" + pct(c.d.sectors[s.sector]) + ")" : ""), ""],
      [h.short ? "Volatility (" + h.n + " days since listing)" : "1y volatility", h.vol != null ? pct(h.vol, 0) : "n/a", ""], ["1y max drawdown", h.maxdd != null ? pct(h.maxdd, 0) : "n/a", h.maxdd != null && -h.maxdd > state.limits.ddBudget / 100 ? "amb" : ""],
      ["Holding period", !s.hp ? "add acquired date" : s.hp.future ? "acquired date is in the future: check it" : s.hp.days + " days" + (s.hp.long ? " (long-term)" : " (short-term, long-term on " + s.hp.on + ")"), s.hp && s.hp.future ? "amb" : ""]];
    if (h.fallback) rows.unshift(["Price", "none: using cost", "amb"]);
    $("stats").innerHTML = rows.map(function (r) { return "<dt>" + r[0] + '</dt><dd class="' + r[2] + '">' + esc(r[1]) + "</dd>"; }).join("");
  }
  function renderChart(c) {
    var el = $("chart"), t = c.s.ticker;
    if (!DATA || !DATA.tickers[t]) { el.innerHTML = '<p class="empty">No price history for ' + esc(t || "this holding") + ".</p>"; pc = null; return; }
    if (!(HIST[t] && HIST[t].length > 1)) { el.innerHTML = '<p class="empty">No price history for ' + esc(t) + ".</p>"; pc = null; return; }
    pc = { t: t, cost: c.s.cost, pts: HIST[t].slice(-252), at: null }; drawChart();
  }
  /* The price chart on screen, or null: { t, cost, pts: [[date, close, ...]], at: the day being read, or null, X, Y, l, r, w }. */
  var pc = null, MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function dayTxt(iso) { var p = iso.split("-"); return MON[+p[1] - 1] + " " + +p[2] + ", " + p[0]; }
  /* Round numbers inside [lo, hi], about n of them. */
  function niceTicks(lo, hi, n) {
    var raw = (hi - lo) / n, mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), step = [1, 2, 5, 10].map(function (k) { return k * mag; }).filter(function (v) { return v >= raw; })[0], out = [];
    for (var v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v);
    return { at: out, d: step < 1 ? 2 : 0 };
  }
  /* Drawn at its real width in pixels, so its text is the size it says on a phone and on a desktop. */
  function drawChart() {
    var el = $("chart"), W = Math.round(el.clientWidth); if (!pc || !W) return;
    var pts = pc.pts, cost = pc.cost, H = W < 480 ? 220 : 240, n = pts.length, ys = pts.map(function (r) { return r[1]; }).concat(cost > 0 ? [cost] : []);
    var lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys), pad = (hi - lo) * 0.08 || hi * 0.02 || 1; lo = Math.max(0, lo - pad); hi += pad;
    var tk = niceTicks(lo, hi, 4), lab = tk.at.map(function (v) { return "$" + v.toLocaleString("en-US", { minimumFractionDigits: tk.d, maximumFractionDigits: tk.d }); });
    var l = 12 + 7.3 * Math.max.apply(null, lab.map(function (x) { return x.length; })), r = W - 8, t = 10, b = H - 26;
    var X = pc.X = function (i) { return l + (r - l) * i / (n - 1); }, Y = pc.Y = function (v) { return t + (b - t) * (1 - (v - lo) / (hi - lo)); }; pc.l = l; pc.r = r;
    var grid = tk.at.map(function (v, i) { var y = Y(v).toFixed(1); return '<line class="grid" x1="' + l + '" x2="' + r + '" y1="' + y + '" y2="' + y + '"/><text x="' + (l - 7) + '" y="' + (+y + 4) + '" text-anchor="end">' + lab[i] + "</text>"; }).join("");
    // The first trading day of each month, thinned until the names have room.
    var ms = []; pts.forEach(function (p, i) { if (i && p[0].slice(0, 7) !== pts[i - 1][0].slice(0, 7)) ms.push(i); });
    var gap = Math.max(1, Math.ceil(ms.length * 66 / (r - l))), xs = ms.filter(function (_, k) { return k % gap === 0; }).filter(function (i) { return X(i) + 60 <= r + 8; });
    if (!xs.length) xs = [0];
    var months = xs.map(function (i, k) { var p = pts[i][0].split("-"), x = X(i).toFixed(1); return '<line class="grid" x1="' + x + '" x2="' + x + '" y1="' + b + '" y2="' + (b + 5) + '"/><text x="' + x + '" y="' + (H - 6) + '">' + MON[+p[1] - 1] + (k === 0 || pts[xs[k - 1]][0].slice(0, 4) !== p[0] ? " " + p[0] : "") + "</text>"; }).join("");
    var line = pts.map(function (p, i) { return (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(p[1]).toFixed(1); }).join("");
    var cy = cost > 0 ? Y(cost) : 0;
    el.innerHTML = '<p class="pc-read"></p><div class="pc-plot" tabindex="0" role="slider" aria-label="Daily close for ' + esc(pc.t) + '. Arrow keys move a day at a time." aria-valuemin="0" aria-valuemax="' + (n - 1) + '">' +
      '<svg viewBox="0 0 ' + W + " " + H + '" aria-hidden="true">' + grid + months +
      (cost > 0 ? '<line class="cost" x1="' + l + '" x2="' + r + '" y1="' + cy + '" y2="' + cy + '"/><text class="pc-cost" x="' + r + '" y="' + (cy > t + 24 ? cy - 6 : cy + 16) + '" text-anchor="end">you paid $' + cost.toFixed(2) + "</text>" : "") +
      '<path class="line" d="' + line + '"/><line class="pc-at" y1="' + t + '" y2="' + b + '"/><circle class="pc-dot" r="4.5"/></svg></div>';
    readChart(pc.at);
  }
  /* Shows day i, or the latest close when i is null. */
  function readChart(i) {
    var el = $("chart"), n = pc.pts.length, k = i == null ? n - 1 : clamp(i, 0, n - 1), p = pc.pts[k], last = pc.pts[n - 1][1], x = pc.X(k); pc.at = i == null ? null : k;
    var chg = k === n - 1 ? "latest close, " + sgn(last / pc.pts[0][1] - 1) + " since " + dayTxt(pc.pts[0][0]) : sgn(last / p[1] - 1) + " since then";
    el.querySelector(".pc-read").innerHTML = "<strong>" + usd2(p[1]) + "</strong> <span>" + dayTxt(p[0]) + "</span> <span>" + chg + "</span>";
    var plot = el.querySelector(".pc-plot"), at = el.querySelector(".pc-at"), dot = el.querySelector(".pc-dot");
    plot.setAttribute("aria-valuenow", k); plot.setAttribute("aria-valuetext", dayTxt(p[0]) + ": " + usd2(p[1]) + ", " + chg);
    at.setAttribute("x1", x); at.setAttribute("x2", x); at.style.display = pc.at == null ? "none" : ""; dot.setAttribute("cx", x); dot.setAttribute("cy", pc.Y(p[1]));
  }
  function bindChart() {
    var el = $("chart"), plot = function (e) { return pc && e.target.closest && e.target.closest(".pc-plot"); };
    var move = function (e) { var b = plot(e); if (!b) return; var x = e.clientX - b.getBoundingClientRect().left; readChart(Math.round((x - pc.l) / (pc.r - pc.l) * (pc.pts.length - 1))); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerdown", move);
    el.addEventListener("pointerleave", function (e) { if (pc && e.pointerType === "mouse") readChart(null); });
    el.addEventListener("focusout", function () { if (pc && el.querySelector(".pc-plot")) readChart(null); });
    el.addEventListener("keydown", function (e) {
      if (!plot(e)) return;
      var n = pc.pts.length - 1, at = pc.at == null ? n : pc.at, to = { ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, PageDown: at - 21, PageUp: at + 21, Home: 0, End: n }[e.key];
      if (to != null) { e.preventDefault(); readChart(to); } else if (e.key === "Escape") readChart(null);
    });
    if (window.ResizeObserver) { var w = 0; new ResizeObserver(function () { var now = Math.round(el.clientWidth); if (now && now !== w) { w = now; if (pc) drawChart(); } }).observe(el); }
    var fw = fanW(); window.addEventListener("resize", function () { if (fanW() === fw) return; fw = fanW(); if ($("wi-fan")) updateWhatIf(); if ($("pw-fan")) pwUpdate(); });
  }
  /* ============ what-if: price scenario and add shares ============ */
  /* Scenario math: log price ~ Normal(ln P, sigma^2 * T). The median stays at today's price (no drift, no dividends).
     sigma is the stock's 1y annualised volatility from the bundle, T is the horizon in years. This is a description of
     past volatility, not a forecast. */
  /* Range width starts at the Best / Worst width, so at the default the chart band's edges are the table's Best and Worst. */
  function zTxt(z) { return z.toFixed(2).replace(/(\.\d)0$/, "$1"); } // 1.28 -> "1.28", 1 -> "1.0", 2.5 -> "2.5"
  var wi = { key: "", months: 12, z: Z10, vm: 100, dr: 0, ladder: [{ side: "buy", px: "", sh: "" }], tgt: null, addSh: "", addPx: "", fromCash: false, onMargin: false };
  function wiTarget(P) { return wi.tgt == null ? P : wi.tgt; }
  /* Model for one horizon of t years: sd = volatility x volatility slider x sqrt(t); the median drifts at the assumed
     annual return (0 by default). Both sliders are the user's assumptions, not estimates. */
  var HORIZONS = [["1 week", 1 / 52], ["1 month", 1 / 12], ["3 months", 0.25], ["6 months", 0.5], ["1 year", 1]];
  function wiMu(dr) { return Math.log(1 + (dr == null ? wi.dr : dr) / 100); }
  function wiAt(P, vol, t, z, vm, dr) { var sd = vol * ((vm == null ? wi.vm : vm) / 100) * Math.sqrt(t), m = wiMu(dr) * t; return { sd: sd, lo: P * Math.exp(m - z * sd), mid: P * Math.exp(m), hi: P * Math.exp(m + z * sd) }; }
  /* An outlook chart is drawn at up to 640 units wide, and narrower on a phone so its text stays readable. */
  function fanW() { return clamp(document.documentElement.clientWidth - 84, 240, 640); }
  /* One fan chart and table for any starting value P (a price, or the portfolio's value). o = { P, vol, vm, dr, z, T, sh, name, volText, tid }. */
  function fanBuild(o) {
    var P = o.P, sh = o.sh, vol = o.vol, T = o.T, vm = o.vm, dr = o.dr, z = o.z;
    if (vol == null) return '<p class="small-note">No volatility for ' + esc(o.name) + " in the loaded data, so no outlook range.</p>";
    var W = fanW(), H = W < 480 ? 220 : 260, p = { l: 56, r: 16, t: 12, b: 28 }, N = 26, i, cur = { lo: [], mid: [], hi: [] };
    for (i = 0; i <= N; i++) { var a = wiAt(P, vol, i / N, z, vm, dr); cur.lo.push(a.lo); cur.mid.push(a.mid); cur.hi.push(a.hi); }
    var lo = Math.min.apply(null, cur.lo.concat([T, P])), hi = Math.max.apply(null, cur.hi.concat([T, P])), pad = (hi - lo) * 0.06 || 1; lo -= pad; hi += pad;
    var money = function (v) { return "$" + v.toLocaleString("en-US", { maximumFractionDigits: 0 }); }; p.l = 14 + 6.7 * money(hi).length;
    var X = function (t) { return p.l + (W - p.l - p.r) * t; }, Y = function (v) { return p.t + (H - p.t - p.b) * (1 - (v - lo) / (hi - lo)); };
    var path = function (arr) { return arr.map(function (v, k) { return (k ? "L" : "M") + X(k / N).toFixed(1) + " " + Y(v).toFixed(1); }).join(""); };
    var area = path(cur.hi) + cur.lo.map(function (v, k) { return "L" + X((N - k) / N).toFixed(1) + " " + Y(cur.lo[N - k]).toFixed(1); }).join("") + "Z";
    var grid = [lo + pad, (lo + hi) / 2, hi - pad].map(function (v) { return '<line class="grid" x1="' + p.l + '" x2="' + (W - p.r) + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '"/><text x="' + (p.l - 6) + '" y="' + (Y(v) + 4).toFixed(1) + '" text-anchor="end">' + money(v) + "</text>"; }).join("");
    var xs = HORIZONS.filter(function (h) { return W >= 480 || h[1] > 0.05; }).map(function (h) { return '<line class="grid" x1="' + X(h[1]).toFixed(1) + '" x2="' + X(h[1]).toFixed(1) + '" y1="' + p.t + '" y2="' + (H - p.b) + '"/><text x="' + X(h[1]).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="' + (h[1] === 1 ? "end" : "middle") + '">' + h[0].replace(" months", "mo").replace(" month", "mo").replace(" week", "wk").replace(" year", "y") + "</text>"; }).join("");
    var svg = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Scenario range for ' + esc(o.name) + ' over the next year">' + grid + xs +
      '<path class="fan" d="' + area + '"/><path class="mid" d="' + path(cur.mid) + '"/>' +
      '<line class="cost" x1="' + p.l + '" x2="' + (W - p.r) + '" y1="' + Y(T).toFixed(1) + '" y2="' + Y(T).toFixed(1) + '"/><text x="' + (W - p.r) + '" y="' + (Y(T) - 5).toFixed(1) + '" text-anchor="end">your target ' + T.toFixed(2) + "</text>" +
      '<circle cx="' + X(0) + '" cy="' + Y(P).toFixed(1) + '" r="3.5" fill="var(--accent)"/></svg>';
    var rows = HORIZONS.map(function (h) {
      // The table is Best / OK / Worst at 1.28 sd (1 in 10 beyond each), as in Test changes; only the chart band follows z.
      var r = wiAt(P, vol, h[1], Z10, vm, dr), ab = T >= P, pU = 1 - normCdf((Math.log(T / P) - wiMu(dr) * h[1]) / r.sd);
      var v = function (px) { return sh ? " <span class=\"sub\">" + usd(sh * px) + "</span>" : ""; };
      return "<tr><td>" + h[0] + '</td><td class="num">' + usd2(r.hi) + v(r.hi) + '</td><td class="num">' + usd2(r.mid) + v(r.mid) + '</td><td class="num">' + usd2(r.lo) + v(r.lo) + '</td><td class="num">' + pct(ab ? pU : 1 - pU, 0) + "</td></tr>";
    }).join("");
    var ab2 = T >= P;
    return '<div class="chart">' + svg + '</div><div class="table-scroll"><table id="' + o.tid + '"><thead><tr><th>Horizon</th><th class="num">Best</th><th class="num">OK</th><th class="num">Worst</th><th class="num">Chance ' + (ab2 ? "≥" : "≤") + " " + usd2(T) + "</th></tr></thead><tbody>" + rows + "</tbody></table></div>" +
      '<p class="small-note" style="margin-top:6px">Shaded band: about ' + Math.round(erf(z / Math.SQRT2) * 100) + "% of outcomes if returns were lognormal with " + o.volText + " × " + vm + "% and a median " + (dr ? "moving at the " + sgn(dr / 100, 0) + " a year you assumed" : "at today's level (no drift)") + ". In the table, Best and Worst are 1.28σ either side of OK, so 1 outcome in 10 lies beyond each, whatever the range width" + (sh ? ". Small figures are the value of your " + +sh.toFixed(4) + " shares" : "") + ". No dividends. Past volatility understates a crash, and a drift is your assumption, not an estimate. This describes a range. It does not predict a price.</p>";
  }
  /* Where a holding's volatility figure comes from, for the notes: a year of prices, or only the days since a recent listing. */
  function volFrom(h, vol) { return h.short ? pct(vol, 0) + " volatility from " + esc(h.t) + "'s " + h.n + " days since listing" : "the past year's " + pct(vol, 0) + " volatility"; }
  function fanHtml(c) {
    var P = c.s.price, vol = c.h.vol;
    return fanBuild({ P: P, vol: vol, vm: wi.vm, dr: wi.dr, z: wi.z, T: wiTarget(P), sh: c.s.shares, name: c.s.ticker, volText: vol != null ? volFrom(c.h, vol) : "", tid: "wi-fan-table" });
  }
  function scenarioHtml(c) {
    var P = c.s.price, sh = c.s.shares, basis = c.s.basis, vol = c.h.vol, T = wiTarget(P), sd = vol != null ? vol * (wi.vm / 100) * Math.sqrt(wi.months / 12) : null, mM = wiMu() * (wi.months / 12);
    var line = function (label, px) {
      var val = sh * px, gl = val - basis, cls = gl < 0 ? "neg" : gl > 0 ? "pos" : "";
      return "<tr><td>" + label + '</td><td class="num">' + usd2(px) + '</td><td class="num">' + sgn(px / P - 1) + '</td><td class="num">' + usd(val) + '</td><td class="num ' + cls + '">' + (basis ? usd(gl) + " (" + sgn(val / basis - 1) + ")" : "n/a") + "</td></tr>";
    };
    // Best / OK / Worst as in Test changes: 1.28 sd either side of the middle at the assumed return, whatever the range width.
    var rows = line("Today", P);
    if (sd != null) rows += line("Best", P * Math.exp(mM + Z10 * sd)) + line("OK", P * Math.exp(mM)) + line("Worst", P * Math.exp(mM - Z10 * sd));
    rows += line("Your target", T);
    var h = '<div class="table-scroll"><table><thead><tr><th>Case</th><th class="num">Price</th><th class="num">vs today</th><th class="num">Position value</th><th class="num">Gain or loss vs your cost</th></tr></thead><tbody>' + rows + "</tbody></table></div>";
    if (!sh) h += '<p class="small-note" style="margin-top:8px">You hold no shares of this name, so position values are $0. Use the add-shares box below to test a purchase.</p>';
    if (sd == null) return h + '<p class="small-note" style="margin-top:8px">No volatility for ' + esc(c.s.ticker) + " in the loaded data, so no range or probability. The target row still works.</p>";
    var pUp = 1 - normCdf((Math.log(T / P) - mM) / sd), above = T >= P;
    return h + '<p style="margin-top:10px">Under this model the chance of ending <strong>' + (above ? "at or above" : "at or below") + " " + usd2(T) + "</strong> after " + wi.months + " month" + (wi.months > 1 ? "s" : "") + " is about <strong>" + pct(above ? pUp : 1 - pUp, 0) + "</strong>.</p>" +
      '<p class="small-note" style="margin-top:6px">Best and Worst are 1.28σ either side of OK, so 1 outcome in 10 lies beyond each, if returns were lognormal with ' + volFrom(c.h, vol) + (wi.vm !== 100 ? " × " + wi.vm + "%" : "") + ", a median " + (wi.dr ? "moving at the " + sgn(wi.dr / 100, 0) + " a year you assumed" : "at today's price, no drift") + " and no dividends. Past volatility understates a crash. This describes a range. It does not predict a price.</p>";
  }
  /* Chance the price touches a level at any time within t years (reflection principle, continuous monitoring, same
     lognormal model and assumed drift as the fan). Daily closes can only touch less often, so this is an upper estimate. */
  function wiTouch(P, L, vol, t) {
    var sd = vol * (wi.vm / 100), m = wiMu(), b = Math.log(L / P), r = sd * Math.sqrt(t), v;
    if (!(L > 0) || !(r > 0)) return null;
    if (b === 0) return 1;
    v = b < 0 ? normCdf((b - m * t) / r) + Math.exp(2 * m * b / (sd * sd)) * normCdf((b + m * t) / r)
              : 1 - normCdf((b - m * t) / r) + Math.exp(2 * m * b / (sd * sd)) * normCdf((-b - m * t) / r);
    return Math.min(1, Math.max(0, v));
  }
  /* Ladder: rows are applied top to bottom as if every one fills. A buy adds shares at its price. A sell removes shares
     at the average cost then held, so the average cost does not change and gain = shares x (price - average cost). */
  function ladderCalc(c) {
    var s = c.s, P = s.price, sh = s.shares || 0, basis = s.basis || 0, out = { rows: [], bought: 0, buyCost: 0, sold: 0, proceeds: 0, realized: 0, clamped: false }, i;
    var known = !(sh > 0) || s.hasCost;   // is the average cost of what is left known? realized is null once a sale's isn't
    for (i = 0; i < wi.ladder.length; i++) {
      var r = wi.ladder[i], px = parseFloat(r.px), n = parseFloat(r.sh), row = { i: i, side: r.side, ok: px > 0 && n > 0 };
      if (row.ok) {
        if (r.side === "sell") {
          if (n > sh) { n = sh; out.clamped = true; }
          var avg = sh > 0 ? basis / sh : 0;
          row.n = n; row.flow = n * px; if (!known && n > 0) out.realized = null; else if (out.realized != null) out.realized += n * (px - avg); basis -= n * avg; sh -= n; out.sold += n; out.proceeds += n * px;
          if (!(sh > 1e-9)) known = true;
        } else { row.n = n; row.flow = -n * px; basis += n * px; sh += n; out.bought += n; out.buyCost += n * px; }
        row.px = px; row.shAfter = sh; row.avgAfter = sh > 0 ? basis / sh : null; row.known = known;
      }
      out.rows.push(row);
    }
    out.sh = sh; out.basis = basis; out.known = known; return out;
  }
  function ladderOutHtml(c) {
    var s = c.s, d = c.d, P = s.price, vol = c.h.vol, L = state.limits, cash = +state.cash || 0, k = ladderCalc(c), any = k.rows.some(function (r) { return r.ok; });
    if (!any) return '<p class="empty" style="padding-bottom:0">Enter a price and a number of shares on at least one level to see the result.</p>';
    var mo = wi.months, t = mo / 12;
    var body = k.rows.map(function (r) {
      if (!r.ok) return "<tr><td>" + (r.i + 1) + '</td><td colspan="8" class="sub">incomplete: needs a price and shares</td></tr>';
      var touch = vol != null ? wiTouch(P, r.px, vol, t) : null;
      return "<tr><td>" + (r.i + 1) + "</td><td>" + (r.side === "sell" ? "Sell" : "Buy") + '</td><td class="num">' + usd2(r.px) + '</td><td class="num">' + sgn(r.px / P - 1) + '</td><td class="num">' + +r.n.toFixed(4) + '</td><td class="num ' + (r.flow < 0 ? "neg" : "pos") + '">' + (r.flow < 0 ? "−" : "+") + usd(Math.abs(r.flow)) + '</td><td class="num">' + +r.shAfter.toFixed(4) + '</td><td class="num">' + (r.avgAfter != null ? r.known ? usd2(r.avgAfter) : "unknown" : "none") + '</td><td class="num">' + (touch != null ? pct(touch, 0) : "n/a") + "</td></tr>";
    }).join("");
    var table = '<div class="table-scroll"><table id="wi-lad-table"><thead><tr><th>#</th><th>Side</th><th class="num">Price</th><th class="num">vs today</th><th class="num">Shares</th><th class="num">Cash in (+) or out (−)</th><th class="num">Shares after</th><th class="num">Avg cost after</th><th class="num" data-tip="touch">Chance price touches it within ' + mo + " mo</th></tr></thead><tbody>" + body + "</tbody></table></div>";
    var T = wiTarget(P), newSh = k.sh, newVal = newSh * P;
    var a = afterTrade(c, k.buyCost, (k.bought - k.sold) * P, k.proceeds), B = a.base;
    var wRow = B ? newVal / B : 0, wNew = wRow + (B ? s.other / B : 0), secOld = d.sectors[s.sector] || 0, secNew = B ? (secOld * d.base + (k.bought - k.sold) * P) / B : 0;
    var items = d.rows.map(function (r) { return { t: r.t, w: r.idx === c.h.idx ? wRow : (B ? r.w * d.base / B : 0), vol: r.vol }; });
    var pvNew = portVol(items), mk = function (v) { return v < 0 ? "neg" : v > 0 ? "pos" : ""; };
    var unrealNow = newVal - k.basis, unrealTgt = newSh * T - k.basis, advAll = c.h.adv ? (k.bought + k.sold) / c.h.adv : null;
    var rows = [["Shares bought / sold", +k.bought.toFixed(4) + " / " + +k.sold.toFixed(4), ""],
      ["Spent on buys / received from sells", usd(k.buyCost) + " / " + usd(k.proceeds), ""]].concat(d.margin.loan > 0 || a.onM ? [["Margin loan", usd(d.margin.loan) + " → " + usd(a.loan), ""]] : []).concat([
      ["Shares held", (s.shares || 0) + " → " + +newSh.toFixed(4), ""],
      ["Average cost", (s.shares ? s.hasCost ? usd2(s.cost) : "unknown" : "none") + " → " + (newSh > 0 ? k.known ? usd2(k.basis / newSh) : "unknown" : "none"), ""],
      ["Gain realised by the sells (vs average cost, before tax)", k.realized == null ? "n/a" : k.sold ? usd(k.realized) : "none", mk(k.realized)],
      ["Position value at today's price", usd(s.value) + " → " + usd(newVal), ""],
      ["Remaining position vs cost, at today's price", k.basis && k.known ? usd(unrealNow) + " (" + sgn(unrealNow / k.basis) + ")" : "n/a", k.known ? mk(unrealNow) : ""],
      ["Remaining position vs cost, at your target " + usd2(T), k.basis && k.known ? usd(unrealTgt) + " (" + sgn(unrealTgt / k.basis) + ")" : "n/a", k.known ? mk(unrealTgt) : ""],
      ["Weight in portfolio", pct(s.weight) + " → " + ofMax(s.ticker, wNew, L.maxStock), overStock(wNew, L.maxStock) && !isBroad(s.ticker) ? "amb" : ""],
      [s.sector + " sector weight", pct(secOld) + " → " + pct(secNew) + " of " + L.maxSector + "% max", s.sector !== "Unknown" && secNew > L.maxSector / 100 ? "amb" : ""],
      ["Portfolio's typical swing in a year", (d.pv != null ? pct(d.pv) : "n/a") + " → " + (pvNew != null ? pct(pvNew) : "n/a"), pvNew != null && pvNew > L.volBudget / 100 ? "amb" : ""],
      ["All levels vs. a normal day's trading", advAll != null ? pctSmall(advAll) : "n/a (no volume data)", ""]]);
    var fl = [];
    if (k.clamped) fl.push(["warn", "A sell is for more shares than you would hold at that point, so it was cut to what is left."]);
    tradeWarnings(c, a, wNew, newVal).forEach(function (x) { fl.push(x); });
    if (s.sector !== "Unknown" && secNew > L.maxSector / 100) fl.push(["bad", s.sector + " would be " + pct(secNew) + ", over " + mine() + L.maxSector + "% sector limit."]);
    if (pvNew != null && pvNew > L.volBudget / 100) fl.push(["bad", "The portfolio's typical swing would be " + pct(pvNew) + " a year, over " + mine() + L.volBudget + "% limit."]);
    if (wi.fromCash && k.buyCost > cash + k.proceeds) fl.push(["warn", "The buys cost " + usd(k.buyCost) + " but cash plus sale proceeds is only " + usd(cash + k.proceeds) + "."]);
    fundFlags(a, fl);
    if (!fl.length) fl.push(["good", "No limit you set is tripped if every level fills."]);
    return table + '<dl class="stats" style="margin-top:12px">' + rows.map(function (r) { return "<dt>" + esc(r[0]) + '</dt><dd class="' + r[2] + '">' + esc(r[1]) + "</dd>"; }).join("") + "</dl>" +
      '<ul class="flags">' + fl.map(function (f) { return '<li class="' + f[0] + '">' + esc(f[1]) + "</li>"; }).join("") + "</ul>" +
      '<p class="small-note" style="margin-top:8px">Assumes every level fills, in the order listed. Buys: ' + fundNote().toLowerCase() + '. Sale proceeds stay in the portfolio as cash. The touch chance uses the Price outlook sliders and the horizon slider above, assumes continuous trading and is an upper estimate for daily closes; it says nothing about whether an order would fill at that size. Taxes, commissions and slippage are not included.</p>';
  }
  /* The account after a trade in the picked holding: buyCost paid from new money, from cash or on margin (adds to the
     loan); dMV is the change in market value of the holding; proceeds of sells stay as cash. base is the new weight
     denominator (equity when there is a loan, as in evaluate). Reg T: a margin-funded buy needs account equity of at
     least 50% of the taxable holdings after it. */
  function afterTrade(c, buyCost, dMV, proceeds) {
    var d = c.d, m = d.margin, cash = +state.cash || 0, onM = wi.onMargin && buyCost > 0;
    var cash2 = cash - (wi.fromCash ? buyCost : 0) + proceeds, loan2 = m.loan + (onM ? buyCost : 0);
    var total2 = d.total + dMV - cash + cash2, eq2 = total2 - loan2, mvT2 = m.mvT + (c.s.taxable ? dMV : 0), acct2 = mvT2 + cash2 - loan2;
    return { base: loan2 > 0 && eq2 > 0 ? eq2 : total2, loan: loan2, equity: eq2, mvT: mvT2, acct: acct2, onM: onM,
      regT: onM && c.s.taxable && acct2 < 0.5 * mvT2, ira: onM && !c.s.taxable };
  }
  /* Per-stock warnings after a trade in the picked holding, for both Decide what-ifs. */
  function tradeWarnings(c, a, wNew, newVal) {
    var th = lookThrough(c.d.rows.map(function (r) { return { t: r.t, value: r.idx === c.h.idx ? newVal : r.value }; }), a.base);
    return stockWarnings([{ t: c.s.ticker, name: c.s.name, w: wNew }], th, state.limits.maxStock, a.loan > 0 && a.equity > 0 ? "of your equity" : "of the portfolio", c.s.ticker);
  }
  function fundFlags(a, fl) {
    if (a.ira) fl.push(["bad", "An IRA cannot buy on margin. Untick \"Borrow on margin\" or pay another way."]);
    if (a.regT) fl.push(["bad", "Reg T: a margin buy needs account equity of at least 50% of your taxable holdings after it. Equity would be " + usd(a.acct) + ", " + pct(a.mvT > 0 ? a.acct / a.mvT : 0) + " of " + usd(a.mvT) + ", so your broker would likely refuse it."]);
    if (a.loan > 0 && a.equity <= 0) fl.push(["bad", "Your margin loan would be more than your holdings plus cash."]);
  }
  function fundNote() { return wi.fromCash ? "Paid from cash already in the portfolio" : wi.onMargin ? "Borrowed on margin, so the loan rises by the cost" : "Paid with new money"; }
  function ladderInputsHtml() {
    return wi.ladder.map(function (r, i) {
      return '<div class="fields lad-row" data-i="' + i + '"><div class="field"><label>Level ' + (i + 1) + '</label><select class="lad-side"><option value="buy"' + (r.side === "buy" ? " selected" : "") + '>Buy</option><option value="sell"' + (r.side === "sell" ? " selected" : "") + '>Sell</option></select></div>' +
        '<div class="field"><label>Price ($)</label><input class="lad-px" type="number" min="0" step="0.01" value="' + esc(r.px) + '"></div>' +
        '<div class="field"><label>Shares</label><input class="lad-sh" type="number" min="0" step="any" value="' + esc(r.sh) + '"></div>' +
        '<div class="field"><label>&nbsp;</label><button class="btn ghost small lad-del" type="button"' + (wi.ladder.length < 2 ? " disabled" : "") + '>Remove</button></div></div>';
    }).join("");
  }
  function addHtml(c) {
    var s = c.s, d = c.d, P = s.price, n = parseFloat(wi.addSh), px = parseFloat(wi.addPx);
    if (!(px > 0)) px = P;
    if (!(n > 0)) return '<p class="empty" style="padding-bottom:0">Enter a number of shares to see what adding them does.</p>';
    var T = wiTarget(P), L = state.limits, cost = n * px, cash = +state.cash || 0;
    var newSh = s.shares + n, newBasis = s.basis + cost, newVal = newSh * P;
    var a = afterTrade(c, cost, n * P, 0), B = a.base;
    var wRow = B ? newVal / B : 0, wNew = wRow + (B ? s.other / B : 0), secOld = d.sectors[s.sector] || 0, secNew = B ? (secOld * d.base + n * P) / B : 0;
    var items = d.rows.map(function (r) { return { t: r.t, w: r.idx === c.h.idx ? wRow : (B ? r.w * d.base / B : 0), vol: r.vol }; });
    var pvNew = portVol(items), mk = function (v) { return v < 0 ? "neg" : v > 0 ? "pos" : ""; };
    var addNow = n * (P - px), addTgt = n * (T - px), posTgt = newSh * T - newBasis, blind = s.shares > 0 && !s.hasCost;
    var rows = [["Cost of purchase", usd(cost) + (wi.fromCash ? " from cash" : a.onM ? " on margin" : ""), ""]].concat(d.margin.loan > 0 || a.onM ? [["Margin loan", usd(d.margin.loan) + " → " + usd(a.loan), ""]] : []).concat([
      ["Shares", (s.shares || 0) + " → " + +newSh.toFixed(4), ""],
      ["Average cost", blind ? "unknown → unknown" : (s.shares ? usd2(s.cost) : "none") + " → " + usd2(newBasis / newSh), ""],
      ["Position value at today's price", usd(s.value) + " → " + usd(newVal), ""],
      ["Added shares, gain or loss at today's price", usd(addNow), mk(addNow)],
      ["Added shares, gain or loss at your target " + usd2(T), usd(addTgt), mk(addTgt)],
      ["Whole position vs your cost, at target", blind ? "n/a" : usd(posTgt) + (newBasis ? " (" + sgn(posTgt / newBasis) + ")" : ""), blind ? "" : mk(posTgt)],
      ["Weight in portfolio", pct(s.weight) + " → " + ofMax(s.ticker, wNew, L.maxStock), overStock(wNew, L.maxStock) && !isBroad(s.ticker) ? "amb" : ""],
      [s.sector + " sector weight", pct(secOld) + " → " + pct(secNew) + " of " + L.maxSector + "% max", s.sector !== "Unknown" && secNew > L.maxSector / 100 ? "amb" : ""],
      ["Portfolio's typical swing in a year", (d.pv != null ? pct(d.pv) : "n/a") + " → " + (pvNew != null ? pct(pvNew) : "n/a"), pvNew != null && pvNew > L.volBudget / 100 ? "amb" : ""],
      ["Added shares vs. a normal day's trading", c.h.adv ? pctSmall(n / c.h.adv) : "n/a (no volume data)", ""]]);
    var fl = [];
    tradeWarnings(c, a, wNew, newVal).forEach(function (x) { fl.push(x); });
    if (s.sector !== "Unknown" && secNew > L.maxSector / 100) fl.push(["bad", s.sector + " would be " + pct(secNew) + ", over " + mine() + L.maxSector + "% sector limit."]);
    if (pvNew != null && pvNew > L.volBudget / 100) fl.push(["bad", "The portfolio's typical swing would be " + pct(pvNew) + " a year, over " + mine() + L.volBudget + "% limit."]);
    if (wi.fromCash && cost > cash) fl.push(["warn", "This costs " + usd(cost) + " but the portfolio holds only " + usd(cash) + " in cash."]);
    fundFlags(a, fl);
    if (!fl.length) fl.push(["good", "No limit you set is tripped by this purchase."]);
    return '<dl class="stats" style="margin-top:12px">' + rows.map(function (r) { return "<dt>" + esc(r[0]) + '</dt><dd class="' + r[2] + '">' + esc(r[1]) + "</dd>"; }).join("") + "</dl>" +
      '<ul class="flags">' + fl.map(function (f) { return '<li class="' + f[0] + '">' + esc(f[1]) + "</li>"; }).join("") + "</ul>" +
      '<p class="small-note" style="margin-top:8px">' + (wi.fromCash ? "Paid from cash already in the portfolio, so the total is unchanged apart from the gain or loss on the new shares." : wi.onMargin ? "Borrowed on margin: the loan rises by the cost, so your equity changes only by the gain or loss on the new shares, and every weight is a share of that equity." : "Paid with new money, so the portfolio total rises by the market value of the added shares.") + " Taxes, commissions and slippage are not included.</p>";
  }
  function updateWhatIf() {
    var c = ctxFor(); if (!c || !$("wi-scen")) return;
    var P = c.s.price, T = wiTarget(P);
    $("wi-chg-out").textContent = usd2(T) + " (" + sgn(T / P - 1, 0) + " vs today)";
    $("wi-far").textContent = farNote(wi.months).trim();
    $("wi-mo-out").textContent = wi.months + (wi.months > 1 ? " months" : " month");
    $("wi-z-out").textContent = "about " + Math.round(erf(wi.z / Math.SQRT2) * 100) + "% of outcomes (±" + zTxt(wi.z) + "σ)";
    $("wi-vm-out").textContent = wi.vm + "% of " + (c.h.short ? "the " + c.h.n + "-day figure" : "the past year's"); $("wi-dr-out").textContent = (wi.dr > 0 ? "+" : "") + wi.dr + "% a year" + (wi.dr ? "" : " (none)"); $("wi-fan").innerHTML = fanHtml(c); $("wi-lad-out").innerHTML = ladderOutHtml(c); $("wi-scen").innerHTML = scenarioHtml(c); $("wi-addout").innerHTML = addHtml(c);
  }
  function renderWhatIf(c) {
    var el = $("whatif-panel"), P = c.s.price;
    if (!P) { el.innerHTML = "<h2>What if</h2><p class=\"empty\">No price or cost for " + esc(c.s.ticker || "this holding") + " yet, so there is nothing to test.</p>"; return; }
    var key = c.h.idx + ":" + c.s.ticker;
    if (wi.key !== key) { wi.key = key; wi.ladder = [{ side: "buy", px: "", sh: "" }]; wi.tgt = null; wi.addSh = ""; wi.addPx = ""; }
    var T = wiTarget(P);
    el.innerHTML = "<h2>What if</h2><p class=\"small-note\" style=\"margin:6px 0 12px\">Drag the sliders to test a target price and a time horizon, or add shares at a price you pick. Nothing here is saved or logged.</p>" +
      '<h3>Price outlook</h3><div class="grid"><div class="col-in">' +
      '<div class="slider-row"><label for="wi-vm">Volatility <output id="wi-vm-out"></output></label><input id="wi-vm" type="range" min="50" max="200" step="5" value="' + wi.vm + '"></div>' +
      '<div class="slider-row"><label for="wi-z" data-tip="band">Range width <output id="wi-z-out"></output></label><input id="wi-z" type="range" min="0.5" max="2.5" step="0.01" value="' + wi.z + '"></div></div>' +
      '<div class="col-in"><div class="slider-row"><label for="wi-dr" data-tip="assumedReturn">Assumed return <output id="wi-dr-out"></output></label><input id="wi-dr" type="range" min="-30" max="30" step="1" value="' + wi.dr + '"></div></div></div>' +
      '<div id="wi-fan" style="margin:8px 0 16px"></div>' +
      '<div class="grid"><div class="col-in"><h3>Price scenario</h3>' +
      '<div class="slider-row"><label for="wi-chg">Target price <output id="wi-chg-out"></output></label><input id="wi-chg" type="range" min="-60" max="150" step="1" value="' + Math.round((T / P - 1) * 100) + '"></div>' +
      '<div class="fields" style="margin:8px 0 10px"><div class="field"><label for="wi-tgt">Or type a target price ($)</label><input id="wi-tgt" type="number" min="0" step="0.01" value="' + T.toFixed(2) + '"></div></div>' +
      '<div class="slider-row"><label for="wi-mo">Horizon <output id="wi-mo-out"></output></label><input id="wi-mo" type="range" min="1" max="36" step="1" value="' + wi.months + '"></div>' +
      '<p class="small-note" id="wi-far"></p><div id="wi-scen" style="margin-top:12px"></div></div>' +
      '<div class="col-in"><h3>Add shares</h3>' +
      '<div class="fields" style="margin-top:8px"><div class="field"><label for="wi-add">Shares to add</label><input id="wi-add" type="number" min="0" step="any" value="' + esc(wi.addSh) + '"></div>' +
      '<div class="field"><label for="wi-px">At price ($)</label><input id="wi-px" type="number" min="0" step="0.01" value="' + esc(wi.addPx) + '" placeholder="' + P.toFixed(2) + ' (today)"></div></div>' +
      '<label class="check"><input id="wi-cash" type="checkbox"' + (wi.fromCash ? " checked" : "") + '> Pay from cash in this portfolio</label>' +
      '<label class="check" data-tip="regT"><input id="wi-margin" type="checkbox"' + (wi.onMargin ? " checked" : "") + '> Borrow on margin</label>' +
      '<div id="wi-addout"></div></div></div>' +
      '<h3 style="margin-top:20px">Buy / sell ladder</h3><p class="small-note" style="margin:4px 0 8px">List the prices you would trade at and how many shares at each. Nothing is placed or saved.</p>' +
      '<div id="wi-lad-in">' + ladderInputsHtml() + '</div><button class="btn ghost small" id="wi-lad-add" type="button">Add a level</button>' +
      '<div id="wi-lad-out" style="margin-top:12px"></div>';
    var on = function (id, ev, fn) { $(id).addEventListener(ev, function () { fn($(id)); updateWhatIf(); }); };
    on("wi-chg", "input", function (e) { wi.tgt = P * (1 + +e.value / 100); $("wi-tgt").value = wi.tgt.toFixed(2); });
    on("wi-tgt", "input", function (e) { var v = parseFloat(e.value); wi.tgt = v > 0 ? v : null; $("wi-chg").value = Math.round((wiTarget(P) / P - 1) * 100); });
    on("wi-mo", "input", function (e) { wi.months = +e.value; updatePlans(); });
    on("wi-z", "input", function (e) { wi.z = +e.value; });
    on("wi-vm", "input", function (e) { wi.vm = +e.value; });
    on("wi-dr", "input", function (e) { wi.dr = +e.value; updatePlans(); });
    on("wi-add", "input", function (e) { wi.addSh = e.value; });
    on("wi-px", "input", function (e) { wi.addPx = e.value; });
    /* Pay from cash and Borrow on margin are two ways to pay, so ticking one unticks the other. */
    on("wi-cash", "change", function (e) { wi.fromCash = e.checked; if (e.checked) { wi.onMargin = false; $("wi-margin").checked = false; } });
    on("wi-margin", "change", function (e) { wi.onMargin = e.checked; if (e.checked) { wi.fromCash = false; $("wi-cash").checked = false; } });
    var ladIn = $("wi-lad-in"), rebuild = function () { ladIn.innerHTML = ladderInputsHtml(); updateWhatIf(); };
    var rowOf = function (e) { return wi.ladder[+e.target.closest(".lad-row").getAttribute("data-i")]; };
    ladIn.addEventListener("input", function (e) { var r = rowOf(e); if (e.target.classList.contains("lad-px")) r.px = e.target.value; else if (e.target.classList.contains("lad-sh")) r.sh = e.target.value; updateWhatIf(); });
    ladIn.addEventListener("change", function (e) { if (e.target.classList.contains("lad-side")) { rowOf(e).side = e.target.value; updateWhatIf(); } });
    ladIn.addEventListener("click", function (e) { if (e.target.classList.contains("lad-del") && wi.ladder.length > 1) { wi.ladder.splice(+e.target.closest(".lad-row").getAttribute("data-i"), 1); rebuild(); } });
    $("wi-lad-add").addEventListener("click", function () { if (wi.ladder.length < 8) { wi.ladder.push({ side: "buy", px: "", sh: "" }); rebuild(); } });
    updateWhatIf();
  }

  /* ============ compare plans (step 5) ============ */
  /* Hold, trim, add and exit for the picked holding, each run through applyChanges() and evaluate(). amt[k] is null while
     the starting amount is in use, else what was typed. Nothing here is saved. */
  var PLANS = [["hold", "Hold"], ["trim", "Trim"], ["add", "Add"], ["exit", "Exit"]];
  var pl = { key: "", amt: {}, fund: "new", all: false };
  /* The starting amounts: { trim, add, exit }, each { n: shares, or null for none, msg }. */
  function planStarts(c) {
    var s = c.s, d = c.d, L = state.limits, P = s.price, x = throughOf(d.through, s.ticker), st = stockOf(d, s.ticker), out = {};
    var his = st.rows.map(function (r) { return r.tgt.hi; }).filter(function (v) { return v != null; }), hi = his.length ? Math.min.apply(null, his) : null;
    // Dollars over each cap. The limit counts shares held through funds; a target is for the shares held directly.
    var cap = { over: (x ? x.total * d.base : s.held) - s.maxw * d.base, name: L.maxStock + "% per-stock limit" + (x ? ", counting your funds" : "") };
    var broad = isBroad(s.ticker), bo = broad ? broadOver(c) : null;
    if (broad) cap = bo && bo.fixes ? { over: bo.n * P, name: L.maxStock + "% per-stock limit in " + bo.t } : { over: -Infinity, name: "" };
    if (hi != null && s.held - hi / 100 * d.base > cap.over) cap = { over: s.held - hi / 100 * d.base, name: hi + "% target" };
    var need = Math.ceil(cap.over / P - 1e-6);
    if (!(s.shares > 0)) out.trim = out.exit = { n: null, msg: "You hold no shares to sell." };
    else {
      out.trim = need < 1 && broad ? { n: null, msg: (bo ? "Selling " + s.ticker + " can't bring " + bo.t + " under " + mine() : "Every stock inside " + s.ticker + " is within " + mine()) + L.maxStock + "% per-stock limit. Type a number to test a sale." }
        : need < 1 ? { n: null, msg: "Already within " + (hi != null ? "your " + hi + "% target and " + (state.setup ? mine() : "") : mine()) + L.maxStock + "% per-stock limit. Type a number to test a sale." }
        : { n: Math.min(need, s.shares), msg: need > s.shares + 1e-9 ? "All you hold here, and still over " + mine() + cap.name + "." : "Down to " + mine() + cap.name + "." };
      var ix = rowsOf(state.holdings, s.ticker), rest = ix.filter(function (i) { return i !== c.h.idx; }), n = rest.reduce(function (a, i) { return a + +state.holdings[i].sh; }, 0);
      out.exit = { n: s.shares, msg: n > 0 && ix.length > 1 ? "All in your " + rowPlace(state.holdings, c.h.idx, ix) + ". " + shTxt(n) + " more stay in " + (rest.length === 1 ? "your " + rowPlace(state.holdings, rest[0], ix) : rest.length + " other rows") + "." : "Every share you hold." };
    }
    var room = Math.min(roomFor(c), hi != null ? Math.max(0, hi / 100 * d.base - s.held) : Infinity), sh = Math.floor(room / P + 1e-6);
    out.add = sh < 1 ? { n: null, msg: "No room under " + mine() + "limits" + (hi != null ? (state.setup ? " and your target" : " and target") : "") + ". Type a number to test a buy." } : { n: Math.max(1, Math.floor(sh / 3)), msg: "A third of the room you have, " + shTxt(sh) + (sh === 1 ? " share." : " shares.") };
    return out;
  }
  function planTax(c, k, n) {
    if (k === "hold" || !(n > 0)) return "none";
    if (k === "add") return pl.fund === "prorata" ? "none here; tax on the other sales is not worked out" : "none";
    var x = saleTax(n, n * c.s.price, state.holdings[c.h.idx]), g = x.gain;
    if (x.ira) return "not taxed in an IRA";
    return (g == null ? "add your average cost" : Math.abs(g) < 0.5 ? "no gain or loss" : (g > 0 ? "gain " : "loss ") + usd(Math.abs(g))) +
      (!x.hp ? ", no acquired date" : x.hp.future ? ", acquired date is in the future" : x.hp.long ? ", long-term" : ", short-term until " + x.hp.on);
  }
  function renderPlans(c) {
    var el = $("plans-panel"), s = c.s, key = c.h.idx + ":" + s.ticker;
    if (pl.key !== key) { pl.key = key; pl.amt = {}; pl.fund = "new"; }
    if (!(s.price > 0)) { el.innerHTML = '<h2>Compare plans</h2><p class="empty">No price or cost for ' + esc(s.ticker || "this holding") + " yet, so there is nothing to compare.</p>"; return; }
    if (!s.taxable && pl.fund === "margin") pl.fund = "new";
    var funds = [["new", "New money"], ["cash", "Cash in the portfolio"], ["prorata", "Sell the rest pro rata"]].concat(s.taxable ? [["margin", "Borrow on margin"]] : []);
    el.innerHTML = '<h2>Compare plans</h2><p class="small-note" style="margin:6px 0 12px">Four things you could do with ' + esc(s.ticker) + " at " + usd2(s.price) + ", side by side. Change any share count. Nothing here is saved or placed.</p>" +
      '<div class="pl-bar"><div class="field"><label for="pl-fund">Pay for the add with</label><select id="pl-fund">' + funds.map(function (f) { return '<option value="' + f[0] + '"' + (f[0] === pl.fund ? " selected" : "") + ">" + f[1] + "</option>"; }).join("") + '</select></div>' +
      '<button class="btn ghost small" id="pl-reset" type="button">Reset the amounts</button></div>' +
      '<div class="table-scroll"><table id="pl-table"><thead><tr><th scope="col">Measure</th>' + PLANS.map(function (p) {
        return '<th scope="col" class="num"><span class="pl-name">' + p[1] + "</span>" + (p[0] === "hold" ? '<span class="pl-msg">No trade</span>' : '<label for="pl-' + p[0] + '">' + (p[0] === "add" ? "Buy" : "Sell") + ' shares</label><input id="pl-' + p[0] + '" type="number" min="0" step="any"><span class="pl-msg" id="pl-msg-' + p[0] + '"></span>') + "</th>";
      }).join("") + '</tr></thead><tbody></tbody></table></div><ul class="flags" id="pl-notes" aria-live="polite"></ul>' +
      '<div class="row-actions tight" style="margin-top:10px"><button class="btn ghost small" id="pl-all" type="button" aria-controls="pl-table"></button></div><p class="small-note" id="pl-foot" style="margin-top:10px"></p>';
    ["trim", "add", "exit"].forEach(function (k) { $("pl-" + k).addEventListener("input", function (e) { pl.amt[k] = e.target.value; updatePlans(); }); });
    $("pl-fund").addEventListener("change", function (e) { pl.fund = e.target.value; updatePlans(); });
    $("pl-reset").addEventListener("click", function () { pl.amt = {}; updatePlans(); });
    $("pl-all").addEventListener("click", function () { pl.all = !pl.all; updatePlans(); });
    updatePlans();
  }
  function updatePlans() {
    var c = ctxFor(); if (!c || !$("pl-table")) return;
    var s = c.s, t = s.ticker, P = s.price, mo = wi.months, dr = wi.dr, starts = planStarts(c), notes = [], H0 = state.holdings;
    var p0 = { holdings: H0, cash: state.cash, margin: state.margin, limits: state.limits, strategy: state.strategy, starting: !!state.setup }, w0 = wholeOf(H0, t);
    var cols = PLANS.map(function (p) {
      var k = p[0], o = { k: k, n: 0, p: p0, e: c.d, w: w0, on: k === "hold", R: 0, B: 0 };
      if (k === "hold") return o;
      var typed = pl.amt[k] != null, el = $("pl-" + k), n = typed ? +pl.amt[k] : starts[k].n;
      if (!typed) el.value = n == null ? "" : shTxt(n);
      $("pl-msg-" + k).textContent = typed ? "Your number." : starts[k].msg;
      if (!(n > 0)) return o;
      var a = applyChanges(H0, state.cash, state.margin, [{ t: t, side: k === "add" ? "buy" : "sell", shares: n, row: c.h.idx, funding: pl.fund }]);
      a.notes.forEach(function (x) { notes.push([x.lvl, p[1] + ": " + x.msg]); });
      if (!a.trades.length) return o;
      a.trades.forEach(function (x) { o.n += x.n; if (x.side === "buy") o.B += x.n * x.px; else o.R += x.n * x.px; });
      o.on = true; o.p = { holdings: a.holdings, cash: a.cash, margin: a.margin, limits: state.limits, strategy: state.strategy, starting: !!state.setup, iraCash: a.iraCash };
      o.e = evaluate(o.p); o.w = wholeOf(a.holdings, t) || { sh: 0, cost: 0 };
      if (k !== "add") { var x = saleTax(o.n, o.R, H0[c.h.idx]); if (!x.ira && x.gain < -0.5) notes.push(["warn", p[1] + ": this sells at a loss. " + washSale(t)]); }
      return o;
    });
    var all = cols.map(function (o) { return o.e; }), rows = [], by = {};
    // Hold is compared with itself, which gives its own figures; the marks in the other columns are against it.
    cols.forEach(function (o) {
      if (!o.on) return;
      tcRows(p0, o.p, c.d, o.e, [t], mo, dr, all).forEach(function (r) { var x = by[r.k]; if (!x) rows.push(x = by[r.k] = { k: r.k, label: r.label, tip: r.tip, c: {} }); x.c[o.k] = [r.a, o.k === "hold" ? "" : r.mark]; });
    });
    var own = function (k, label, f, tip) { var x = by[k] = { k: k, label: label, tip: tip, c: {} }; cols.forEach(function (o) { if (o.on) x.c[o.k] = f(o); }); };
    var noCost = +w0.sh > 0 && !(+w0.cost > 0), gain = function (o, X) { return +o.w.sh * X - +w0.sh * +w0.cost - o.B + o.R; };
    own("shares", "Shares and average cost", function (o) { return [+o.w.sh > 0 ? shTxt(+o.w.sh) + costTxt(+o.w.cost) : "none", ""]; });
    own("tax", "Gain or loss for tax", function (o) { return [planTax(c, o.k, o.n), ""]; });
    scenarios(P, c.h.vol || 0, mo, dr).forEach(function (x) {
      own(x[0], x[1] + " in " + tcMonths(mo) + ", against your cost", function (o) { var v = gain(o, x[3]); return c.h.vol == null || noCost ? ["n/a", ""] : [usd(v), o.k === "hold" ? "" : Math.abs(v - gain(cols[0], x[3])) < 0.005 ? "same" : tcMark(gain(cols[0], x[3]), v, false)]; }, "scenarios");
    });
    var split = stockOf(c.d, t).rows[0].split, sec = split ? split.parts.slice().sort(function (a, b) { return b[1] - a[1]; })[0][0] : s.sector;
    var lead = ["shares", "tax", "cash", "w:" + t, "through:" + t, "s:" + sec, "effN", "targetsOff", "limits", "vol", "best", "ok", "worst"].filter(function (k) { return by[k]; });
    var line = function (r, more) {
      return '<tr data-k="' + esc(r.k) + '"' + (more ? ' class="pl-more"' + (pl.all ? "" : " hidden") : "") + '><th scope="row"' + (r.tip ? ' data-tip="' + r.tip + '"' : "") + ">" + esc(r.label) + "</th>" + PLANS.map(function (p) {
        var v = r.c[p[0]], m = v ? v[1] : "";
        return '<td class="num" data-p="' + p[0] + '" data-mark="' + m + '">' + (v ? '<span class="pl-v">' + esc(v[0]) + "</span>" + (m === "better" || m === "worse" || m === "unknown" ? '<span class="pl-mark ' + tcMarkCls(m) + '">' + m + "</span>" : "") : "") + "</td>";
      }).join("") + "</tr>";
    };
    $("pl-table").tBodies[0].innerHTML = lead.map(function (k) { return line(by[k]); }).join("") + rows.filter(function (r) { return lead.indexOf(r.k) < 0; }).map(function (r) { return line(r, true); }).join("");
    $("pl-notes").innerHTML = notes.map(function (n) { return '<li class="' + (n[0] === "bad" ? "bad" : "warn") + '">' + esc(n[1]) + "</li>"; }).join("");
    $("pl-all").textContent = pl.all ? "Show fewer measures" : "Show every measure"; $("pl-all").setAttribute("aria-expanded", pl.all ? "true" : "false");
    $("pl-foot").textContent = "Each mark compares one figure with Hold; no mark means no better or worse. Weighing them is your call. Best and Worst are the 1 in 10 outcomes on " + (c.h.short ? "the " + c.h.n + " days since listing" : "the past year's volatility") +
      ", not a forecast, and include any gain or loss from the sale. The horizon (" + tcMonths(mo) + ") and assumed return (" + (dr > 0 ? "+" : "") + dr + "% a year) are the What if sliders below. Taxes owed and trading costs are not included." + farNote(mo) + (c.h.vol == null ? " " + t + " is not in your price data, so it has no scenarios." : noCost ? " Add your average cost on the Portfolio tab to see the scenarios." : "");
  }

  /* ============ portfolio-wide what-if ============ */
  /* A whole-market move M hits each stock as beta x M, where beta = correlation with SPY x (stock volatility / SPY
     volatility), both from the loaded bundle. That is a one-factor shortcut built from last year's data: in a real
     selloff correlations usually rise, so it can understate the damage. A typed move for a stock replaces its modelled one. */
  var pw = { mkt: 0, ov: {}, sc: 0, vm: 100, dr: 0, z: Z10, tgt: "" };
  function pwBeta(t) {
    if (t === "SPY") return 1;
    var r = rho(t, "SPY"), v = DATA && DATA.tickers[t] ? DATA.tickers[t].vol : null, sv = DATA && DATA.tickers.SPY ? DATA.tickers.SPY.vol : null;
    return r == null || !v || !sv ? null : r * v / sv;
  }
  /* Plain average of the pairwise correlations between the positions that have volatility data (0.5 where the bundle has none). */
  function avgCorr(items, stress) {
    var use = items.filter(function (x) { return x.vol != null && x.w > 0; }), sum = 0, n = 0, i, j, r;
    for (i = 0; i < use.length; i++) for (j = i + 1; j < use.length; j++) { r = rho(use[i].t, use[j].t); if (r == null) r = 0.5; sum += stressRho(r, stress); n++; }
    return n ? sum / n : null;
  }
  function pwCalc() {
    var d = derive(), M = pw.mkt / 100, cash = +state.cash || 0, k = { d: d, rows: [], total2: cash, cash: cash, basis: 0, gain0: 0, gain1: 0, assumedBeta: false };
    d.rows.forEach(function (r) {
      if (!r.t || !r.value) return;
      var b = r.hasData ? pwBeta(r.t) : null, auto = !r.hasData ? 0 : (b == null ? M : b * M), o = pw.ov[r.t] != null && pw.ov[r.t] !== "" ? parseFloat(pw.ov[r.t]) / 100 : null;
      if (r.hasData && b == null) k.assumedBeta = true;
      var mv = o != null && isFinite(o) ? o : auto; if (mv < -1) mv = -1;
      var v2 = r.value * (1 + mv);
      k.rows.push({ r: r, beta: b, auto: auto, mv: mv, typed: o != null && isFinite(o), v2: v2 });
      k.total2 += v2;
      if (r.cost > 0) { k.basis += r.sh * r.cost; k.gain0 += r.value - r.sh * r.cost; k.gain1 += v2 - r.sh * r.cost; }
    });
    k.sectors = {}; k.items = [];
    /* With a loan the scenario's weights, volatility and fan are on equity, as in evaluate; the loan does not move. */
    var m = d.margin; k.loan = m.loan; k.equity2 = k.total2 - m.loan; k.base2 = m.loan > 0 && k.equity2 > 0 ? k.equity2 : k.total2;
    k.mvT2 = 0; k.rows.forEach(function (x) { if (x.r.acct !== "ira") k.mvT2 += x.v2; });
    k.call = m.loan > 0 && k.mvT2 > 0 && k.mvT2 + cash - m.loan < m.maint / 100 * k.mvT2;
    k.rows.forEach(function (x) { x.w2 = k.base2 ? x.v2 / k.base2 : 0; addSector(k.sectors, x.r.sector, x.w2, x.r.split); k.items.push({ t: x.r.t, w: x.w2, vol: x.r.vol }); });
    k.pv2 = portVol(k.items, null, pw.sc / 100); k.pvAll = portVol(k.items, null, 1);
    k.items = byStock(k.items);
    k.ac0 = avgCorr(k.items, 0); k.ac1 = avgCorr(k.items, pw.sc / 100);
    return k;
  }
  function pwSummaryHtml(k) {
    var d = k.d, L = state.limits, mk = function (v) { return v < 0 ? "neg" : v > 0 ? "pos" : ""; }, t0 = d.total, t1 = k.total2, dl = t1 - t0;
    var one = function (r) { return !isBroad(r.t); }, aside = d.stocks.every(one) ? "" : ", broad funds aside";
    var top0 = d.stocks.filter(one).reduce(function (a, r) { return r.w > a.w ? r : a; }, { w: 0, name: "" }), top1 = k.items.filter(one).reduce(function (a, x) { return x.w > a.w ? x : a; }, { w: 0, name: "" });
    var rows = [["Portfolio value", usd(t0) + " → " + usd(t1) + " (" + (t0 ? sgn(t1 / t0 - 1) : "n/a") + ")", mk(dl)],
      ["Change in value", (dl < 0 ? "−" : dl > 0 ? "+" : "") + usd(Math.abs(dl)), mk(dl)]].concat(k.loan > 0 ? [["Equity", usd(d.margin.equity) + " → " + usd(k.equity2) + " (" + (d.margin.equity > 0 ? sgn(k.equity2 / d.margin.equity - 1) : "n/a") + ")", mk(k.equity2 - d.margin.equity)]] : []).concat([
      ["Gain or loss vs your cost (positions with a cost)", k.basis ? usd(k.gain0) + " → " + usd(k.gain1) : "n/a", k.basis ? mk(k.gain1) : ""],
      ["Largest position" + aside, (top0.name || "none") + " " + pct(top0.w) + " → " + (top1.name || "none") + " " + pct(top1.w) + " of " + L.maxStock + "% max", overStock(top1.w, L.maxStock) ? "amb" : ""],
      ["Portfolio's typical swing in a year", (d.pv != null ? pct(d.pv) : "n/a") + " → " + (k.pv2 != null ? pct(k.pv2) : "n/a") + " of " + mine() + L.volBudget + "% limit", k.pv2 != null && k.pv2 > L.volBudget / 100 ? "amb" : ""],
      ["How much your stocks move together (average)", (k.ac0 != null ? k.ac0.toFixed(2) : "n/a") + " → " + (k.ac1 != null ? k.ac1.toFixed(2) : "n/a"), ""],
      ["Typical swing if every stock moved in lockstep", k.pvAll != null ? pct(k.pvAll) + " of " + mine() + L.volBudget + "% limit" : "n/a", k.pvAll != null && k.pvAll > L.volBudget / 100 ? "amb" : ""]]);
    var fl = [];
    stockWarnings(k.items, lookThrough(k.rows.map(function (x) { return { t: x.r.t, value: x.v2 }; }), k.base2), L.maxStock, k.loan > 0 && k.equity2 > 0 ? "of your equity" : "of the portfolio").forEach(function (x) { fl.push(x); });
    Object.keys(k.sectors).forEach(function (sec) { if (sec !== "Unknown" && k.sectors[sec] > L.maxSector / 100) fl.push(["bad", sec + " would be " + pct(k.sectors[sec]) + ", over " + mine() + L.maxSector + "% sector limit."]); });
    if (k.pv2 != null && k.pv2 > L.volBudget / 100) fl.push(["bad", "The portfolio's typical swing would be " + pct(k.pv2) + " a year, over " + mine() + L.volBudget + "% limit."]);
    if (k.call) fl.push(["bad", "Account equity would be " + usd(k.mvT2 + k.cash - k.loan) + ", under " + mine() + d.margin.maint + "% maintenance requirement on " + usd(k.mvT2) + " of taxable holdings: a margin call."]);
    else if (k.loan > 0 && k.equity2 <= 0) fl.push(["bad", "Your margin loan would be more than your holdings plus cash."]);
    if (k.assumedBeta) fl.push(["warn", "Some positions have no correlation with SPY in the loaded data, so they were given a beta of 1."]);
    if (!fl.length) fl.push(["good", "No limit you set is tripped after this scenario."]);
    return '<dl class="stats">' + rows.map(function (r) { return "<dt>" + esc(r[0]) + '</dt><dd class="' + r[2] + '">' + esc(r[1]) + "</dd>"; }).join("") + "</dl>" +
      '<ul class="flags">' + fl.map(function (f) { return '<li class="' + f[0] + '">' + esc(f[1]) + "</li>"; }).join("") + "</ul>";
  }
  function pwUpdate() {
    var k = pwCalc(); if (!$("pw-out")) return;
    $("pw-mkt-out").textContent = (pw.mkt > 0 ? "+" : "") + pw.mkt + "%" + (DATA && DATA.tickers.SPY ? "" : " (no SPY in the data: every beta is 1)");
    $("pw-sc-out").textContent = pw.sc + "%" + (pw.sc ? " of the way to 1" : " (last year's correlations)");
    $("pw-vm-out").textContent = pw.vm + "% of the portfolio's estimate"; $("pw-dr-out").textContent = (pw.dr > 0 ? "+" : "") + pw.dr + "% a year" + (pw.dr ? "" : " (none)");
    $("pw-z-out").textContent = "about " + Math.round(erf(pw.z / Math.SQRT2) * 100) + "% of outcomes (±" + zTxt(pw.z) + "σ)";
    k.rows.forEach(function (x, i) {
      var q = function (c) { return document.querySelector('#pw-table tr[data-i="' + i + '"] [data-c="' + c + '"]'); };
      q("beta").textContent = x.beta == null ? "n/a" : x.beta.toFixed(2);
      q("val").textContent = usd(x.r.value) + " → " + usd(x.v2);
      var g = x.r.cost > 0 ? x.v2 - x.r.sh * x.r.cost : null;
      q("gl").textContent = g == null ? "n/a" : usd(g) + " (" + sgn(g / (x.r.sh * x.r.cost)) + ")"; q("gl").className = "num " + (g == null ? "" : g < 0 ? "neg" : g > 0 ? "pos" : "");
      q("w").textContent = pct(x.r.w) + " → " + pct(x.w2);
      var inp = q("mv").firstChild; inp.placeholder = (x.auto * 100).toFixed(1);
    });
    $("pw-sum").innerHTML = pwSummaryHtml(k);
    var F = k.loan > 0 ? k.base2 : k.total2, T = parseFloat(pw.tgt) > 0 ? parseFloat(pw.tgt) : F;
    $("pw-fan").innerHTML = k.pv2 == null ? '<p class="small-note">No volatility for any position in the loaded data, so no outlook range.</p>' :
      fanBuild({ P: F, vol: k.pv2, vm: pw.vm, dr: pw.dr, z: pw.z, T: T, sh: null, name: k.loan > 0 ? "your equity" : "your portfolio", volText: "the portfolio's estimated " + pct(k.pv2, 0) + " volatility (each stock's volatility and the correlations between them)", tid: "pw-fan-table" });
  }
  function renderPWhatIf() {
    var el = $("pwhatif"), k = pwCalc(), sig = k.rows.map(function (x) { return x.r.t; }).join(",");
    /* Rebuild only when the list of positions changes, so a limit or share edit never destroys an input being used. */
    if (k.rows.length && el.getAttribute("data-sig") === sig && $("pw-table")) { pwUpdate(); return; }
    el.setAttribute("data-sig", sig);
    if (!k.rows.length) { el.innerHTML = '<h2>Portfolio what if</h2><p class="empty">Add holdings with prices to test the portfolio as a whole.</p>'; return; }
    el.innerHTML = '<h2>Portfolio what if</h2><p class="small-note" style="margin:6px 0 12px">Move the whole market, or type a move for any stock, and see the portfolio value, balance and limits afterwards. Then see where that value could go over the next year. Nothing here is saved.</p>' +
      '<div class="slider-row"><label for="pw-mkt" data-tip="beta">Whole-market move <output id="pw-mkt-out"></output></label><input id="pw-mkt" type="range" min="-50" max="50" step="1" value="' + pw.mkt + '"></div>' +
      '<div class="table-scroll"><table id="pw-table"><thead><tr><th>Ticker</th><th class="num" data-tip="beta">Beta to SPY</th><th class="num" title="The faint number is the modelled move. Type a move to replace it.">Move (%): modelled, or type yours</th><th class="num">Weight</th><th class="num">Value</th><th class="num">Gain or loss vs your cost</th></tr></thead><tbody>' +
      k.rows.map(function (x, i) { return '<tr data-i="' + i + '"><td>' + esc(x.r.t) + '</td><td class="num" data-c="beta"></td><td class="num" data-c="mv"><input class="holdings-input pw-mv" type="number" step="1" data-t="' + esc(x.r.t) + '" value="' + esc(pw.ov[x.r.t] == null ? "" : pw.ov[x.r.t]) + '" aria-label="Move for ' + esc(x.r.t) + '"></td><td class="num" data-c="w"></td><td class="num" data-c="val"></td><td class="num" data-c="gl"></td></tr>'; }).join("") + "</tbody></table></div>" +
      '<div class="slider-row"><label for="pw-sc" data-tip="stress">Move together in a crash <output id="pw-sc-out"></output></label><input id="pw-sc" type="range" min="0" max="100" step="5" value="' + pw.sc + '"></div>' +
      '<div id="pw-out"><div id="pw-sum" style="margin-top:12px"></div>' +
      '<p class="small-note" style="margin-top:8px">The market move reaches each stock as beta x the move, a one-factor shortcut from last year\'s data. In a real selloff correlations usually rise, so this can understate the damage. A move you type replaces the modelled one. Stress correlation pulls every pair of correlations toward 1, as happens in a crash, and changes the volatility estimate, the volatility flag and the fan below. It does not change the market move above. Cash does not move. Dividends, taxes and trading costs are not modelled.</p>' +
      '<h3 style="margin-top:20px">Where that value could go</h3><div class="grid"><div class="col-in">' +
      '<div class="slider-row"><label for="pw-vm">Volatility <output id="pw-vm-out"></output></label><input id="pw-vm" type="range" min="50" max="200" step="5" value="' + pw.vm + '"></div>' +
      '<div class="slider-row"><label for="pw-z" data-tip="band">Range width <output id="pw-z-out"></output></label><input id="pw-z" type="range" min="0.5" max="2.5" step="0.01" value="' + pw.z + '"></div></div><div class="col-in">' +
      '<div class="slider-row"><label for="pw-dr" data-tip="assumedReturn">Assumed return <output id="pw-dr-out"></output></label><input id="pw-dr" type="range" min="-30" max="30" step="1" value="' + pw.dr + '"></div>' +
      '<div class="fields" style="margin-top:8px"><div class="field"><label for="pw-tgt">Target portfolio value ($), blank = the scenario value</label><input id="pw-tgt" type="number" min="0" step="100" value="' + esc(pw.tgt) + '"></div></div></div></div>' +
      '<div id="pw-fan" style="margin-top:8px"></div></div>';
    var on = function (id, fn) { $(id).addEventListener("input", function () { fn($(id)); pwUpdate(); }); };
    on("pw-mkt", function (e) { pw.mkt = +e.value; }); on("pw-sc", function (e) { pw.sc = +e.value; }); on("pw-vm", function (e) { pw.vm = +e.value; }); on("pw-dr", function (e) { pw.dr = +e.value; });
    on("pw-z", function (e) { pw.z = +e.value; }); on("pw-tgt", function (e) { pw.tgt = e.value; });
    $("pw-table").addEventListener("input", function (e) { if (e.target.classList.contains("pw-mv")) { pw.ov[e.target.getAttribute("data-t")] = e.target.value; pwUpdate(); } });
    pwUpdate();
  }

  /* ============ descriptive stats ============ */
  function renderDStats(c) {
    var el = $("dstats-panel"), t = c.s.ticker, hist = HIST[t];
    var html = "<h2>Descriptive stats, last year</h2>";
    if (!hist || hist.length < 3) { el.innerHTML = html + '<p class="empty">No price history for ' + esc(t || "this holding") + ".</p>"; return; }
    var rows = hist.slice(-252), closes = rows.map(function (r) { return r[1]; }), rets = [], vols = [], i;
    for (i = 1; i < rows.length; i++) if (rows[i - 1][2] > 0 && rows[i][2] > 0) rets.push(rows[i][2] / rows[i - 1][2] - 1);
    rows.forEach(function (r) { if (r.length > 3 && r[3] != null) vols.push(r[3]); });
    var last = closes[closes.length - 1], dc = describe(closes), rank = closes.filter(function (x) { return x <= last; }).length / closes.length, pos = dc.max > dc.min ? (last - dc.min) / (dc.max - dc.min) : null;
    html += statsTable([{ label: "Close price ($)", d: dc, f: usd2 }, { label: "Daily return", d: describe(rets), f: function (v) { return sgn(v, 2); } }, { label: "Daily volume (shares)", d: vols.length ? describe(vols) : null, f: compact }],
      "Last " + rows.length + " trading days, to " + rows[rows.length - 1][0] + ". Returns use adjusted closes.");
    html += '<p style="margin-top:10px">Today\'s close of ' + usd2(last) + " is higher than " + pct(rank, 0) + " of the year's closes" + (pos != null ? " and sits " + pct(pos, 0) + " of the way from the low to the high" : "") + ".</p>";
    el.innerHTML = html;
  }
  function renderPStats() {
    var el = $("pstats"), d = derive(), rows = d.stocks.filter(function (r) { return r.t; });
    // Over every account: one row keeps its own price and cost; more add up what was paid.
    var gain = function (s) {
      var x = s.rows.filter(function (r) { return r.cost > 0 && r.price; }), paid = x.reduce(function (a, r) { return a + r.sh * r.cost; }, 0);
      return !x.length ? null : x.length === 1 || !(paid > 0) ? x[0].price / x[0].cost - 1 : x.reduce(function (a, r) { return a + r.sh * r.price; }, 0) / paid - 1;
    };
    var html = "<h2>Descriptive stats across your positions</h2>";
    if (rows.length < 2) { el.innerHTML = html + '<p class="empty">Add at least two positions to see how they spread.</p>'; return; }
    var lab = rows.map(function (r) { return r.t; }), col = function (fn) { return rows.map(fn); };
    el.innerHTML = html + statsTable([
      { label: "Market value ($)", d: describe(col(function (r) { return r.value; }), lab), f: usd },
      { label: "Weight in portfolio", d: describe(col(function (r) { return r.w; }), lab), f: function (v) { return pct(v); } },
      { label: "Gain or loss vs cost", d: describe(col(gain), lab), f: function (v) { return sgn(v, 1); } },
      { label: "1y volatility", d: describe(col(function (r) { return r.vol; }), lab), f: function (v) { return pct(v, 0); } },
      { label: "1y max drawdown", d: describe(col(function (r) { return r.maxdd; }), lab), f: function (v) { return pct(v, 0); } },
      { label: "Position % of daily volume", d: describe(col(function (r) { return r.advPct; }), lab), f: pctSmall }],
      rows.length + " positions; each measure skips positions with no data for it, so n can be lower. Weights are of the whole portfolio including cash.");
  }
  /* Watchlist on/off switches. Switched-off tickers stay in the bundle but drop out of the candidates table and the watchlist stats. */
  function hiddenSet() { var m = {}; (state.hidden || []).forEach(function (t) { m[t] = true; }); return m; }
  var pickerSig = "";
  function renderWatchPicker(force) {
    var el = $("watch-list"), sum = $("watch-sum");
    if (!DATA) { el.innerHTML = ""; sum.textContent = "Choose watchlist tickers"; pickerSig = ""; return; }
    var names = Object.keys(DATA.tickers).sort(function (a, b) { var sa = DATA.tickers[a].sector, sb = DATA.tickers[b].sector; return sa < sb ? -1 : sa > sb ? 1 : a < b ? -1 : 1; });
    var hid = hiddenSet(), on = names.filter(function (t) { return !hid[t]; }).length, sig = names.join(",");
    sum.textContent = "Choose watchlist tickers (" + on + " of " + names.length + " on)";
    if (!force && sig === pickerSig) return;   /* keep the checkboxes (and keyboard focus) while the list is unchanged */
    pickerSig = sig;
    el.innerHTML = names.map(function (t) {
      var c = DATA.tickers[t];
      return '<label class="check"><input type="checkbox" data-wt="' + esc(t) + '"' + (hid[t] ? "" : " checked") + '><span><strong>' + esc(t) + '</strong> <span class="sub">' + esc((c.name ? c.name + " \u00b7 " : "") + c.sector) + "</span></span></label>";
    }).join("");
    Array.prototype.forEach.call(el.querySelectorAll("[data-wt]"), function (cb) {
      cb.addEventListener("change", function () {
        var t = cb.getAttribute("data-wt"), h = (state.hidden || []).filter(function (x) { return x !== t; });
        if (!cb.checked) h.push(t);
        state.hidden = h; saveState(); renderScreen();
      });
    });
  }
  function renderWStats() {
    var el = $("wstats"), html = "<h2>Descriptive stats across your watchlist</h2>";
    if (!DATA) { el.innerHTML = html + '<p class="empty">No market data loaded.</p>'; return; }
    var hid = hiddenSet(), all = Object.keys(DATA.tickers), names = all.filter(function (t) { return !hid[t]; });
    if (!names.length) { el.innerHTML = html + '<p class="empty">Every ticker is switched off. Tick some under "Choose watchlist tickers".</p>'; return; }
    var col = function (fn) { return names.map(function (t) { return fn(DATA.tickers[t]); }); };
    el.innerHTML = html + statsTable([
      { label: "1y return", d: describe(col(function (c) { return c.ret1y; }), names), f: function (v) { return sgn(v, 0); } },
      { label: "1y volatility", d: describe(col(function (c) { return c.vol; }), names), f: function (v) { return pct(v, 0); } },
      { label: "1y max drawdown", d: describe(col(function (c) { return c.maxdd; }), names), f: function (v) { return pct(v, 0); } },
      { label: "Average daily dollar volume", d: describe(col(function (c) { return c.adv && c.close ? c.adv * c.close : null; }), names), f: function (v) { return "$" + compact(v); } }],
      names.length + " of " + all.length + " tickers in the loaded bundle" + (names.length < all.length ? " (" + (all.length - names.length) + " switched off)" : "") + ", held or not. Use it to see where a candidate sits against the pack.");
  }

  function renderRules(c) {
    var el = $("rules-panel"), h = c.h, co = companyFor(h.t), ev = evalRules(h.rules, co);
    var html = "<h2>Thesis kill rules</h2><p class=\"small-note\" style=\"margin:6px 0 12px\">Write the metric and the level where you would change your mind, before the price tempts you. A rule trips when it has held for the number of quarters you pick.</p>";
    if (!h.rules.length) html += '<p class="empty" style="padding-top:0">No rules for ' + esc(h.t) + " yet.</p>";
    h.rules.forEach(function (r, i) {
      var e = ev[i];
      html += '<div class="rule-row"><select data-r="m" data-i="' + i + '" aria-label="Metric">' + METRICS.map(function (m) { return '<option value="' + m.k + '"' + (m.k === r.m ? " selected" : "") + ">" + esc(m.label) + "</option>"; }).join("") + "</select>" +
        '<select data-r="op" data-i="' + i + '" aria-label="Test"><option value="below"' + (r.op !== "above" ? " selected" : "") + '>falls below</option><option value="above"' + (r.op === "above" ? " selected" : "") + ">rises above</option></select>" +
        '<input type="number" step="any" data-r="lvl" data-i="' + i + '" value="' + esc(r.lvl) + '" aria-label="Level">' +
        '<select data-r="n" data-i="' + i + '" aria-label="Quarters">' + [1, 2, 3, 4].map(function (n) { return '<option value="' + n + '"' + (+r.n === n ? " selected" : "") + ">" + n + " qtr" + (n > 1 ? "s" : "") + "</option>"; }).join("") + "</select>" +
        '<button class="btn ghost small" type="button" data-rdel="' + i + '" aria-label="Remove rule">×</button></div>' +
        '<div class="rule-status ' + (e.status === "tripped" ? "tripped" : e.status === "ok" ? "ok" : "") + '">' + (e.status === "nodata" ? (co ? "No value for this metric yet." : "No filing data for " + esc(h.t) + ".") : (e.status === "tripped" ? "Tripped" : "Not tripped") + ": latest " + fmtM(e.latest, e.def) + (e.run ? ", true for " + e.run + " quarter" + (e.run > 1 ? "s" : "") + " in a row" : "")) + "</div>";
    });
    if (h.rules.length < 3) html += '<button class="btn ghost small" type="button" id="add-rule">Add rule</button>';
    el.innerHTML = html;
    Array.prototype.forEach.call(el.querySelectorAll("[data-r]"), function (inp) {
      inp.addEventListener("change", function () { state.holdings[h.idx].rules[+inp.getAttribute("data-i")][inp.getAttribute("data-r")] = inp.value; saveState(); renderAll(true); });
    });
    Array.prototype.forEach.call(el.querySelectorAll("[data-rdel]"), function (b) {
      b.addEventListener("click", function () { state.holdings[h.idx].rules.splice(+b.getAttribute("data-rdel"), 1); saveState(); renderAll(true); });
    });
    var add = $("add-rule");
    if (add) add.addEventListener("click", function () { var hh = state.holdings[h.idx]; hh.rules = hh.rules || []; hh.rules.push({ m: "gm", op: "below", lvl: "", n: 2 }); saveState(); renderAll(true); });
  }
  function renderFilings(c) {
    var el = $("fil-panel"), co = companyFor(c.h.t);
    var html = "<h2>Filing metrics</h2>";
    if (!co) { el.innerHTML = html + '<p class="empty">No filing data for ' + esc(c.h.t || "this holding") + ". Funds and ETFs file no financial statements. For stocks, run scripts/fetch_filings.py and load out/filings.json.</p>"; return; }
    var L0 = co.latest;
    html += '<p class="small-note" style="margin:6px 0 12px">' + esc(String(co.name).replace(/\.$/, "")) + (L0 ? ". Latest: " + esc(L0.form) + " filed " + esc(L0.filed) + " (period ending " + esc(L0.periodEnd) + ")." : ".") + " Quarters are rebuilt from the SEC's year-to-date figures.</p>";
    var qs = co.quarters.slice(-8).reverse();
    var cell = function (v, def) { return v == null ? "n/a" : fmtM(v, def); };
    html += '<div class="table-scroll"><table><thead><tr><th>Quarter end</th><th class="num">Revenue</th><th class="num">YoY</th><th class="num">Gross margin</th><th class="num">Op. margin</th><th class="num">OCF ÷ NI</th><th class="num">FCF after SBC</th><th class="num">Share count YoY</th><th class="num">DSO</th></tr></thead><tbody>' +
      qs.map(function (q) {
        return "<tr><td>" + esc(q.end) + '</td><td class="num">' + money(q.revenue) + '</td><td class="num">' + cell(mval(q, metricDef("revenueYoY")), metricDef("revenueYoY")) + '</td><td class="num">' + cell(mval(q, metricDef("gm")), metricDef("gm")) + '</td><td class="num">' + cell(mval(q, metricDef("opMargin")), metricDef("opMargin")) +
          '</td><td class="num">' + cell(mval(q, metricDef("ocfToNi")), metricDef("ocfToNi")) + '</td><td class="num">' + money(q.fcfAfterSbc) + '</td><td class="num">' + cell(mval(q, metricDef("dilutionYoY")), metricDef("dilutionYoY")) + '</td><td class="num">' + cell(mval(q, metricDef("dso")), metricDef("dso")) + "</td></tr>";
      }).join("") + "</tbody></table></div>";
    html += "<p class=\"small-note\" style=\"margin-top:8px\">OCF ÷ NI is operating cash flow over net income across the last 12 months. Cash-flow items are quarterly differences of year-to-date figures.</p>";
    if (co.notes && co.notes.length) html += '<ul class="flags">' + co.notes.map(function (n) { return '<li class="info">' + esc(n) + "</li>"; }).join("") + "</ul>";
    html += "<h3 style=\"margin-top:14px\">What the filings flag</h3>" + (co.flags.length ? '<ul class="flags">' + co.flags.map(function (f) { return '<li class="' + (f.lvl === "info" ? "info" : "warn") + '">' + esc(f.msg) + "</li>"; }).join("") + "</ul>" : '<ul class="flags"><li class="good">No red flags from the checks in your notes.</li></ul>');
    el.innerHTML = html;
  }
  function priceOnly(t) { var x = t.toLowerCase().replace(/[^a-z ]/g, "").trim(); return ["price", "the price", "price dropped", "the price dropped", "price went down", "price went up"].indexOf(x) >= 0; }
  function renderWalk() {
    var c = ctxFor(), el = $("walk"), h = "";
    if (!c) return;
    var size = current === "size" ? addCheck(c) : null, at = size ? size.leaf : current;
    var steps = size ? path.concat({ q: "Would buying more keep every balance limit met?", a: size.a + " (checked by the app)" }) : path;
    if (steps.length) h += '<div class="path">' + steps.map(function (p) { return '<span class="crumb">' + esc(p.q) + " → <strong>" + esc(p.a) + "</strong></span>"; }).join("") + "</div>";
    if (L[at]) {
      var leaf = L[at], tg = KIND_TAG[leaf.kind];
      h += '<div class="verdict"><span class="tag ' + tg[1] + '">' + tg[0] + "</span><h2>" + esc(leaf.title) + "</h2><p>" + esc(leaf.text) + "</p><ul>" + leaf.facts(c).map(function (f) { return "<li>" + esc(f) + "</li>"; }).join("") + "</ul>" +
        '<form class="log-form" id="log-form"><label for="because" class="eyebrow">I am doing this because ___ changed</label><input type="text" id="because" placeholder="e.g. gross margin fell for a second quarter" autocomplete="off">' +
        '<label for="conf" class="eyebrow">Confidence that this is right: <span id="conf-out">70</span>%</label><input type="range" id="conf" min="50" max="95" step="5" value="70">' +
        '<div class="warn-line" id="because-warn" role="status"></div><div class="row-actions" style="margin-top:0"><button class="btn" type="submit">Log decision</button><button class="btn ghost" type="button" id="restart">Start over</button></div></form></div>';
    } else {
      var n = T[current];
      h += '<div class="eyebrow">Step ' + (path.length + 1) + '</div><h2 class="q">' + esc(n.q) + '</h2><p class="help">' + esc(n.help) + '</p><div class="opts">' +
        n.opts.map(function (o, i) { return '<button class="opt" type="button" data-i="' + i + '"><span class="arrow">→</span><span>' + esc(o[0]) + "</span></button>"; }).join("") + "</div>";
      if (path.length) h += '<div class="row-actions"><button class="btn ghost small" type="button" id="back">Back one step</button><button class="btn ghost small" type="button" id="restart">Start over</button></div>';
    }
    el.innerHTML = h;
    Array.prototype.forEach.call(el.querySelectorAll(".opt"), function (b) {
      b.addEventListener("click", function () {
        var o = T[current].opts[+b.getAttribute("data-i")];
        if (o[1] === "start") { path = []; current = "start"; } else { path.push({ q: T[current].q, a: o[0], from: current }); current = o[1]; }
        renderWalk();
      });
    });
    var back = $("back"); if (back) back.addEventListener("click", function () { var p = path.pop(); if (p) current = p.from; renderWalk(); });
    var rs = $("restart"); if (rs) rs.addEventListener("click", function () { path = []; current = "start"; renderWalk(); });
    var conf = $("conf"); if (conf) conf.addEventListener("input", function () { $("conf-out").textContent = conf.value; });
    var because = $("because");
    if (because) because.addEventListener("input", function () { $("because-warn").textContent = priceOnly(because.value) ? "If the blank is only the price, wait. Nothing about the thesis, valuation or size changed." : ""; });
    var form = $("log-form");
    if (form) form.addEventListener("submit", function (e) {
      e.preventDefault();
      var why = because.value.trim();
      if (!why) { $("because-warn").textContent = "Write one sentence before logging."; return; }
      if (priceOnly(why)) { $("because-warn").textContent = "That reads as price only. Wait, or name what else changed."; return; }
      var list = loadJournal(); list.unshift({ d: new Date().toISOString().slice(0, 10), t: c.s.ticker, a: L[at].title.replace(/\.$/, ""), p: c.s.price, w: why, c: +conf.value });
      saveJournal(list); $("because-warn").textContent = "Logged. See the Journal tab.";
    });
  }

  /* ============ journal ============ */
  function loadJournal() { try { var v = JSON.parse(lsGet(JKEY) || "[]"); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function saveJournal(l) { lsSet(JKEY, JSON.stringify(l)); if (rs) renderImport(); }
  function renderJournal() {
    var list = loadJournal(), t = $("journal");
    if (!list.length) { t.innerHTML = '<tbody><tr><td class="empty">No entries yet. Walk the tree to an action, finish the sentence, and log it.</td></tr></tbody>'; return; }
    t.innerHTML = '<thead><tr><th>Date</th><th>Ticker</th><th>Action</th><th class="num">Price</th><th>Because</th><th class="num">Conf.</th><th></th></tr></thead><tbody>' +
      list.map(function (r, i) { return "<tr><td>" + esc(r.d) + "</td><td>" + esc(r.t) + "</td><td>" + esc(r.a) + '</td><td class="num">' + usd2(+r.p || 0) + "</td><td>" + esc(r.w) + '</td><td class="num">' + esc(r.c) + '%</td><td><button class="btn ghost small" type="button" data-jdel="' + i + '" aria-label="Delete entry">×</button></td></tr>'; }).join("") + "</tbody>";
    Array.prototype.forEach.call(t.querySelectorAll("[data-jdel]"), function (b) { b.addEventListener("click", function () { var l = loadJournal(); l.splice(+b.getAttribute("data-jdel"), 1); saveJournal(l); renderJournal(); }); });
  }
  function copyText(csv, okMsg) {
    var fb = function () { var ta = document.createElement("textarea"); ta.value = csv; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); toast(okMsg); } catch (e) { toast("Copy blocked by the browser."); } document.body.removeChild(ta); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(csv).then(function () { toast(okMsg); }, fb); else fb();
  }
  function q(v) { return '"' + String(v).replace(/"/g, '""') + '"'; }

  /* ============ CSV import/export of holdings ============ */
  function exportCSV() {
    var blank = function (v) { return v == null ? "" : v; };
    var csv = "ticker,shares,cost,acquired,account,price_override,role,target_min,target_max\n" + state.holdings.map(function (h) { return [q(h.t), h.sh || 0, +h.cost > 0 ? h.cost : "", h.acq || "", h.acct || "taxable", h.ovr || "", roleOf(h.role) || "", blank(h.tgtLo), blank(h.tgtHi)].join(","); }).join("\n") + "\n";
    try { download(csv, "text/csv", "holdings.csv"); } catch (e) { copyText(csv, "Copied holdings CSV."); }
  }
  function download(text, type, name) {
    var url = URL.createObjectURL(new Blob([text], { type: type })), a = document.createElement("a");
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); document.body.removeChild(a); setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  /* Import. planImport() decides everything and changes nothing; the preview shows it; applyImport() saves it.
     Columns: [field, label, header names it goes by]. A header matches when its letters and digits are the same, so
     "Average Cost Basis ($)" is "average cost basis". The first name of each is this app's own. */
  var IM_COLS = [["t", "Ticker", ["ticker", "symbol", "ticker symbol", "security symbol"]],
    ["sh", "Shares", ["shares", "quantity", "qty", "share quantity", "qty quantity", "units"]],
    ["cost", "Average cost", ["cost", "average cost", "avg cost", "average cost basis", "average price", "avg price", "average price paid", "average cost per share", "cost per share", "cost share", "cost basis per share", "cost basis share", "unit cost", "price paid"]],
    ["total", "Total cost", ["total cost", "cost basis", "cost basis total", "total cost basis"]],
    ["acq", "Acquired", ["acquired", "date acquired", "acquired date", "open date", "purchase date"]],
    ["acct", "Account", ["account", "account type", "account name", "registration"]],
    ["ovr", "Typed price", ["price override"]], ["role", "Role", ["role"]], ["lo", "Target from", ["target min"]], ["hi", "Target to", ["target max"]]];
  var IM_FIELD = { sh: "sh", cost: "cost", acq: "acq", ovr: "ovr", role: "role", lo: "tgtLo", hi: "tgtHi" };   // file field -> holding field
  function imName(x) { return String(x).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
  function splitCSV(l) {
    var out = [], cur = "", inq = false;
    for (var i = 0; i < l.length; i++) { var ch = l[i]; if (ch === '"') { if (inq && l[i + 1] === '"') { cur += '"'; i++; } else inq = !inq; } else if (ch === "," && !inq) { out.push(cur.trim()); cur = ""; } else cur += ch; }
    out.push(cur.trim()); return out;
  }
  /* The header row is the first with a ticker column and at least one other column we know: { head, own, map, rows }. */
  function parseCSV(text) {
    var lines = String(text).replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
    for (var i = 0; i < lines.length; i++) {
      var head = splitCSV(lines[i]), names = head.map(imName), map = {};
      IM_COLS.forEach(function (c) { for (var k = 0; k < c[2].length && map[c[0]] == null; k++) { var at = names.indexOf(c[2][k]); if (at >= 0) map[c[0]] = at; } });
      if (map.t == null || Object.keys(map).length < 2) continue;
      if (map.cost != null) delete map.total;
      return { head: head, map: map, own: names.indexOf("ticker") >= 0 && names.indexOf("shares") >= 0,
        rows: lines.slice(i + 1).map(function (l, k) { return { line: i + k + 2, c: splitCSV(l) }; }).filter(function (r) { return r.c.some(Boolean); }) };
    }
    return null;
  }
  /* "$1,234.50" -> "1234.5"; "(5)" -> "-5"; null when there is no number. Kept as text, as typed values are. */
  function imNum(v) {
    var x = String(v || "").replace(/[$,\s%]/g, "").replace(/^\((.*)\)$/, "-$1");
    return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(x) ? String(+x) : null;
  }
  /* 2025-01-31, 1/31/2025 or 1/31/25 -> 2025-01-31; null when it isn't a real date. */
  function imDate(v) {
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v), u = m ? null : /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(v);
    if (u) m = [0, u[3].length === 2 ? "20" + u[3] : u[3], u[1], u[2]];
    if (!m) return null;
    var iso = m[1] + "-" + ("0" + m[2]).slice(-2) + "-" + ("0" + m[3]).slice(-2), d = new Date(iso + "T00:00:00Z");
    return isFinite(d) && d.toISOString().slice(0, 10) === iso ? iso : null;
  }
  function imAcct(v) { var x = imName(v); return !x ? null : /\b(ira|roth|401k|401 k|403b|sep|rollover)\b/.test(x) ? "ira" : /\b(taxable|individual|joint|brokerage|margin|cash|tod)\b/.test(x) ? "taxable" : null; }
  /* Class shares: BRK.B, BRK/B or BRKB is BRK-B when that is the name you hold or your price data uses. */
  function imTicker(t, holdings) {
    var known = {}; if (DATA) Object.keys(DATA.tickers).forEach(function (k) { known[k] = 1; });
    holdings.forEach(function (h) { known[(h.t || "").toUpperCase()] = 1; });
    if (known[t]) return t;
    var bare = function (x) { return x.replace(/[.\/-]/g, ""); }, hit = Object.keys(known).filter(function (k) { return k.indexOf("-") > 0 && bare(k) === bare(t); });
    return hit.length === 1 ? hit[0] : t;
  }
  function planImport(holdings, text, o) {
    o = o || {};
    var f = parseCSV(text), out = { error: null, own: false, head: [], map: {}, update: [], same: [], add: [], missing: [], unclear: [], skipped: [], notes: [] };
    if (!f) { out.error = "No ticker column found. The file needs a header row with a ticker or symbol column, and shares."; return out; }
    var map = out.map = o.map || f.map, picks = o.picks || {}, by = {}, order = [], badRole = 0, badDate = 0, badAcct = 0, cash = false;
    out.own = f.own; out.head = f.head;
    var get = function (r, k) { return map[k] == null ? "" : r.c[map[k]] || ""; };
    var skip = function (r, why) { out.skipped.push({ line: r.line, text: (get(r, "t") || r.c.filter(Boolean)[0] || "").slice(0, 60), why: why }); };
    f.rows.forEach(function (r) {
      var t = get(r, "t").toUpperCase(), sh = imNum(get(r, "sh")), v = {};
      if (/\*\*$|^CASH\b|MONEY MARKET/.test(t)) { cash = true; skip(r, "cash or a money market fund"); return; }
      if (!/^[A-Z0-9^][A-Z0-9.\-\/=^]{0,14}$/.test(t)) { skip(r, "not a ticker"); return; }
      if (sh != null && +sh < 0) { skip(r, "a short position"); return; }
      if (r.c.slice(f.head.length).some(Boolean)) { skip(r, "more values than the header has columns, so a number may have a comma in it"); return; }
      t = imTicker(t, holdings); if (sh != null) v.sh = sh;
      var c = imNum(get(r, "cost")), total = map.cost == null ? imNum(get(r, "total")) : null;
      if (total != null && +sh > 0) c = String(+(+total / +sh).toFixed(6));
      if (+c > 0) v.cost = c;
      var d = get(r, "acq"), role = get(r, "role"), a = get(r, "acct"), ac = imAcct(a);
      if (/\d/.test(d)) { if (imDate(d)) v.acq = imDate(d); else badDate++; }
      if (role) { if (roleOf(role)) v.role = roleOf(role); else badRole++; }
      if (a && !ac) badAcct++;
      if (+imNum(get(r, "ovr")) > 0) v.ovr = imNum(get(r, "ovr"));
      ["lo", "hi"].forEach(function (k) { var n = imNum(get(r, k)); if (n != null) v[k] = n; });
      if (!by[t]) { by[t] = []; order.push(t); }
      by[t].push({ line: r.line, t: t, acct: ac, v: v, r: r });
    });
    var near = function (a, b, tol) { return a !== "" && a != null && Math.abs(+a - +b) <= tol; };
    var sameV = function (k, a, b) { return k === "acq" || k === "role" ? (a || "") === b : k === "sh" ? near(+a || 0, b, 1e-6) : k === "cost" ? near(a, b, 0.005) : near(a, b, 1e-9); };
    var update = function (x, i) {
      var h = holdings[i], ch = {};
      Object.keys(x.v).forEach(function (k) { var hf = IM_FIELD[k], old = h[hf] == null ? "" : h[hf]; if (!sameV(k, old, x.v[k])) ch[hf] = [old, x.v[k]]; });
      if (!Object.keys(x.v).length) skip(x.r, "no share count");
      else if (Object.keys(ch).length) out.update.push({ line: x.line, idx: i, t: x.t, changes: ch }); else out.same.push({ line: x.line, idx: i, t: x.t });
    };
    var add = function (x) {
      if (x.v.sh == null) { skip(x.r, "no share count"); return; }
      var g = function (k) { return x.v[k] == null ? "" : x.v[k]; };
      out.add.push({ line: x.line, t: x.t, h: { t: x.t, sh: g("sh"), cost: g("cost"), acq: g("acq"), acct: x.acct || "taxable", ovr: g("ovr"), role: g("role"), tgtLo: g("lo"), tgtHi: g("hi") } });
    };
    // One ticker's file rows F against your rows A of the same kind of account. False when they can't be told apart.
    var pair = function (F, A, act) {
      F = F.slice(); A = A.slice();
      var take = function (test) {
        F = F.filter(function (x) { var hits = A.filter(function (i) { return test(x, holdings[i]); }); if (!hits.length) return true; act.push([x, hits[0]]); A.splice(A.indexOf(hits[0]), 1); return false; });
      };
      if (F.length !== 1 || A.length !== 1) {
        take(function (x, h) { return (h.acq || "") === (x.v.acq || "") && sameV("sh", h.sh, x.v.sh || 0) && (x.v.cost ? sameV("cost", h.cost, x.v.cost) : !(+h.cost > 0)); });   // the same lot, unchanged
        var F0 = F.slice(), A0 = A.slice();
        take(function (x, h) { return x.v.acq && h.acq === x.v.acq && F0.filter(function (y) { return y.v.acq === x.v.acq; }).length === 1 && A0.filter(function (i) { return holdings[i].acq === x.v.acq; }).length === 1; });
        if (F.length && A.length) return false;
      }
      if (F.length && A.length) { act.push([F[0], A[0]]); return true; }
      F.forEach(function (x) { act.push([x, null]); }); A.forEach(function (i) { act.push([null, i]); });
      return true;
    };
    var kind = function (i) { return holdings[i].acct === "ira" ? "ira" : "taxable"; }, seen = {};
    var all = function (t) { var ix = []; holdings.forEach(function (h, i) { if ((h.t || "").toUpperCase() === t) ix.push(i); }); return ix; };
    order.forEach(function (t) {
      var F = by[t], A = all(t), act = [], ok = true; seen[t] = 1;
      var kinds = {}; A.forEach(function (i) { kinds[kind(i)] = 1; });
      // With no account in the file, your own holdings say which kind it is, unless you have both.
      var guess = Object.keys(kinds).length === 1 ? Object.keys(kinds)[0] : A.length ? null : "taxable";
      F.forEach(function (x) { x.k = x.acct || guess; if (!x.k) ok = false; });
      if (ok) ["taxable", "ira"].forEach(function (k) { if (ok) ok = pair(F.filter(function (x) { return x.k === k; }), A.filter(function (i) { return kind(i) === k; }), act); });
      if (ok) act.forEach(function (a) { if (!a[0]) out.missing.push(a[1]); else if (a[1] == null) add(a[0]); else update(a[0], a[1]); });
      else {
        out.unclear.push({ t: t, idx: A, files: F.map(function (x) { return { line: x.line, sh: x.v.sh == null ? "" : x.v.sh, cost: x.v.cost || "" }; }) });
        var used = {};
        F.forEach(function (x) { var p = picks[x.line]; if (p === "new") add(x); else if (p != null && p !== "" && A.indexOf(+p) >= 0 && !used[p]) { used[p] = 1; update(x, +p); } });
      }
    });
    holdings.forEach(function (h, i) { var t = (h.t || "").toUpperCase(); if (!seen[t]) out.missing.push(i); });
    out.missing.sort(function (a, b) { return a - b; }); out.skipped.sort(function (a, b) { return a.line - b.line; });
    if (map.cost == null && map.total != null) out.notes.push("The file has a total cost, not an average, so each was divided by its shares.");
    if (cash) out.notes.push("Cash is not imported. Update it on this tab if it changed.");
    if (badAcct) out.notes.push(badAcct + (badAcct === 1 ? " row has an account name" : " rows have an account name") + " that doesn't say taxable or IRA, so it wasn't used for matching. New holdings from such rows are added as taxable.");
    if (badDate) out.notes.push(badDate + (badDate === 1 ? " date" : " dates") + " could not be read, so " + (badDate === 1 ? "it was" : "they were") + " left out. Use YYYY-MM-DD or M/D/YYYY.");
    if (badRole) out.notes.push(badRole + (badRole === 1 ? " role was" : " roles were") + " not one of core, growth, income, diversifier or speculative, so " + (badRole === 1 ? "it was" : "they were") + " left out.");
    out.badRole = badRole;
    return out;
  }
  /* The new list, as [old position or null, holding]. off = file lines unticked; remove = old positions to take out. */
  function mergeImport(holdings, plan, off, remove) {
    off = off || {}; remove = remove || {};
    var set = {}; plan.update.forEach(function (u) { if (!off[u.line]) set[u.idx] = u.changes; });
    var out = [];
    holdings.forEach(function (h, i) {
      if (remove[i] && !set[i]) return;
      var n = Object.assign({}, h); Object.keys(set[i] || {}).forEach(function (k) { n[k] = set[i][k][1]; });
      out.push([i, n]);
    });
    plan.add.forEach(function (a) { if (!off[a.line]) out.push([null, Object.assign({}, a.h)]); });
    return out;
  }
  var im = null, imUndo = null;   // the open import preview, and what Undo import puts back
  var rs = null, rsUndo = null;   // the same for a backup: at most one of the two previews is open
  var exAsk = false, exWait = false, started = false;   // Load example: its question is open, it was pressed before the prices came, they came
  function importCSV(file) {
    var fr = new FileReader();
    fr.onload = function () { var bad = importText(file.name, String(fr.result), false); if (bad) toast(bad); };
    fr.readAsText(file);
  }
  /* Opens the preview and returns "", or says why it can't. look: always show the preview, even into an empty portfolio. */
  function importText(name, text, look) {
    var p = planImport(state.holdings, text);
    if (p.error) return p.error;
    im = { name: name, text: text, map: p.map, picks: {}, off: {}, rm: {}, plan: p }; imUndo = rs = rsUndo = null; exAsk = false;
    if (!look && !state.holdings.length && p.own && !p.skipped.length && p.add.length) {
      state.holdings = mergeImport([], p).map(function (x) { return x[1]; }); im = null; renderImport(); saveState(); renderAll();
      toast("Imported " + p.add.length + " holdings." + (p.badRole ? " " + p.badRole + (p.badRole === 1 ? " role was" : " roles were") + " not one of core, growth, income, diversifier or speculative, so " + (p.badRole === 1 ? "it was" : "they were") + " left blank." : ""));
      return "";
    }
    renderImport(); openSec("sec-holdings"); return "";
  }
  /* The guide beside Import CSV. The prompt is the same for everyone: nothing the user typed goes into it. */
  var GUIDE_PROMPT = ["List the stock and ETF positions in all my Robinhood accounts, as CSV text in one code block, starting with exactly this line:", "", "ticker,shares,cost,acquired,account", "",
    "- One row for each ticker in each account.", "- shares: the exact number, including fractions.", "- cost: the average cost of one share in dollars, not the total.",
    "- acquired: the purchase date as YYYY-MM-DD, only if Robinhood shows one date for the whole position.", "- account: taxable, or ira for any retirement account.",
    "- No account numbers or account names anywhere in your answer.", "- No dollar signs, and no commas inside numbers.", "- Leave out options, crypto, cash and short positions.",
    "- If Robinhood doesn't show a value, leave it blank. Don't guess, estimate or fill it in from memory.", "- Only read. Do not place, change or cancel any order.", "",
    "After the code block, say how many rows there are for each kind of account. If you can't read my positions, say so and don't write any rows."].join("\n");
  function bindGuide() {
    $("guide-prompt").textContent = GUIDE_PROMPT;
    $("guide-copy").addEventListener("click", function () { copyText(GUIDE_PROMPT, "Prompt copied."); });
    $("guide-read").addEventListener("click", function () {
      var box = $("guide-text"), text = box.value.replace(/^[ \t]*```.*$/gm, ""), bad = text.trim() ? importText("pasted holdings", text, true) : "Paste the AI app's answer first.";
      $("guide-msg").textContent = bad; if (bad) { box.focus(); return; }
      box.value = ""; openSec("sec-holdings"); $("import-box").scrollIntoView({ block: "nearest" });
    });
  }
  function applyImport() {
    var old = state.holdings, before = { holdings: JSON.stringify(old), pick: state.pick }, picked = old[+state.pick], p = im.plan, name = im.name;
    var list = mergeImport(old, p, im.off, im.rm), kept = list.filter(function (x) { return x[0] != null; }).length;
    // Kept holdings stay the same objects, so picks elsewhere on the page still point at them.
    state.holdings = list.map(function (x) { return x[0] == null ? x[1] : Object.assign(old[x[0]], x[1]); });
    var at = picked ? state.holdings.indexOf(picked) : -1; state.pick = String(Math.max(0, at));
    var n = p.update.filter(function (u) { return !im.off[u.line]; }).length;
    im = null; imUndo = { before: before, after: JSON.stringify(state.holdings), name: name, armed: false };
    saveState(); renderAll(); renderImport();
    toast("Imported " + name + ": " + n + " updated, " + (list.length - kept) + " added, " + (old.length - kept) + " removed.");
  }
  function undoImport() {
    if (imUndo.example) { undoExample(); return; }
    if (JSON.stringify(state.holdings) !== imUndo.after && !imUndo.armed) { imUndo.armed = true; renderImport(); return; }
    state.holdings = JSON.parse(imUndo.before.holdings); state.pick = imUndo.before.pick; imUndo = null;
    saveState(); renderAll(); renderImport(); toast("Import undone.");
  }
  function renderImport() {
    var el = $("import-box");
    if (exAsk || (imUndo && imUndo.example && !im && !rs)) { renderExample(el); return; }
    if (rs || rsUndo) { renderRestore(el); return; }
    if (!im) {
      el.innerHTML = !imUndo ? "" : '<div class="im-done"><p class="small-note">' + esc(imUndo.armed ? "You've edited your holdings since this import. Undo drops those edits too." : "Imported " + imUndo.name + ".") + '</p><button class="btn ghost small" id="im-undo" type="button">' + (imUndo.armed ? "Undo anyway" : "Undo import") + "</button></div>";
      return;
    }
    // Ticks and picks are by position, so they are dropped if the holdings were edited since the last draw.
    var H = state.holdings, sig = JSON.stringify(H); if (im.sig !== sig) { im.sig = sig; im.picks = {}; im.rm = {}; }
    var p = im.plan = planImport(H, im.text, { map: im.map, picks: im.picks }), usdc = function (v) { return +v > 0 ? usd2(+v) : "unknown"; };
    var rowsOfT = function (t) { return H.map(function (h, i) { return i; }).filter(function (i) { return (H[i].t || "").toUpperCase() === t; }); };
    var who = function (i) { var ix = rowsOfT((H[i].t || "").toUpperCase()); return esc(H[i].t || "(blank)") + (ix.length > 1 || H[i].acct === "ira" ? '<span class="sub">' + esc(rowPlace(H, i, ix)) + "</span>" : ""); };
    var val = function (k, v) { return k === "sh" ? shTxt(+v || 0) : k === "cost" ? usdc(v) : v === "" ? "none" : String(v); };
    var arrow = function (k, c, now) { return c[k] ? "<strong>" + esc(val(k, c[k][0])) + " \u2192 " + esc(val(k, c[k][1])) + "</strong>" : esc(val(k, now)); };
    var LABEL = { acq: "acquired", ovr: "typed price", role: "role", tgtLo: "target from", tgtHi: "target to" };
    var tick = function (line) { return '<input type="checkbox" class="im-on"' + (im.off[line] ? "" : " checked") + ' aria-label="Import line ' + line + '">'; };
    var body = function (title, rows) { return rows.length ? '<tr class="im-head"><th colspan="4" scope="colgroup">' + title + "</th></tr>" + rows.join("") : ""; };
    var upd = p.update.map(function (u) {
      var h = H[u.idx], more = Object.keys(LABEL).filter(function (k) { return u.changes[k]; }).map(function (k) { return LABEL[k] + " " + val(k, u.changes[k][0]) + " \u2192 " + val(k, u.changes[k][1]); });
      return '<tr data-line="' + u.line + '"><td>' + tick(u.line) + "</td><td>" + who(u.idx) + (more.length ? '<span class="sub">' + esc(more.join("; ")) + "</span>" : "") + '</td><td class="num">' + arrow("sh", u.changes, h.sh) + '</td><td class="num">' + arrow("cost", u.changes, h.cost) + "</td></tr>";
    });
    var add = p.add.map(function (a) {
      return '<tr data-line="' + a.line + '"><td>' + tick(a.line) + "</td><td>" + esc(a.t) + '<span class="sub">' + (a.h.acct === "ira" ? "IRA" : "taxable account") + esc(DATA && !DATA.tickers[a.t] ? "; not in your price data yet" : "") + '</span></td><td class="num">' + esc(shTxt(+a.h.sh)) + '</td><td class="num">' + esc(usdc(a.h.cost)) + "</td></tr>";
    });
    // Holdings of an unclear ticker that nothing was matched to can be removed too, or they would be counted twice.
    var hit = {}; p.update.concat(p.same).forEach(function (u) { hit[u.idx] = 1; });
    var loose = []; p.unclear.forEach(function (u) { if (u.files.some(function (x) { return im.picks[x.line]; })) u.idx.forEach(function (i) { if (!hit[i]) loose.push(i); }); });
    var gone = p.missing.concat(loose);
    Object.keys(im.rm).forEach(function (i) { if (gone.indexOf(+i) < 0) delete im.rm[i]; });
    var miss = gone.map(function (i) { return '<tr data-idx="' + i + '"><td></td><td>' + who(i) + '<label class="check"><input type="checkbox" class="im-rm"' + (im.rm[i] ? " checked" : "") + '> Remove</label></td><td class="num">' + esc(val("sh", H[i].sh)) + '</td><td class="num">' + esc(val("cost", H[i].cost)) + "</td></tr>"; });
    var unclear = p.unclear.map(function (u) {
      return '<div class="im-unclear"><p><strong>' + esc(u.t) + "</strong>: the file has " + u.files.length + (u.files.length === 1 ? " row" : " rows") + " and you have " + u.idx.length + ", and nothing in the file says which goes with which. Nothing changes unless you pick.</p>" + u.files.map(function (x) {
        var mine = im.picks[x.line] || "", taken = u.files.filter(function (y) { return y.line !== x.line; }).map(function (y) { return im.picks[y.line]; });
        return '<div class="field"><label for="im-pick-' + x.line + '">Line ' + x.line + ": " + esc((x.sh === "" ? "no share count" : shTxt(+x.sh) + " shares") + (x.cost ? " at " + usd2(+x.cost) : "")) + '</label><select class="im-pick" id="im-pick-' + x.line + '" data-line="' + x.line + '"><option value="">Leave it out</option>' +
          u.idx.filter(function (i) { return taken.indexOf(String(i)) < 0; }).map(function (i) { return '<option value="' + i + '"' + (mine === String(i) ? " selected" : "") + ">Update: " + esc(tcRowName(i, u.idx, false)) + "</option>"; }).join("") + '<option value="new"' + (mine === "new" ? " selected" : "") + ">Add as a new holding</option></select></div>";
      }).join("") + "</div>";
    }).join("");
    var cols = IM_COLS.filter(function (c) { return ["ovr", "role", "lo", "hi"].indexOf(c[0]) < 0 || im.map[c[0]] != null; }).map(function (c) {
      return '<div class="field"><label for="im-c-' + c[0] + '">' + c[1] + '</label><select id="im-c-' + c[0] + '" data-f="' + c[0] + '"><option value="">not in the file</option>' + p.head.map(function (h, k) { return h ? '<option value="' + k + '"' + (im.map[c[0]] === k ? " selected" : "") + ">" + esc(h) + "</option>" : ""; }).join("") + "</select></div>";
    }).join("");
    var openMap = $("im-map") ? $("im-map").open : !p.own, openSk = $("im-skipped") ? $("im-skipped").open : true;
    var n = p.update.concat(p.add).filter(function (x) { return !im.off[x.line]; }).length + Object.keys(im.rm).length;
    el.innerHTML = '<h3>Import preview: ' + esc(im.name) + '</h3><p id="im-sum" class="small-note">' + p.update.length + " changed, " + p.add.length + " new, " + p.same.length + " the same, " + p.missing.length + " not in the file" + (p.unclear.length ? ", " + p.unclear.length + " unclear" : "") + (p.skipped.length ? ", " + p.skipped.length + " skipped" : "") + ". Nothing is saved until you press Apply.</p>" +
      '<details id="im-map"' + (openMap ? " open" : "") + '><summary>Which column is which</summary><div class="im-cols">' + cols + "</div></details>" + unclear +
      (upd.length + add.length + miss.length ? '<div class="table-scroll"><table id="im-table"><thead><tr><th><span class="visually-hidden">Import</span></th><th>Holding</th><th class="num">Shares</th><th class="num">Average cost</th></tr></thead><tbody>' + body("Changed", upd) + body("New", add) + body("Not in the file: kept unless you tick Remove", miss) + "</tbody></table></div>" : "") +
      (p.notes.length ? '<ul class="flags" id="im-notes">' + p.notes.map(function (x) { return '<li class="info">' + esc(x) + "</li>"; }).join("") + "</ul>" : "") +
      (p.skipped.length ? '<details id="im-skipped"' + (openSk ? " open" : "") + "><summary>Skipped rows (" + p.skipped.length + ')</summary><ul class="small-note">' + p.skipped.map(function (x) { return "<li>Line " + x.line + ": " + esc(x.text) + " \u2013 " + esc(x.why) + "</li>"; }).join("") + "</ul></details>" : "") +
      '<div class="row-actions"><button class="btn small" id="im-apply" type="button"' + (n ? "" : " disabled") + ">" + (n ? "Apply " + n + (n === 1 ? " change" : " changes") : "Nothing to apply") + '</button><button class="btn ghost small" id="im-cancel" type="button">Cancel</button></div>';
  }
  function bindImport() {
    var el = $("import-box");
    el.addEventListener("change", function (e) {
      if (!im) return;
      var x = e.target, tr = x.closest("tr"), f = x.getAttribute("data-f"), id = x.id, box = x.type === "checkbox" ? (tr.hasAttribute("data-line") ? 'tr[data-line="' + tr.getAttribute("data-line") + '"] input' : 'tr[data-idx="' + tr.getAttribute("data-idx") + '"] input') : null;
      if (x.classList.contains("im-on")) { if (x.checked) delete im.off[tr.getAttribute("data-line")]; else im.off[tr.getAttribute("data-line")] = true; }
      else if (x.classList.contains("im-rm")) { if (x.checked) im.rm[tr.getAttribute("data-idx")] = true; else delete im.rm[tr.getAttribute("data-idx")]; }
      else if (x.classList.contains("im-pick")) im.picks[x.getAttribute("data-line")] = x.value;
      else if (f) { im.map = Object.assign({}, im.map); if (x.value === "") delete im.map[f]; else im.map[f] = +x.value; im.picks = {}; im.off = {}; im.rm = {}; }
      renderImport();
      var again = box ? el.querySelector(box) : id ? $(id) : null; if (again) again.focus();   // the preview is redrawn, so keep the keyboard's place
    });
    el.addEventListener("click", function (e) {
      var id = e.target.id;
      if (id === "im-apply") applyImport(); else if (id === "im-cancel") { im = null; renderImport(); } else if (id === "im-undo") undoImport();
      else if (id === "rs-apply") applyRestore(); else if (id === "rs-cancel") { rs = null; renderImport(); } else if (id === "rs-undo") undoRestore(); else if (id === "rs-save" || id === "ex-save") saveBackup();
      else if (id === "ex-apply") applyExample(); else if (id === "ex-cancel") { exAsk = false; renderImport(); $("load-example").focus(); } else if (id === "ex-undo") undoExample();
    });
  }
  /* Backup: everything you typed, in one file. Prices, filings and fund holdings are not in it.
     readBackup() decides everything and changes nothing. A file is read more strictly than this browser's own saved
     data, because it could have been edited: only known fields are kept, each checked, and the rest is counted. */
  var BK_VERSION = 1;
  function localDay(d) { return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
  function count(n, one, many) { return n + " " + (n === 1 ? one : many || one + "s"); }
  function makeBackup() { return JSON.parse(JSON.stringify({ app: "position-helper", kind: "backup", version: BK_VERSION, saved: new Date().toISOString(), state: state, journal: loadJournal() })); }
  function saveBackup() {
    var name = "position-helper-backup-" + localDay(new Date()) + ".json";
    try { download(JSON.stringify(makeBackup(), null, 1), "application/json", name); toast("Saved " + name + ". Keep it private."); } catch (e) { toast("The browser blocked the download."); }
  }
  function isBackup(b) { return !!b && b.app === "position-helper" && b.kind === "backup"; }
  function readBackup(text) {
    var b, bad = function (m) { return { error: m }; }, dropped = 0;
    try { b = JSON.parse(String(text)); } catch (e) { return bad("This file could not be read as a backup, so nothing changed. It may be damaged. For a CSV, use Import CSV."); }
    if (validBundle(b) || validFilings(b) || validEtf(b)) return bad("This is a market data file. Use Load market data, under Prices and data.");
    if (!isBackup(b)) return bad("This is not a position-helper backup, so nothing changed.");
    if (b.version > BK_VERSION) return bad("This backup is from a newer version of the app. Reload the page to update it, then try again.");
    var S = b.state;
    if (b.version !== BK_VERSION || !S || typeof S !== "object" || !Array.isArray(S.holdings) || !Array.isArray(b.journal)) return bad("This backup is damaged, so nothing changed.");
    var isObj = function (x) { return !!x && typeof x === "object" && !Array.isArray(x); };
    var keep = function (ok, v, other) { if (ok) return v; dropped++; return other; };
    var isNum = function (v) { return (typeof v === "number" || (typeof v === "string" && v.trim() !== "")) && isFinite(+v) && +v >= 0; };
    var num = function (v) { return v == null || v === "" ? "" : keep(isNum(v), v, ""); };
    var str = function (v) { return v == null ? "" : keep(typeof v === "string", v, ""); };
    var objs = function (list) { return list.filter(function (x) { return keep(isObj(x), true, false); }); };
    var READ = { t: str, sh: num, cost: num, ovr: num, tgtLo: num, tgtHi: num,
      acq: function (v) { return v ? keep(typeof v === "string" && imDate(v) === v, v, "") : ""; },
      acct: function (v) { return v ? keep(v === "taxable" || v === "ira", v, "taxable") : "taxable"; },
      role: function (v) { return v ? keep(!!roleOf(v), roleOf(v), "") : ""; },
      rules: function (v) {
        return !Array.isArray(v) ? keep(v == null, [], []) : objs(v).filter(function (x) { return keep(!!metricDef(x.m), true, false); }).map(function (x) {
          return { m: x.m, op: x.op === "above" ? "above" : "below", lvl: x.lvl === "" || x.lvl == null ? "" : keep((typeof x.lvl === "number" || typeof x.lvl === "string") && isFinite(+x.lvl), x.lvl, ""), n: keep([1, 2, 3, 4].indexOf(+x.n) >= 0, x.n, 1) };
        });
      } };
    var holdings = objs(S.holdings).map(function (h) {
      var o = {}; ["t", "sh", "cost", "acq", "acct", "ovr", "role", "tgtLo", "tgtHi", "rules"].forEach(function (k) { if (Object.prototype.hasOwnProperty.call(h, k)) o[k] = READ[k](h[k]); });
      return o;
    });
    var limits = {}, L = isObj(S.limits) ? S.limits : {};
    Object.keys(DEFAULT_LIMITS).forEach(function (k) { limits[k] = L[k] == null ? DEFAULT_LIMITS[k] : keep(isNum(L[k]) && +L[k] > 0, +L[k], DEFAULT_LIMITS[k]); });
    var st = readStrategy(S.strategy), targets = {}, splits = {}, names = function (o) { return Object.keys(o).filter(function (k) { return k !== "__proto__"; }); };
    names(st.sectorTargets).forEach(function (k) { var a = st.sectorTargets[k]; if (keep(Array.isArray(a), true, false)) targets[k] = [num(a[0]), num(a[1])]; });
    names(st.etfSplits).forEach(function (t) {
      var x = st.etfSplits[t], o = splits[t] = {};
      names(x).forEach(function (k) { var v = num(x[k]); if (v !== "" || x[k] === "") o[k] = v; });
    });
    st.sectorTargets = targets; st.etfSplits = splits;
    var m = readMargin(S.margin), M = isObj(S.margin) ? S.margin : {}; m.loan = num(m.loan); m.rate = num(m.rate);
    if (M.maint != null && !okMaint(M.maint)) dropped++;
    var cash = +num(S.cash);
    return { error: null, saved: typeof b.saved === "string" && isFinite(Date.parse(b.saved)) ? localDay(new Date(b.saved)) : null,
      state: { holdings: holdings, cash: cash, limits: limits, pick: S.pick == null || S.pick === "" ? "" : /^\d+$/.test(S.pick) && +S.pick < holdings.length ? String(S.pick) : "0",
        hidden: Array.isArray(S.hidden) ? S.hidden.filter(function (t) { return keep(typeof t === "string", true, false); }) : [], strategy: st, margin: m, setup: setupOf(S.setup), name: nameOf(str(S.name)), email: keep(!S.email || !!emailOf(S.email), emailOf(S.email), undefined), prices: pricesOf(S.prices, function () { dropped++; }) },
      journal: objs(b.journal).map(function (x) { return { d: str(x.d), t: str(x.t), a: str(x.a), p: x.p == null ? null : keep(isNum(x.p), +x.p, null), w: str(x.w), c: keep(isNum(x.c) && +x.c <= 100, +x.c, 0) }; }),
      dropped: dropped };
  }
  /* What was typed, as text. The holding picked on Decide is left out: looking at another one is not an edit. */
  function typedNow() { return JSON.stringify([Object.assign({}, state, { pick: "" }), loadJournal()]); }
  function openBackup(file) {
    var fr = new FileReader();
    fr.onload = function () {
      var d = readBackup(fr.result);
      if (d.error) { toast(d.error); return; }
      im = null; exAsk = false; rs = { name: file.name, d: d }; renderImport(); openSec("sec-holdings"); $("import-box").scrollIntoView({ block: "nearest" });
    };
    fr.readAsText(file);
  }
  function applyRestore() {
    var d = rs.d, before = JSON.stringify({ state: state, journal: loadJournal() }), name = rs.name;
    Object.assign(state, d.state); rs = imUndo = null; saveState(); saveJournal(d.journal);
    rsUndo = { before: before, after: typedNow(), name: name, armed: false }; showState();
    toast("Restored " + count(d.state.holdings.length, "holding") + " and " + count(d.journal.length, "journal entry", "journal entries") + ".");
  }
  function undoRestore() {
    if (typedNow() !== rsUndo.after && !rsUndo.armed) { rsUndo.armed = true; renderImport(); return; }
    var b = JSON.parse(rsUndo.before); rsUndo = null; state.setup = state.prices = state.name = state.email = undefined; Object.assign(state, b.state); saveState(); saveJournal(b.journal);
    showState(); toast("Restore undone.");
  }
  /* The saved data was replaced: refill every box, and forget whatever pointed at the old holdings. */
  function showState() {
    showProfile(false); tc.rows = [tcBlank()]; tc.bad = []; tc.sig = null; wi.key = pl.key = ""; pw.ov = {}; pw.tgt = ""; path = []; current = "start";
    applySectors(); startMonths(); renderSetup(); fillInputs(); renderStrategy(); renderSplits(); renderWatchPicker(true); renderAll(); renderJournal(); renderImport();
  }
  function renderRestore(el) {
    if (!rs) {
      el.innerHTML = '<div class="im-done"><p class="small-note">' + esc(rsUndo.armed ? "You've edited something since this restore. Undo drops those edits too." : "Restored " + rsUndo.name + ".") + '</p><button class="btn ghost small" id="rs-undo" type="button">' + (rsUndo.armed ? "Undo anyway" : "Undo restore") + "</button></div>";
      return;
    }
    var log = loadJournal(), d = rs.d, facts = function (s, j) {
      var rules = 0; s.holdings.forEach(function (h) { rules += Array.isArray(h.rules) ? h.rules.length : 0; });
      return { holdings: s.holdings.length, rules: rules, targets: Object.keys(s.strategy.sectorTargets).length, splits: Object.keys(s.strategy.etfSplits).length, journal: j.length, cash: usd2(+s.cash || 0), loan: +s.margin.loan > 0 ? usd2(+s.margin.loan) : "none", limits: s.limits.maxStock + "% / " + s.limits.maxSector + "%" };
    };
    var a = facts(state, log), b = facts(d.state, d.journal), n = state.holdings.length;
    var had = [n ? count(n, "holding") : "", log.length ? count(log.length, "journal entry", "journal entries") : ""].filter(Boolean).join(" and ");
    el.innerHTML = "<h3>Restore preview: " + esc(rs.name) + '</h3><p class="small-note">' + (d.saved ? "Saved " + d.saved : "No date in the file") + ". Nothing changes until you press Restore.</p>" +
      '<div class="table-scroll"><table id="rs-table"><thead><tr><th><span class="visually-hidden">What</span></th><th class="num">This browser</th><th class="num">The file</th></tr></thead><tbody>' +
      [["holdings", "Holdings"], ["rules", "Kill rules"], ["targets", "Sector targets"], ["splits", "Funds with a split"], ["journal", "Journal entries"], ["cash", "Cash"], ["loan", "Margin loan"], ["limits", "Limits: stock / sector"]].map(function (x) {
        var k = x[0]; return '<tr data-k="' + k + '"><td>' + x[1] + '</td><td class="num">' + esc(a[k]) + '</td><td class="num">' + (a[k] === b[k] ? esc(b[k]) : "<strong>" + esc(b[k]) + "</strong>") + "</td></tr>";
      }).join("") + "</tbody></table></div>" +
      '<ul class="flags">' + (had ? '<li class="warn">The file replaces this browser\'s ' + had + ", and its settings. Nothing is merged. If you might want them, save a backup first.</li>" : "") +
      (d.dropped ? '<li class="warn">' + count(d.dropped, "value") + " in the file could not be read and will be left out.</li>" : "") + "</ul>" +
      '<div class="row-actions"><button class="btn small" id="rs-apply" type="button">Restore</button>' + (had ? '<button class="btn ghost small" id="rs-save" type="button">Save backup first</button>' : "") + '<button class="btn ghost small" id="rs-cancel" type="button">Cancel</button></div>';
  }
  /* The example replaces holdings and cash, and nothing else. If there are any, it asks first, in the same box as the import
     and restore previews, and Undo puts them back. */
  function exampleRows() {
    var have = DATA ? DATA.tickers : {}, y = new Date(); y.setFullYear(y.getFullYear() - 1); y.setDate(y.getDate() - 30);
    return [["AAPL", 40, 150], ["MSFT", 25, 300], ["NVDA", 30, 90], ["JPM", 40, 140], ["XOM", 60, 95], ["AGG", 80, 98]].filter(function (r) { return Object.prototype.hasOwnProperty.call(have, r[0]); })
      .map(function (r) { return { t: r[0], sh: r[1], cost: r[2], acq: y.toISOString().slice(0, 10), acct: "taxable", ovr: "" }; });
  }
  function exNow() { return JSON.stringify([state.holdings, state.cash]); }
  /* What the example would replace, in words, or "" when there is nothing. An empty row from Add holding is not a holding. */
  function exLoses(holdings, cash) {
    var n = holdings.filter(function (h) { return h.t || +h.sh || +h.cost || +h.ovr; }).length;
    return [n ? count(n, "holding") : "", +cash > 0 ? usd2(+cash) + " in cash" : ""].filter(Boolean).join(" and ");
  }
  function loadExample() {
    if (!started) { exWait = true; toast("Still loading prices. The example comes right after."); return; }
    if (!exampleRows().length) { toast("Load market data first."); return; }
    if (imUndo && imUndo.example && exNow() === imUndo.after) { toast("The example is already loaded."); return; }
    if (!exLoses(state.holdings, state.cash)) { applyExample(); return; }
    exAsk = true; im = rs = null; renderImport(); openSec("sec-holdings"); $("import-box").scrollIntoView({ block: "nearest" }); $("ex-cancel").focus();
  }
  function applyExample() {
    // Loaded over an edited example, Undo still goes back to the real holdings.
    var lost = exLoses(state.holdings, state.cash), old = imUndo && imUndo.example ? imUndo.before : { holdings: JSON.stringify(state.holdings), cash: state.cash, pick: state.pick };
    exAsk = false; state.holdings = exampleRows(); state.cash = 5000; state.pick = "0";
    if (lost) { rsUndo = null; imUndo = { example: true, before: old, after: exNow(), armed: false }; }
    showExample("Example loaded. These are made-up positions."); if (lost) $("ex-undo").focus();
  }
  function undoExample() {
    if (exNow() !== imUndo.after && !imUndo.armed) { imUndo.armed = true; renderImport(); $("ex-undo").focus(); return; }
    var b = imUndo.before; imUndo = null; state.holdings = JSON.parse(b.holdings); state.cash = b.cash; state.pick = b.pick;
    showExample("Example removed. Your own numbers are back."); $("load-example").focus();
  }
  function showExample(msg) { path = []; current = "start"; $("cash").value = state.cash; saveState(); renderAll(); renderImport(); toast(msg); }
  function renderExample(el) {
    if (!exAsk) {
      el.innerHTML = '<div class="im-done"><p class="small-note">' + esc(imUndo.armed ? "You've edited your holdings or cash since the example was loaded. Undo drops those edits too."
        : "This is the example. Your own " + exLoses(JSON.parse(imUndo.before.holdings), imUndo.before.cash) + " can be put back until you reload or close this page.") + '</p><button class="btn ghost small" id="ex-undo" type="button">' + (imUndo.armed ? "Undo anyway" : "Undo example") + "</button></div>";
      return;
    }
    // Leaving a box you just changed redraws the page. The buttons stay as they are, so a click on one is not lost.
    var lost = exLoses(state.holdings, state.cash) || "empty portfolio";
    if ($("ex-lost")) { $("ex-lost").textContent = lost; return; }
    el.innerHTML = '<h3>Replace your holdings with the example?</h3><p class="small-note">Your <span id="ex-lost">' + esc(lost) + "</span> would be replaced by made-up positions. Kill rules, roles and targets set on a holding go with it. Your limits, sector targets and journal stay.</p>" +
      '<ul class="flags"><li class="warn">Undo works until you reload or close this page. A backup file lasts longer.</li></ul>' +
      '<div class="row-actions"><button class="btn small" id="ex-apply" type="button">Replace with the example</button><button class="btn ghost small" id="ex-save" type="button">Save backup first</button><button class="btn ghost small" id="ex-cancel" type="button">Cancel</button></div>';
  }

  /* ============ wiring ============ */
  function renderAll(skipHoldings) {
    renderBalance(); renderLenses(); renderPStats(); renderPWhatIf(); renderStPick(); renderSpPick(); tcRefresh();
    if (!skipHoldings) renderHoldings(); else { /* values update on next full render; refresh just numbers */ renderHoldingsValues(); }
    if (im || rs || exAsk) renderImport();
    if (pr.open) renderPrices();
    if (!$("p-decide").hidden) renderDecide();
    if (!$("p-screen").hidden) renderScreen();
  }
  /* Beside a typed price, the bundle's latest close and its date, so a stale typed price is easy to spot. */
  function ovrNote(r) {
    return r.ovrUsed && r.close != null ? "<span class=\"ovr-note\" title=\"Your typed price is used. Clear it to use the latest close.\">Close $" + r.close.toFixed(2) + " <span>on " + esc(DATA.asOf || "") + "</span></span>" : "";
  }
  function renderHoldingsValues() {
    var d = derive(), rows = $("holdings").querySelectorAll("tbody tr");
    Array.prototype.forEach.call(rows, function (tr, i) {
      var r = d.rows[i]; if (!r) return;
      var tds = tr.querySelectorAll("td"), shIn = tr.querySelector('[data-f="sh"]'), mvIn = tr.querySelector('[data-f="mv"]');
      if (shIn && document.activeElement !== shIn) shIn.value = state.holdings[i].sh;
      if (mvIn && document.activeElement !== mvIn) mvIn.value = r.value ? r.value.toFixed(2) : "";
      var note = tds[6].querySelector(".ovr-note"); if (note) note.remove();
      tds[6].insertAdjacentHTML("beforeend", ovrNote(r));
      tds[7].textContent = compact(r.adv); tds[8].textContent = pctSmall(r.advPct); tds[9].textContent = pct(r.w);
    });
  }
  /* First run: the user's own rules, asked once. Nothing is saved until a button is pressed. */
  var SETUP = [["maxStock", "Max per stock (%)", "The most one company's bad news can cost you.", 100], ["maxSector", "Max per sector (%)", "Stocks in one sector often fall together.", 100],
    ["maxCorr", "Two stocks count as one bet above (0 to 1)", "1 means they move in lockstep, 0 means unrelated.", 1], ["volBudget", "Largest yearly swing (%)", "The swing you could sit through without selling.", 100],
    ["ddBudget", "Review a stock after it falls (%)", "The fall that makes you re-check your reasons.", 100], ["maint", "Maintenance rate (%)", "Only matters with a margin loan. Use your broker's rate.", 100]];
  function renderSetup() {
    $("setup").innerHTML = state.setup !== "open" ? "" : '<div class="panel"><h2>Set your rules</h2><p class="small-note" style="margin:6px 0 14px">The app checks your holdings against limits you choose. These numbers are a starting point, not advice: change any you wouldn\'t defend.</p>' +
      '<div class="su-grid">' + SETUP.map(function (x) {
        var k = x[0]; return '<div class="field"><label for="su-' + k + '">' + esc(x[1]) + '</label><input id="su-' + k + '" type="number" step="any" min="0" max="' + x[3] + '" value="' + esc(k === "maint" ? state.margin.maint : state.limits[k]) + '" aria-describedby="su-h-' + k + '"><p class="small-note" id="su-h-' + k + '">' + esc(x[2]) + "</p></div>";
      }).join("") + '<div class="field"><label for="su-horizon">Horizon</label><select id="su-horizon" aria-describedby="su-h-horizon"><option value="">Not chosen</option><option value="day">Day trading</option><option value="short">Short term</option><option value="long">Long term</option></select><p class="small-note" id="su-h-horizon">Short term opens the tests at 6 months, long term at 36, day trading at 1.</p></div></div>' +
      '<p id="su-err" role="alert"></p><div class="row-actions"><button class="btn small" id="su-ok" type="button">Use these numbers</button><button class="btn ghost small" id="su-skip" type="button">Skip for now</button><label class="btn ghost small filebtn" for="restore-file">Have a backup? Restore it instead</label></div></div>';
    if (state.setup === "open") $("su-horizon").value = state.strategy.horizon || "";
    $("limits-start").innerHTML = state.setup !== "skipped" ? "" : '<p class="small-note">These are the app\'s starting numbers. Change any of them, or confirm them as they are.</p><button class="btn ghost small" id="limits-ok" type="button">These are my limits</button>';
  }
  function endSetup(how) { state.setup = how; saveState(); renderSetup(); fillInputs(); renderStrategy(); renderAll(); }
  /* The card is gone, so the keyboard needs a place: the next step if there is nothing yet, else the result. */
  function afterSetup() { if (filled().length) $("sum-h").focus(); else { openSec("sec-holdings"); $("add-row").focus(); } }
  function useSetup() {
    var v = {}, bad = null;
    SETUP.forEach(function (x) {
      var k = x[0], el = $("su-" + k), n = parseFloat(el.value), ok = k === "maint" ? okMaint(el.value.trim()) : n > 0 && n <= x[3];
      v[k] = n; el.setAttribute("aria-invalid", ok ? "false" : "true"); if (!ok && !bad) bad = x;
    });
    if (bad) { $("su-err").textContent = '"' + bad[1].replace(/ \(.*/, "") + '"' + (bad[0] === "maint" ? " needs a number from 0 to under 100." : " needs a number above 0, up to " + bad[3] + "."); $("su-" + bad[0]).focus(); return; }
    LIMIT_BOXES.forEach(function (k) { state.limits[k] = v[k]; });
    state.margin.maint = v.maint; state.strategy.horizon = horizonOf($("su-horizon").value); startMonths();
    endSetup(undefined); afterSetup(); toast("Saved. Change them any time under Limits and strategy.");
  }
  function bindSetup() {
    $("setup").addEventListener("click", function (e) { if (e.target.id === "su-ok") useSetup(); else if (e.target.id === "su-skip") { endSetup("skipped"); afterSetup(); } });
    $("limits-start").addEventListener("click", function (e) { if (e.target.id === "limits-ok") { endSetup(undefined); $("l-maxStock").focus(); } });
  }
  function addRow() { state.holdings.push({ t: "", sh: "", cost: "", acq: "", acct: "taxable", ovr: "", role: "", tgtLo: "", tgtHi: "" }); saveState(); renderAll(); }
  var LIMIT_BOXES = ["maxStock", "maxSector", "maxCorr", "volBudget", "ddBudget"];
  /* Boxes that renderAll() doesn't redraw. Used at startup and after a restore. */
  function fillInputs() {
    LIMIT_BOXES.forEach(function (k) { $("l-" + k).value = state.limits[k]; });
    $("addpct").value = state.limits.addPct; $("cash").value = state.cash || 0;
    $("m-loan").value = state.margin.loan; $("m-maint").value = state.margin.maint; $("m-rate").value = state.margin.rate;
  }
  function bindLimits() {
    fillInputs();
    LIMIT_BOXES.forEach(function (k) {
      var el = $("l-" + k);
      el.addEventListener("change", function () { var v = parseFloat(el.value); if (isFinite(v) && v > 0) { state.limits[k] = v; if (state.setup) { state.setup = undefined; renderSetup(); } saveState(); renderAll(true); } else el.value = state.limits[k]; });
    });
    $("addpct").addEventListener("change", function () { var v = parseFloat($("addpct").value); if (isFinite(v) && v > 0) { state.limits.addPct = v; saveState(); renderScreen(); } });
    $("sectorf").addEventListener("change", renderScreen);
    $("watch-all").addEventListener("click", function () { state.hidden = []; saveState(); renderWatchPicker(true); renderScreen(); });
    $("watch-none").addEventListener("click", function () { state.hidden = DATA ? Object.keys(DATA.tickers) : []; saveState(); renderWatchPicker(true); renderScreen(); });
    $("textf").addEventListener("input", renderScreen);
    /* Margin inputs: a loan or rate that is blank or 0 or more; a maintenance from 0 up to (not including) 100. */
    [["m-loan", "loan"], ["m-rate", "rate"]].forEach(function (x) {
      $(x[0]).addEventListener("change", function () { var v = $(x[0]).value.trim(); if (v === "" || parseFloat(v) >= 0) { state.margin[x[1]] = v; saveState(); renderAll(true); } else $(x[0]).value = state.margin[x[1]]; });
    });
    $("m-maint").addEventListener("change", function () { var v = $("m-maint").value.trim(); if (okMaint(v)) { state.margin.maint = +v; saveState(); renderAll(true); } else $("m-maint").value = state.margin.maint; });
    $("cash").addEventListener("change", function () { state.cash = Math.max(0, parseFloat($("cash").value) || 0); saveState(); renderAll(true); });
    $("pick").addEventListener("change", function () { state.pick = $("pick").value; saveState(); path = []; current = "start"; renderDecide(); });
    $("add-row").addEventListener("click", addRow);
    $("load-example").addEventListener("click", loadExample);
    $("data-file").addEventListener("change", function (e) { Array.prototype.forEach.call(e.target.files, importBundle); e.target.value = ""; });
    $("data-reset").addEventListener("click", function () { stopPrices(); Promise.all([clearBundle(), clearPart(), clearFilings(), clearEtf()]).then(function () { return Promise.all([getJSON("data/demo.json").then(setData), loadFilings(), loadEtf()]); }).then(function () { renderBadge(); renderTickerList(); renderAll(); toast("Back to demo data."); }); });
    $("export-csv").addEventListener("click", exportCSV);
    $("save-backup").addEventListener("click", saveBackup);
    $("restore-file").addEventListener("change", function (e) { if (e.target.files[0]) openBackup(e.target.files[0]); e.target.value = ""; });
    $("import-file").addEventListener("change", function (e) { if (e.target.files[0]) importCSV(e.target.files[0]); e.target.value = ""; });
    bindImport();
    $("copy-csv").addEventListener("click", function () {
      var list = loadJournal(); if (!list.length) { toast("Nothing to copy yet."); return; }
      copyText("date,ticker,action,price,because,confidence\n" + list.map(function (r) { return [r.d, r.t, q(r.a), r.p, q(r.w), r.c].join(","); }).join("\n"), "Copied as CSV.");
      var t = $("toast"); t.textContent = "Copied as CSV.";
    });
    var armed = false;
    $("clear-log").addEventListener("click", function () {
      var b = $("clear-log");
      if (!armed) { armed = true; b.textContent = "Click again to confirm"; setTimeout(function () { armed = false; b.textContent = "Clear journal"; }, 3000); return; }
      saveJournal([]); armed = false; b.textContent = "Clear journal"; renderJournal();
    });
    TABS.forEach(function (t) { $("t-" + t).addEventListener("click", function () { showTab(t); }); });
    window.addEventListener("hashchange", function () { showTab(location.hash.slice(1)); });
  }

  window.PositionHelper = { glossary: GLOSSARY, applyChanges: applyChanges, evaluate: evaluate, holdPeriod: holdPeriod, checkLens: checkLens, planImport: planImport, mergeImport: mergeImport, makeBackup: makeBackup, readBackup: readBackup };
  loadState(); startMonths(); bindPrices();
  bindWho(); bindReport(); renderWho(); bindSetup(); renderSetup(); bindLimits();
  bindStrategy(); bindSplits();
  Promise.all([loadData(), loadFilings(), loadEtf()]).then(function () {
    bindTips(); bindChanges(); bindGuide();
    renderBadge(); renderTickerList(); renderHoldings(); renderStrategy(); renderBalance(); renderLenses(); renderPStats(); renderPWhatIf();
    if (!filled().length) openSec("sec-holdings");
    bindSummary(); bindBuy(); bindMoves(); bindChart(); bindHowTo(); showTab(location.hash.slice(1));
    started = true; if (exWait) loadExample();
  });
})();
