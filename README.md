# Position Decision Helper

A static web app (GitHub Pages) plus a local Python script that fetches prices.

- **Decide**: a decision tree for a stock you own, with the arithmetic for your position.
- **Portfolio**: your holdings against limits you set: per stock, per sector, pair correlation, portfolio volatility, per-stock drawdown.
- **Screen**: ranks stocks in your watchlist that you don't own by how much they help those limits.

Learning tool, not financial advice.

## Privacy and data licensing

- Your shares, cost basis, limits and journal live in your browser's storage and are never sent anywhere. Use Export and Import CSV to move them between devices.
- Prices come from [yfinance](https://pypi.org/project/yfinance/), which is unofficial and says Yahoo's data is for personal use only. So the script runs on **your** machine and writes `out/market-data.json`, which is git-ignored. Never commit or publish it. The repo ships only a synthetic demo bundle.

## Use it

1. `pip install -r requirements.txt`
2. Copy `watchlist.csv` to `watchlist.local.csv` (git-ignored) and edit it: ticker, sector, name. Sector is hand-tagged and drives the sector limit. Put your real holdings in with your candidates.
3. `python scripts/fetch_data.py` writes `out/market-data.json`. Run it again whenever you want fresh end-of-day prices (a Windows Task Scheduler or cron entry works).
4. Open the app, click **Load market data**, and pick that file. The browser keeps it until you replace it.

Until you load a bundle the app shows synthetic demo data under a red banner. Refresh the demo with `python scripts/fetch_data.py --demo --out docs/data/demo.json`.

To publish the app: repo **Settings > Pages**, deploy from branch `main`, folder `/docs`.

## Caveats

yfinance scrapes Yahoo's endpoints, so it can break or be rate limited without notice. The script downloads in batches of 20 with pauses and retries a failed batch. A ticker that returns nothing is listed in the app's badge as failed.

## Bundle contents

`scripts/fetch_data.py` (stats are standard library; the fetch needs pandas and yfinance) writes one JSON file: last close and 1-year volatility, max drawdown and return per ticker; the correlation of daily log returns over 252 trading days; about 1 year of `[date, close, adjClose]` history for the chart.

## Screening score

40% room left in the candidate's sector + 40% low correlation with your holdings + 20% effect on portfolio volatility when added at the test size (funded pro-rata). It ranks candidates against your limits and says nothing about business quality.
