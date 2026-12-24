# Position Decision Helper

A static web app (GitHub Pages). Prices come from your own free Massive key in the browser, or from a local Python script.

**How to use** in the header opens short directions, and each step takes you to the right place.

- **Decide**: a decision tree for a stock you own, with the arithmetic for your position. The app works out for itself whether your limits have room for more, and says Add only when at least one whole share fits and no limit that stock counts toward is broken.
- **Portfolio** opens with a summary: how many limits are broken and which is furthest over, then a bar for each stock and sector. **Thinking of buying?** takes a stock and an amount and says whether it fits your limits, by the same rules as Decide, with the purchase drawn on the bars. **Do they move together?** is a grid of the correlations between your holdings, with the closest pairs beside it. Holdings, Test changes, limits and the rest are sections below that you open when you need them. It checks your holdings against limits you set: per stock, per sector, pair correlation, portfolio volatility, per-stock drawdown. Each position takes shares or a market value, and shows average daily volume and your position as a share of it. Each position can also carry a role (core, growth, income, diversifier or speculative) and a target weight range.
- **Profile** (by the title): your name, email and how you invest. All optional, and kept in this browser and your backups. How you invest is the same setting as the horizon below.
- **Report** (by the title): where you stand, as text. **Email this report** opens a draft in your own mail app; the page sends nothing itself, and a long report is shortened to fit. **Copy** and **Print or save as PDF** have all of it. Percentages only, unless you tick **Include dollar amounts**.
- **Strategy** (Portfolio tab): your horizon and target ranges per sector. Targets are your plan, limits are your hard rules: drift from a target is listed under "Against your targets" in the Balance check, apart from the limit flags. The horizon sets where Test changes, What if and Compare plans open: 1 month for day trading, 6 for short term, 36 for long term, 12 when not chosen. You can change the months each time.
- **Definitions**: a ? icon beside each limit, margin input, Balance figure, target, role and what-if slider shows what the term means, a worked example, and what it is for when you plan. Hover or focus it to read; click or tap to pin it; Escape closes. **Terms used in this app**, at the bottom of the Portfolio tab, lists them all.
- **Margin** (Portfolio tab: margin loan, maintenance % (30 unless you change it), optional interest rate): with a loan, every weight, limit and target is a share of your equity (holdings + cash − loan), so weights add up to more than 100%. The Balance check shows equity, leverage, the cushion before a margin call, the market fall that would bring one (also as an S&P 500 fall, using your holdings' beta), the fall in one sector alone that would, and the interest a year. The call math uses taxable holdings only (an IRA cannot be margined), and cash offsets the loan. It assumes one maintenance rate and no forced sales, so treat it as a best case. Add shares and the ladder can borrow on margin, and warn when a buy would break Reg T's 50% initial requirement. The Portfolio what if shows equity before and after, and flags a scenario that brings a margin call.
- **Concentration** (Balance check): the effective number of positions (1 ÷ the sum of squared weights, over holdings only, so cash does not change it: seven equal holdings give 7, one large holding pulls it down), and groups of holdings that move together. Holdings are linked when their correlation is over your max pair correlation, and links chain, so A–B and B–C make one group even if A and C are not linked. A group whose combined weight is over your per-stock limit is flagged as one bet. Target ranges show as dashed boxes on the stock and sector bars; a sector you target but do not hold gets a 0% bar.
- **Screen**: ranks stocks in your watchlist that you don't own by how much they help those limits.
- **Choose watchlist tickers** (Screen tab): a checklist of every ticker in the loaded bundle. Untick one and it drops out of the candidates table and the watchlist stats. It is saved in your browser. It does not change what the fetch scripts download: for that, edit `watchlist.local.csv`.
- **Price outlook** (top of What if): a fan chart and a table of the Best, OK and Worst price after 1 week, 1, 3 and 6 months and 1 year, with the value of your shares at each, and the chance of reaching your target price at each horizon. Best and Worst are 1.28σ either side of OK (1 outcome in 10 beyond each) and OK is the middle at your assumed return, the same as in Test changes. Three sliders are yours to set: volatility (50-200% of the past year's), an assumed annual return (default 0), and the range width, which sets only the shaded band on the chart. It starts at ±1.28σ (about 80% of outcomes), so at the default the band's edges are Best and Worst; widen or narrow it to see other ranges. Volatility and assumed return also drive the Price scenario table below it.
- **Portfolio what if** (Portfolio tab): a whole-market move slider and a box per stock to type your own move. It shows value, gain or loss vs cost, new weights, the largest position, estimated volatility and any limit tripped afterwards. Below that, the same fan chart and horizons as the single-stock outlook, for the portfolio's total value, starting from the scenario value.
- **Buy / sell ladder** (bottom of What if): up to 8 levels, each a buy or sell at a price for a number of shares. It shows, level by level, cash in or out, shares and average cost after, and the chance the price touches that level within the horizon you set. It also shows the total effect: shares, average cost, gain realised by the sells, value, weight, sector weight, estimated volatility, and your limits.
- **What if** (in the Decide tab): sliders for a target price and a horizon (the scenario table shows Today, Best, OK, Worst and your target), and an add-shares box, so you can see what a price or a purchase does to value, cost basis, weight, limits and estimated volatility.
- **Descriptive stats**: min, max, median, mean and sample standard deviation for one stock's last year of prices, returns and volume (Decide), across your positions (Portfolio) and across the whole watchlist (Screen).

Decision tool, not financial advice.

## Privacy and data licensing

- Your shares, cost basis, limits and journal live in your browser's storage, and this app never sends them anywhere. If you email a report, your mail provider and whoever you send it to have what is in it. If you use **Get real prices**, the ticker symbols you hold or typed, a date range and your key go to Massive, and nothing else. Use Save backup and Restore backup to move all of it to another browser or computer. The holdings CSV is a plain table for Excel or Power Query: it carries each holding's role and target range, but not kill rules, sector targets, fund splits, limits or the journal.
- **With your own Massive key:** prices go from Massive straight to your browser and stay there. The key is kept in that browser until you press Forget key. It is never in a backup, the repo or a web address, but anyone using that browser could read it, and so could any other page on the same `github.io` address. Massive's terms cover personal, non-business use and don't let you pass its data on, so each person needs their own key. Read [the terms](https://massive.com/legal/market-data-terms-of-service) yourself: this is not legal advice.
- **With the Python script:** prices come from [yfinance](https://pypi.org/project/yfinance/), which is unofficial and says Yahoo's data is for personal use only. So the script runs on **your** machine and writes `out/market-data.json`, which is git-ignored. Never commit or publish it. The repo ships only a synthetic demo bundle.

## Use it without Python

1. Get a free key from [Massive](https://massive.com/) (formerly Polygon).
2. In the app, add your holdings, press **Get real prices** and paste the key.
3. Type any other tickers you're considering, and pick a sector for the ones the app doesn't know. Massive doesn't send sectors.
4. Press **Get prices**. The free plan allows 5 calls a minute, so 15 tickers take about 3 minutes and 40 about 8. Nothing changes until it finishes, and Stop keeps what has arrived.
5. Later, press it again to update. If only a few days are missing, it fetches those days instead of every ticker, and a day or two usually takes seconds. The result is the same as loading everything again.

Prices are end of day, up to yesterday. Company filings and fund holdings still need the Python scripts below.

## Use it with Python

1. `pip install -r requirements.txt`
2. Copy `watchlist.csv` to `watchlist.local.csv` (git-ignored) and edit it: ticker, sector, name. Sector is hand-tagged and drives the sector limit. Put your real holdings in with your candidates.
3. `python scripts/fetch_data.py` writes `out/market-data.json`. Run it again whenever you want fresh end-of-day prices (a Windows Task Scheduler or cron entry works).
4. Open the app, open **Prices and data** near the bottom, click **Load market data**, and pick that file. The browser keeps it until you replace it.

Until you load a bundle the app shows synthetic demo data under a red banner. Refresh the demo with `python scripts/fetch_data.py --demo --out docs/data/demo.json`.

To publish the app: repo **Settings > Pages**, deploy from branch `main`, folder `/docs`.

## Filing metrics (SEC EDGAR)

`scripts/fetch_filings.py` reads the SEC's free XBRL company-facts API and writes `out/filings.json`. Load it with the same **Load market data** button (you can pick both files at once).

```
SEC_USER_AGENT="Your Name you@example.com" python scripts/fetch_filings.py
```

The SEC requires every script to identify itself, so set `SEC_USER_AGENT` to your name and contact. It is sent to the SEC only and is never written to any output. SEC data is public domain, but the file stays git-ignored because it lists your watchlist.

For each stock it rebuilds discrete quarters from 10-Q and 10-K data (cash-flow items are year-to-date differences) and computes gross and operating margin, revenue growth, operating cash flow over net income, free cash flow after stock-based compensation, share-count change, days sales outstanding, remaining performance obligations growth, interest coverage and capex against depreciation. It raises plain-language flags for the red flags in the study notes. Banks and insurers have no gross margin, so no flags are raised for them. Funds and ETFs have no filings and are skipped. A `cik` column in your watchlist overrides the ticker lookup.

## ETF holdings (SEC Form N-PORT)

`scripts/fetch_etf_holdings.py` reads each watchlist fund's latest public N-PORT filing and writes `out/etf-holdings.json`: each fund's as-of date, the weight of every watchlist stock it holds, and how much is in other stocks or in things that are not stocks (bonds, cash pools, derivatives). Load it with the same **Load market data** button. The Balance check then lists the stocks inside your funds, and every per-stock limit check counts them: 8% NVDA held directly, plus 4% through SPY and 1% through QTUM, is 13%. Sector figures still use the split you type, because N-PORT gives no sectors. Without the file, nothing changes. A class share is matched whether you type `BRK.B`, `BRK/B` or `BRK-B`. GOOG and GOOGL count as one stock everywhere a limit, a target or balance is checked, with or without this file; their prices, costs and taxes stay separate.

```
SEC_USER_AGENT="Your Name you@example.com" python scripts/fetch_etf_holdings.py
```

- **Broad funds.** A fund in the "Broad Index" sector (SPY, on the sample watchlist) skips the per-stock limit once this file is loaded and shows it holds mostly stocks: the stocks inside it are checked against that limit instead, everywhere in the app. Without the file, and for every other fund, the limit applies to the fund itself. The sector limit still applies, so type the fund's sector split to count its money in the right sectors.
- **What it can't see.** If you hold a stock the script can't match, the app names it, because a fund may hold it too.
- **Matching.** N-PORT lists no tickers, so holdings are matched through `etf_isins.csv` (ticker, ISIN, name; one row per share class, so GOOGL has two). When you add a stock to the watchlist, add its ISIN there too, or the stock counts as other.
- **Lag.** Funds file quarterly, about 60 days after the quarter ends, so the holdings can be three to five months old. Each fund carries its as-of date.
- **Not every fund files N-PORT.** GLD is a grantor trust that holds gold, not a 1940 Act fund, so it has no N-PORT filing and is left out.
- **Speed.** A trust that files for hundreds of funds (iShares, ETF Series Solutions) is searched one filing header at a time. The first run takes about five minutes; later runs reuse `out/nport-series-cache.json`.
- Percents are of the fund's net assets and can add up past 100%: a fund that lends shares reinvests the cash collateral (QTUM held 12% in a cash pool on 2026-09-30).

In the Decide tab, **Thesis kill rules** lets you write up to three rules per holding, such as "gross margin falls below 45% for 2 quarters". A tripped rule shows as a flag and offers the thesis branch of the decision tree.

The repo ships a sample of real SEC data for AAPL, MSFT, NVDA and JPM so the filings panel works on the demo.

## First run

A browser with nothing saved shows a **Set your rules** card on the Portfolio tab: the five balance limits, the maintenance rate and the horizon. The numbers filled in are a starting point, not advice.

- **Use these numbers** saves them. Change them any time under Limits and strategy (the maintenance rate is under Holdings).
- **Skip for now** leaves the starting numbers on. Every check still runs, but messages say "the starting 10% per-stock limit" instead of "your", until you press "These are my limits" or change a limit.
- Data saved before this step, and older backups, count as confirmed.
- Past 12 months, the ranges stretch one year of price history, so treat them as rough.

## Importing holdings (Portfolio tab)

Import CSV updates your holdings from a file. It reads this app's own export and a broker's positions file, and shows every change before anything is saved.

- **What it changes:** only what the file has a value for. A blank cell, a missing column or a cost of 0 keeps what you have. Kill rules, targets, fund splits, limits and cash are never touched. To clear a role or target, use the Portfolio tab.
- **Not in the file:** those holdings stay unless you tick Remove.
- **Matching:** by ticker and account type, then by acquired date for several lots. When the file doesn't say which holding a row belongs to, it asks you and changes nothing until you pick.
- **Broker files:** it finds the header row under any title lines and shows which column it read as what, so you can correct it. It was built from common header names, not from real broker files, so check the preview the first time. If the file only has a total cost, it divides by shares.
- **Left out, with the reason:** cash and money market funds, totals, options and short positions.
- **Undo import** puts your holdings back until you reload or import again.
- An empty portfolio imports this app's own CSV straight away.
- **A row with more values than the header has columns** is left out, because a comma inside a number (`1,012.5`) would shift every value after it.

**Bring in your holdings**, under the Import CSV button, is for people whose AI app is connected to Robinhood. It gives you a prompt to copy and a box for the answer, which goes through the same preview. The app itself never contacts Robinhood or the AI app. Read its warnings first: your holdings go through the AI company, Robinhood says a connected app can read all your Robinhood accounts, and connecting also sets up an account the AI can trade in. The steps are based on Robinhood's help pages as of December 2026 and have not been tried with a real connection. For any other broker, download the positions file and use Import CSV.

## Backup and restore (Portfolio tab)

Clearing your browser's data deletes everything you typed, so save a backup now and then.

- **Save backup** downloads one file, `position-helper-backup-YYYY-MM-DD.json`: your profile, holdings, kill rules, targets, fund splits, cash, margin, limits, hidden tickers and the journal. Prices, filings and fund holdings are not in it; load those on each computer.
- **Restore backup** shows the file beside what this browser has. Nothing changes until you press Restore. It replaces everything and merges nothing.
- **Undo restore** puts everything back until you reload the page, or import or restore again.
- **Keep the file private.** It lists your real positions and is not encrypted. `.gitignore` skips files with that name, so don't rename one inside the repo.

## Compare plans (Decide tab)

Hold, trim, add and exit for one holding, side by side, using the same calculations as Test changes. Each mark compares one figure with Hold. There is no total score and no recommended plan.

- **Starting amounts,** which you can change. Trim goes down to the top of your target or your per-stock limit, whichever is lower; the limit counts shares held through your funds. Add is a third of the room left under your limits and target. Exit is every share in the account you picked.
- **Paying for the add:** new money, cash, selling the rest pro rata, or margin (not offered for an IRA holding).
- **A stock in two accounts:** trades use the account you picked; weights, limits and outcomes count both.
- **Horizon and assumed return** are the What if sliders. "Show every measure" adds the rest of the Test changes rows.
- **Not included:** the tax you would owe, trading costs, and tax on the holdings a pro rata add sells. The room for an add to a *fund* counts the fund's own weight and sector tag, not the stocks inside it; the rows below do count them. A broad fund is the exception: its room ends where a stock inside it, or a sector in its split, reaches your limit.

## How the What if panel works

The price band assumes the log price is normally distributed with the stock's past-year volatility (times the volatility slider), a median at today's price (or moving at the annual return you assume; default none) and no dividends. The assumed return is your input, not an estimate. The chance of reaching a target is read off that distribution. It describes a range from past volatility, which understates a crash. It does not predict a price, and the probability is only as good as that assumption.

Ladder: levels are applied top to bottom as if every one fills. A sell removes shares at the average cost then held, so a sell never changes the average cost and its gain is shares x (price - average cost), before tax. A sell for more shares than you would hold is cut to what is left. Sale proceeds stay in the portfolio as cash. The touch chance is the chance the price reaches the level at any time inside the horizon, from the same lognormal model, volatility slider and assumed return as the Price outlook; it assumes continuous trading, so for daily closes it is an upper estimate (checked against a simulation). It is not the chance an order fills at that size.

Add shares: the purchase is paid with new money by default, so the portfolio total rises by the market value of the added shares. Tick "Pay from cash" to fund it from the cash in the portfolio instead. Taxes, commissions and slippage are not modeled. The volume figure is the added shares as a share of one typical day's volume. No threshold is applied: how much is too much is your call.

Move together in a crash (Portfolio what if; stress correlation): the slider moves every pairwise correlation that fraction of the way to 1 (rho' = rho + s x (1 - rho)). It raises the estimated portfolio volatility, can trip the volatility limit, and widens the fan. It does not change the market-move slider or the betas. It also shows the average correlation and the volatility if every pair moved together (correlation 1, so no diversification). It is a what-if on one assumption, not a forecast of what correlations will do.

Portfolio what if: a market move M hits each stock as beta x M, where beta = correlation with SPY x (stock volatility / SPY volatility), from the loaded bundle. It is a one-factor shortcut from last year's data. In a real selloff correlations usually rise, so it can understate the damage. A stock with no correlation to SPY in the data gets a beta of 1 (flagged). Cash does not move. The portfolio fan uses the estimated portfolio volatility from every stock's volatility and the correlations, recomputed at the scenario weights.

Standard deviations are the sample kind (divide by n minus 1). With only a handful of positions, read them as a description of what you hold.

## Test changes (Portfolio tab)

List buys and sells, typed or pasted as `ticker,side,amount` lines (start the amount with `$` for dollars), and see the whole portfolio before and after. Nothing is saved or placed. A buy can be paid with new money, cash, pro rata from every holding, a swap from one holding, or margin; the changes are applied by `applyChanges` and judged by `evaluate`, the same code the rest of the app uses.

- **The before/after table** puts the strategy-fit rows first (shaded), then the other measures, ordered for the horizon: at 6 months or less, the near-term rows (likely range, market move, falls past your review point, trading volume) come first. Each row has its own mark: better, worse, same, shown (a figure with no better direction) or unknown (a ticker missing from your price data, never counted as zero). There is no blended score: weighing the rows is your call. "Limits you're over" is judged by the count, and on a tie by how far over.
- **For each changed stock:** shares and average cost, the price fall to break-even, the likely range (about 2 in 3 outcomes, ±1σ), the chance it ends above your average cost at 1, 6 and 12 months, and four scenarios at your horizon. Best and Worst are 1.28σ either side of the middle (1 outcome in 10 beyond each), OK is the middle at your assumed return, and Stress is today's price less the past year's largest fall.
- **No average cost entered?** The cost is treated as unknown, not $0, here and in What if: gains, break-even and the chance of ending above cost show n/a, and everything else still works.
- **Tax note on a sell:** the gain or loss against your average cost; for a loss, the $3,000 offset against ordinary income and the wash-sale rule; and from the acquired date whether it is short-term (with the date it turns long-term, the day after the one-year anniversary) or long-term. In an IRA or 401k the sale is not taxed. The holding period is counted in calendar dates in your own time zone, the same way on the Decide tab: on the anniversary itself a sale is still short-term. With no average cost, or an acquired date in the future, the note asks you to fix the holding rather than guess. It uses one average cost and one acquired date per holding, so your broker's lots may differ. It is a note, not a tax calculation: no rates are applied.
- **A stock in two accounts:** if you hold it in more than one row, an **Account** list appears and the change is left out until you pick. To sell from both, add two changes. Each account sold gets its own tax line, and a taxable sale also names the shares you hold in an IRA, with their gain. Money from an IRA sale goes to cash and never repays a margin loan. The app does not price moving money out of an IRA: paying for a taxable buy that way is really a withdrawal, usually taxed.
- **From Screen:** each candidate's **Test** button adds a pro-rata buy of the test size here.

The screen uses everyday wording ("typical swing in a year", "how much your holdings move together", "acts like this many equal holdings"); the **Terms used in this app** list gives each technical name in brackets, such as volatility, correlation and effective number of positions.

## Investor lenses (Portfolio tab)

Three styles (Buffett-style quality, Ackman-style concentrated, Burry-style deep value), each a list of rules checked against your portfolio. Every rule is a pass, a miss (naming the holdings behind it) or unknown. Test changes adds one row per lens, so a trade shows whether it moves you toward or away from that style. Lenses compare only: they never change your limits or targets, and they are not advice or a copy of what these investors hold.

- **To edit the rules,** open `docs/lenses.js`. Change a number and the wording on screen follows it; add `on: false,` to turn a rule or a lens off. The top of the file lists every check and the numbers it needs. Then run `node tests/lenses.test.cjs`.
- **Missing data is never a pass.** A company with no filings makes the rules that need them unknown, unless another holding misses them.
- **Funds are left out of the company rules,** because a fund has no company filings. The panel always says how much of what you hold was checked and which funds were left out, and a trade that adds passes only by leaving less to check is marked "shown", not "better". A holding counts as a fund if it is in `out/etf-holdings.json`, has a typed sector split, has the word "ETF" in its watchlist name, or is in the Bonds, Broad Index or Commodities sector.
- **Company rules** use `out/filings.json`. Price to free cash flow is today's price × diluted shares ÷ the last four quarters' free cash flow after stock pay. It is wrong after a share split until the next filing, and for companies with several share classes at different prices.

## Caveats

yfinance scrapes Yahoo's endpoints, so it can break or be rate limited without notice. The script downloads in batches of 20 with pauses and retries a failed batch. A ticker that returns nothing is listed in the app's badge as failed.

Massive's closing prices allow for splits but not dividends, so `docs/prices.js` scales the prices before each ex-dividend date by 1 − dividend ÷ the close before it. Dividends in other currencies are left out. If Massive sends no dividends at all, the badge says so.

A quick refresh uses one Massive call per missing weekday, each holding every US ticker's price for that day (about 1.3 MB). It is used only when that takes fewer calls than asking for each ticker, so with only a few tickers you usually get a full load. It starts from Massive's own unrounded prices saved in your browser, never from a Python file's Yahoo prices, and it asks for the last saved day again as a check. A ticker that has split since, has a different close on that day, or is missing from it (over-the-counter stocks are) is fetched again in full. A correction Massive makes to an older day is picked up only by a full load: **Use demo data** clears the saved prices, so the next load is a full one, but it also clears any filings and fund holdings you loaded.

## Bundle contents

`docs/prices.js` builds the same bundle in the browser with the same formulas. If you change one, change both: `tests/prices.test.cjs` compares them.

`scripts/fetch_data.py` (stats are standard library; the fetch needs pandas and yfinance) writes one JSON file: last close and 1-year volatility, max drawdown and return per ticker; the average daily volume in shares over the last 30 trading days; the correlation of daily log returns over 252 trading days; about 1 year of `[date, close, adjClose, volume]` history for the chart and the stats. Volume is `null` for a day Yahoo returns none. A bundle made before volume was added still loads: volume columns show n/a and the volume stat rows say "no data".

## Screening score

40% room left in the candidate's sector + 40% low correlation with your holdings + 20% effect on portfolio volatility when added at the test size (funded pro-rata). It ranks candidates against your limits and says nothing about business quality.
