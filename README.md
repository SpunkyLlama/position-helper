# Position Decision Helper

A static app (GitHub Pages) plus a daily GitHub Actions job.

- **Decide**: a decision tree for a stock you own, with the arithmetic for your position.
- **Portfolio**: your holdings against limits you set: per stock, per sector, pair correlation, portfolio volatility, per-stock drawdown.
- **Screen**: ranks stocks in `watchlist.csv` that you don't own by how much they help those limits.

Learning tool, not financial advice.

## Privacy

The repo and site hold only public market data. Your shares, cost basis, limits and journal live in your browser's storage and are never sent anywhere. They do not sync between devices; use Export and Import CSV to move them.

Because `watchlist.csv` is public, keep your real tickers mixed in with candidates so the list does not show which ones you own.

## Setup

1. Get a Tiingo API key and check its current free-tier limits and terms.
2. Repo **Settings > Secrets and variables > Actions**: add a secret named `TIINGO_API_KEY`.
3. Repo **Settings > Pages**: source **Deploy from a branch**, branch `main`, folder `/docs`.
4. **Actions > Update market data > Run workflow**. It also runs on weekdays at 21:30 UTC.
5. Edit `watchlist.csv` (ticker, sector, name). Sector is hand-tagged and drives the sector limit.

Until the first real run, `docs/data` holds synthetic demo data and the app shows a red banner. Regenerate demo data locally with `python scripts/fetch_data.py --demo`.

## Data

`scripts/fetch_data.py` (standard library only) writes:

- `docs/data/latest.json`: last close and 1-year volatility, max drawdown, return per ticker.
- `docs/data/corr.json`: correlation of daily log returns over 252 trading days.
- `docs/data/history/<TICKER>.json`: `[date, close, adjClose]` rows, about 2 years.

Free API tiers rate-limit requests, so the job waits and retries on HTTP 429 (`RATE_LIMIT_BACKOFF`, `REQUEST_DELAY` env vars). A ticker that fails keeps its previous history.

## Screening score

40% room left in the candidate's sector + 40% low correlation with your holdings + 20% effect on portfolio volatility when added at the test size (funded pro-rata). It ranks candidates against your limits. It says nothing about business quality.
