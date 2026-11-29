# Cut tracker: trades that reached -40% (the user's -30% reset test, live since 2026-11-29 ~02:08 UTC)

Baseline before the reset: 4 losses on Nov 28 19:54-23:22 UTC, all exited at -51 to -57% per $1 (hard stop).
Goal: average loss on cut trades moves toward -44%, with few cut trades that would have won if held.
Review at 30 cut trades, or sooner if 3+ cut trades settle as winners.

| # | Coin / market | Side | Paid | First -40% (UTC, bid) | Timer | Exit | Sold | Per $1 | Held to close would have |
|---|---|---|---|---|---|---|---|---|---|
| 1 | DOGE KXDOGE15M-26NOV282315-15 | Down | 64c | 04:05:52, 36c | restarted at 04:06:03 with bid 39c (under -30%): lost between server instances (fixed in PR #157) | -50% hard stop 04:06:09 | ~30c | about -56% | won for Up (Down lost): the cut was right |
| 2 | XRP KXXRP15M-26NOV290045-45 | Down | 75c | 05:43:45, 39c (74 s left, after being held at 90-97c for the $1 payout) | counted up correctly (0, 2, 8 s); reset on the bounce to 81c at 05:43:55 as designed: the PR #157 persistent timer works | -50% hard stop at 05:44:14 (bid 22c), second sale 05:44:16 at ~6c | ~8.5c | about -89% | lost (XRP finished above $0.9328); holding would also have lost. The cause was the hold-to-settle rule, now off (PR #165) |
