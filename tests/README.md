# Magnificent 7 test case

Use this before putting in real numbers. The seven (AAPL, MSFT, GOOGL, AMZN, NVDA, META, TSLA) are a good stress test: seven names, but only three GICS sectors, and all seven are crowded consensus holdings.

## Fixtures

Both CSVs use a fixed `price_override` of $100, so weights are the same whatever market data is loaded. Import either one with **Import CSV** on the Portfolio tab. Shares, costs and dates are made up.

- `magnificent7.csv`: equal weight, $10,000 each. Each stock is 14.3%. Technology (AAPL, MSFT, NVDA) is 42.9%, Communication (GOOGL, META) 28.6%, Consumer Discretionary (AMZN, TSLA) 28.6%.
- `magnificent7-drift.csv`: NVDA has grown to $40,000 of a $100,000 portfolio (40%). Technology is 60%.

## Run the automated checks

```
npm i -D playwright
node tests/magnificent7.test.cjs
```

They run against the committed demo bundle and check only what does not depend on prices: weights, sector totals, the flags each limit set trips, the exact trim arithmetic, screening order, and thesis kill rules against the sample SEC data. The equal-weight portfolio should trip, as stock / sector flags: Bogle-style 7 / 1, Buffett-style 0 / 1, Ackman-style 0 / 0, Burry-style 7 / 3, barbell 7 / 3. The limit sets are illustrative, defined at the top of the test file. They are not those investors' actual rules.

## Run the dark-mode check

```
node tests/darkmode.test.cjs
```

Same Playwright setup, same demo bundle and Magnificent 7 holdings. It checks that the OS dark and light preferences and the `data-theme` override (in both directions) change the page as expected, that every visible piece of text on the four tabs meets WCAG AA contrast (4.5:1, or 3:1 for large text), and that none of the four tabs is wider than the page at 390px in dark mode, with holdings loaded, while the Screen tab's candidates table still scrolls inside its own box. Pages open with reduced motion, because buttons fade their colours over 0.12s and a contrast reading taken mid-fade failed about one run in three. It does not check chart colours, borders or focus rings, and it has not been run against real data.

## Check by hand with real data

Volatility, correlation and drawdown come from your price bundle, so they cannot be asserted on synthetic demo data. After loading a real bundle with the equal-weight fixture, look at:

1. **Correlation.** How many of the 21 pairs exceed 0.6? Names that share an AI-spending driver should cluster. If the sector cap is the only limit that trips, correlation is telling you more than the labels do.
2. **Volatility.** Is the estimated portfolio volatility close to the average stock's, or well below it? A big gap means diversification is working. A small one means seven positions behave like one.
3. **Drawdown.** Which names exceed a 25% and a 45% drawdown budget over the last year?
4. **Screen tab.** Do the top candidates come from sectors the seven do not cover? Do any rank high mainly because the correlation window was calm?

## What the test case teaches

Count of names is not diversification. A single-stock wipeout is the wrong test for megacaps. The real risk is the shared factor: if all seven fall 40% together, an equal-weight portfolio is down 40% however many positions it has.

## What-if, volume and descriptive-stats tests

```
node tests/whatif.test.cjs
```

Same setup and the same demo bundle. It checks, with expected values worked out by hand (the arithmetic is in the test's comments) or recomputed from `docs/data/demo.json` by independent code:

- the sample standard deviation, median, min and max across positions, against the drift fixture;
- the market-value input setting the share count;
- the volume columns (average daily volume, position as a share of it);
- add-shares arithmetic: cost, new average cost, weight, sector weight, gain at today's price and at a target, paying from cash, and the limit flags;
- the price scenario: rows Today, Best, OK, Worst, Your target; Best and Worst at 1.28 sigma (1 in 10 beyond each) at 12 and 36 months, unmoved by the range width slider (which now changes only the chart band, checked in `fan.test.cjs`); the slider and the typed target, and the model probability against a numerically integrated normal CDF;
- descriptive stats for one stock and across the watchlist.

Not covered: layout beyond the dark-mode and 390px overflow checks, and anything that needs a real bundle (real volume, real volatility). The yfinance volume parse was tested only against a fake `(ticker, field)` frame, like the rest of the live fetch.

## Watchlist checklist tests

```
node tests/watchlist.test.cjs
```

Same setup and demo bundle. It checks that every bundle ticker gets a checkbox (all ticked by default), that unticking a ticker removes it from the candidates and the watchlist stats while the other candidates keep their order, that the stats are recomputed against `docs/data/demo.json` (n, and the max falling to the runner-up when the most volatile ticker is switched off), that held positions are unaffected, that the choice survives a reload, and that Clear all and Select all behave. The dark-mode check also opens the checklist, so its text is contrast-checked.

Not covered: that the fetch scripts download only the ticked tickers. They don't. The list changes what the app shows, not what is downloaded.

## Filings skip-reporting test

```
python tests/fetch_filings_skips.test.py
```

Standard library only, no network (the SEC calls are faked). It checks that a 404 from the SEC's company-facts endpoint, which is what funds and trusts such as SPY return, is reported as a skip with a reason, that any other HTTP error is still reported as FAILED, and that good companies are still written. It tests the reporting only. It does not check real SEC responses.

## evaluate() tests

```
node tests/evaluate.test.cjs
```

Same setup and demo bundle, with the drift fixture. They pin the contract for `evaluate({ holdings, cash, limits })`, the pure function behind the planned before-and-after what-if: it must return what the Portfolio tab shows today (every Balance bar, the limit flags, the estimated volatility), leave the saved portfolio, the page and its own argument untouched, and get hand-worked what-if arithmetic right (trim NVDA to 200 shares: NVDA 25%, Technology 50%; add 100 XOM at $100 with $5,000 cash: XOM 8.70%). They fail until `evaluate()` exists in `docs/app.js` and is exposed as `window.PositionHelper.evaluate`. The test file's header lists the contract and the decisions left open.

## Short price history (recent IPOs such as ANT)

```
python tests/fetch_data_short.test.py
node tests/shorthist.test.cjs
```

The Python test (standard library, made-up prices) checks that `fetch_data.py` gives a stock with 10 to 59 trading days a volatility flagged `short: true` with its day count, leaves out the 1-year drawdown and return for it, still gives it correlations, and starts the demo ANT at its 2026-11-19 IPO. The browser test patches ANT into the demo bundle and checks that the app names ANT's short window on the Portfolio and Decide tabs, and that a holding with no volatility is named as left out of the portfolio volatility estimate instead of dropped silently. Volatility from 16 days is noisy: read it as a rough figure.

## Strategy and drift (step 2a)

```
node tests/strategy.test.cjs
```

Same setup and demo bundle, with the drift fixture. They pin the contract for step 2a of the strategy design: each holding can carry a role (core, growth, income, diversifier, speculative) and a target weight range, and `state.strategy` holds a horizon and sector target ranges. `evaluate()` reports each holding and each targeted sector as under, in or over its target, with one warning per drift, and the Balance panel and Decide tab show those warnings. Old saved state without a strategy must still load and save. Hand-worked cases: NVDA 40% against 5–15% is over, Technology 60% against 15–25% is over, a 10% weight at either edge of its range is in, and Health Care, not held, is under its 5–15% target. The test file's header lists the contract. Of the decisions it left open: a range written backwards (20–10) is read as 10–20, and a weight within a millionth of a percent of an edge counts as on the edge, so it is in. Sector targets saved as an array rather than an object are dropped on load, so they cannot show up as sectors named "0", "1" and so on. After review: target ends outside 0–100 are read as 0 or 100; sector targets match names without case or extra spaces, and a name that matches no sector gets an info note instead of a false "under"; drift is listed under its own "Against your targets" heading on the Balance panel, so "Every limit you set is met" stays true; and Decide shows a stock's sector drift but does not offer the "a balance limit is breached" branch for drift alone. The editing UI and the CSV columns are 2b, not tested here.

## Strategy editing and CSV (step 2b)

```
node tests/strategy2b.test.cjs
```

Same setup, with the drift fixture. Checks the Role and Target columns in the Holdings table (after Weight, so the volume and weight columns keep their places and still update), the Strategy panel (horizon, and sector targets picked from the data's sector names, never "Unknown" or one already targeted), and the CSV: export adds `role,target_min,target_max`, an old CSV still imports, a role that is not one of the five is left blank and counted in the toast, and an export of an import gives the same file. Sector targets and the horizon are not in the holdings CSV. Each section runs on its own, so one missing control fails its section by name rather than stopping the run.

## Concentration: effective N and clusters (step 3a)

```
node tests/clusters.test.cjs
```

Same setup, with the drift fixture. Hand-worked: the effective number of positions is 1 / (0.4² + 6 × 0.1²) = 4.55, and stays 4.55 with $100,000 of cash because it counts holdings only; seven equal holdings give 7.00 and one holding 1.00. For clusters the test serves the demo bundle with three correlations raised (AAPL–MSFT 0.90, MSFT–NVDA 0.85, GOOGL–META 0.90; every other pair of the seven is 0.50 or below in the demo), giving NVDA + AAPL + MSFT at 60% (AAPL joins NVDA only through MSFT) and GOOGL + META at 20%. A link needs a correlation above the max pair correlation, as the pair flag does, so at 0.85 MSFT–NVDA no longer links. It also checks the dashed target bands on the Balance bars, the 0% bar for a targeted sector you do not hold, and that a cluster's flag shows on each member's Decide tab. The cluster flag's wording is matched in full: a `[^.]*` pattern would stop at the decimal point in "over 0.8".

## Margin (step 3b)

```
node tests/margin.test.cjs
```

The design doc's worked example, built from five holdings of 200 shares at a typed $100 (AAPL and MSFT are Technology): holdings $100,000, loan $50,000, maintenance 30%, tech $40,000 gives equity $50,000, leverage 2.0, cushion $20,000, tech 80% of equity, a market drop to a call of 1 − 50,000 / (0.7 × 100,000) = 28.6% and a tech-only drop of 71.4%. The user's decisions are pinned: every weight is a share of equity when there is a loan ("equity everywhere"; AAPL is 40%, and the warnings say "of your equity"), maintenance defaults to 30%, and a margin-funded buy is checked against Reg T's 50%. Also: no loan changes nothing, cash offsets the loan (42.9% with $10,000 of cash), IRA rows are left out of the call math (a call now when AAPL and MSFT are in an IRA), a loan larger than everything falls back to holdings + cash, beta is checked against the bundle's own correlations and volatilities, the funding boxes exclude each other, and the Portfolio what if shows equity falling 20% on a 10% market fall and a margin call at −30%.

## Definition icons

```
node tests/tips.test.cjs
```

Checks that every `data-tip` names an entry in `window.PositionHelper.glossary` and every entry is used, that each tagged label gets its own icon and none sits inside a `<label>`, and that the Balance text is unchanged (the glyph is CSS). It checks the popover on hover, on moving onto it, on keyboard focus, with Escape, pinned by a click, and on a phone screen. The worked examples are recomputed with `evaluate()` (28.6%, 42.9%, 71.4%, $20,000, 2.00×, 4.55, 45.5%), so a change to the math that leaves an example stale fails here.

## Applying changes (step 4a)

```
node tests/changes.test.cjs
```

`applyChanges(holdings, cash, margin, changes)` on the drift fixture (every price typed at $100). The design doc's case: selling 200 NVDA leaves $80,000 of holdings plus $20,000 cash, a $100,000 total, with NVDA at 20% and Technology at 40%, because sale proceeds go to cash. Each way to pay for a buy: new money (total $110,000), cash (and a cash shortfall reported as new money), pro rata (every other holding and the cash cut by a ninth, or a tenth with $10,000 cash), a swap from one named holding (and a shortfall), and margin (loan $10,000, equity unchanged). Also the oversize sell (cut to the 400 held), a sale repaying a margin loan before cash, dollars instead of shares, a typed buy price, new tickers in and outside the bundle, a ticker with no price, changes applied in order, and the inputs left unchanged.

## Test changes (step 4b)

```
node tests/testchanges.test.cjs
```

The design doc's ANT example: the drift fixture plus 40 ANT bought at $100, now $125 (60% volatility from 16 days since listing, added to the demo bundle by the test). Buying 80 ANT with new money takes the total from $105,000 to $115,000, NVDA from 38.1% to 34.8% (better), ANT from 4.8% to 13.0% and Technology from 61.9% to 65.2% (worse), and the effective number from 4.96 to 5.45 (better); ANT goes from 40 at $100.00 to 120 at $116.67, and its Best / OK / Worst / Stress rows are recomputed at 1.2816σ. Also: selling 200 NVDA, the row order at 1 and 12 months, an oversize sell, margin, a swap, a ticker outside the bundle (unknown, not zero), pasted lines, and Screen's Test button.

The tax note is checked with acquired dates set relative to today, so the test does not age: a sell held 100 days names the $500 gain, short-term, and the long-term date; 400 days is long-term; a sell below cost names the loss and the wash-sale rule; an IRA is not taxed; no date asks for one; a buy shows no note. The plain labels are pinned word for word, along with the technical names kept in the Terms list, the row names' wrapping and normal case, and no σ in any table heading (CSS capitals turn σ into Σ, the sum sign). At 390px, no cell of the three Test changes tables may run past the screen. Whether a word or number is split mid-way is not checked: look at a screenshot.

The "edge cases" section came from probing the app with odd inputs. `holdPeriod(acq, today)` (exposed on `window.PositionHelper`) is checked with a fixed today: the anniversary is still short-term and the next day long-term, 365 days across a leap day is short of a year, a date after today is marked future, and a missing or bad date gives null. Also: a future date or a blank cost in the tax note, the Decide tab's holding period on the anniversary and its gain shown as n/a with no cost, the paste hint for "$1,000", and a horizon of 0 resetting the box.

## ETF holdings from N-PORT (step 3d, part 1)

```
python tests/fetch_etf_holdings.test.py
```

Standard library, no network. It reads two real SEC files, trimmed: `nport-sample-spy.xml` (SPY's NPORT-P for 2026-09-30, cut from 504 holdings to 11, signer's name removed) and `nport-sample.hdr.sgml` (the header of one NPORT-P from a trust that files for many funds). It checks that `scripts/fetch_etf_holdings.py` parses the filing, matches holdings to watchlist tickers through `etf_isins.csv` (ISIN, because N-PORT has no tickers; CUSIP is blank for Linde and Medtronic, LEI is missing for Chevron, and names confuse Honeywell International with Honeywell Aerospace), sums Alphabet's two share classes under GOOGL, groups the rest as other, reads the fund's series ID from a filing header, and writes the bundle offline. The app's use of the bundle (overlap, per-stock limit on the combined weight) is part 2.

## Stocks inside your funds (step 3d, part 2)

```
node tests/lookthrough.test.cjs
```

Loads a small made-up `etf-holdings.json` with round numbers (NVDA 8% direct + 4% via SPY + 1% via QTUM = 13%) and checks that every tab counts funds in the per-stock limit the same way: the Balance panel, Test changes, Decide (room, trim, both what-ifs), the Portfolio what-if and the Screen notes. It also checks that sectors, volatility and effective N do not move, and that nothing changes when no file is loaded. A class share counts as one stock whether you hold it as BRK.B, BRK/B or BRK-B: the same portfolio is read under two spellings and every panel must match, including after a full exit.

## Importing holdings

```
node tests/import.test.cjs
```

An import updates holdings and never wipes what the file doesn't have. The suite checks what is matched, changed, added, kept and skipped, lots and accounts it can't tell apart, a broker-style file, and that nothing is saved before Apply and Undo restores it exactly. The broker files are made up from common header names, not copied from a real broker.

```
node tests/guide.test.cjs
```

The "Bring in your holdings" guide: its warnings, what the prompt asks for and that nothing you typed is in it, a made-up answer going through the import cleanly (blanks, two accounts, fractional shares), a comma inside a number, and that a pasted answer always gets a preview. It can't test the Robinhood connection or what a real AI app answers.

## Backup and restore

```
node tests/backup.test.cjs
```

A backup carries everything you typed to another browser. The suite checks a full round trip, that nothing is saved before Restore, that Undo puts back holdings, settings and journal, that damaged, foreign and newer files are refused, and that nothing in a file can run as code.

## First run

```
node tests/firstrun.test.cjs
```

A browser with nothing saved gets a card asking for limits, maintenance rate and horizon. The suite checks who sees it, bad numbers, skipping, that unconfirmed limits are called "the starting" limits and never "yours", backups, and that the horizon sets the starting months.

## One stock in two accounts

```
node tests/twoaccounts.test.cjs
```

Splitting a holding across a taxable account and an IRA must not change any portfolio-level answer. The suite opens the same portfolio whole and split, and requires the Balance check, Test changes, Portfolio what-if and descriptive stats to read the same. It also checks the limit, targets, correlation and effective N by hand, Decide's room and trim figures, and that margin math still leaves the IRA out.

## GOOG and GOOGL as one stock

```
node tests/shareclasses.test.cjs
```

The two classes count as one stock for the per-stock limit (with and without funds), targets, pairs, clusters, effective N, Decide, Test changes, both what-ifs and the Screen list, in either row order. The suite works the figures out by hand and checks what must stay per class: volatility, falls, missing price data, tax and trades. Other share classes stay separate.

## Picking the account in Test changes

```
node tests/pickaccount.test.cjs
```

When a stock is held in several rows, a change in Test changes needs you to pick the account, and is left out until you do. The suite checks the engine (`applyChanges` with `row` and `fromRow`), the Account and Holding to sell lists, one tax line per account sold, that a pro-rata buy never sells the same stock in another account, and that money from an IRA sale never repays the margin loan.

## Investor lenses

```
node tests/lenses.test.cjs
```

Checks every kind of lens rule by hand on made-up filings, that missing data is never a pass, the Portfolio tab's summary and the rows in Test changes. The engine checks use their own rules, so changing a number in `docs/lenses.js` never breaks them. A separate section checks that `docs/lenses.js` itself is well formed: each rule is one the app knows, has its numbers, and has a reason.

## Compare plans

```
node tests/plans.test.cjs
```

Hold, trim, add and exit side by side on the Decide tab. The example's numbers are worked out by hand. The suite also checks each starting amount, each way to pay for the add, a stock in two accounts, shares held through funds and missing data, and requires every row to equal Test changes given the same trade.

## Missing average cost

```
node tests/nocost.test.cjs
```

A holding with no average cost has an unknown cost, never $0. The suite checks the engine, Test changes, the What if add box and ladder, and Export CSV: anything that needs the cost says so, and everything else still shows.

## Real prices in the browser

```
node tests/prices.test.cjs
node tests/getprices.test.cjs
```

The first needs Python 3 but no browser: it runs the same made-up rows through `scripts/fetch_data.py` and
`docs/prices.js` and expects the same figures to the last digit, then checks dividend adjustment by hand-worked numbers
and the calls to the price provider with a pretend clock. The second drives the "Get real prices" panel against a
pretend Massive: a full load, Stop, a lost connection, a bad key, and where the key does and doesn't end up. Both check
that a quick refresh gives exactly what a full load gives: across dividends, splits (one on the day itself), a holiday, a
weekend, a trading halt, a corrected price, an over-the-counter ticker, Stop, and a refused call. Neither uses a real key
or the network.
