# Manager: Position Decision Helper

What is in flight, how it reaches `main`, and what waits on the owner. [PLANNER.md](PLANNER.md) holds the goals,
steps and tasks; this file holds the state of the work between a branch and `main`. Merged PRs are the record.

As of 2026-12-20: `main` at `0ed843d`. All 19 browser suites pass (618 checks).

## Open PRs

| PR | Branch | What | CI | Waits on |
|---|---|---|---|---|
| #41 | `claude/planner` | PLANNER.md and MANAGER.md | Passed (the PLANNER.md commit) | The owner's review and merge |

## Recently merged

| PR | What | Merged |
|---|---|---|
| #40 | Step 3c: typed ETF sector splits | 2026-12-20 |
| #39 | Latest close beside a typed price | 2026-12-20 |
| #38 | Holding period, blank cost and input edge cases | 2026-12-20 |
| #37 | Best / OK / Worst in the What-if tables | 2026-12-20 |
| #36 | Step 4b: Test changes panel, tax note, plain labels | 2026-12-19 |

After #39 and #40 both merged, every suite was run on the combined `main`: 618 checks, 0 failed.

## How a change reaches main

1. Claude builds on a branch from `main`, named `claude/<topic>`, one step or fix per branch.
2. Two commits: the tests first, red before the build, then the build. A test is never weakened to pass. A test
   whose expected value changes because the contract grew says so in the tests commit.
3. Before a push: `node --check docs/app.js`, then every `tests/*.test.cjs` suite locally. Python tests run with
   `python tests/<name>.test.py`.
4. Claude asks the owner before each push and each PR. A yes for one PR does not cover the next.
5. The PR body says what changed, its commits, what was tested and what was not, and ends with the Claude Code line.
6. CI (`.github/workflows/tests.yml`) runs on every PR and every push to `main`. Wait for the run to finish
   (`gh run watch <id>`) before reporting it: right after a PR opens, `gh pr checks` shows nothing yet.
7. **The owner merges**, always with a merge commit, never a squash. Claude never merges.
8. After a merge, update local `main` and run every suite on it, above all when two PRs merged close together.

## CI

- Browser suites: every `tests/*.test.cjs` runs through a glob, so a new suite needs no workflow edit.
- Python tests are named one by one (`fetch_filings_skips`, `fetch_data_short`). A new Python test needs its own
  step. Step 3d adds one.
- Pages deploys `main` `/docs` after each merge.

## Closeout

- A merged branch is deleted only when the owner names it, and only after `git cherry main <branch>` shows nothing
  missing.
- Waiting for the owner's word: `claude/override-close-note` (#39) and `claude/etf-sector-split` (#40), both merged.
- Not merged and left alone: `watchlist-update` (2 commits, an open question in PLANNER.md).

## Dispatch

None. The repo has no `.claude/dispatch.json` and is not on the owner's dispatch list, so no builder session
is started here. On 2026-12-20 the owner chose to keep building in one session. Setting up dispatch would need,
from the owner: those two files, a project rules file (with the Green list and the merge-commit rule, since the
dispatch skill's default is a squash), and a ticket with a tier for each step.

## Waits on the owner

- [ ] Review and merge #41.
- [ ] Say whether to delete the two merged branches above.
- [ ] Start 3d: first decide how to match N-PORT holdings (issuer name and CUSIP) to tickers.
