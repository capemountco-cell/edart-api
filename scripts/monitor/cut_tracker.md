# Cut tracker: trades that reached -40% (the user's -30% reset test, live since 2026-11-29 ~02:08 UTC)

Baseline before the reset: 4 losses on Nov 28 19:54-23:22 UTC, all exited at -51 to -57% per $1 (hard stop).
Goal: average loss on cut trades moves toward -44%, with few cut trades that would have won if held.
Review at 30 cut trades, or sooner if 3+ cut trades settle as winners.

| # | Coin / market | Side | Paid | First -40% (UTC, bid) | Timer | Exit | Sold | Per $1 | Held to close would have |
|---|---|---|---|---|---|---|---|---|---|
| 1 | DOGE KXDOGE15M-26NOV282315-15 | Down | 64c | 04:05:52, 36c | restarted at 04:06:03 with bid 39c (under -30%): lost between server instances (fixed in PR #157) | -50% hard stop 04:06:09 | ~30c | about -56% | won for Up (Down lost): the cut was right |
| 2 | XRP KXXRP15M-26NOV290045-45 | Down | 75c | 05:43:45, 39c (74 s left, after being held at 90-97c for the $1 payout) | counted up correctly (0, 2, 8 s); reset on the bounce to 81c at 05:43:55 as designed: the PR #157 persistent timer works | -50% hard stop at 05:44:14 (bid 22c), second sale 05:44:16 at ~6c | ~8.5c | about -89% | lost (XRP finished above $0.9328); holding would also have lost. The cause was the hold-to-settle rule, now off (PR #165) |

## Cut-level review, 2026-11-29 08:25 UTC (cuts since 06:14 UTC; cents per contract, from public.tick_log)

| Coin / market | Side | Paid | Rule live | Sold | Low after | Result | -25% now | -30% now | -40% + 60 s |
|---|---|---|---|---|---|---|---|---|---|
| ETH KXETH15M-26NOV290215-15 | Down | 72c | -25% | 53c 07:11:06 | 51c | won | -19 | +28 (never reached 50c) | +28 |
| ETH KXETH15M-26NOV290230-30 | Up | 76c | -25% | 57c 07:19:16 | 44c 07:20:02 | won | -19 | -24 (52c at 07:19:36) | +24 (hit 44c, bounced to 66c+ inside 60 s, timer reset) |
| BTC KXBTC15M-26NOV290245-45 | Up | 64c | -30% | 44c 07:33:48 | ~0 | lost | -18 (46c) | -20 | -34 (-50% hard stop at 30c, 07:34:22) |
| SOL KXSOL15M-26NOV290245-45 | Up | 70c | -30% | 49c 07:36:46 | ~0 | lost | -19 (51c) | -21 | -29 (42c at 07:36:57, ~41c 60 s later) |
| **Total** | | | | | | | **-75** | **-37** | **-11** |

Earlier BTC 57c (old -40% + 60 s, sold 25c) adds -14 / -17 / -32: totals -89 / -54 / -43.

Decision: keep -30%. Only 2 cuts so far under -30% (the rule says keep it with 0-2), and -40% + 60 s
wins here only because both ETH trades came back; it is also the rule that made the BTC 57c -$1.56
single-trade loss the user said is not acceptable. Re-check at the 11:17 AM PT daily review with more cuts.
