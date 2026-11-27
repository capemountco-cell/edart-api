# Rule changes

The automatic rule check (`scripts/tune.ts`, every 6 hours) adds a line here
each run: what changed and why, with the replay's numbers, or "kept".

- 2026-11-26 00:05 UTC: **changed** minReturn 0.15 → 0.2. Last 48 h replay: $119.89 vs $82.21 (older half -$9.81 vs -$21.49, newer half $39.70 vs $13.69), 427 trades.
- 2026-11-26 00:15 UTC: **changed by hand (user asked)** kellyFraction 1 → 0.5. In both 48 h replays it beat full Kelly in both halves ($110.17 vs $82.21 in the 00:05 run) and cut the worst drop from about 40% to about 20%.
- 2026-11-26 00:20 UTC: **changed** exitMarketWeight 0 → 0.25 (new rule: a held position is valued partly by the market's own price, so trades going wrong are sold sooner by how far the market disagrees). Last 48 h replay: $116.16 vs $98.16 (older half $1.55 vs -$2.01, newer half $24.62 vs $10.17), worst drop 19%. A fixed stop-loss lost money in every setting ($73-82).
- 2026-11-26 06:45 UTC: **changed by hand (user asked to trade with limited risk)**: only buy with the coin's 15-minute move, no new buys 6am-12pm Eastern, at most $2 a buy, no buys once the day is down $6 (user set). 7-day replay, six coins, $90 start: $111.39 (older half -$11.20, newer half +$32.59, worst drop 26%) vs $60.57 for the previous rules (worst drop 74%); still negative in the older half, so not a proven edge.
- 2026-11-26 10:45 UTC: **changed by hand (user asked)** maxBetCents 200 → 1000 ($10 a buy). The 25%-of-balance ceiling (maxBetFraction) and the $6 daily loss limit stay.
- 2026-11-26 23:55 UTC: **changed by hand (user asked)** manualMode false → true, takeProfit 0.5. Monemetrics buys nothing on its own; the user trades by hand and it only sells a held position once its bid is 50% over the price paid (a standing sell rests there). No early sells, no loss cutting.
- 2026-11-27 00:20 UTC: **changed by hand (user asked to learn by trading, accepting the risk)** manualMode true → false, bounce {fromCents 30, toCents 35, betCents 100, minSecondsLeft 300}, takeProfit 0.5: buy $1 of a side at 30-35c with 5+ minutes left, once per market, sell only at +50% (standing sell), else hold to the end; the $6 daily loss limit stays. Backtest on ~11,700 markets (30 days, 6 coins) before turning it on: reached +50% in 63%, went to $0 in 36%, -13c per $1 after fees. Live results to be compared with that.
