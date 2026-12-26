# Planner: Position Decision Helper

The plan's goals, steps and tasks, kept in the repo so any session can pick the work up. Merged PRs are the record
of what is built. The owner keeps the design doc (a Claude Doc, "Position helper: portfolio data entry and candidate
what-if"); this file is the working copy of its build plan.

As of 2026-12-26: #59 to #74 are on `main`. All 42 browser suites (2,339 checks) and 3 Python
tests pass, and CI runs them on every PR. Now: the owner's own pass in step 9e.

## How the work runs

- The owner decides and reviews; Claude builds (since 2026-12-19). Claude asks before a push or a PR, and the
  owner merges with a merge commit, never a squash.
- Each change is one PR with two commits: the tests first (red before the build), then the build.
- A PR says plainly what was tested and what was not.
- Tiers follow the session-rules skill (haiku, low, medium, high). No step is dispatched to a builder session yet:
  the repo has no `.claude/dispatch.json` and is not on the owner's dispatch list.

## Goals

| # | Goal | Done when | Status |
|---|---|---|---|
| G1 | **Where is my portfolio now?** Value, weights, sectors, correlation, volatility, against the user's limits | Every limit, including per-stock limits inside ETFs, is checked on share of equity | Done: 3d, and one stock in two accounts counts once |
| G2 | **What is each position for, and is it doing that job?** A role and target per holding, drift from the plan | Roles, targets and drift are shown, and investor lenses compare the portfolio with known styles | Roles and drift done (2a, 2b); lenses built (step 7), rules waiting for the owner |
| G3 | **What happens if I add or remove shares?** Before and after for any buy, sell or new ticker | Test changes covers every measure, and one position's plans (hold, trim, add, exit) sit side by side | Test changes done (4a, 4b); plans built (5) |
| G4 | **Usable by other people**, each with their own data in their own browser | A first-run step asks for limits, maintenance and horizon, and price data works without Python | First-run step, import and backup built; prices without Python built (9a); filings and fund holdings still need it |

## Steps

| Step | What | Goal | Tier | Needs | Status |
|---|---|---|---|---|---|
| 1 | `evaluate()`, one pure function for every measure | all | | | Done: #18, #21 |
| 2a | Roles, target ranges, drift | G2 | | 1 | Done: #28, #29 |
| 2b | Editing roles, targets and the strategy; CSV columns | G2 | | 2a | Done: #30 |
| 3a | Effective number of positions, correlated clusters, target bands | G1 | | 2a | Done: #31 |
| 3b | Margin: loan, leverage, drop to a call, Reg T | G1 | | 2a | Done: #32 |
| 4a | `applyChanges()` and the five ways to fund a buy | G3 | | 1 | Done: #35 |
| 4b | Test changes panel, tax note, plain labels | G3 | | 4a, 2a, 3a, 3b | Done: #36, then #37, #38 |
| 3c | Typed ETF sector split | G1 | | 2a | Done: #40 |
| — | Latest close beside a typed price | G1 | | | Done: #39 |
| **3d** | **N-PORT look-through:** `scripts/fetch_etf_holdings.py`, overlap view, per-stock limit on the combined figure | G1 | high | 3c | Done: #43, #44 |
| 7 | Investor lenses: lens rules, a pass and miss summary, a row in Test changes | G2 | medium | 4b | Done: #48, #49; owner may still edit the rules |
| 5 | Compare plans for one position: hold, trim, add, exit | G3 | low | 4a, 4b | Done: #50 |
| 6 | CSV import that updates holdings without wiping roles, targets and kill rules; broker files; then a backup file | G4 | medium | 2b | Done: #51, #52, #53; a real broker file is untried |
| 8 | First-run step: limits, maintenance, horizon, with neutral starting values | G4 | low | 3b | Done: #54, setup card, "the starting" limits until confirmed, horizon sets the starting months |
| 9a | Get real prices in the browser with your own Massive key | G4 | high | 8 | Done: #55, `docs/prices.js`, same figures as `fetch_data.py` |
| 9b | Quick refresh: only the days that are missing | G4 | medium | 9a | Done: #57, `PRICES.plan()` and the quick part of `PRICES.load()` |
| 9c | Holdings guide: a prompt for people whose AI app is connected to Robinhood, CSV for the rest | G4 | low | 9a | Done: #58, `#guide`, `GUIDE_PROMPT`; untried with a real Robinhood connection |
| 9d | Test whether a small Supabase server could make a Connect button work. No app change | G4 | medium | 9c | Done, dropped by the owner (2026-12-23): it works, but isn't worth it. See 9d below |
| 9e | Real-data shakedown: a rehearsal at 40 tickers with real prices, then the owner's own portfolio on the live site. Fixes only, no new features | G4 | medium | 9b, 9c | In progress, see 9e below |
| 10 | Options exposure (covered calls, protective puts) | G1 | high | 9 | Later, only if wanted |
| 11 | Redesign: the answer first, then the detail, in five PRs | G1, G3, G4 | medium | 9e | All 5 PRs built, see 11 below |

## Tasks

### 3d: N-PORT look-through (built)

- [x] Decide with the owner how to match N-PORT holdings to tickers. Owner chose an ISIN map (2026-12-22):
      `etf_isins.csv`. N-PORT has no tickers; ISIN is the only identifier on every holding (CUSIP is blank for
      Linde and Medtronic, LEI is missing for Chevron, names confuse the two Honeywells).
- [x] Save one public N-PORT filing as a test sample: `tests/nport-sample-spy.xml` (SPY, 2026-09-30, 11 of 504
      holdings, signer's name removed) and `tests/nport-sample.hdr.sgml` (one header from a multi-fund trust).
- [x] Red tests for the script: `tests/fetch_etf_holdings.test.py`.
- [x] Build `scripts/fetch_etf_holdings.py`, which writes `out/etf-holdings.json`. Checked live on 2026-12-22:
      7 watchlist funds found; GLD has no N-PORT (grantor trust).
- [x] Add the Python test as its own step in `.github/workflows/tests.yml`.
- [x] Owner decided (2026-12-22): the typed sector split stays. N-PORT data is for stock overlap only and never moves a
      sector figure.
- [x] Red tests for the app half: `tests/lookthrough.test.cjs`.
- [x] App: load the holdings file, list the stocks inside funds with as-of dates, and check the per-stock limit on the
      combined weight in Balance, Test changes, Decide, the Portfolio what-if and Screen. All of it goes through
      `lookThrough()` in `docs/app.js`.
- [x] One stock in two accounts counts as one stock (2026-12-22): the limit, correlation, clusters, effective N and
      every panel use its total. Owner decided that a Target % means the whole stock. Contract and tests:
      `tests/twoaccounts.test.cjs`.
- [x] Test changes lets you pick the account when a stock is held in several rows (owner decided, 2026-12-22). Nothing is
      chosen for you, and IRA sale money never repays the margin loan. Contract and tests: `tests/pickaccount.test.cjs`.
- [ ] Money moving between accounts is not checked: a taxable buy paid for by an IRA sale is really a withdrawal.
- [x] `etf_isins.csv` has rows for XOM, ENPH and ANT (#72, 2026-12-24). XOM is not on the watchlist, but is in the demo prices. A
      company that reorganises gets a new ISIN: Exxon did in July 2026, and a fund file from before then counts it as other.

### 7: Investor lenses (built, rules waiting for the owner)

- [ ] The owner edits the rules in `docs/lenses.js`. Lines marked "Draft" have numbers Claude picked.
- [x] Owner decided (2026-12-22): funds are left out of the company rules, and the lens shows how much was checked.
- [x] Red tests: `tests/lenses.test.cjs`. Missing filings give unknown, never pass.
- [x] A `LENSES` table, a pass and miss summary on the Portfolio tab, and one row per lens in Test changes.

### 5: Compare plans for one position

- [x] Red tests: `tests/plans.test.cjs`. Hold, trim, add and exit for one holding, each through `applyChanges()` and `evaluate()`.
- [x] Columns side by side on the Decide tab, with no blended score. The rows come from `tcRows()`, which Test changes also uses.

### 6: Import and backup

- [x] Red tests: `tests/import.test.cjs`. An import never wipes what the file doesn't have.
- [x] `planImport()` and a preview: changed, new, not in the file, unclear, skipped. Apply, then Undo.
- [ ] Try it on a real broker file. The recognised header names (`IM_COLS` in `docs/app.js`) are guesses until then.
- [x] Save and Restore backup: one file with holdings, kill rules, targets, splits, limits, cash, margin and journal
      (`readBackup()`, `tests/backup.test.cjs`). Restore replaces; it doesn't merge.

### 8: First run

- [x] Red tests: `tests/firstrun.test.cjs`.
- [x] The setup card (`renderSetup()`), `state.setup` ("open", "skipped", or absent once confirmed), and `mine()`, which every limit message goes through.
- [x] The horizon sets the starting months (`startMonths()`): 6, 36, or 12 when not chosen.

### 9d: Connect button (tested, dropped)

- [x] Tested with made-up data on Supabase's own software in a container, called from Chromium: 22 of 22 checks. The secret stayed on
      the server, signed-out visitors got nothing, and one user couldn't read another's holdings. Supabase's hosted service
      and SnapTrade itself were not tried.
- [x] Owner decided (2026-12-23): no Connect button. For other people it would cost about $125 a month (SnapTrade $100 plus up to
      $2 a user, and Supabase Pro at about $25, not checked), and the owner would hold access to other people's brokerage data.
      The holdings guide (9c) needs no server.
- [x] If it ever comes back: SnapTrade lists Robinhood as read-only, and is free for one user's own accounts. Supabase's gateway lets any
      website call a function whatever the function's own CORS header says, so the function must check Origin itself.

### 9e: Real-data shakedown (in progress)

Plan approved by the owner, 2026-12-23. One PR per bug found: a red test, then the fix.

- [x] Look at every tab on screen with 42 holdings, light and dark, at 1280px and 390px. The latest-close note and the ETF
      splits panel look right. Found: on a phone the Screen tab was far wider than the screen. Fixed (#59), with a check
      for each tab. Also fixed: a second period after "Apple Inc.", and labels squeezed by a long value beside them.
- [x] Rehearse with 44 tickers, real prices and made-up holdings. A full load took about 8 minutes, and a quick refresh
      over 4 trading days 64 seconds, with every figure, price row and correlation the same as a full load. Values and
      weights matched separate sums. A backup restored in a fresh browser kept everything typed, without the price key.
- [x] Found in the rehearsal: `BRK.B` was not matched with the `BRK-B` in fund holdings and filings, so a breach of the
      per-stock limit went unreported (#60).
- [x] Found while trying the app as a new user: the Decide tree asked whether the limits had room and believed the answer, so
      a stock at 24% of a 10% limit could get Add. The app now answers it (`addCheck()` in `docs/app.js`), and says "Do not
      add" when a whole share doesn't fit or a limit that stock counts toward is broken. Tests: `tests/addroom.test.cjs`.
- [x] Found while checking that fix live: Load example replaced saved holdings and cash in one click, with no question and no
      Undo. It now asks first when there is something to lose, and Undo example puts it back (`loadExample()` in
      `docs/app.js`). Pressed while prices are loading, it waits for them. Tests: `tests/example.test.cjs`.
- [ ] Owner, on the live site: save a backup, get real prices, compare with the broker, restore in a private window, and
      refresh a day or more later.

Decided by the owner, 2026-12-23: **GOOG and GOOGL count as one stock.**

- [x] Limits (with and without funds), targets, pairs, clusters, effective N, Decide, Test changes, both what-ifs and the
      Screen list see one Alphabet. Prices, volatility, missing data, cost, tax and trades stay per ticker. Only this pair:
      add others to `SAME_STOCK` in `docs/app.js` if the owner asks.
- [x] Get real prices fills in the sector for `BRK.B` from `BRK-B`, and for GOOG from GOOGL. A sector typed earlier wins.

### 11: Redesign (built)

From a review of the app as a new user. The owner saw a mockup with this plan and approved the start, 2026-12-23. PRs 1 to 4
change no formula, no limit and nothing that is saved.

- [x] PR 1 (#66), summary at the top: broken limits, value, swing, then the bars, drawn to one scale. Everything else sits in
      sections that start closed when there are holdings. An empty portfolio gets its own start. Older suites open every
      section first, with one line each. Tests: `tests/summary.test.cjs`.
- [x] PR 2 (#67), "Thinking of buying?": a stock and an amount, a verdict, and the purchase drawn on the bars. It judges the
      portfolio after the purchase (`tryBuy()` in `docs/app.js`): no when Decide would say no (`countsFor()`, shared by both),
      and no when the purchase breaks another limit or makes one worse. Whole shares only, as in Decide. Test changes stays
      as the full comparison, and Compare plans stays in Decide. Also: on an iPhone 13 screen the figures, the box and the
      first bar now fit before scrolling. Tests: `tests/buybox.test.cjs`.
- [x] PR 3 (#68), charts: "Do they move together?" is a grid of correlations from the same figures as the flags (`renderMoves()` in
      `docs/app.js`), opening with the 12 largest holdings, with the five closest pairs beside it. A stock in the purchase box
      gets its own row. The price chart shows the close for any day by mouse, finger or arrow keys, at a readable text size;
      the outlook charts are readable on a phone too. Also, asked for by the owner: "How to use" in the header, short
      directions that open on any tab. Tests: `tests/charts.test.cjs`.
- [x] PR 4 (#69), holdings that fit: from 1160px wide the Holdings table shows every column with no sideways scrolling, and below that
      each holding is a labelled card (two or three across on a tablet). It is one table drawn two ways in `docs/style.css`, so
      editing and saving are unchanged. Also: the "Do they move together?" grid stays still when its sentence changes
      (`holdSay()`). Tests: `tests/holdings.test.cjs`, and one job in `tests/charts.test.cjs`.
- [x] PR 5 (#70), broad funds (terms confirmed by the owner, 2026-12-23): a fund in the "Broad Index" sector whose holdings file is
      loaded skips the per-stock limit, alone and in a group, and the stocks inside it are checked instead (`isBroad()`,
      `broadRoom()` in `docs/app.js`). Without the file nothing changes. Bond funds and SCHA ("Small Cap") keep the limit. The
      sector limit stays, with a prompt to type the split. Held stocks the file can't recognise are named (`blindTo()`, and
      `canMatch` in the file). Tests: `tests/broad.test.cjs`.
- [x] Asked for by the owner (#71, 2026-12-24): the Portfolio tab is titled with the name you type ("Chris's Portfolio"), saved in
      `state.name` and carried by backups; the summary sits in its own titled box; and the app calls itself a decision tool.
      Tests: `tests/name.test.cjs`.
- [x] Asked for by the owner (#73, 2026-12-24): a Profile (name, email, how you invest; all optional) and a Report to email, copy or
      print. Email is a `mailto:` link that opens a draft in the user's own mail app, so there is still no server and the page
      sends nothing (`mailLink()` in `docs/app.js`; lists are shortened to keep the link under 1,900 characters). Percentages
      only, unless "Include dollar amounts" is ticked, which is never saved. "How do you invest?" is the existing horizon, with
      day trading added (tests open at 1 month). It changes no limit or formula. Tests: `tests/profile.test.cjs`.
- [x] Asked for by the owner (#74, 2026-12-26): the site knows ANT. The site takes names, sectors and suggestions from `docs/data/demo.json`,
      not from `watchlist.csv`, so ANT came up as "Unknown" and skipped the sector limit. It is now in the example data, with
      made-up prices from its listing on 2026-11-19; no other ticker's figures changed. Tests: `tests/shorthist.test.cjs`.
- [x] Asked for by the owner (2026-12-26): the same for SCHA, RWX, ICLN, QTUM, LULU, WDC, MDT and ENPH, so the site knows the whole
      sample watchlist. A ticker added to `watchlist.csv` but not to the example data now fails `tests/knowntickers.test.cjs`.
- [ ] Later, not approved: signing in with the email. It needs a server and accounts, so give costs first. An address typed in
      the Profile is not proof of who someone is.
- [ ] Not decided: "Acts like N holdings" still counts a broad fund as one holding.

Left out: headlines. The owner reads the news elsewhere, and Massive's terms for showing it with a user's own key are unclear.

### Filings without Python: not directly from the browser

Checked 2026-12-23, response headers only. The SEC's `companyfacts`, `companyconcept` and ticker-list addresses send no
`access-control-allow-origin`, so a page can't read them; `submissions` does. Massive's financials need a paid plan. The
route left is a scheduled GitHub job that publishes the figures for a public ticker list with the site. Not approved.

### Open questions and loose ends

- [ ] With an import or restore preview open, clicking Apply straight from a holdings, cash or limit box you just
      changed can need a second click: leaving the box redraws the preview. Nothing is lost or saved early.
- [ ] Shares bought on Feb 29 turn long-term on Mar 2 the next year; a tax adviser might say Mar 1. Confirm, then
      add a test.
- [x] The `watchlist-update` branch's 2 commits (LULU, MDT and ENPH sectors, and Medtronic's name) are already on
      `main` as `e66672f` and `c72467a`: its `watchlist.csv` matches `main`'s exactly (checked 2026-12-22). Drop it.
- [ ] PR #41's title and description say it adds `MANAGER.md` (work in flight, how changes reach `main`, CI, branch
      closeout, dispatch). Only `PLANNER.md` landed. Add `MANAGER.md`, or drop the idea? The owner decides.
- [ ] Options delta: back it out of the premium, or have the user type it. Decide when step 10 starts.
- [x] ETF sector splits and sector targets are not in the holdings CSV. Owner decided (2026-12-22): keep the CSV a
      clean table and put them in a separate backup file (step 6).
- [x] Look at the latest-close note and the ETF splits panel on screen, in light and dark mode: done in 9e.
- [ ] Delete the merged local branches `claude/etf-sector-split` and `claude/override-close-note` when the owner
      says so.
- [ ] Delete these remote branches on GitHub (owner; cloud sessions get 403). Each is merged, or its content is
      already on `main` (checked 2026-12-22):
      `SpunkyLlama-patch-1`, `-2`, `-3`, `-4` (a web-editor copy of `b9e7cd9`), `watchlist-update`,
      `claude/project-thread-4ioqhs`, `claude/project-thread-7oponi`, `claude/short-vol-wording`,
      `claude/strategy-2a-tests`, `claude/strategy-2b`, `claude/strategy-3a`, `claude/strategy-3b` (one extra merge
      commit only), `claude/strategy-4a`, `claude/strategy-4b`, `claude/best-ok-worst`, `claude/date-cost-fixes`,
      `claude/etf-sector-split`, `claude/glossary-tips`, `claude/override-close-note`, `claude/planner`.
      Turning on "Automatically delete head branches" in the repo settings stops this list from growing.
