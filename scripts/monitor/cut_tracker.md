# Cut tracker: trades that reached -40% (the user's -30% reset test, live since 2026-11-29 ~02:08 UTC)

Baseline before the reset: 4 losses on Nov 28 19:54-23:22 UTC, all exited at -51 to -57% per $1 (hard stop).
Goal: average loss on cut trades moves toward -44%, with few cut trades that would have won if held.
Review at 30 cut trades, or sooner if 3+ cut trades settle as winners.

| # | Coin / market | Side | Paid | First -40% (UTC, bid) | Timer | Exit | Sold | Per $1 | Held to close would have |
|---|---|---|---|---|---|---|---|---|---|
| 1 | DOGE KXDOGE15M-26NOV282315-15 | Down | 64c | 04:05:52, 36c | restarted at 04:06:03 with bid 39c (under -30%): lost between server instances (fixed in PR #157) | -50% hard stop 04:06:09 | ~30c | about -56% | (settlement pending) |
