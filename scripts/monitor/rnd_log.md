# R&D log (2-second tick log studies)

Principles (the user's Simons / Medallion benchmark): many small edges, each proven on its own; judge out of sample, both
halves, after fees; costs (fees, spread) decide everything at this size; risk control first; keep collecting data.

## 2026-11-29 ~06:00 UTC: exit rules on the 2-second log (first pass, Nov 28 20:12 - Nov 29 05:40 UTC)

Entry model: the first moment a side's ask is 58-80c with 10-13 min left, one entry per market, BTC/ETH/SOL/XRP/DOGE.
No signal A/B filter and no fees, so absolute numbers are pessimistic for the bot; compare rows, not levels.

| Group | n | avg ask | won | hold to end | +25% / -40% | +15% / -40% | +35% / -40% | +25% / -50% |
|---|---|---|---|---|---|---|---|---|
| not risen since open (what the bot may buy) | 29 | 63c | 59% | -7.0c | -10.9c | -13.4c | -6.4c | -13.8c |
| risen since open (don't-chase blocks) | 112 | 66c | 63% | -5.8c | -7.0c | -7.6c | -5.1c | -7.3c |

Per $1; exits fall back to the bid with 2 min left, else the settle.

Reading: (1) a plain in-band buy loses ~6-7c per $1 before fees tonight, so the bot's edge has to come from its
filters (signal A, signal B, follow-the-leader); (2) selling at +15% is worst in both groups, which matches the live
log (7 of 7 winners that touched +15% went on to +25%); (3) +35% looks a little better than +25%, but n is small and
it is one night: hypothesis only; (4) don't-chase blocks are NOT clearly worse than allowed buys tonight (63% vs 59%
won). Not significant either way at these sample sizes.

CORRECTION: an earlier figure ("146 blocked windows, blocked side won 36%, about -47c per $1") was a bug: when Down
won, the log often has no Up bid near the close, so Down wins were missed. band_check.sql had the same bug (fixed).

Next studies: (a) the same exits on the bot's actual signal-A entries only; (b) fee-free resting entries vs taking the
ask; (c) cut in the last 2 minutes without the 60 s grace; (d) calibration: does a 65c side win 65% here, by coin and hour.

## 2026-11-29 ~06:40 UTC: calibration by coin (2-second log, Nov 28 20:12 - Nov 29 06:25 UTC)

Favorite side with 11-12 min left vs how often it won (winners via coalesce(up_bid, 100 - down_ask)):

| Coin | n | avg price | won | edge | 65-80c: n / won / price |
|---|---|---|---|---|---|
| BTC | 30 | 65c | 53% | -11.3c | 6 / 67% / 74c |
| DOGE | 23 | 66c | 52% | -14.0c | 12 / 50% / 71c |
| ETH | 25 | 68c | 72% | +3.7c | 12 / 83% / 72c |
| SOL | 25 | 69c | 76% | +7.0c | 13 / 92% / 73c |
| XRP | 26 | 68c | 73% | +4.6c | 12 / 75% / 70c |
| ZEC | 27 | 71c | 74% | +2.8c | 11 / 82% / 72c |
| all | 156 | 68c | 67% | -1.3c | 66 / 76% / 72c |

Live trades Nov 25-29 at 58c+ agree on DOGE: 69 trades, 68% won, -7.7c per $1 (worst; ETH +0.4c, BTC -2.7c, SOL -2.9c,
XRP -2.8c, ZEC -5.8c). Standard error per coin is about 9 points, so each alone is about 1-1.5 SE: hypothesis.
Action: DOGE paused as a one-hour live test (PR #174, review 07:48 UTC). BTC kept (the user's choice). The 65-80c band
favorites won 76% at 72c (+4c) across coins, consistent with the 65c entry test (PR #171).

## 2026-11-29 ~08:06 UTC: exit notes from tonight's live trades (65-72/80c entries)

- Trades opened 07:10-08:06 UTC (ETH Up 76c, BTC Up 64c, SOL Up 70c): none reached +20%, so no profit target would have changed them.
- ETH Down 72c (opened 07:02) peaked at 89c: a +20% target (86c) would have sold for about +$0.64; it was cut at 53c (-$1.01) and the market then went Down's way (won).
- Cut trades tonight vs the market result: BTC Up 57c (cut, went to 0: cut right), ETH Down 72c (cut at -25%, won: cut wrong), ETH Up 76c (cut at -25%, Up won: cut wrong), BTC Up 64c and SOL Up 70c (cut at -30%, both went to 0: cuts right). 3 right, 2 wrong; the wrong ones cost more.
- Hypotheses to test as data grows: a +20% target for entries of 70c+ (where +25% means 88-99c); whether the cut level should depend on time left.

## 2026-11-29 ~08:14 UTC: does the 65-72c favorite win by hour of day? (2-second log, Nov 28 12:12 PM - Nov 29 0:00 PT)

First 65-72c side with 10-13 min left, one per market, BTC/ETH/SOL/XRP, held to the close (no fees):

| PT hour | n | won | per $1 |
|---|---|---|---|
| 12 | 4 | 75% | +9.5c |
| 13 | 4 | 100% | +45.5c |
| 14 | 4 | 25% | -64.5c |
| 15 | 11 | 73% | +8.0c |
| 16 | 9 | 89% | +27.6c |
| 17 | 13 | 69% | +3.2c |
| 18 | 11 | 64% | -4.6c |
| 19 | 6 | 67% | -1.0c |
| 20 | 13 | 54% | -18.5c |
| 21 | 11 | 73% | +8.4c |
| 22 | 8 | 38% | -44.6c |
| 23 | 10 | 50% | -27.7c |

Afternoon (3-6 PM PT) favorites won ~76%; late evening (10 PM-midnight) only ~44%, which matches tonight's losses. One day only, n 4-13 per hour: hypothesis. Next: repeat over more days (the daily review has 5 days of 1-minute data) before any time-of-day pause; the bot already halves bets on weekday mornings.

## 2026-11-29 ~08:45 UTC: baseline for the 65-72c entry band (no signal filter)

Every side whose ask first touched 65-72c with 5-11 min left, held to the close (BTC, ETH, SOL, XRP, DOGE; 2-second log,
Nov 28 - Nov 29 08:30 UTC; settled windows only):

| half | n | avg price | won | per $1 after fees |
|---|---|---|---|---|
| first | 74 | 67.7c | 57% | -19.1c |
| second | 77 | 67.7c | 66% | -5.2c |
| all | 151 | 67.7c | 62% | -12.0c |

Reading: a 65-72c price alone has no edge here; it needs about 70% wins to break even. The edge has to come from the
signal (buy the side the coin is moving toward, plus don't-chase). The live bot's 65c+ entries won 76% at 72c in the
calibration study, so the filter is doing the work. Next: the same table split by "moving toward" (signal agrees) vs not.

Method note: reading the winner from the last tick with <= 20-30 s left gives a false 28% win rate, because near the
close the losing side often has no ask and the winning side no bid, so coalesce(up_bid, 100 - down_ask) is null.
Use the last non-null mark (as band_check.sql does) or coalesce(up_bid, 100 - down_ask, 100 - down_bid, up_ask).

## 2026-11-29 ~09:15 UTC: 65-72c band split by the signal ("moving toward")

Same set as the 08:45 baseline (first 65-72c touch with 5-11 min left, held to the close, BTC/ETH/SOL/XRP/DOGE),
split by whether the coin's spot price moved toward that side over the previous 60 s:

| signal | half | n | avg price | won | per $1 after fees |
|---|---|---|---|---|---|
| moving toward | before 01:00 UTC | 24 | 67.5c | 54% | -22.7c |
| moving toward | after 01:00 UTC | 93 | 66.8c | 70% | +1.6c |
| moving toward | all | 117 | 66.9c | 67% | -3.4c |
| moving away / flat | before 01:00 UTC | 8 | 70.1c | 63% | -13.7c |
| moving away / flat | after 01:00 UTC | 41 | 68.7c | 49% | -31.9c |
| moving away / flat | all | 49 | 69.0c | 51% | -28.9c |

Reading: the signal is worth about +25c per $1 (67% vs 51% won), so keep it. Held to the close, even the signal side
is only break-even (-3.4c; +1.6c in the later, larger half), so the profit has to come from exits (+25% target,
break-even floor, -30% cut) and the don't-chase filter, not from the entry alone. No rule change. Halves are uneven
(32 vs 134), so the first-half numbers are noisy.
Next: the same split with don't-chase applied (side's price rise since the window opened under the limit).

## 2026-11-29 ~09:45 UTC: 65-72c band, signal x don't-chase

Same set as the 09:15 study, also split by don't-chase (maxRiseCents 0: the side's ask is at or under its price at the
window open; open = mid of the first logged tick with 14+ min left, a proxy for the bot's openUpCents):

| signal | don't-chase passes | n | won | per $1 after fees |
|---|---|---|---|---|
| moving toward | no (side already rose) | 122 | 66% | -3.7c (second half n=100: 69%, +0.4c) |
| moving toward | yes | 4 | 50% | -27.8c |
| moving away / flat | no | 44 | 48% | -33.8c |
| moving away / flat | yes | 7 | 57% | -19.6c |

Reading: with maxRiseCents 0, only about 4 of 126 signal entries in the band pass don't-chase (a side at 65-72c almost
always got there by rising from ~50c at the open). That is why the bot trades so rarely tonight (one buy in two hours).
n=4 says nothing about whether don't-chase adds edge. Loosening don't-chase was rejected earlier on its own replay, so
no change now. Next: replay maxRiseCents 5 / 10 / 15 on the live exits (target, floor, -30% cut), not held to close,
with 100+ entries, before any live test.

## 2026-11-29 ~10:15 UTC: don't-chase replay with live-style exits (maxRiseCents buckets)

Signal entries only (spot moving toward the side over 60 s), first 65-72c touch with 5-11 min left, BTC/ETH/SOL/XRP.
Exits replayed on the 2-second log: +25% target, -30% cut (filled 1c under), else held to the close. The break-even
floor and last-2-minute rules are not modelled. Bucketed by how far the side rose since the window open:

| rise since open | n | avg price | per $1 after fees | before 01:00 UTC | after 01:00 UTC |
|---|---|---|---|---|---|
| <= 0c (live rule, maxRiseCents 0) | 4 | 66.5c | -20.3c | -34.5c | -6.3c |
| 0-5c | 5 | 65.4c | +10.5c | n/a | +10.6c |
| 5-10c | 10 | 67.0c | -6.6c | -6.2c | -6.2c |
| 10-15c | 21 | 66.1c | -5.1c | -34.5c | -1.8c |
| > 15c | 68 | 67.1c | +0.4c | -10.9c | +2.8c |

Reading: no bucket clears the +3c benchmark with enough trades. The rise since the open does not sort winners from
losers (n=4-21 per bucket is noise). Loosening don't-chase would add ~100 trades at about break-even: more volume,
no proven edge. Decision: no change; don't-chase stays at 0 (it was rejected for loosening before as well).
The edge, if any, is in exits: next study is the break-even floor and last-2-minute rules added to this replay.

## 2026-11-29 ~10:45 UTC: exit replay with the break-even floor, hold-to-settle and last-2-minute rules

Same entry set as the 10:15 study, with no don't-chase filter: signal entries, the first 65-72c touch with 5-11 min left, BTC/ETH/SOL/XRP, n=112.
Exits replayed on the 2-second log in the order the live bot applies them:
- -30% cut, filled 1c under
- +25% target, unless the bid is 85c+ with 540 s or less left; then hold, and sell only if the bid drops below max(target, 85c)
- break-even floor: once +15%, sell if the bid falls back to +2%
- last 120 s: sell at any bid above the entry price
- otherwise settle

"Base" is target, cut, else settle.

| exit that fired | n | avg price | full rules, per $1 | base, per $1 |
|---|---|---|---|---|
| cut | 39 | 67.1c | -34.5c | -34.5c |
| floor | 22 | 66.3c | -4.9c | +1.3c |
| hold-to-settle exit | 14 | 67.6c | +20.7c | +22.0c |
| last 2 minutes | 4 | 68.8c | +40.0c | +22.1c |
| target | 33 | 66.2c | +22.0c | +22.0c |
| all | 112 | 66.8c | -2.5c (before 01:00 UTC -14.5c, after +0.2c) | -1.8c |

Reading:
- The break-even floor costs about 6c per $1 on the 22 trades it sells: they would have recovered and won more often than not. Over all trades that is about -1.2c per $1.
- The last-2-minute rule helps (+18c on 4 trades).
- Hold-to-settle is roughly neutral.
- n=22 for the floor is small, and the floor protects against the big give-backs the user flagged.

Decision: no live change now. Flag the floor for the 11:17 PT daily review. Option for a one-hour live test there: arm the floor at +20% instead of +15%, or set its fallback at -5% instead of +2%.
Next: replay those two floor variants on this set.

## 2026-11-29 ~11:15 UTC: break-even floor variants, full exit replay

Same setup as the 10:45 study (all live exits modelled), now n=118 (more windows logged). Variants of the floor (arm at +X%, then sell if the bid falls back to Y):

| floor | per $1 after fees | before 01:00 UTC | after 01:00 UTC |
|---|---|---|---|
| A live: arm +15%, sell at +2% | -3.7c | -14.5c | -1.4c |
| B: arm +20%, sell at +2% | -2.6c | -13.0c | -0.4c |
| C: arm +15%, sell at -5% | -4.0c | -15.4c | -1.7c |
| D: arm +20%, sell at -5% | -2.6c | -13.0c | -0.4c |
| E: no floor | -2.5c | -14.0c | -0.1c |

Reading:
- Arming at +20% is about 1c per $1 better than the live +15% in both halves. That is close to no floor at all.
- Selling at -5% instead of +2% doesn't help.
- Every variant loses money, so the entry, not the exit, is what keeps the strategy below break-even.
- Arming at +20% would have lost the floor's protection on the XRP Down trade (75c, peaked at 89c, +19%). That trade lost $2.34 and was the reason the floor exists, although the hold-to-settle floor now covers that case.

Decision: no live change. A ~1c difference is noise against the +3c benchmark, and the bot is barely trading, so a one-hour test would see 0-1 trades. I'll revisit it at the daily review with option B as the candidate.
Next: entry quality. Look for a feature that splits the 65-72c signal entries into winners and losers: spot move size, seconds left, the other coins' direction, and spread.

## 2026-11-29 ~11:45 UTC: slice-scan flag "12-15 PT", checked

- **Live:** 92 trades, 63% won, -12.5c per $1.
- **One afternoon:** 89 of the 92 were on Nov 27 (3 on Nov 28), so this is not a time-of-day pattern across days.
- **All early buys:** every one was bought with 10+ min left, so the early-buy rule (PR #192, maxSecondsLeft 599) already covers it.
- **High-confidence replay, 12-15 PT:** 3 entries (Nov 28 12:20 ETH Down target, 12:22 BTC Down target, 14:52 XRP Down cut), +$0.07 at a $1 base with live scales.

Decision: no time-of-day rule. The 19:30 UTC time-of-day study still checks every hour block across all days.

Other flags this run:
- 10-13 min and 50-64c: off by rule.
- DOGE/ZEC: paused.
- SOL and the Down side: 0.5x since PR #194.
- BTC: kept (the user's choice); the high-confidence replay has it at +7.9c, n 16.
- Wins too small for the losses: old-rule history. The current rules replay at an average win of +$0.26 vs an average loss of -$0.29. Track it on live trades.

Live trades since the 11:27 UTC change: 0. The 11:35-11:40 window had no 65-72c prices with 5-10 min left; all coins trended to 76-99c.

## 2026-11-29 ~12:45 UTC: entry quality, spread at entry (2-second log)

First 65-72c ask with 5-10 min left per market and side (BTC/ETH/SOL/XRP), held to settlement, no direction or calm filter:
- spread <=1c: n 143, 62% won, -10.2c per $1 after fees (halves +0.4 / -8.4 before fees)
- spread 2c: n 14, 86% won, +24.6c (one loss in half 1, n too small)
- spread 3c+: none
Reading: the spread is almost always 1c, so it can't split winners from losers. Without the toward-the-move and calm filters, 5-10 min entries lose ~10c per $1, which shows those filters carry the high tier.
Decision: no rule. Slice-scan flags (7 days, old rules) all handled: 10-13 min = medium/low tiers (0.5x capped 1.5%, token after a loss, low token); DOGE/ZEC paused; SOL/Down 0.5x; BTC kept (user); 12-15 PT one afternoon (11:45 note); wins-vs-losses tracked live.
Live since 11:27 UTC: 4 trades, 2 won, -$0.19 (high 2/1 -$0.16, medium 2/1 -$0.03, low 0).
Next: does the size of the move toward the side (last 3-5 min) split high-confidence entries? Bucket by move5 strength on the 2-second log.

## 2026-11-29 ~13:15 UTC: high-confidence entries by 5-min move toward the side (2-second log, new calm rules)
Entries: 5-10 min left, 65-72c on the side of the 15-min move, last-minute move <=2.6 bp AND swing <=5 bp (PR #212), held to settlement:
- 5-min move against the side: n 15, 67% won, -3.4c per $1 (halves +47 / -11, noisy)
- 0-5 bp toward: n 29, 76% won, +11.7c (halves +17 / +10.5)
- 5-10 bp toward: n 18, 72% won, +5.9c
- 10+ bp toward: n 7, 71% won, +7.3c
All calm+swing entries: n 69, ~+6c per $1 before fees. A 5-min move against the side is the only weak group, but n 15 with halves that disagree: no rule now. Watch it live; revisit at n 30.
Slice-scan flags (7 days, old rules) unchanged and all handled (see 12:45 note). Live since 11:27: 9 trades, 2 won, -$0.69; the 3 high losses were all calm-check misses (fixed in PR #212, live ~12:55; 13:05-13:10 window verdicts confirm own-price readings work).
Next: does the swing limit hold up live; compare medium-tier entries by prevSide strength.

## 2026-11-29 ~13:45 UTC: medium tier by last-minute swing (2-second log)
Medium-style entries (10-13 min left, previous window settled on the side, 65-72c, 5-min move toward <5 bp), held to settlement:
- swing <=5 bp: n 16, 63% won, -5.9c per $1 (halves +54 / -10)
- swing >5 bp: n 15, 73% won, +9.3c
All: n 31, ~+1.5c. The swing limit doesn't help medium (if anything the reverse, small n): keep it on high only.
Stall 13:06-13:44: no buys; 5-10 min window verdicts were 920x no 65-72c price on the move's side, 33x moved too much, 2x swing unknown. Quiet market, not a blocker.

## 2026-11-29 ~14:15 UTC: the 13:06-14:13 stall: would the "moved too much" skips have won?
First tick per market skipped by the calm check (5-10 min left, 65-72c on the move's side, moved 2.7-21.9 bp in the last minute), 12:56-14:10, settled:
n 11, 8 won (XRP/ETH/ETH/BTC/SOL/BTC/XRP/ETH), 3 lost (BTC/SOL/XRP Down in the 9:00 ET window, all one reversal). Held to settlement ~+4c per $1 before fees and cuts.
Reading: one hour, n 11, three losses from a single window: noise against the replay basis (calm <=2.6 bp n 56 +2.4c vs jumpy >5 bp swing n 26 -14c). No change; the calm rule stays. Re-check at the daily review with all live skips since 12:56 (n 50+).
Slice-scan flags unchanged (all handled). Live since 11:27: 8 trades, 2 won, -$0.70; no trades 13:06-14:13.

## 2026-11-29 ~14:45 UTC: fee-free (maker) buys: fill rate, and the 14:21 ETH miss
Live BUY decisions with an order since Nov 28 20:00: fee-free orders filled within 90 s in 20 of 24. The 14:21 ETH Down high-confidence order (67c, 1c under the ask) didn't fill in its 10 s; the fallback to a normal buy re-checks the rules first, and by then ETH's last minute had moved 5.3 bp, so it rightly didn't buy. ETH Down then fell 68% -> ~50% within a minute (a cut would have cost ~$0.18). No change: the re-check before the fallback is doing its job.
Stall 13:06-14:45: the "moving nowhere" fix (PR #219) is confirmed (0 of 1,646 ticks since 14:20); remaining skips are real (price off the move's side 395x, calm/swing 87x per 15 min).
Slice-scan flags unchanged, all handled.

## 2026-11-29 ~15:15 UTC: token bets after a loss vs full size; first high-confidence trade under the new calm check
- Token (10c) bets after a loss, live: SOL Up -$0.04, XRP Up -$0.01, BTC Down +$0.03 = -$0.02. The medium bets they replaced cost ~$0.18 each (~1.6x), so full size would have made about -$0.03: the token rule cost/saved ~1c so far. Too few to judge; keep.
- High confidence under PR #212 (calm move <=2.6 bp AND swing <=5 bp): BTC Down 15:08, 69% -> 87%, +$0.14 (move 1.0 bp, swing 4.7 bp at entry; fee-free both ways). High since the fix: 1 trade, 1 won. ETH 14:21 attempt unfilled (would have lost ~$0.18).
- Live since 11:27: 10 trades, 4 won, -$0.53; avg win +$0.12 vs avg loss -$0.17 (break-even needs ~59% wins at that ratio; actual 40%). The three high losses were calm-check misses before PR #212.
Slice-scan flags unchanged, all handled.

## 2026-11-29 ~15:45 UTC: medium tier by side; cheap-contract paper test stopped
- Medium-style entries on the 2-second log (10-13 min left, previous window settled on the side, 65-72c, 5-min move toward <5 bp), held to settlement after fees: Down n 18, 72% won, +4.7c per $1; Up n 18, 67% won, -2.6c; all n 36, +1.1c. The Down-side 0.5x scale (PR #194, from old-rule losses) works against medium here, but n 18 per side is too small: no change; revisit at n 40.
- Cheap-contract paper test (5-15c, 10-14 min left, hold to settle): out-of-sample now 139 buys, 11.5% won, -3.5c per $1 fee-free (was +10.1c at 109); the earlier gain came from DOGE/ZEC (both paused). STOPPED: no live test. Removed from the "continues" list.
- Live since 11:27: 12 trades, 6 won, -$0.35 (last 5 won); counting only trades the current rules would take (calm + swing check): 8 trades, 5 won, +$0.26.
Slice-scan flags unchanged, all handled.

## 2026-11-29 17:05 UTC: recheck of "no setups" skips (MISSED-HIGH) and the inflated last-minute move
Asked: "are you rechecking if this was correct too?" Recomputed the high-confidence test from raw log prices, independent
of the bot's own skip text (5-10 min left, no position, BTC/ETH/XRP, coin moved >4 bp one way over 15 min, ask on that
side 65-72%, last minute calm by the log: move <=2.6 bp, swing <=5 bp).
- "no 65-72 price on the side the coin moves toward": 0 wrong skips in 24 h. Spot-checked BTC 16:50-16:51 (Up 66-70%,
  BTC +5 bp vs window open): the bot's direction is the 15-min move vs the 1-minute candle (16:35 close 59977, 16:36
  close 60014), and BTC at 59967-59970 was below both, so "moving down": correct by the rule. Added MISSED-HIGH to
  bug_check.sql so this recompute runs every 15 min.
- "moved X bp in the last minute": 33 ticks in 8 windows where the bot said 3-9 bp but the log shows <=2.6 bp. Cause:
  calmReading takes the larger of the bot's own 60 s move and the candle move (apitrade.ts:619); the candles lag a few
  minutes, so that number is really a 2-4 minute move. Mostly right after deploys (12:50, 12:52, 13:06, 16:05).
  Replaying the 8 skipped windows with the real exits (+25% target, -30% cut, first touch on the log):
  4 targets (BTC 12:52, XRP 13:06, ETH 15:09, ETH 16:08), 4 cuts (ETH 12:50, ETH 14:21, XRP 15:51, BTC 16:05).
  About -5% of a stake per trade before fees: the candle term screened out losers as often as winners. No rule change
  (working rule 3). Open item: the skip text should say the move came from the candles (a few minutes), not "last minute".

## 2026-11-29 17:20 UTC: decision replay, every skip and take over the whole 2-second log (decision_replay.sql)
336 windows (BTC/ETH/SOL/XRP, Nov 28 20:12 - Nov 29 16:57 UTC), first entry per window and group, live exits
(+25% target, -30% cut, first touch on the log, else settlement), cents per $1 after taker fees, halves split 08:30 UTC.
| group | n | won | per $1 | half 1 | half 2 | verdict |
| A high taken (5-10, calm, not SOL) | 66 | 37 | -3.6 | +0.7 | -10.0 | NOT making money with these exits |
| B high skipped: not calm | 46 | 27 | -2.3 | +9.5 | -5.2 | skip ~ take: the calm filter adds nothing measurable |
| C SOL high (excluded) | 15 | 4 | -20.8 | -24.3 | -15.7 | skip right, both halves |
| D 5-10 skipped: 65-72 only against the move | 28 | 16 | -4.0 | +10.5 | -12.0 | skip right overall, mixed halves |
| E medium taken | 44 | 29 | +2.4 | +3.5 | -0.2 | the only positive group |
| F 10-13 skipped: previous window other side | 48 | 24 | -7.6 | -10.5 | -5.1 | skip right, both halves |
| G 10-13 skipped: moved 5 bp+ in 5 min | 80 | 42 | -5.6 | -4.0 | -6.7 | skip right, both halves |
| H 10-13 skipped: 65-72 only against the move | 50 | 18 | -16.0 | -20.8 | -14.2 | skip right, both halves |
Every skip filter is right (its group loses), the calm filter is neutral. The problem is the exits on high confidence:
the 66 high entries ENDED ON THE WINNING SIDE 50 times (76%, paid ~68%). Per $1 (fee-free maker entry):
- live exits (target, break-even lock, -30% cut): -1.6 (halves +1.9 / -6.7)
- -30% cut, no target/lock: +0.3; -40%: -0.1; -50%: +0.8; -60%: +2.0 (all ~0)
- no cut but target + break-even lock kept: -4.2 (worse: winners capped, losers ride to 0)
- hold to settlement, no exits at all: +10.7 (halves +4.8 / +19.4), 16 full losses of 66
Passes rule 3 (both halves after fees) only as a pure hold. That turns off hold-to-settle-with-floor and the
last-2-minute sale for high trades, which need the user's yes. Asked, not shipped.

## 2026-11-29 17:20 UTC: hold vs exits by high subgroup, and a $23 / $30 day (hold_sim.py)
Same 67 high + 46 medium entries; c per $1, hold (half 1 / half 2) vs live exits (half 1 / half 2):
price 65-68 hold +18.9 (+20.2/+17.9) vs exits -2.2; 69-72 hold +4.0 (-16.8/+24.8) vs -1.5; 5-8 min left hold +17.5
(+16.7/+18.2) vs +3.2; 8-10 min hold +8.6 (-6.8/+22.6) vs -4.1; BTC hold +10.7 (+11.2/+10.2) vs +0.1; ETH hold +2.8
(-15.7/+21.3) vs +5.1; XRP hold +23.0 vs -13.0. Holding beats the exits in every subgroup but ETH (mixed), so no
two-tier split yet (65-68 / 5-8 min are the strongest holds; 69-72 is the weakest; revisit with more data).
Medium held to the close: +10.5 (-5.4/+33.0) vs exits +1.9 (+1.7/+2.3): not stable, medium keeps its exits.
Balance over the 20 h (sizes as live: high 4.5%, 9% with hourBoost; medium 1.5%, token after a loss; no low tokens):
$23 -> old exits $22.07 (-4%, worst drop 15%); high holds $41.04 (+78%, worst drop 23%); high holds without
hourBoost $31.64 (+38%, worst drop 15%). $30 -> $28.72 / $53.47 / $41.22. One day, fills at the ask, no slippage.

## 2026-11-29 17:25 UTC: no-re-buy rule vs high-confidence setups (rebuy_sim.py)
High setups that came after a LOSING medium trade in the same window (blocked by no-re-buy): 12 of 13 won, held to the
close +34.8c per $1 (halves +24.7 n=7 / +46.5 n=6). After a WINNING medium trade: 5 of 7, +4.8c. All high: 51 of 67,
+11.4c. A losing early trade means the market moved against the early side and then back; a calm high setup after it
is the move confirmed. Shipped as rebuyHighAfterLoss (high only; medium/low stay blocked). n=13: watch it.

## 2026-11-29 17:58 UTC: more trades (volume) study, held to the close, 2-second log (~20 h)
Grid of time left x price x calm x coin, first entry per window, held to the close. Whole-rule tests (BTC/ETH/XRP):
R0 now (5-10m 65-72 calm) n=67 +11.4c (+4.8/+20.6), total +7.63 per $1-stake; semi-calm (move<=5, swing<=8) n=99 +5.3
(+0.8/+9.1) total +5.25; 65-76 semi n=109 +3.0; 3-10m semi n=110 +6.8 total +7.43; + late calm 73-82 n=112 +6.9
total +7.71. Loosening adds trades but each is weaker: total profit about the same. Windows R0 never enters (incremental):
semi-calm +0.3 (n=32), calm 3-5m +4.6 (n=14, -3.8 in half 2), calm 1-5m 73-82 +3.9 (n=26, -4.3 in half 2), 73-76 -2.8.
None holds in both halves: no change. R0 already picks the right windows on BTC/ETH/XRP.
Paused/excluded coins: DOGE high rule -23.5c (n=15), SOL -25.9c (n=16): stay out. ZEC EARLY (10-13 min left, 60-76% on
the side of the 15-min move, held to the close): n=49, 80% won, +20.5c (halves +16.4 / +24.1); calm-only n=24 +23.7c
(+24.3/+23.0). The only volume candidate that holds in both halves (~2.4 extra trades an hour). One day, ZEC is thin
(~$220-680 within 3c), and ZEC lost with the old exits: next step is the 5-day 1-minute data (zec_study.py) and, if it
holds, a small live test (medium size, held to the close) as the next single rule change after the hold-rule verdict.
ZEC early check on the 1-minute replay data: spot coverage only reaches ~0.5 days, where ZEC early 10-13m 60-76 held
was -0.3c (n=31, halves -3.9/+3.0): NOT confirmed. Needs more days (spot_fetch.py refresh at the daily review) before
any live test. Same data: BTC 5-10m 65-72 +11.9c, ETH -10.2c, XRP -11.2c without the calm filter (calm filter matters).

## 2026-11-29 18:45 UTC: same-window high trades (after ETH + BTC Down both lost at 10:15 AM PT)
67 high setups, 2-second log, held to the close: alone in its window n=22, 17 won, +12.7c (-3.8/+24.1); 2+ coins in
the same window n=45, 34 won, +10.7c (+2.2/+19.5) [first of the group +2.8c, 2nd+ +17.0c]. In 14 of 20 multi-coin
windows every coin had the same result: they win and lose together, so a bad window costs 2-3 stakes, but the group
trades are as profitable as single ones. No cap on same-window buys (would cut profit); the hourly hold review counts
a shared window as one result.

## 2026-11-29 19:40 UTC: time-of-day across 6 days (1-minute data, calm filter not available)
high-style buys (5-10 min left, 65-72% toward the 15-min move, held to the close), per $1 by PT block and day
(11-24..11-29): midnight-6 AM -8/-20/-0/-14/-0 (0 of 5 positive, -7.3c n=142); 6 AM-noon +43/+14/+8/+3/+1/+4 (6 of 6,
+6.3c n=140); noon-6 PM -19/-18/+15/-0/+10 (2 of 5, -2.3c n=162); 6 PM-midnight -53/-37/-2/-6/-2 (0 of 5, -20.5c n=144).
Early 10-13 min buys: midnight-6 AM -17.1c (1 of 5), 6 PM-midnight -15.6c (2 of 5), daytime ~0 to +3.4c.
Shipped as live tests: half size 8 PM-8 AM; weekday-morning halving off. The add-on test already runs 8 AM-8 PM only.

## 2026-11-29 ~20:45 UTC: medium tier, +25%/-30% exits vs holding to the close (live trades today)
Today's 9 medium trades (tier from the new trade `tier` field; settlements from Kalshi), dollars per trade estimated from cost:
- Exits (live): -$0.16 total. Holding every one to the close: -$0.64.
- Halves (first 4 by time / last 5): exits -0.20 / +0.04, hold -0.51 / -0.13. Exits better in both.
- Holding wins more on the 6 trades that settled on their side (+$0.79 vs +$0.39), but the 3 that reversed cost the full stake (-$1.43 vs -$0.43).
Reading: the medium tier keeps its exits (unlike high, whose 65-68% band held better). n 9, one day: revisit at n 30.
Data note: tick_log has no last-20-s rows for markets the bot isn't watching closely, so a settlement must come from Kalshi's market result, not from the log's last up_bid.
Next: per-tier live tally daily from the `tier` field; revisit medium hold vs exits at n 30.

## 2026-11-29 ~22:40 UTC: buying in the last minute (the user asked)
Favourite side with 25-60 s left, first tick per market and price band, held to the close, taker fee in (2-second log, BTC/ETH/SOL/XRP):
| band | n | won | per $1 | halves |
|---|---|---|---|---|
| 75-84% | 38 | 78% | -4.9c | -23.2 / +8.4 |
| 85-89% | 41 | 80% | -11.1c | -27.0 / -2.9 |
| 90-94% | 55 | 85% | -9.4c | -16.3 / -4.8 |
| 95-97% | 55 | 96% | +0.05c | -5.3 / +3.9 |
| 98-99% | 81 | 99% | +0.2c | +1.4 / -1.0 |
Reading: the last-minute price is already accurate; 75-94% loses in both halves (except 75-84 h2), 95-99% is break-even with a tail (one upset = 25-50 wins). An hour live (5-10 trades) cannot separate a 1c edge from luck, so no live test: added as paper rule C in paper_addons.sql (95-98%, 25-60 s left). Revisit at 100+ paper trades.

## 2026-11-29 ~23:15 UTC: thin markets (the user, after BNB gapped past its cut twice): does a wide spread at entry predict losses?
Order-book depth isn't in the 2-second log; the bid-ask spread at entry is the proxy (wide = thin). Replay, BTC/ETH/SOL/XRP, first entry per market, high held to the close, medium with the live exits, fees in:
| tier | spread | n | won | per $1 | halves |
|---|---|---|---|---|---|
| high | 1c | 80 | 74% | +6.4c | -2.1 / +14.1 |
| high | 2c | 14 | 86% | +21.5c | +17.4 / +24.5 |
| medium | 1c | 56 | 66% | +4.1c | +5.8 / +2.3 |
| medium | 2c | 4 | 25% | -18.9c | (n 4) |
Reading: the four main coins are almost always 1-2c wide and a 2c spread doesn't hurt high (n 14, both halves positive); medium 2c is n 4, noise. No spread filter for the main coins. The gaps are a thin-coin problem (BNB): handled by the trial's $0.50 cap and the hourly keep/drop review; NEAR/HYPE/BNB aren't in the replay window yet (trial since 21:47 UTC). Revisit with their trial ticks after a day.
Next: trial-coin spreads and gap-past-cut rate after 24 h of trial data.

- 2026-11-30 01:12 UTC: monitor fixes. (1) bug_scan.py OFF-RULE now knows the add-on window (180-290 s); the first add-on trade (XRP Down 4:56 PM) read as off-rule. (2) anomalies.py BLOCKED daily-loss line now counts from midnight PT like the bot (runner daySinceSec); it summed the activity feed's last-24-hours "today" (-8.17 vs the bot's -2.64) and claimed a block that wasn't there. Open question: XRP 5:06 PM copies read "moved 23.9 bp in the last minute" while the log's spot moved ~3-5 bp; that over-reading blocks (safe side) but may hide trades. Look into the reference price it uses.

- 2026-11-30 02:20 UTC: decision_replay.sql rewritten to run (36 h, hash joins, no correlated subqueries). Results (per $1 after fees, old exits / held): A high taken 95: -6.2 / +7.5 (hold right). B not-calm skipped 81: -5.6 / -15.1 (skip right). C SOL 23: -14.3 / -12.5 (skip right). E medium 63: -0.1 / -0.1 (flat). F/G/H skipped 10-13: all negative (skips right). **D skipped: 65-72 only AGAINST the 15-min move, 5-10 min left: 48, exits +4.7 (+10.5 / +3.2), held +29.9 (+18.2 n10 / +32.9 n38), 43 of 48 settled won; every coin positive (BTC +13.5, ETH +44.4, SOL +19.0, XRP +45.5); calm +20.0, not calm +39.0.** A 90% win rate at 65-72% prices is implausibly strong and live high trades win 3/7 vs the log's 75%, so the log's asks may be optimistic (stale vs fills). Added as paper rule D in paper_addons.sql; next: check live-fill vs log-ask gap on the 7 live high trades, then a $0.50 capped live trial if paper agrees.

- 2026-11-30 04:15 UTC: live-vs-log gap check. High-confidence trades held to the close since 17:30 UTC (verdict "high confidence", not the against trial): 11 trades, 6 won (55%); main coins only 7 trades, 4 won (57%), -$1.15 (the Level 9 XRP loss is -$2.24 of it). The "44%" in the 25-trade summary mixed in high trades sold under the old exits. Fill vs logged ask on these buys: 64-71% fills against 65-70% asks, within 1-2 points either way, so fills are NOT the gap. 57% of 7 vs the log's ~75% is within one standard deviation (~16 points at n 7): no evidence yet that live differs from the log. Keep judging at 8+ trades (hold test) and over the next 10 (Level 1 if under 55%).

- 2026-11-30 04:32 UTC: HOLD-TO-CLOSE TEST at 8 main-coin high trades (since 17:30 UTC): 5 won / 3 lost, -$0.91 held (the Level 9 XRP loss is -$2.24 of it). Old exits on the same 8 (target +25%, cut -30%): about +$0.18. Per $1: held about -6c, exits about +3c. The pre-set reversal test (live loses money AND exits better over 8+) trips, but working rule (3) needs the change to hold on the 2-second log in both halves, and the log says the opposite (36 h, 95 calm high setups: held +7.5c per $1, halves -2.2 / +13.2; old exits -6.2c, halves -2.5 / -9.7). 8 live trades vs 95 on the log: KEEP holding, tell the user, re-test at 15 live trades (reverse then if live still trails by 5c+ per $1).

- 2026-11-30 06:00 UTC: LATE CUT for high trades (user, after XRP Down 9:37 PM lost in the last 2 minutes: "2 whole minutes ... enough time to react"). 60 h log, 106 calm high setups held to the close: +4.3c per $1 (halves -2.7 / +4.5). Rule "in the last W seconds, sell if the bid falls to k x paid": W 240 k .6/.7/.8 -> -1.5/-2.7/-2.9; W 180 -> -0.1/-1.3/+0.1; W 120 -> +0.2/-0.1/-0.5; W 90 k .7 -> +0.2. Every variant below holding; of the trades it would sell, 1 in 3 to 1 in 2 still won (e.g. W 180 k .7: 44 sold, 17 would have won). Late dips near the line flip back too often. REJECTED. Next idea to test: skip high entries where the coin is very close to the window's line (small distance in bp) even at 65-72%.

- 2026-11-30 06:10 UTC: MORNING STUDY on 1-minute data (scripts/monitor/morning_study.py, Nov 23-29, high setup approximated: 5-10 min left, toward the 15-min move, ask 65-72%, |1-min move| <= 2.6 bp, no SOL, held). 3-9 AM by day: Nov 25 5/8 -12c, Nov 26 12/18 -5c, Nov 27 4/5 +17c, Nov 28 7/11 -9c, Nov 29 11/13 +20c; all 5 mornings 39/55 (71%) +1.0c per $1. By block: 09-12 best (33, 82%, +17.5c), 15-18 +7.2c, 00-03 -30c, 18-21 -24c. Whole week on 1-min data: 285 setups, -6.8c per $1 (the 2-second log's last 2 days: +4 to +7.5c). DISTANCE FROM THE LINE filter: farther is not better (6-10 bp: 104, 59%, -17c); every "2+/3+/4+/5+ bp" filter negative in both halves: REJECTED. Recommendation to the user: keep the 3-9 AM Level 12 (x1.3) as the test, hold the climb to 40% until mornings prove out.

## 2026-11-30 06:30 UTC: win-rate filters for HIGH (1-min data Nov 23-29, n 285, held to close, per $1 after fee, halves older/newer)
- All high setups: 65% won, -6.8c (-8.5/-5.2).
- Losing in BOTH halves: coin already moved 10+ bp in 15 min (59-62% won, -12 to -16c); 9 PM-3 AM PT (55%, -22c); ask 69-72% (63%, -13c); 5-min move reversing (59%, -17c); Down side (60%, -14c, 2nd half much worse).
- Best candidates (both halves positive): 15m move <10bp + ask 65-68%: n 68, 76% won, +13.0c (+16.2/+10.7), ~10/day. Adding "not 9 PM-3 AM": n 53, 81% won, +20.0c (+32.8/+12.9), ~7.6/day.
- Caution: 3-9 AM with 15m <10bp only n 22, 64% won; several filters tried (overfit risk). Next: confirm on the 2-second tick_log (rule 3) before shipping; one change at a time (climb went live 06:15 UTC).

## 2026-11-30 12:20 UTC: why live HIGH wins 48% (25 trades since Nov 29 17:30 UTC)
- Live by entry price: 64-66% n 14, 9 won, +$0.61; 67-68% n 5, 3 won, -$2.39; 69-72% n 6, **0 won, -$4.35**. XRP n 8, 3 won, -$3.35.
- 69-72% all day: 1-min week n 140, 63% won, -13.1c (halves -20.6/-5.5); 2-sec log n 52, 69%, -3.9c (-5.8/-2.2): negative in both halves of both sets and 0/6 live. The high filter already caps 68% outside 3-9 AM.
- Mornings only, 69-72%: 1-min n 27, 70%, -2.6c (halves -23.0/+27.3, mixed); 2-sec n 9, 100%, +39.9c. Mixed, so a morning cap doesn't clear rule 3 yet.
- Next single change (after the exits switch of 11:50 UTC has been watched live): cap high at 68% all day if the next morning's 69-72% setups keep losing live. Today's morning: ETH Up 70% (3:50 AM) lost -$0.48.

## 2026-11-30 12:45 UTC: 90-second calm look-back (after the 3:50 AM PT ETH Up 71% loss)
Question: the ETH buy was "calm" only because a 5.8 bp jump sat ~61 s back, just outside the 60 s look-back. Would also
requiring calm over 90 s (move <=2.6 bp, swing <=5 bp) help? 2-second log, 4 days, BTC/ETH/XRP, first high setup per market
(5-10 min left, toward the 15-min move, 65-72%, calm 60 s), held to the close, per $1 after the taker fee.
- Calm over 90 s too: first half n 42, 34 won, +18.4c; second half n 40, 24 won, -14.8c.
- Jump 60-90 s back:   first half n 29, 21 won, +3.6c;  second half n 39, 25 won, -8.5c.
Verdict: REJECTED. The 90 s filter helps in the first half and hurts in the second (rule 3 needs both). Side note: both
groups lose in the recent half (-14.8 / -8.5), i.e. the high band itself has weakened lately, which matches the live
69-72% result (0/6); the morning 68% cap remains the next candidate change.

## 2026-11-30 13:15 UTC: high buys, fee-free waiting order vs taking the ask (live, 3 days, first high BUY per market)
- Waiting order, filled: n 17, 9 won, -21.3c per $1 gross. Waiting, never filled: n 4, 2 won (-26.5c had it filled).
- Taker order, filled: n 5, 1 won, -71.4c. Taker, not sent (price moved): n 2, 1 won.
Verdict: no change. Missed fills are not costing wins on balance (the unfilled ones would have lost about as much), and
the taker sample is tiny. The real problem is the tier: live high (5-10 min) n 43, 49% won, -26.0c per $1, halves +4.3 /
-31.6 (slice_scan 7 days); the log replay's recent half also loses (-8.5 to -14.8c). Next: find what changed in the recent
half (coin, hour, 15-min move size, market spread) before touching entries.

## 2026-11-30 13:30 UTC: calm-check jitter between server copies (BTC Up 69% 5:24 AM PT, ETH Up 71% 3:50 AM PT)
Both buys went through on one copy's "calm" while copies 2 s either side read 3.0-6.0 bp (sample timing at the 60 s edge).
Would a steadier reading (largest move against every log spot 54-68 s back <= 2.6 bp) pick better high trades? 4 days,
BTC/ETH/XRP, first high setup per market, held, per $1 after fees:
- steady calm: first half n 23, 17 won, +5.6c; second half n 24, 12 won, -30.0c.
- borderline (the jitter cases): first half n 32, 24 won, +7.6c; second half n 41, 29 won, +1.3c.
Verdict: REJECTED. The stricter reading does worse in both halves; borderline-calm setups are not the losers. Calm itself
isn't separating winners here (consistent with the 90 s test). Bug check CALM-MISS widened to the 54-68 s band.

## 2026-11-30 14:50 UTC: late rule (paper B) on the full log, hold vs cuts
n 143 first setups per market (4 days, BTC/ETH/XRP, 1-5 min left, toward the 15-min move, 73-82%, calm 60 s), per $1 after fees:
held -1.1 / -2.6; cut -15% -0.2 / +2.3; cut -20% -1.2 / +0.3; cut -30% -1.0 / +0.6. Paper B's +9c came from the 22 markets
the live high rule didn't enter (a biased subset). Verdict: no real edge; live trial moved to the exits (late.hold false).

## 2026-11-30 17:40 UTC: shrinking gap losses (user's item 2)
Gap frequency (2-second log, 4 days, BTC/ETH/XRP/SOL 15-min, bid 15-85%, a 15c+ jump between consecutive ticks), per
1,000 ticks by Pacific hour: baseline ~1.5-3; spikes at 4 AM 6.4, 9 AM 5.7, 10 AM 5.1, 2 PM 4.8, 3 PM 4.3, 8 PM 4.4.
Test A, skip a buy when the market jumped 8c+ in one tick in the prior 3 min (first high setup per market, +25% target /
-20% cut, per $1 after fees): jumpy -0.6 / -3.4 (n 33/39) vs quiet -5.0 / -3.2 (n 40/37). REJECTED (no difference).
Test B, skip the gap hours (4, 9, 10, 14, 15, 20 PT): gap hours -8.9 / -10.9 (n 17/17, 21 of 34 won) vs other hours
-0.4 / -3.2 (n 60/66). Gap hours are worse in BOTH halves. PROPOSED for whenever high confidence resumes: skip those hours
(as part of its $0.25 one-hour restart trial). No live effect today (high is paused). Note: on the log the -20% cut
averages about -23% at the sale; live sales averaged -53.5% historically because of fills during fast moves and the old
-30% cut, so live losses should shrink with the -20% cut, but fills in a gap are the real limit.

## Dec 1, 10:13 AM PT strategy check
Live 15-min-before crypto/daily favourite: n=25, 96.0% won vs 93.1% price (low -12.6, high +6.2), +0.48c; collecting (25/50).
The "15m" timing DROP line (n=70) mixes in the already-dropped metals/oil part (n=33, 78.8% vs 92.5%), so no new action.
Underdog (all-time): 3-4% n=47, 4.3% vs 3.6%, +2.9c; 11-15% n=65, 9.2% vs 12.5%, -17.1c; both collecting toward 100.
Hourly favourite (money-maker, 1c): 9:45 AM BTC up at 89% lost; 28 of the last 31 won; it stays at 1c.
slice_scan LOSING flags are all main-bot setups that are off (high paused, medium/low off), so they are already handled. No new test.

## 2026-12-02 9:00 AM PT — money-maker drift filter (the user: why did the 8 AM bet lose?)
Live hourly-favourite trades (bought 80%+), n=47, 5 lost. Coinbase 1-min closes: Bitcoin's 5-min move toward the strike
before the buy, as a share of the gap to the strike. The 8 AM loss had 0% drift at buy time (the $300 climb came after).
Skip if drift >= 30% of the gap: skips 12 (2 lost, 10 won); kept 35 (3 lost). Rough money: avoids ~2 bets lost, forgoes
~0.8 bets of wins. Too few losses to judge (5); not shipped. Re-check at 100 trades (paper only).

## 2026-12-02 11:00 AM PT — last-seconds longshots (the user's gold 0.3% example)
Kalshi public trades, last 24 h, 15-minute gold and EUR/USD (BCH/ADA/TON returned no settled markets): the first trade
at 1-3% in the final 5-35 s of each market, held to settlement. n=94, won 5 (5.3%) vs avg price 1.9%; Wilson low 2.3%
(> price); about +68c per $1 after taker fees; halves 2/47 and 3/47 won. One day, 5 wins: needs live fills to confirm.
1-cent test built (closeFavExtra, 17 series, 5-35 s, 1-3%), merged, waiting on the user's go to deploy.

## 2026-12-02 evening: hourly favourite deep replay (31 days, Nov 2 - Dec 3; scratchpad conf2/, swing/)
- Bot rule (strike within 2%, price nearest 92.5c, 15 min left): BTC 590-599 bets, 94.3% won at 92.9c avg, +1.0-1.1c per $1 (halves +1.1 / +1.1).
- Ladder width (90%->10% strike distance / level) < 0.55%: 97.1-97.5% won, +4.0 / +4.7c; >= 0.55%: 90-92.5% won, -3.5 / -0.9c. Cut chosen post hoc. Out of sample on ETH/SOL/HYPE/BNB: NOT confirmed (rule loses there; HYPE -9.5c). Shipped as "calm full, jumpy 1c" (PR #412), BTC only.
- Streaks: runs test z=+0.71 (no clustering); 94.9% won after 8+ wins. No streak sizing.
- Entry time 20/15/10/5 min: differences within noise (SE ~1.4c per half); width split only works at 15 min.
- Fill slippage: a +1c retry fills ~61% of misses; narrow hours stay +3.0 / +3.6c per $1. Shipped as retryUpCents 1.
- Exits: stop-loss and take-profit (98c, 99c, +2c, +5c) all worse than holding in narrow hours (bid touched 99c in 558/590, 557 won). Not shipped (the user agreed).
- Swing trading cheap strikes (216 variants, momentum and mean reversion, buy ask / sell bid, fees both sides): no robust rule; cheap strikes win less than their price (5-10c: 4.1% vs 6.0c). Round trip costs 16-28% of stake at 5-25c.

## 2026-12-03 7 AM PT: near-close favourite (90-99.9%, last 5-35 s) on the 17 longshot series, Nov 30 00:00 - Dec 3 6 AM PT
n=2229 bets rebuilt from Kalshi public trades (first trade in the window at 90-99.9%), per $1 after fees, halves by time.
- By price: 90-93% -2.8c (88.7% won), 93-96% -4.9c, 96-97% -2.2c, 97-98% -1.0c (halves +0.6/-2.5), 98-99% +0.7c (+0.7/+0.8), 99%+ +0.5c (+0.6/+0.3).
- Stability (this side's price 60-120 s before): already 95%+ -> 99.1% won, +0.4c (+0.4/+0.4); was 80-90% -> 88.3% won, -6.9c (-5.3/-8.6); jumped 1-5 pts in the last ~min -> -4.5c both halves.
- Streak/time of day/seconds left: nothing consistent.
- Best rule: 97%+ AND already 95%+ 1-2 min before: n=1214, 99.59% won vs 98.91% avg price, Wilson low 99.04%, +0.61c per $1 (halves +0.8/+0.4), 5 losses. Fragile: +0.5c worse fills -> +0.2c, +1c -> -0.14c.
- Next: paper test of that rule (paper_longshot.py --fav prints STABLE line) before any real money.

## 2026-12-03 4:05 PM PT: steady-favourite variants (paper_ideas.py, Nov 30 - Dec 4, 17 longshot 15-min series, per $1 after fees, trade prices)
- S-base 97-99.9%, 5-35 s left, 95%+ a minute before: n=1408, 99.5% won vs 98.8% price, +0.59c per $1 (halves +0.95 / +0.22).
- S-cap same, capped at 99.5%: n=1218, 99.4% vs 98.7%, +0.66c per $1 (halves +1.08 / +0.23). Same total, fewer bets, a little more per $1.
- S-early 97-99.5% bought 60-120 s left, 95%+ 2-4 min before: n=1401, 98.8% vs 98.4%, +0.25c per $1 (halves -0.21 / +0.71). Worse, and mixed halves: not worth it.
- Live $2 fills so far: 1 of 6 filled in full (21% of contracts): size, not the edge, is the limit here.

## 2026-12-04 ~1:05 AM PT: money-maker by side ("stays above" YES vs "stays below" NO)
Trigger: paper H-* picks since Dec 3 lost only on YES (YES 10/17, NO 31/31). Real money-maker (last 100 settlements): NO 13/13, YES 7/7.
Replay (hourly_fav_scan.py, KXBTCD, Nov 24 09:00 - Nov 28 02:00 UTC, rate-limited so 78 hours, not 240):
YES 41 trades, 92.7% won vs 92.3% price, -0.6c per $1; NO 37 trades, 94.6% won vs 92.7%, +0.9c per $1.
Verdict: gap well within noise (2-3 losses each side). No change. Re-check on a longer replay before any side filter.

## 2026-12-04 1:40 PM PT: money-maker stop-loss study (after the 11:45 AM loss)
stop_study.py on the live-rule replay (hourly_fav_scan logic, KXBTCD, 15 min before the hour, 90-95%), interim n=70 hours (69 won, 1 lost); sell at the first minute our bid's low reaches the stop, filled at min(stop, close) - 1 pt, taker fee.
Per $1 after fees: hold +5.2c; stop 85% -5.4c (34 stopped, 33 would have won); 80% -5.4c; 75% -4.5c; 70% -4.1c; 60% -3.4c; 50% -0.8c; 40% -0.2c; 30% -0.1c.
Half the winners dip to 85% before the close. Every stop is worse than holding. Kept: hold to the close. Replay continues to 336 h for more losses.
11:45 AM bet path: bought 95%, bid never above 94% (no profit to take), 78% at 11:48, 60% at 11:50, back to 89% at 11:54, 41% at 11:57, 0% at the close (BTC $48,637 vs $48,700).

## 2026-12-06 5 AM PT: money-maker confidence score (the owner, after Bitcoin's drop)
31-day replay (conf2/rows.json, 595 BTC hours with features) + Coinbase hourly closes. Win rate / per $1 after fees, halves by time:
- Ladder width < 0.55%: 97.3% (+3.7c; +3.4 / +4.1). >= 0.55%: 91.3% (-2.8c; -3.4 / -2.4). Strongest and stable.
- Bitcoin 24 h / 6 h move toward or against our side, 24 h absolute move (crash size), 24 h volatility: non-monotonic, halves disagree; no usable signal.
- Last-hour move >= 0.5% toward our side: 90.1% (-4.1c; -4.9 / -3.3), n=81; adding "quiet last hour" to the width score lowered total money (+$463 vs +$534), not used.
- Sizing sim: $50 always +$121; $50 narrow / $1 wide +$534 (halves +$291 / +$242).
- Live losses' widths: 0.86, 1.40, 0.48, 0.96, 0.44, 0.73, 0.76% -> 5 of 7 wide.
Shipped: untilLoss.jumpyCents 100 ($1 in wide hours).

## 2026-12-06 5:30 PM PT — trend vs the money-maker side (after the 4:45 PM $50 jumpy loss)
Owner's question: "Bitcoin is not doing well, we shouldn't have bet yes". 31-day replay (conf3/rows_feat.json, 599 hourly bets, halves by time).
- 24 h trend: no edge. YES while BTC down >0.3% over 24 h lost 4.8% (n=168); NO while down lost 4.5% (n=178).
- 6 h trend: against it lost 6.6% vs with it 5.2% overall; in jumpy hours against 6 h 10.7% (n=131, -4.9c) vs with 6.9%.
- Chasing the last hour in jumpy hours: 1 h move >0.5% toward our side lost 11.7% (n=60, -6.0c per $1; halves 11.1% / 12.1%) vs 6.1% when the move was against our side.
- Calm hours: no trend problem (against 6 h lost 1.0%, with 3.1%).
- Dec 6 4:45 PM bet: YES above $46,300 in a 1.10% jumpy hour right after a +1.36% hour (45,770 -> 46,390); settled 46,126, -$50.25.
Shipped (owner request): untilLoss.jumpyChase { minMovePct 0.5, maxCents 1000 } ($10 cap in that case).

## 2026-12-07 3:15 PM PT — hour mix and win streaks (owner: "how many wins does it take to say with high confidence we will be on that streak?")
31-day replay (conf3/rows_feat.json, 599 BTC hours, after fees; scripts/monitor/streak_study.py).
- Hour mix: calm (<0.55%) 49%, 97.3% won, +3.7c per $1 (halves +3.4/+3.9); jumpy 0.7-1.2% 23%, 93.5%, -0.6c (-0.0/-1.1); other jumpy 28%, 89.7%, -4.5c (-6.7/-2.3).
- Streaks: 34 losses; wins before each loss median 10, mean 16, range 0-54; reach 4+ 82%, 8+ 56%, 10+ 53%, 15+ 38%.
- Next-bet win rate by wins in a row before it: 0-3 95.4% (n=130), 4-7 90.6% (n=96), 8-11 94.7% (n=75), 12+ 95.0% (n=298). Calm-only: 100 / 98.4 / 92.1 / 97.2%. No streak effect; hour type is the signal.
- Sizing sims (31 days): calm $50 / else $1 +$534 (+$16.7/day, worst day -$50); live (calm $50, band $25, other $1) +$516; owner's streak plan ($1 wins 1-4, $75 wins 5-8, $5 after) -$239 (worst day -$125); same plan calm-only +$230; flat $50 +$134.
Not shipped (sizing is the owner's call). Told the owner; suggested band back to $1 and any extra size on calm hours. Design: Insights cards (hour mix, streaks, next-win predictors, plans).

## 2026-12-13 ~2:20 AM PT: slice-scan flag "side up" on the money-maker (7 days)
slice_scan.py 7 (143 KXBTCD bets): up 50 bets, 46 won (92%), -$216.36; down 93 bets, 86 won (92%), +$400.40.
Same win rate on both sides; the dollar gap is one bet: the Dec 12 8:45 AM Sweet spot loss ($340.96, already handled by
the owner's balance-share rules, rules-log Dec 12 ~9:55 AM). Without it up is +$124.60. Matches the Dec 4 31-day replay
(no side edge). Other losses this week: 10, all $0.98-$23.85; Dec 13 12:45 AM up at 96c is the sticky retry (95 + 1).
micro_tally.py 24: no live micro tests. Decision: no change, no new loss pattern.

## 2026-12-13 ~6:15 PM PT: money-maker bets bought at 96% (the sticky retry, hiCents 95 + retryUpCents 1)
Live KXBTCD bets since Nov 30 (activity historyDays=30), per $1 after fees: bought 85-90% 31 bets, 27 won, +7.4c;
90-95% 229 bets, 216 won, +1.5c; 96% 11 bets, 9 won, -5.9c. Both losses were today (12:45 AM -$18.69, 5:45 PM -$52.29),
both "up". At 96% break-even needs about 96.4% wins; 2 losses in 11 has about a 7% chance if the true rate is 96%.
Weak evidence (small n), but the payoff is thin by design: a win pays ~4c per $1, a loss costs $1.
Suggestion for the owner (not shipped, this session can't push): retryUpCents 1 -> 0 (retries stay at 95% max).

## 2026-12-14 ~10:15 AM PT: money-maker up vs down, live 30 days (after the 9:45 AM up loss, -$24.62)
Live KXBTCD bets bought 85%+ since Nov 30: up 100 bets, 91 won (91.0%) at 92.1% avg price, -6.9c per $1; down 182, 171
won (94.0%) at 92.3%, +6.6c. Halves by time: up 91.5% / 90.6% (price 92.1% both), down 92.6% / 95.5%.
Up runs about 1 point under its price in both halves, but the up-vs-down win-rate gap is z about 0.9 (not significant);
the per-$1 gap is mostly bet size (big losses landed on up bets). The 31-day replay (599 hours, Dec 4/6) found no side
edge. Decision: no change, keep watching; revisit at 200 live up bets.
