import { dayBraked } from "@/lib/daybrake";
import { kalshi, type KalshiCredentials, type ZecMarket } from "@/lib/kalshi";
import { coinbaseSpotSigma, markHighBuy, priceNear, place, roundOrderId, spotFallback, type Order } from "@/lib/apitrade";

/**
 * LOOSER 15-MINUTE LIVE TEST (the owner, Dec 17 3 AM PT: "always do paper trading and this + live trading just limited
 * risk"). With 5-10 min left in a Bitcoin 15-minute round, buy the side priced 65-72c (the favourite: Bitcoin is on that
 * side of the opening price) and hold it to the close. None of the strict test's extra filters (calm minute, ask cap,
 * 15-min move). Replay Dec 8-17 on the bot's own prices, settled by Kalshi: 232 rounds, 72% won at 68c, +4.0c per $1
 * after fees; Dec 8-10 lost (worst day -4.7 bets' worth), Dec 11-17 won. Limited risk: betCents a round, one bet per
 * round, no new bets once today's (Pacific) 15-minute Bitcoin results are down maxDayLossBets bets' worth, never under
 * the balance floor or during a safety stop. Bought inside the high-confidence window, so the main bot holds it to the close.
 */
export const LOOSE15 = {
  // Dec 17 7:10 AM PT ended (paper only). Dec 17 2:15 PM PT (the owner: "Put looser 15 rule live"): live again from `since`
  // until Dec 24 midnight PT. $1 a round until the test's real results since `since` have been down $1 at any point, then
  // $0.25 a round for the rest of the test. No new bets once the day is down $3.
  // Dec 17 3:15 PM PT (the owner: "let's simply keep 15 min to paper trading for now"): ended again; paper only.
  since: Date.parse("2026-12-17T22:15:00Z"),
  until: Date.parse("2026-12-17T23:15:00Z"),
  series: "KXBTC15M-",
  fromCents: 65,
  toCents: 72,
  minSecondsLeft: 300,
  maxSecondsLeft: 600,
  betCents: 100,
  smallBetCents: 25,
  dropAfterCents: 100,
  dayStopCents: 300,
} as const;

/**
 * BAND55 15-MINUTE LIVE TEST (the owner, Dec 18 6:15 AM PT: "Let's go live with this with $0.25 then $1 if it keeps winning
 * in an hour"). The paper Band55 rule went live: with 5-10 min left in a Bitcoin 15-minute round, buy Up if its ask is
 * 55-80c, else Down if its ask is 55-80c, and hold to the close. Paper since Dec 18 1:15 AM PT: 13 won, 5 lost, $3 to
 * $4.08 by 6 AM PT (a small sample; a 14-day test found 15-minute favourites win about what their price says). $0.25 a
 * round; from an hour after `since`, $1 a round while the test's real results since `since` are ahead, back to $0.25
 * whenever they are not. No new bets once the day is down $2. Ends `until` unless renewed.
 */
export const BAND55 = {
  label: "band55 15-min test",
  since: Date.parse("2026-12-18T14:20:00Z"),
  // Dec 18 5:50 PM PT (the owner: "Why is this still there go to paper it's performing so badly", live 20 of 30 won,
  // -$2.85): Band55 stops betting real money; its paper account keeps running.
  until: Date.parse("2026-12-19T01:50:00Z"),
  series: "KXBTC15M-",
  fromCents: 55,
  toCents: 80,
  minSecondsLeft: 300,
  maxSecondsLeft: 600,
  // Dec 18 7:18 AM PT (the owner: "shouldn't we get live data on this tied to small bets $0.25?"): no raise to $1.
  // Dec 18 7:50 AM PT (the owner: "Yes raise Band55 to $0.50 once it starts to win at $0.25"): $0.50 a round while the
  // test's real results since `since` are up $1.00 or more (raiseAtCents), back to $0.25 whenever they are not, so a
  // losing run shrinks the bet again. Anything above $0.50 needs the owner's yes.
  // Dec 18 11:05 AM PT (the owner: "Let's go with $1 bets now", live 10 won 3 lost, +$0.48 at $0.25): $1 a round while
  // the test's real results since `since` are even or ahead, back to $0.25 whenever they are behind. Day stop $2 unchanged.
  betCents: 100,
  raiseAtCents: 0,
  smallBetCents: 25,
  dropAfterCents: 100,
  dayStopCents: 200,
  raiseAfterMs: 3_600_000,
} as const;

/**
 * LATE60 AND FAV80 15-MINUTE LIVE TESTS (the owner, Dec 18 12:10 PM PT: "Late60 and fav80 is looking good let's also go
 * live with that but as $0.25 bets"). Both were paper rules from Dec 18 11:30 AM PT (Late60 2 won 0 lost, Fav80 1 won 0
 * lost when they went live: far too few rounds to prove an edge). In a 1,889-round backtest (Nov 28 - Dec 18) Late60 made
 * +6.3c per $1 (281 bets) and Fav80 +2.5c (541), picked from 819 rules, so expect less live. Each buys its side only while
 * Bitcoin has moved that way over the last `momS` seconds (the bot's own Coinbase prices), $0.25 a round (halved by the
 * day brake after its own losing day), one bet per round, never against a side another rule holds, held to the close.
 * $1 day stop each. Each test's results count only its own fills (fillRule), so the three never mix.
 */
export const LATE60 = {
  label: "late60 15-min test",
  tag: "late60",
  since: Date.parse("2026-12-18T20:15:00Z"),
  // Dec 18 8:35 PM PT (the owner: "remove bets that are down"): off real money (1W 3L live today, -6c per $1 on replay).
  until: Date.parse("2026-12-19T04:35:00Z"),
  series: "KXBTC15M-",
  fromCents: 55,
  toCents: 70,
  minSecondsLeft: 60,
  maxSecondsLeft: 179,
  momS: 60,
  betCents: 25,
  smallBetCents: 25,
  dropAfterCents: 100,
  dayStopCents: 100,
} as const;

/** Fav80 live: 81-85c (paper 80-85c; 80c stays Band55's so the two tests' fills never mix). */
export const FAV80 = {
  label: "fav80 15-min test",
  tag: "fav80",
  since: Date.parse("2026-12-18T20:15:00Z"),
  // Dec 19 12:15 AM PT ("every loss we study & mitigate"): off real money. Paper 22 bets, 82% won at 81-85% prices,
  // -1.4c per $1 (break-even ~84%); live 7 bets +3.7c per $1 is too few to trust.
  until: Date.parse("2026-12-19T08:15:00Z"),
  series: "KXBTC15M-",
  fromCents: 81,
  toCents: 85,
  minSecondsLeft: 450,
  maxSecondsLeft: 599,
  momS: 120,
  betCents: 25,
  smallBetCents: 25,
  dropAfterCents: 100,
  dayStopCents: 100,
} as const;

export type TestCfg = { since: number; until: number; series: string; fromCents: number; toCents: number; minSecondsLeft: number; maxSecondsLeft: number; betCents: number; smallBetCents: number; dropAfterCents: number; dayStopCents: number; label?: string; raiseAfterMs?: number; tag?: string; momS?: number; product?: string; promoted?: boolean; cashCents?: number; paperSides?: Record<string, "yes" | "no"> | undefined; roundCap?: RoundCap; spotThen?: Record<string, number> | undefined; late50Paper?: { ms: number; bets: PaperBet[] } | undefined; hourfavPaper?: { ms: number; bets: HourfavPaperBet[] } | undefined; smallMode?: boolean; btcOpen?: Record<string, { spot: number; skip: boolean }> | undefined; against?: Record<string, "yes" | "no"> | undefined };

/**
 * AUTO-PROMOTED PAPER RULES (the owner, Dec 18 1:25 PM PT: "Any that has 3 wins should automatically go live at $0.25 bets
 * until enough data is in to lift it to $1"). Each is a paper account in the app feed (monemetrics-app PAPER_RULES, same
 * band, window and momentum). Once its paper account has 2+ wins (3 until Dec 18 2:40 PM PT) and is ahead of its $3 start, the feed's promote job
 * records it (monemetrics.rule_promotions) and the Supabase timer passes it to the bot (body.promoted: id -> since ms);
 * from then the bot bets it for real: $0.25 a round, $1 once it has PROMO_LIFT_ROUNDS settled live rounds and its live total
 * is ahead (back to $0.25 whenever behind). Day stop $1 at $0.25, $2 at $1. Ends PROMO_UNTIL unless renewed.
 * Not here: Band55, Late60, Fav80 and Hourly70 (live already) and Fav72 (its 72-79% at 9 min left is inside live Band55).
 * BTC Early50 starts at 610 s left (not 600) so its fills never mix with Band55's (5-10 min left).
 */
// Dec 25, 2026 8:15 AM PT: renewed for two weeks. The first end (midnight Dec 24 PT) silently stopped every live rule just
// after the owner said "Yes" to turning the automatic system back on (PR #840); the hourly check names this date before it ends.
export const PROMO_UNTIL = Date.parse("2027-01-08T08:00:00Z");
export const PROMO_LIFT_ROUNDS = 20;
type PromoDef = { id: string; series: string; product: string; lo: number; hi: number; smin: number; smax: number; mom: number };
export const PROMOTABLE: PromoDef[] = [
  { id: "early50", series: "KXBTC15M", product: "BTC-USD", lo: 50, hi: 60, smin: 610, smax: 869, mom: 120 },
  { id: "eth_early50", series: "KXETH15M", product: "ETH-USD", lo: 50, hi: 60, smin: 600, smax: 869, mom: 120 },
  { id: "eth_mid65", series: "KXETH15M", product: "ETH-USD", lo: 65, hi: 70, smin: 300, smax: 449, mom: 60 },
  { id: "eth_fav55", series: "KXETH15M", product: "ETH-USD", lo: 55, hi: 60, smin: 450, smax: 599, mom: 120 },
  { id: "eth_late55", series: "KXETH15M", product: "ETH-USD", lo: 55, hi: 75, smin: 180, smax: 299, mom: 60 },
  { id: "hype_mid50", series: "KXHYPE15M", product: "HYPE-USD", lo: 50, hi: 60, smin: 300, smax: 449, mom: 60 },
  // Dec 24, 2026 12:10 PM PT (the owner: "Yes raise it to $1"): HYPE search, both weeks ahead at fills 2c worse with fees
  // (Dec 10-17: 220 bets, 69% won, +$9.88 per $1; Dec 17-24: 228 bets, 69% won, +$12.16). $1 flat (QUARTER_SIZE).
  { id: "hype_mid60", series: "KXHYPE15M", product: "HYPE-USD", lo: 60, hi: 65, smin: 300, smax: 449, mom: 60 },
  { id: "hype_late50", series: "KXHYPE15M", product: "HYPE-USD", lo: 50, hi: 55, smin: 120, smax: 299, mom: 60 },
  { id: "hype_early55", series: "KXHYPE15M", product: "HYPE-USD", lo: 55, hi: 60, smin: 600, smax: 869, mom: 120 },
  { id: "bnb_late65", series: "KXBNB15M", product: "BNB-USD", lo: 65, hi: 70, smin: 120, smax: 299, mom: 120 },
  { id: "bnb_late50", series: "KXBNB15M", product: "BNB-USD", lo: 50, hi: 55, smin: 120, smax: 299, mom: 60 },
  { id: "bnb_fav85", series: "KXBNB15M", product: "BNB-USD", lo: 85, hi: 90, smin: 180, smax: 299, mom: 120 },
  { id: "doge_late60", series: "KXDOGE15M", product: "DOGE-USD", lo: 55, hi: 70, smin: 60, smax: 179, mom: 60 },
  { id: "doge_mid50", series: "KXDOGE15M", product: "DOGE-USD", lo: 50, hi: 65, smin: 300, smax: 449, mom: 120 },
  { id: "xrp_late60", series: "KXXRP15M", product: "XRP-USD", lo: 55, hi: 70, smin: 60, smax: 179, mom: 60 },
  { id: "sol_early50", series: "KXSOL15M", product: "SOL-USD", lo: 50, hi: 55, smin: 600, smax: 869, mom: 120 },
  { id: "sol_late60", series: "KXSOL15M", product: "SOL-USD", lo: 60, hi: 65, smin: 180, smax: 299, mom: 120 },
  { id: "zec_mid50", series: "KXZEC15M", product: "ZEC-USD", lo: 50, hi: 65, smin: 300, smax: 449, mom: 60 },
  // Dec 19, 2026 4:25 PM PT (the owner: "adding Fav72 but let's keep it to $0.25"): Bitcoin 72-79% at about 9 min left
  // (paper15_picks fv: 520-560 s), no momentum check, live at $0.25 a round. Same gate as every promoted rule (the owner:
  // "No [nothing] should operate that way"): live only while its paper account passes, paused after a loss.
  { id: "fav72", series: "KXBTC15M", product: "BTC-USD", lo: 72, hi: 79, smin: 520, smax: 560, mom: 0 },
  // Dec 20, 2026 7:25 AM PT (the owner: "Bitcoin, BNB, DOGE"): Bitcoin Fav80 and Late60 back on real money as promoted rules
  // (their own live tests ended Dec 19), on the $5 ladder. Fav80 from 81% so its fills never read as Band55's (fillRule).
  { id: "fav80", series: "KXBTC15M", product: "BTC-USD", lo: 81, hi: 85, smin: 450, smax: 599, mom: 120 },
  { id: "late60", series: "KXBTC15M", product: "BTC-USD", lo: 55, hi: 70, smin: 60, smax: 179, mom: 60 },
];

/**
 * Dec 20, 2026 8:30 AM PT (the owner: "Want me to put Hour fav on real money at $0.25 a bet with a $3 day stop, starting with
 * the 4 PM round today? Yes"): Hour fav, one live rule across every coin. It follows its paper account ("hourfav",
 * paper15_research): the side at 70-89% with 2-10 min left, only in rounds closing 00:00-00:45 or 10:00-10:45 UTC
 * (4-4:45 PM and 2-2:45 AM Las Vegas time in winter). Flat $0.25 a bet, $3 day stop for all coins together, outside the
 * 50-60% real-money range. 7-day replay at $0.25 with Kalshi's fees: 478 bets, 396 won, +$7.05; 12 of 15 sessions up.
 */
export const HOURFAV_ID = "hourfav";
export const HOURFAV = { lo: 70, hi: 89, smin: 120, smax: 600, closeHoursUtc: [0, 10], betCents: 25, dayStopCents: 300 } as const;
/** Fills from this time on that fit Hour fav's window are Hour fav's (older ones keep the rule they had). */
export const HOURFAV_FROM = Date.parse("2026-12-20T16:30:00Z");
/**
 * Dec 21, 2026 9:40 PM PT (the owner: "Start the $0.25 real test on 73-80% now", then "73-80% has been the stronger part
 * ... let's focus on this"): BTC 73-80, Bitcoin only. Its picks come from the timer (monemetrics.refresh_paper_live_picks,
 * rule btc7380): each round's first tick with 5-10 min left where Bitcoin is past the round's first logged price and that
 * side's ask is 60-80%, picked only when that ask is 73-80%. Rounds in Hour fav's hours are Hour fav's. Flat $0.25, $3
 * day stop (open bets counted as lost). Forward paper, Dec 17-21 (settled from the last ticks): 104 bets, 84% won at
 * about 77%, +6.9c per $1 after fees.
 */
export const BTC7380_ID = "btc7380";
export const BTC7380 = { lo: 73, hi: 80, smin: 300, smax: 600, betCents: 25, dayStopCents: 300 } as const;
export const BTC7380_FROM = Date.parse("2026-12-22T05:50:00Z");
const COIN_PRODUCTS: Record<string, string> = { KXBTC15M: "BTC-USD", KXETH15M: "ETH-USD", KXSOL15M: "SOL-USD", KXXRP15M: "XRP-USD", KXDOGE15M: "DOGE-USD", KXBNB15M: "BNB-USD", KXHYPE15M: "HYPE-USD", KXZEC15M: "ZEC-USD", KXNEAR15M: "NEAR-USD" };
export function productOfTicker(ticker: string): string | null {
  return COIN_PRODUCTS[ticker.split("-")[0] ?? ""] ?? null;
}
/** True for a coin 15-minute round that closes in one of Hour fav's hours (UTC). */
export function hourfavRound(ticker: string): boolean {
  if (!productOfTicker(ticker)) return false;
  const close = closeMsOfTicker(ticker);
  return close !== null && (HOURFAV.closeHoursUtc as readonly number[]).includes(new Date(close).getUTCHours());
}
/**
 * Dec 20, 2026 9:10 AM PT (the owner: "Yes do the faster step up"): Hour fav's bet steps up on its own real results, one
 * window (the 4 rounds closing in one of its hours) at a time: $0.25 to start; $1 after 3 windows while its real total is
 * ahead; $5 after 3 more winning windows at $1. Any losing window drops it one step (and the count starts again). The day
 * stop follows the step: $3, $12, $60, with open bets counted as lost. 22 days of Kalshi results: worst day -$2.10 at
 * $0.25 (-$42 at $5), average +$0.38 (+$7.60 at $5).
 * (The 3-window counting was replaced at 4:45 PM PT the same day by the last-10-bets trend below.)
 */
export const HOURFAV_STEPS = [
  { cents: 25, dayStopCents: 300 },
  { cents: 100, dayStopCents: 1200 },
  // Dec 20, 2026 9:15 AM PT (the owner: "$60 is not our stop that's too high our stop should be $25"): $25 at $5.
  // Dec 20, 2026 10:00 AM PT (the owner: "Yes"): $35, just above the worst day in 22 days of Kalshi results at $5 (-$34.55,
  // holding every bet; average +$14.82 a day). Selling early was replayed and lowered profit at every sell point (20-60%).
  { cents: 500, dayStopCents: 3500 },
  // Dec 21, 2026 6:50 AM PT (the owner: "$35" to "$10 bets with the day stop kept at $35"): a $10 step above $5, reached
  // the same way (last 10 real bets ahead at the end of a window) and left the same way (back to $5 after them behind).
  // The day stop stays $35. Replay (22 days of Kalshi results): average day about +$29.64 at $10 vs +$14.82 at $5.
  { cents: 1000, dayStopCents: 3500 },
  // Dec 21, 2026 7:00 AM PT (the owner: "Yes" to $15, $25, $50 and $100 steps, these day stops, and "only step up when a
  // bad day costs under a third of the account"; no money is taken out, it compounds). Replay (22 days of Kalshi results,
  // scaled from $5: average day +$14.82, worst -$34.55): average day about +$44 / +$74 / +$148 / +$296.
  { cents: 1500, dayStopCents: 5000 },
  { cents: 2500, dayStopCents: 9000 },
  { cents: 5000, dayStopCents: 17500 },
  { cents: 10000, dayStopCents: 35000 },
] as const;
/** The last step the owner approved without an account-size check ($10, Dec 21 6:50 AM PT; $15 from Dec 21 5:20 PM PT,
 * the owner: "Move it to $15"). */
export const HOURFAV_FREE_LEVEL = 4;
/**
 * Dec 21, 2026 5:20 PM PT (the owner: "Move it to $15", after a replay from about $127 at 3% worse fills: $10 reaches $300
 * 98% of the time (2% fall under $30 first); $15 sits between that and $25's 80% / 20%). From the 2 AM PT window Hour fav
 * starts at $15 ($50 day stop); after each finished window its last 10 real bets still step it up or down as before.
 */
export const HOURFAV_SET_FROM = Date.parse("2026-12-22T01:20:00Z");
export const HOURFAV_SET_LEVEL = 4;
/**
 * Dec 22, 2026 2:55 AM PT (the owner: "Yes, one bet per round at $10", after the 2 AM window lost $26.53, two Down bets on
 * coins that moved together in the 2:30 round): from the 4 PM PT window Hour fav is at the $10 step ($35 day stop); after
 * each finished window its last 10 real bets step it up or down as before. With it, one bet per round (HOURFAV_ONE_PER_ROUND).
 */
export const HOURFAV_SET2_FROM = Date.parse("2026-12-22T11:00:00Z");
export const HOURFAV_SET2_LEVEL = 3;
/**
 * Dec 22, 2026 6:10 PM PT (the owner: "Yes set Hour fav to $1 for 2am", after paper's one-bet-per-round Hour fav was behind
 * over its last 8 rounds and $10 a round would have made about $0 to -$17 in the 4 PM window): from the 2 AM PT window Dec 23
 * Hour fav is at the $1 step ($12 day stop). Once its last 10 real bets are ahead at the end of a window it goes straight
 * back to $10 (HOURFAV_SET3_RETURN); behind, it steps down to $0.25 as before.
 */
export const HOURFAV_SET3_FROM = Date.parse("2026-12-23T09:00:00Z");
export const HOURFAV_SET3_LEVEL = 1;
/**
 * Dec 23, 2026 6:45 AM PT (the owner: "Yes step to $5 first", then "Restart record at $1"): the 2 AM window's 7 $1 bets all
 * won, but the last-10 record still held two of Dec 22's $15 losses and stepped Hour fav down to $0.25. From the $1 set point
 * its record starts fresh (bets before HOURFAV_SET3_FROM don't count), it holds at $1 until it has 10 bets, and once those
 * are ahead it steps to $5 ($35 day stop), not straight to $10; behind, down to $0.25.
 */
export const HOURFAV_SET3_RETURN = 2;
/**
 * Dec 23, 2026 4:10 PM PT (the owner: "Actually lets for only now move it to $5 and if it does we'll move it to $10-$15"):
 * from the 4 PM PT window Hour fav is at the $5 step ($35 day stop). Its record since 2 AM PT keeps counting; at the end of a
 * window its last 10 real bets behind step it down as before, but it does NOT step above $5 on its own (HOURFAV_CAP_LEVEL):
 * $10-$15 waits on the owner.
 */
export const HOURFAV_SET4_FROM = Date.parse("2026-12-24T00:00:00Z");
export const HOURFAV_SET4_LEVEL = 2;
export const HOURFAV_CAP_LEVEL = 2;
/**
 * Dec 24, 2026 3:10 AM PT (the owner: "Keep Hour fav at $5 for the 4 PM window"): after the 2 AM window lost ($5.04 on ZEC
 * at 2:45), Hour fav is set back to the $5 step from 3:30 PM PT Dec 24, so the 4 PM window bets $5 whatever its last 10 say.
 * The end-of-window steps (down when behind, never above $5) go on from there.
 */
export const HOURFAV_SET5_FROM = Date.parse("2026-12-24T23:30:00Z");
export const HOURFAV_SET5_LEVEL = 2;
/**
 * Dec 22, 2026 2:55 AM PT (the owner: "Yes, one bet per round at $10"): Hour fav buys only the first coin to qualify in each
 * round, not every coin. Replay of its 15 rounds since Dec 20 (118 paper picks, $15 a bet, no day stop): every coin 91 of
 * 118 won, +$49, worst round -$94 (Dec 22 2 AM window -$116); first coin per round 13 of 15 won, +$25, worst round -$15.
 */
export const HOURFAV_ONE_PER_ROUND = true;
/**
 * Dec 22, 2026 8:00 AM PT (the owner: "Let paper decide if 4pm happens at a small bet size"): once the 20% account day
 * stop has tripped, Hour fav may still bet HOURFAV_SMALL_CENTS ($0.25), one bet per round, only while paper's Hour fav,
 * scored one bet per round (the first coin paper picked each round), is ahead over its last HOURFAV_PAPER_ROUNDS settled
 * rounds. Every other live rule stays stopped. Its own day stop ($35, open bets counted as lost) still applies.
 */
export const HOURFAV_SMALL_CENTS = 25;
export const HOURFAV_PAPER_ROUNDS = 8;
export type HourfavPaperBet = { ticker?: string | null | undefined; placedAt?: string | null | undefined; closeTime?: string | null | undefined; result?: string | null | undefined; priceCents?: number | null | undefined };
export function hourfavPaperGate(bets: HourfavPaperBet[], n = HOURFAV_PAPER_ROUNDS): { ok: boolean; rounds: number; netPerDollar: number } {
  const first = new Map<string, HourfavPaperBet>();
  for (const b of bets) {
    if (!b.ticker || (b.result !== "won" && b.result !== "lost") || !(Number(b.priceCents) > 0)) continue;
    const k = roundOf(b.ticker);
    const f = first.get(k);
    if (!f || (b.placedAt ?? "") < (f.placedAt ?? "")) first.set(k, b);
  }
  const last = [...first.values()].sort((a, b) => (a.closeTime ?? "").localeCompare(b.closeTime ?? "")).slice(-n);
  const net = last.reduce((s, b) => s + (b.result === "won" ? (100 - Number(b.priceCents)) / Number(b.priceCents) : -1), 0);
  return { ok: last.length >= Math.min(4, n) && net > 0, rounds: last.length, netPerDollar: Math.round(net * 100) / 100 };
}
/** The highest step Hour fav may reach with this account worth: above $10, a step's day stop must be under a third of it. */
export function hourfavMaxLevel(worthCents: number | undefined): number {
  if (worthCents === undefined || !Number.isFinite(worthCents)) return HOURFAV_FREE_LEVEL;
  let max = HOURFAV_FREE_LEVEL;
  for (let i = HOURFAV_FREE_LEVEL + 1; i < HOURFAV_STEPS.length; i++) if (3 * HOURFAV_STEPS[i]!.dayStopCents < worthCents) max = i;
  return max;
}
/**
 * Dec 20, 2026 4:45 PM PT (the owner: "Yes!" to "at the end of each window, step Hour fav from $1 to $5 if its last 10
 * real bets are ahead. If they fall behind, drop back a step. This replaces the 3-window wait"). Replay of its rule in
 * its own hours (395 bets, 10 days, 2c worse): after the last 10 ahead +8.0c a $1 bet, after them behind +3.9c; last 15
 * ahead +7.5c, last 5 ahead +7.6c. Fewer than 10 settled real bets holds the step.
 */
export const HOURFAV_TREND_N = 10;
/** Dec 20, 2026 11:55 AM PT (the owner: "Start Hour fav at $1 from 4 PM"): Hour fav starts at the $1 step ($12 day stop). */
export const HOURFAV_START_LEVEL = 1;
/** Hour fav's step (index into HOURFAV_STEPS) from its own real buys and Kalshi's results; only finished windows count. */
export function hourfavLevel(allFills: Fill[], settlements: Settlement[], nowMs: number, start: number = HOURFAV_START_LEVEL, maxLevel: number = HOURFAV_STEPS.length - 1, setFrom: number = HOURFAV_SET_FROM): { level: number; windows: number; totalCents: number; lastNetCents: number; lastN: number } {
  const own = allFills.filter((f) => isBuyFill(f) && ruleOfFill(f) === HOURFAV_ID);
  const cost = new Map<string, number>();
  const got = new Map<string, { yes: number; no: number }>();
  for (const f of own) {
    const tk = f.ticker ?? f.market_ticker ?? "";
    const price = Number(f.outcome_side === "no" ? f.no_price_dollars : f.yes_price_dollars);
    cost.set(tk, (cost.get(tk) ?? 0) + Number(f.count_fp ?? 0) * price * 100 + Number(f.fee_cost ?? 0) * 100);
    const w = got.get(tk) ?? { yes: 0, no: 0 };
    w[f.outcome_side === "no" ? "no" : "yes"] += Number(f.count_fp ?? 0);
    got.set(tk, w);
  }
  const sett = new Map(settlements.map((x) => [x.ticker ?? "", x]));
  const windows = new Map<number, { bets: { close: number; tk: string; net: number }[]; done: boolean }>();
  for (const [tk, c] of cost) {
    const close = closeMsOfTicker(tk);
    if (close === null) continue;
    const hour = Math.floor(close / 3_600_000) * 3_600_000; // rounds closing hh:00-hh:45 are one window
    const w = windows.get(hour) ?? { bets: [], done: true };
    const st = sett.get(tk);
    if (!st) w.done = false;
    else {
      const g = got.get(tk)!;
      const back = st.market_result === "yes" ? g.yes * 100 : st.market_result === "no" ? g.no * 100 : Number(st.revenue ?? 0);
      w.bets.push({ close, tk, net: back - c });
    }
    windows.set(hour, w);
  }
  let level = start, total = 0, n = 0, lastNet = 0, lastN = 0;
  const bets: number[] = [];
  // The owner's set points (HOURFAV_SET_FROM, HOURFAV_SET2_FROM), in time order; setFrom = Infinity turns them all off.
  const sets = setFrom === Infinity ? [] : [{ from: setFrom, level: HOURFAV_SET_LEVEL, ret: 0 }, { from: HOURFAV_SET2_FROM, level: HOURFAV_SET2_LEVEL, ret: 0 }, { from: HOURFAV_SET3_FROM, level: HOURFAV_SET3_LEVEL, ret: HOURFAV_SET3_RETURN, fresh: true }, { from: HOURFAV_SET4_FROM, level: HOURFAV_SET4_LEVEL, ret: 0 }, { from: HOURFAV_SET5_FROM, level: HOURFAV_SET5_LEVEL, ret: 0 }];
  let si = 0, ret = 0;
  const applySet = () => { const st = sets[si]! as { level: number; ret: number; fresh?: boolean }; level = st.level; ret = st.ret; if (st.fresh) bets.length = 0; si++; };
  for (const [hour, w] of [...windows].sort((a, b) => a[0] - b[0])) {
    while (si < sets.length && hour >= sets[si]!.from) applySet();
    if (!w.done || nowMs < hour + 50 * 60_000) continue;
    n++;
    for (const b of w.bets.sort((x, y) => x.close - y.close || x.tk.localeCompare(y.tk))) { bets.push(b.net); total += b.net; }
    const last = bets.slice(-HOURFAV_TREND_N);
    lastN = last.length;
    lastNet = last.reduce((a, b) => a + b, 0);
    if (lastN < HOURFAV_TREND_N) continue;
    const up = ret > level ? ret : level + 1; // the owner's set point may jump straight back up once (HOURFAV_SET3_RETURN)
    level = lastNet > 0 ? Math.min(HOURFAV_STEPS.length - 1, maxLevel, up) : Math.max(0, level - 1);
    ret = 0;
  }
  while (si < sets.length && nowMs >= sets[si]!.from) applySet();
  // A smaller account than the step needs (hourfavMaxLevel) holds it lower, also when the account shrinks after a step up.
  level = Math.min(level, Math.max(0, maxLevel));
  return { level, windows: n, totalCents: total, lastNetCents: lastNet, lastN };
}
let hfCache: { ms: number; fills: Fill[]; setts: Settlement[] } | null = null;

/** Each settled real bet's net (cents) of one rule, oldest first, from Kalshi's fills and settlements. */
export function ruleBetNets(allFills: Fill[], settlements: Settlement[], id: string): number[] {
  const cost = new Map<string, number>();
  const got = new Map<string, { yes: number; no: number }>();
  for (const f of allFills) {
    if (!isBuyFill(f) || ruleOfFill(f) !== id) continue;
    const tk = f.ticker ?? f.market_ticker ?? "";
    const price = Number(f.outcome_side === "no" ? f.no_price_dollars : f.yes_price_dollars);
    cost.set(tk, (cost.get(tk) ?? 0) + Number(f.count_fp ?? 0) * price * 100 + Number(f.fee_cost ?? 0) * 100);
    const w = got.get(tk) ?? { yes: 0, no: 0 };
    w[f.outcome_side === "no" ? "no" : "yes"] += Number(f.count_fp ?? 0);
    got.set(tk, w);
  }
  const sett = new Map(settlements.map((x) => [x.ticker ?? "", x]));
  const out: { close: number; net: number }[] = [];
  for (const [tk, c] of cost) {
    const st = sett.get(tk);
    if (!st) continue;
    const g = got.get(tk)!;
    const back = st.market_result === "yes" ? g.yes * 100 : st.market_result === "no" ? g.no * 100 : Number(st.revenue ?? 0);
    out.push({ close: closeMsOfTicker(tk) ?? 0, net: back - c });
  }
  return out.sort((a, b) => a.close - b.close).map((x) => x.net);
}
/**
 * Dec 22, 2026 8:30 AM PT (the owner: "Then if they do well put it at $1"): HYPE Mid50 and Fav80 start at $0.25 ($3 day
 * stop) and move to $1 ($12 day stop) once their last FLAT_STEP_N settled real bets are ahead; back to $0.25 whenever
 * those fall behind. Nothing above $1 without a replay and the owner's yes.
 */
/**
 * Dec 23, 2026 3:05 PM PT (the owner: "Can't we put these to $0.25 and then raise them as we do as they perform on paper",
 * "Why isn't that how we do it naturally / automatically", then "No make this the default now"): the AUTO LADDER. Every
 * 15-minute paper rule below runs on real money by itself (the bot picks its rounds, as BOT_LIVE): $0.25 a bet, $3 day
 * stop, only while its last 20 paper bets are ahead (TREND_N); pot-size bets (10% of a $25 pot, FLAT_POT) only once its
 * last 10 real bets since AUTO_FROM are ahead (flatStep) AND its last 20 paper bets are ahead (BIG_BET_N); back to $0.25,
 * or paper only, as soon as either falls behind. Hour fav, BTC 73-80 and HYPE Late50 keep their own systems; HYPE Mid50
 * and Fav80 keep buying their timer's paper picks but follow the same gates. One bet per Bitcoin and HYPE round, the
 * round cap and the 20% account day stop still hold over all of them.
 */
export const AUTO_FROM = Date.parse("2026-12-23T23:00:00Z");
// Fav72 is left out: its Bitcoin window sits inside BTC 73-80's, so its real fills would be counted as BTC 73-80's.
export const AUTO_SKIP = new Set<string>(["hourfav", "btc7380", "hype_late50", "hype_mid50", "fav80", "fav72"]);
export const AUTO_IDS: string[] = PROMOTABLE.map((d) => d.id).filter((id) => !AUTO_SKIP.has(id));
export const FLAT_STEP_IDS = new Set(["hype_mid50", "fav80", ...AUTO_IDS]);
export const FLAT_SMALL_CENTS = 25;
export const FLAT_STEP_N = 10;
export const FLAT_STEP_UP = { cents: 100, dayStopCents: 1200 } as const;
/**
 * Dec 22, 2026 8:50 AM PT (the owner: "Yes" to a $25 pot at 10% a bet, aiming "Turn $25 into $100"): once a rule's first
 * FLAT_STEP_N real bets (or any later run of FLAT_STEP_N in a row) are ahead, it bets from a $25 pot: 10% of the pot each
 * bet (the pot grows with its wins and shrinks with its losses), day stop 20% of the pot. If the pot falls to half ($12.50)
 * it goes back to $0.25 for good, until the owner says otherwise. Replay of the last 100 paper picks, fills 2c worse:
 * HYPE Mid50 $25 -> $57.25 (worst drop about half), Fav80 $25 -> $37.62 (about a third).
 */
export const FLAT_POT = { startCents: 2500, frac: 0.1, dayStopFrac: 0.2, floorCents: 1250, minBetCents: 25 } as const;
export function flatPot(nets: number[], n = FLAT_STEP_N): { started: number; potCents: number; broke: boolean } | null {
  let start = -1;
  for (let k = n; k <= nets.length; k++) if (nets.slice(k - n, k).reduce((a, b) => a + b, 0) > 0) { start = k; break; }
  if (start < 0) return null;
  let pot: number = FLAT_POT.startCents;
  for (const x of nets.slice(start)) {
    pot += x;
    if (pot <= FLAT_POT.floorCents) return { started: start, potCents: pot, broke: true };
  }
  return { started: start, potCents: pot, broke: false };
}
export function flatStep(nets: number[], base: { cents: number; dayStopCents: number }, n = FLAT_STEP_N): { cents: number; dayStopCents: number } {
  const pot = flatPot(nets, n);
  if (!pot || pot.broke) return { ...base };
  return {
    cents: Math.max(FLAT_POT.minBetCents, Math.round(pot.potCents * FLAT_POT.frac)),
    dayStopCents: Math.round(pot.potCents * FLAT_POT.dayStopFrac),
  };
}
const stepCache = new Map<string, { ms: number; fills: Fill[]; setts: Settlement[] }>();

/**
 * Dec 20, 2026 2:05 PM PT (the owner: "Yes and then go from $1 to $5 and then $10 and then $15"): HYPE Late50 on real money.
 * It follows its paper picks (HYPE 50-55%, 2-5 min left, HYPE moving its way), may join a round HYPE Mid50 already holds
 * but only on the same side, and never bets against it (LATE50_JOINS_SAME_SIDE). Replay since Nov 29 at $1 (Kalshi results):
 * alone or with Mid50 338 bets, 60% won, +$29.42 (+$15.50 with fills 2c worse); against Mid50 153 bets, 46% won, -$24.36.
 * About 15 bets a day, +$1.34 a typical day at $1, worst day -$4.99.
 * Steps on its own real results: $1 -> $5 -> $10 -> $15 after LATE50_STEP_BETS settled real bets at a step with that step
 * ahead; a losing day (Las Vegas time) drops one step. Day stops (open bets counted as lost): $10 / $25 / $50 / $75.
 */
export const LATE50_ID = "hype_late50";
/**
 * Dec 23, 2026 7:45 AM PT (the owner: "could we test that out ... for a single hour or two, what would the risk be on $?",
 * then "Yes run the replay and start at 9"): from 9 to 11 AM Las Vegas time today, BTC 73-80, Fav80 and HYPE Late50 bet
 * $2.50 instead of $0.25. Test stop: once their test bets together (open bets counted as lost, the next bet included)
 * would be $10 down, they go back to $0.25. Replay, $2.50 a bet with Kalshi's fee, on picks after each rule was chosen
 * (227 bets, Dec 19-23): +$57.90 (+$39.44 with fills 2c worse); 2-hour windows median +$0.86 to +$1.41, worst -$8.07,
 * none reached the $10 stop. Not while the 20% account day stop holds (small mode).
 */
export const SIZE_TEST = { from: Date.parse("2026-12-23T17:00:00Z"), until: Date.parse("2026-12-23T19:00:00Z"), cents: 250, stopCents: 1000, ids: ["btc7380", "fav80", "hype_late50"] } as const;
export function sizeTestRule(tag: string | undefined): boolean { return tag !== undefined && (SIZE_TEST.ids as readonly string[]).includes(tag); }
/** The size test's net so far in cents: its rules' buys since the test began, settled ones at their result, open ones as lost. */
export function sizeTestNet(allFills: Fill[], settlements: Settlement[], fromMs = SIZE_TEST.from): number {
  const sett = new Map(settlements.map((x) => [x.ticker ?? "", x]));
  let net = 0;
  for (const f of allFills) {
    if (!isBuyFill(f) || !(Date.parse(f.created_time ?? "") >= fromMs) || !sizeTestRule(ruleOfFill(f))) continue;
    const tk = f.ticker ?? f.market_ticker ?? "";
    const n = Number(f.count_fp ?? 0);
    net -= n * Number(f.outcome_side === "no" ? f.no_price_dollars : f.yes_price_dollars) * 100 + Number(f.fee_cost ?? 0) * 100;
    const st = sett.get(tk);
    if (st && st.market_result === (f.outcome_side === "no" ? "no" : "yes")) net += n * 100;
  }
  return Math.round(net);
}
/** The test bet for a rule now, or null (outside the window, not a test rule, or the test stop reached). */
export function sizeTestBet(tag: string | undefined, nowMs: number, testNetCents: number): { cents: number; dayStopCents: number } | null {
  if (!sizeTestRule(tag) || nowMs < SIZE_TEST.from || nowMs >= SIZE_TEST.until) return null;
  if (testNetCents - SIZE_TEST.cents < -SIZE_TEST.stopCents) return null;
  return { cents: SIZE_TEST.cents, dayStopCents: SIZE_TEST.stopCents };
}
/** A test rule's day counts from the test's start during it, and from its end after it (that day), so test losses don't hold it at $0.25's $3 stop. */
export function sizeTestDayFrom(tag: string | undefined, nowMs: number, ownFrom: number): number {
  if (!sizeTestRule(tag) || nowMs < SIZE_TEST.from) return ownFrom;
  return Math.max(ownFrom, nowMs < SIZE_TEST.until ? SIZE_TEST.from : SIZE_TEST.until);
}
export const LATE50_STEPS = [
  { cents: 100, dayStopCents: 1000 },
  { cents: 500, dayStopCents: 2500 },
  { cents: 1000, dayStopCents: 5000 },
  { cents: 1500, dayStopCents: 7500 },
] as const;
export const LATE50_STEP_BETS = 15;
/** Dec 20, 2026 5:40 PM PT (the owner: "Yes set them to $5 now"): HYPE Late50 bets its $5 step ($25 stop) and goes no higher
 * for now; $10 waits on the account size (see PROMO_FLAT). */
export const LATE50_MIN_LEVEL = 1;
export const LATE50_MAX_LEVEL = 1;
export const LATE50_FROM = Date.parse("2026-12-20T22:00:00Z");
/**
 * Dec 21, 2026 8:45 AM PT (the owner: "Yes" to "fix the paper-to-real matching first, then put HYPE Late50 back on real money
 * at $0.25 to test it against paper"): HYPE Late50 bets a flat $0.25 ($3 day stop) on real money, only its paper picks
 * (the same side, now that the live picker and the paper record break timestamp ties the same way), only while its last 15
 * paper bets are ahead. The test checks execution, not the edge: after about 20 real bets, $1 only if at least 95% were the
 * paper's side, at least 80% filled, and the real result is within about 10c per $1 of paper (the owner decides).
 */
export const LATE50_TEST = { cents: 25, dayStopCents: 300 } as const;
/** When the $0.25 test went live (PR #781 merged). Its day stop counts only from here, so the old $5-size losses earlier the
 * same day can't hold it (Dec 21: a 1:30 AM PT $4.79 loss kept it at "today is down 4.79" all day and it never bet). */
export const LATE50_TEST_FROM = Date.parse("2026-12-21T16:27:00Z");
/** HYPE Late50's step from its own real buys since LATE50_FROM and Kalshi's results. */
export function late50Level(allFills: Fill[], settlements: Settlement[], nowMs: number): { level: number; bets: number } {
  const sett = new Map(settlements.map((x) => [x.ticker ?? "", x]));
  const per = new Map<string, { cost: number; yes: number; no: number }>();
  for (const f of allFills) {
    if (!isBuyFill(f) || Date.parse(f.created_time ?? "") < LATE50_FROM || ruleOfFill(f) !== LATE50_ID) continue;
    const tk = f.ticker ?? f.market_ticker ?? "";
    const w = per.get(tk) ?? { cost: 0, yes: 0, no: 0 };
    const price = Number(f.outcome_side === "no" ? f.no_price_dollars : f.yes_price_dollars);
    w.cost += Number(f.count_fp ?? 0) * price * 100 + Number(f.fee_cost ?? 0) * 100;
    w[f.outcome_side === "no" ? "no" : "yes"] += Number(f.count_fp ?? 0);
    per.set(tk, w);
  }
  const done: { close: number; net: number }[] = [];
  for (const [tk, w] of per) {
    const st = sett.get(tk);
    const close = closeMsOfTicker(tk);
    if (!st || close === null) continue;
    const back = st.market_result === "yes" ? w.yes * 100 : st.market_result === "no" ? w.no * 100 : Number(st.revenue ?? 0);
    done.push({ close, net: back - w.cost });
  }
  done.sort((a, b) => a.close - b.close);
  const today = pacificMidnightSec(nowMs) * 1000;
  let level = 0, count = 0, stepNet = 0, day = -1, dayNet = 0;
  const endDay = () => { if (day >= 0 && day < today && dayNet < 0) { level = Math.max(0, level - 1); count = 0; stepNet = 0; } };
  for (const b of done) {
    const d = pacificMidnightSec(b.close) * 1000;
    if (d !== day) { endDay(); day = d; dayNet = 0; }
    dayNet += b.net; count++; stepNet += b.net;
    if (count >= LATE50_STEP_BETS && stepNet > 0 && level < LATE50_STEPS.length - 1) { level++; count = 0; stepNet = 0; }
  }
  endDay();
  return { level, bets: done.length };
}
let l50Cache: { ms: number; fills: Fill[]; setts: Settlement[] } | null = null;
/**
 * Dec 20, 2026 2:55 PM PT (the owner: "Yes add the trend rule to HYPE Late50"): HYPE Late50 bets real money only while its
 * last LATE50_TREND_N settled paper bets are ahead (per $1 staked); otherwise it waits on paper. Replay since Nov 29 at $1,
 * all 491 paper bets: +$5.05 (-$13.81 with fills 2c worse); only while the last 15 were ahead, 215 bets: +$12.73 (+$4.11);
 * the 276 bets it would have waited out: -$7.68. The paper record is the app feed's HYPE Late50 account (Kalshi results).
 */
export const LATE50_TREND_N = 15;
export type PaperBet = { result?: string | null | undefined; profitCents?: number | null | undefined; stakeCents?: number | null | undefined; closeTime?: string | null | undefined; priceCents?: number | null | undefined };
export function late50Trend(bets: PaperBet[]): { ok: boolean; netPerDollar: number; n: number } {
  const done = bets
    .filter((b) => (b.result === "won" || b.result === "lost") && typeof b.profitCents === "number" && Number(b.stakeCents) > 0)
    .sort((a, b) => Date.parse(a.closeTime ?? "") - Date.parse(b.closeTime ?? ""))
    .slice(-LATE50_TREND_N);
  const net = done.reduce((t, b) => t + (b.profitCents as number) / Number(b.stakeCents), 0);
  return { ok: done.length >= LATE50_TREND_N && net > 0, netPerDollar: Math.round(net * 100) / 100, n: done.length };
}
// The app feed (public anon key, the same one the iOS app ships with).
const FEED_URL = "https://owmjaetntlnugtaelvkr.supabase.co/functions/v1/monemetrics-app";
const FEED_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im93bWphZXRudGxudWd0YWVsdmtyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ0MDEyMjcsImV4cCI6MjEwOTk3NzIyN30.kTSvV_Y8KbizdTVPid5mQhkbblzNGY6CpcIDwduZkrI";
// Dec 21, 2026 2:12 PM PT (HYPE Late50's first real buys): the app feed read before each buy took several seconds and
// sometimes failed ("its paper record couldn't be read"), so orders reached Kalshi 8-12 s after the pick. The last good
// read is kept for 15 minutes (the record changes only when a HYPE round settles) and refreshed in the background.
let trendCache: { ms: number; bets: PaperBet[] } | null = null;
let trendLoading: Promise<PaperBet[] | null> | null = null;
async function readLate50Paper(nowMs: number): Promise<PaperBet[] | null> {
  try {
    const r = await fetch(FEED_URL, { headers: { Authorization: `Bearer ${FEED_KEY}`, apikey: FEED_KEY }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) return null;
    const d = (await r.json()) as { paperRules?: { id?: string; bets?: PaperBet[] }[] };
    const bets = d.paperRules?.find((x) => x.id === LATE50_ID)?.bets ?? null;
    if (bets) trendCache = { ms: nowMs, bets };
    return bets;
  } catch {
    return null;
  }
}
// Dec 21, 2026 4:10 PM PT: a fresh server copy still waited up to 15 s on the feed (3:40 PM), slowing ticks so the price
// log missed 70 s. The timer now hands the record over in the tick body (monemetrics.late50_paper, read once a minute);
// the feed is only a fallback, and a tick never waits more than 2 s for it.
export function late50BodyBets(p: { ms: number; bets: PaperBet[] } | undefined, nowMs: number): PaperBet[] | null {
  return p && Array.isArray(p.bets) && nowMs - p.ms < 15 * 60_000 ? p.bets : null;
}
async function late50PaperBets(nowMs: number, fromBody?: { ms: number; bets: PaperBet[] }): Promise<PaperBet[] | null> {
  const body = late50BodyBets(fromBody, nowMs);
  if (body) return body;
  const age = trendCache ? nowMs - trendCache.ms : Infinity;
  if (age >= 60_000 && !trendLoading) trendLoading = readLate50Paper(nowMs).finally(() => { trendLoading = null; });
  if (trendCache && age < 15 * 60_000) return trendCache.bets;
  if (!trendLoading) return null;
  return Promise.race([trendLoading, new Promise<null>((r) => setTimeout(() => r(null), 2_000))]);
}

/**
 * Dec 20, 2026 5:05 PM PT (the owner: "Yes" to a last-10 trend gate on HYPE Mid50; "Can't we test $0.25? Right now" for
 * SOL Late60 and BNB Late50): each of these bets real money only while its own last TREND_N[id] settled paper bets are
 * ahead (per $1). Replay Nov 29-Dec 20, Kalshi results, $1 bets 2c worse: HYPE Mid50 all +$18.87, last 10 ahead +$26.57;
 * SOL Late60 all -$6.87, last 10 ahead +$5.75 (last 5 +$8.87, last 15 +$0.49, last 20 +$1.68); BNB Late50 all -$24.19,
 * last 20 ahead +$8.72 (last 15 +$1.11). Each rule has its own number. The paper record is read straight from the price
 * log (paper15_rule_s, the same picks as the app's paper accounts, which stop once their $3 runs out) and Kalshi's results.
 */
// Dec 24, 2026 (the owner: "Yes", after a replay showed the last-20 on/off switch benched good rules in cold patches: about
// 650 paper bets of 12 coin rules, fee counted, fills 2c worse: always $0.25 +$3.38, last-20 switch +$1.05, longer record
// switch +$4.30; longer record to bet + $2.50 when the last 20 are ahead +$42.48): whether a rule bets at all is decided by
// its LONGER paper record (last 100 bets, at least TREND_MIN of them); the last 20 decide only the bigger size (BIG_BET_N).
export const TREND_MIN = 40;
export const TREND_N: Record<string, number> = { hype_mid50: 100, fav80: 100, ...Object.fromEntries(AUTO_IDS.map((id) => [id, 100])) };
/**
 * Dec 23, 2026 2:45 PM PT (the owner: "HYPE Mid50: drop it to $0.25 now. It goes back to pot-size bets only once its last 20
 * paper bets are ahead again, not just the last 10" ... "Yes let's do that"), after three pot-size losses in a row (-$8.32).
 * A rule listed here bets more than $0.25 only while its last BIG_BET_N[id] paper bets are ahead; otherwise $0.25 ($3 stop).
 * Replay of HYPE Mid50's last 80 paper bets at $2.50 (Kalshi's fee counted): last-10 gate alone -$6.81 (worst run -$22.63),
 * with the last-20 gate for the big size +$0.77 (worst run -$15.05); with fills 2c worse -$10.70 vs -$3.00.
 */
export const BIG_BET_N: Record<string, number> = { hype_mid50: 20, fav80: 20, ...Object.fromEntries(AUTO_IDS.map((id) => [id, 20])) };
export function bigBetGate(tag: string | undefined, promo: { cents: number; dayStopCents: number }, bets: PaperBet[]): { promo: { cents: number; dayStopCents: number }; line: string } | null {
  const n = tag !== undefined ? BIG_BET_N[tag] : undefined;
  if (n === undefined || promo.cents <= FLAT_SMALL_CENTS) return null;
  const tr = paperTrend(bets, n);
  if (tr.ok) return null;
  return {
    promo: { cents: FLAT_SMALL_CENTS, dayStopCents: Math.min(promo.dayStopCents, 300) },
    line: `${tag}: betting $0.25, its last ${tr.n} paper bets are ${tr.netPerDollar >= 0 ? "+" : ""}${tr.netPerDollar.toFixed(2)} per $1 (bigger bets need the last ${n} ahead)`,
  };
}
/** Rules the bot runs on real money itself (outside the promotion job), live from the given time. */
// Dec 24, 2026 11:10 AM PT (the owner: Fav72 live at $0.25, STRICT_MIN): the bot runs it itself from now on. Its window
// sits inside BTC 73-80's (AUTO_SKIP), but BTC 73-80 has no paper record for the stricter test, so it isn't buying.
export const FAV72_LIVE_FROM = Date.parse("2026-12-24T19:15:00Z");
export const BOT_LIVE: Record<string, number> = { ...Object.fromEntries(AUTO_IDS.map((id) => [id, AUTO_FROM])), bnb_late50: Date.parse("2026-12-21T01:05:00Z"), fav72: FAV72_LIVE_FROM };
export function paperTrend(bets: PaperBet[], n: number, min = n): { ok: boolean; netPerDollar: number; n: number } {
  const done = bets
    .filter((b) => (b.result === "won" || b.result === "lost") && typeof b.profitCents === "number" && Number(b.stakeCents) > 0)
    .sort((a, b) => Date.parse(a.closeTime ?? "") - Date.parse(b.closeTime ?? ""))
    .slice(-n);
  const net = done.reduce((t, b) => t + (b.profitCents as number) / Number(b.stakeCents), 0);
  return { ok: done.length >= min && net > 0, netPerDollar: Math.round(net * 100) / 100, n: done.length };
}
/** A $1 paper bet at priceCents: won pays (100-P)/P less Kalshi's fee, lost costs the stake plus the fee. */
export function paperProfitCents(priceCents: number, won: boolean): number {
  const fee = 7 * (100 - priceCents) / 100; // cents per $1 staked (0.07 * P * (100-P) / 100 per contract, 100/P contracts)
  return won ? (100 * (100 - priceCents)) / priceCents - fee : -100 - fee;
}
const ruleTrendCache = new Map<string, { ms: number; bets: PaperBet[] | null }>();
async function rulePaperBets(d: PromoDef, nowMs: number): Promise<PaperBet[] | null> {
  const c = ruleTrendCache.get(d.id);
  if (c && nowMs - c.ms < 60_000) return c.bets;
  let bets: PaperBet[] | null = null;
  try {
    // 7 days, so the longer record (TREND_N, up to 100 bets) has enough history (Dec 24).
    const since = new Date(nowMs - 7 * 86_400_000).toISOString();
    const sb = "https://owmjaetntlnugtaelvkr.supabase.co/rest/v1/rpc/paper15_rule_s";
    const [picks, mk] = await Promise.all([
      fetch(sb, { method: "POST", headers: { apikey: FEED_KEY, Authorization: `Bearer ${FEED_KEY}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ p_series: d.series, p_since: since, p_lo: d.lo, p_hi: d.hi, p_smin: d.smin, p_smax: d.smax, p_mom_s: d.mom }) })
        .then((r) => (r.ok ? r.json() : null)) as Promise<{ ticker: string; side: string; price: number }[] | null>,
      kalshiSettled(d.series, Math.floor(Date.parse(since) / 1000)),
    ]);
    if (picks && mk?.markets) {
      const res = new Map(mk.markets.map((m) => [m.ticker, m]));
      bets = picks.flatMap((p) => {
        const m = res.get(p.ticker);
        if (!m || (m.result !== "yes" && m.result !== "no") || (p.side !== "yes" && p.side !== "no")) return [];
        const won = m.result === p.side;
        return [{ result: won ? "won" : "lost", profitCents: paperProfitCents(Number(p.price), won), stakeCents: 100, closeTime: m.close_time ?? null, priceCents: Number(p.price) }];
      });
    }
  } catch {
    bets = null;
  }
  // A failed read (Kalshi rate limits) keeps the last good record for up to 10 minutes rather than stopping the rule.
  if (!bets && c?.bets && nowMs - c.ms < 600_000) return c.bets;
  ruleTrendCache.set(d.id, { ms: nowMs, bets });
  return bets;
}
type SettledMarkets = { markets?: { ticker: string; result?: string; close_time?: string }[] } | null;
async function kalshiSettled(series: string, minCloseSec: number): Promise<SettledMarkets> {
  const url = `https://api.elections.kalshi.com/trade-api/v2/markets?series_ticker=${series}&status=settled&min_close_ts=${minCloseSec}&limit=1000`;
  for (let i = 0; i < 2; i++) {
    const r = await fetch(url, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (r?.ok) return (await r.json()) as SettledMarkets;
    await new Promise((ok) => setTimeout(ok, 1500));
  }
  return null;
}

/**
 * Dec 21, 2026 10:05 PM PT (the hourly order check): BTC 73-80's first pick (Down at 76%, 9:50:09 PM PT) reached the live
 * copy 23 s later, when the ask was 85%+, so it was never bought. Since Dec 19, only 36 of 92 such picks were still at
 * 73-80% 20 s after paper took them. Like HYPE Late50, the live copy now runs paper's rule itself on the 2-second prices
 * before paper's pick arrives: the timer sends each open Bitcoin round's first logged price (btcOpen) and whether paper
 * already passed on the round (its first 60-80% tick was under 73%). The side Bitcoin is past that price on, priced
 * 73-80% with 5-10 min left, is bought; a first look at 60-72% passes on the round, the same as paper.
 */
const b7Passed = new Set<string>();
/** Rounds BTC 73-80's own pick passed on (first look at 60-72%), each to be named once in the bot's log. */
const b7PassedNew: string[] = [];
export function btc7380PassedLines(): string[] { return b7PassedNew.splice(0); }
/**
 * Dec 23, 2026 10:40 AM PT (the hourly order check): one server copy passed on KXBTC15M-26DEC231345-45 (its first look:
 * Down at 70%), and 3 s later another copy, whose own first look came later at 73%, sent a $2.50 buy for it (unfilled).
 * Each copy kept its passed rounds in its own memory. Now the copies share them (best effort, like the fills read): a
 * round any copy passed on is passed for all.
 */
export function btc7380MergePassed(tickers: readonly string[]): void { for (const t of tickers) b7Passed.add(t); }
export function btc7380PassedList(): string[] { return [...b7Passed].slice(-60); }
const B7_PASS_KEY = "https://edart-loose15-reads.internal/b7passed";
async function b7SharedPassed(): Promise<string[]> {
  try {
    const r = await sharedStore()?.match(new Request(B7_PASS_KEY));
    const v = r ? ((await r.json()) as unknown) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
async function b7SharePassed(): Promise<void> {
  try {
    await sharedStore()?.put(new Request(B7_PASS_KEY), new Response(JSON.stringify(btc7380PassedList()), { headers: { "cache-control": "max-age=3600" } }));
  } catch {
    /* this copy's own memory still works */
  }
}
export function btc7380OwnSide(m: Pick<ZecMarket, "ticker" | "secondsLeft" | "upAsk" | "downAsk">, open: { spot: number; skip: boolean } | undefined, spot: number | null): "yes" | "no" | undefined {
  if (!open || open.skip || b7Passed.has(m.ticker) || spot === null || !(spot > 0) || !(open.spot > 0) || spot === open.spot) return undefined;
  if (m.secondsLeft < BTC7380.smin || m.secondsLeft > BTC7380.smax) return undefined;
  const side = spot > open.spot ? "yes" : "no";
  const ask = side === "yes" ? m.upAsk : m.downAsk;
  if (ask == null) return undefined;
  const p = Math.ceil(ask);
  if (p >= 60 && p < BTC7380.lo) {
    b7Passed.add(m.ticker);
    b7PassedNew.push(`skipped ${m.ticker}, its first look was ${side === "yes" ? "Up" : "Down"} at ${p}% (under ${BTC7380.lo}%), so the rule passes on this round`);
    return undefined;
  }
  return p >= BTC7380.lo && p <= BTC7380.hi ? side : undefined;
}

export function btc7380Cfg(sinceMs: number, paperSides?: Record<string, "yes" | "no">): TestCfg {
  // Live only on rounds the timer picked: with no picks sent, no bets.
  return { paperSides: paperSides ?? {}, label: `${BTC7380_ID} live test`, tag: BTC7380_ID, promoted: true, since: Math.max(sinceMs, BTC7380_FROM), until: PROMO_UNTIL,
    series: "KXBTC15M-", product: "BTC-USD", fromCents: BTC7380.lo, toCents: BTC7380.hi, minSecondsLeft: BTC7380.smin, maxSecondsLeft: BTC7380.smax,
    betCents: BTC7380.betCents, smallBetCents: BTC7380.betCents, dropAfterCents: 1_000_000, dayStopCents: BTC7380.dayStopCents };
}

export function hourfavCfg(sinceMs: number, paperSides?: Record<string, "yes" | "no">): TestCfg {
  // Live only on rounds its paper account picked: with no picks sent, no bets.
  return { paperSides: paperSides ?? {}, label: `${HOURFAV_ID} live test`, tag: HOURFAV_ID, promoted: true, since: sinceMs, until: PROMO_UNTIL, series: "KX",
    fromCents: HOURFAV.lo, toCents: HOURFAV.hi, minSecondsLeft: HOURFAV.smin, maxSecondsLeft: HOURFAV.smax, betCents: HOURFAV.betCents,
    smallBetCents: HOURFAV.betCents, dropAfterCents: 1_000_000, dayStopCents: HOURFAV.dayStopCents };
}

/** The live test for a promoted paper rule, live from sinceMs. paperSides (ticker -> side), when the timer sends it, is
 * the side the rule's paper account took in each open round: the live copy then buys only that side (see looseTest). */
export function promotedCfg(d: PromoDef, sinceMs: number, paperSides?: Record<string, "yes" | "no">): TestCfg {
  return { paperSides, label: `${d.id} live test`, tag: d.id, promoted: true, since: sinceMs, until: PROMO_UNTIL, series: `${d.series}-`, product: d.product,
    fromCents: d.lo, toCents: d.hi, minSecondsLeft: d.smin, maxSecondsLeft: d.smax, momS: d.mom, betCents: 100, smallBetCents: 25, dropAfterCents: 100, dayStopCents: 100 };
}

/** A promoted rule's bet: $0.25, $1 once it has PROMO_LIFT_ROUNDS settled live rounds and is ahead. Day stop $1, $2 at $1. */
// Dec 18 4:40 PM PT (the owner, on ZEC Mid50 at 6-0 on paper, $7.43: "let's put Zec at $1"): these promoted rules bet $1
// a round from now ($2 day stop), without waiting for 20 live rounds. Still paused whenever their paper account stops passing.
// Dec 18 4:55 PM PT (the owner: "Yes put it back"): a 3-week replay of ZEC Mid50 (635 rounds) came out about -2.6c per $1,
// so today's 6-0 looks like a streak. ZEC goes back to the normal $0.25 start; the set stays for later use.
export const PROMO_DOLLAR = new Set<string>([]);
// Dec 18 5:55 PM PT (the owner: "Yes [set up the step-ups] but don't wait for my yes make the decision just don't lose us
// money"): each promoted rule steps up on its own real-money record, and back down the moment it slips. A step needs
// more settled live rounds AND a real cushion of live profit, so a bigger bet is only made with the rule's own winnings
// at stake; a losing run drops it straight back. Day stops grow with the step (the most one rule can lose in a day).
//   $0.25 to start, $1 stop (Dec 18 9:15 PM PT, the owner: "let's bet $0.50 then up from $0.25": start is now $0.50)
//   $1 after 20 live rounds while ahead,            $2 stop
//   $2 after 40 live rounds and up $2.00 or more,   $4 stop
//   $5 after 80 live rounds and up $6.00 or more,   $10 stop
// The day brake still halves the bet after the rule's own losing day, and a loss still pauses the rule (monemetrics-app).
// Dec 19, 2026 7:40 AM PT (the owner: "Do not wait ... the weekends [are] the best days", then "No do $2"): every promoted
// rule bets $2 a round from now ($4 day stop), never more than the cash that is free (TestCfg.cashCents). The $1 and $2
// steps are folded into the $2 start; the $5 step stays.
// Dec 19, 2026 3:42 PM PT (the owner: "$5 bets"): every promoted bet is a flat $5, day stop two bets ($10).
// Dec 19, 2026 11:47 PM PT (the owner: "let's go with $15 too", matching their paper Bet): every promoted bet is $15, day stop two bets ($30).
export const PROMO_START = { cents: 1500, dayStopCents: 3000 } as const;
/** Share of the free cash a promoted bet grows to (Dec 19 7:50 AM PT), never below PROMO_START. */
// Dec 19, 2026 3:35 PM PT (the owner, after a $28.85 HYPE loss at 10%: "stop betting at this size"): 3% of the free cash.
// Dec 19, 2026 3:40 PM PT (the owner: "Start doing $2 bets", then "$5 bets"): no growth with the cash; every promoted bet is PROMO_START.
export const PROMO_SHARE = 0;
export const PROMO_STEPS = [
  { rounds: 80, aheadCents: 600, cents: 1500, dayStopCents: 3000 }, // Dec 19 11:47 PM PT: flat $15 (the owner)
] as const;
// Dec 19, 2026 4:25 PM PT (the owner: "why don't we put this back and start at $1"): HYPE Mid50 and HYPE Late50 were put
// back live by hand after their 4:15 PM losses, at $1 a round ($2 day stop) instead of $5.
// Dec 19, 2026 6:16 PM PT (the owner: "Have all bets be $5 even the $0.25 ones"): HYPE Late50 and Fav72 bet $5 too.
export const PROMO_ONE_DOLLAR = new Set<string>([]);
/** Dec 19, 2026 5:10 PM PT (the owner: "they get more size just lower bets can't we start it at $0.25"): HYPE Mid50 and
 * HYPE Early55 (won 73% / 70% on paper against 57-59% break-even) bet $0.25 for real; size grows only once fresh results hold.
 * Dec 19, 2026 5:46 PM PT (the owner: "Yes raise this to $5"): both back to the $5 default. */
export const PROMO_QUARTER = new Set<string>([]);
// Dec 20, 2026 2:35 AM PT (the owner: "Yes" to lowering the two HYPE rules that lost at $15 tonight): HYPE Early55 and
// HYPE Late50 bet $5 a round ($10 day stop); every other live rule stays at $15.
// Dec 20, 2026 3:05 AM PT (the owner: "Yes please"): ZEC Mid50 joins at $5 (lost 3 of its last 4 real bets).
// Dec 20, 2026 4:15 AM PT (the owner: "Yes do it all"): HYPE Mid50 joins at $5 (its $15 bet stacked on HYPE Early55's $5
// in the 4:15 AM round; both lost, -$20.60).
// Dec 20, 2026 5:10 AM PT (the owner, after HYPE lost $36.50 of real money by 5 AM while the other coins made $20.72:
// "Yes" to moving the three HYPE rules back to paper): these rules keep their paper accounts but never bet real money,
// whatever the promotion job says, until the owner says otherwise.
// Dec 20, 2026 7:15 AM PT (the owner: "Yes"): XRP Late60, ZEC Mid50 and ETH Late55 join them (real money since Dec 19:
// XRP 1 of 4, -$8.55; ZEC 3 of 8, -$13.95; ETH 3 of 5, -$0.37; -$22.87 together).
// Dec 20, 2026 7:25 AM PT (the owner: "Bitcoin, BNB, DOGE"): Bitcoin Fav72 and BNB Late65 go to paper too. Real money is
// only ALWAYS_LIVE below.
// Dec 20, 2026 8 AM PT (the owner: "Yes move BNB Late50 to paper and add the three paper rules"): BNB Late50 too (22 days of
// Kalshi's official results: 45% wins at 53% prices, -10c per $1).
// Dec 20, 2026 2:05 PM PT: HYPE Late50 back on real money (LATE50_STEPS).
// Dec 21, 2026 6:15 AM PT (the owner: "Yes stop those four, keep Hour fav"): HYPE Mid50, HYPE Late50, SOL Late60 and BNB
// Late50 go to paper only (real money since the $5 change: 3 of 13 won, -$40.83 together with BNB's 4:45 AM loss). Hour fav
// is the only real-money rule; a rule here never buys for real, whether the timer promotes it or the bot runs it (BOT_LIVE).
// Dec 23, 2026 3:05 PM PT: the auto ladder (AUTO_IDS) replaces the hand-kept paper-only list; paper gates decide now.
// Dec 24, 2026 4:20 AM PT (the owner: "Yes" to every rule at $0.25 and turning off the real-money losers): HYPE Mid50
// (-$2.99 on Dec 23), Early50 Bitcoin (-$1.21) and SOL Early50 (-$0.53) go to paper only.
// Dec 24, 2026 7:20 AM PT (the owner: "switch to the stricter test"): the stricter paper test (STRICT_TEST) decides for every
// rule now, so no rule is held on paper by hand.
// Dec 24, 2026 5:30 PM PT (the owner: "Yes don't ask do this automatically next time"): HYPE Mid60 to paper only (its first
// 4 real $1 bets: 1 won, -$2.40). The real-money stop (realStop) below now does this by itself for every rule.
// Dec 26, 2026 4:05 PM PT (the owner's standing rule: move a rule to paper once its real bets since 7:10 AM PT Dec 25 are
// down $0.50): Fav72 to paper only (6 real $0.25 bets since then: 3 won, -$0.51).
export const PAPER_ONLY = new Set<string>(["hype_mid60", "fav72"]);
/** Dec 24, 2026 9:10 PM PT (the owner: "Let's stop the loss please", the day at -$11.52): no rule buys with real money;
 * paper keeps running. Set false only with the owner's yes. */
// Dec 25, 2026 7:10 AM PT (the owner: "Yes", to turning the automatic paper-to-real system back on, every rule at $0.25):
// off again; the stricter paper test and the real-money stop decide, HYPE Mid60 stays PAPER_ONLY.
export const ALL_PAPER = false;
/**
 * Dec 24, 2026 5:30 PM PT (the owner: "do this automatically next time I was sleeping", "don't wait until it starts to lose
 * $2 considering bet size were low"): a live rule stops betting real money, without asking, as soon as its last
 * REAL_STOP_N real bets (since QUARTER_FROM) are down by one bet's worth or more ($1 for a $1 rule, $0.25 for a $0.25
 * rule). It goes back to real money only after REAL_STOP_PAPER_N paper bets settled after its last real bet are ahead at
 * real prices (2c added, Kalshi's fee counted).
 */
/**
 * Dec 24, 2026 5:40 PM PT (the owner: "Yes put the trend plan on all three"): HYPE rules run in streaks (2 weeks of paper,
 * prices 2c worse, fees counted: after a loss HYPE Mid50 won 55% vs 69% after a win; Early55 49% vs 65%). The trend plan
 * skips the round after the rule's last settled paper bet lost and bets double after 3 paper wins in a row. Replay, per $1:
 * Mid50 +$21.61 -> +$40.40 (both weeks better), Late50 +$11.47 -> +$17.23, Early55 -$20.65 -> +$17.24. Not for Fav72 (it
 * won the round after every one of its 8 paper losses). The stricter paper test judges these rules as the plan plays them.
 */
export const TREND_PLAN = new Set<string>(["hype_mid50", "hype_late50", "hype_early55"]);
const settledPaper = (bets: PaperBet[], beforeMs = Infinity) => bets
  .filter((b) => (b.result === "won" || b.result === "lost") && Date.parse(b.closeTime ?? "") <= beforeMs)
  .sort((a, b) => Date.parse(a.closeTime ?? "") - Date.parse(b.closeTime ?? ""));
/** 0 (skip), 1 or 2: the trend plan's size for the next bet, from the paper bets settled by beforeMs. */
export function trendPlanSize(bets: PaperBet[], beforeMs: number): 0 | 1 | 2 {
  const done = settledPaper(bets, beforeMs);
  if (done.length && done[done.length - 1]!.result === "lost") return 0;
  return done.length >= 3 && done.slice(-3).every((b) => b.result === "won") ? 2 : 1;
}
/** The paper record as the trend plan plays it: skipped bets dropped, doubled bets counted twice. */
export function trendPlanBets(bets: PaperBet[]): PaperBet[] {
  const done = settledPaper(bets);
  const out: PaperBet[] = [];
  done.forEach((b, i) => {
    const prev = done.slice(Math.max(0, i - 3), i);
    const size = prev.length && prev[prev.length - 1]!.result === "lost" ? 0 : prev.length === 3 && prev.every((x) => x.result === "won") ? 2 : 1;
    for (let k = 0; k < size; k++) out.push(b);
  });
  return out;
}
export const REAL_STOP_N = 10;
export const REAL_STOP_PAPER_N = 20;
export function realStop(recent: { sec: number; net: number }[], betCents: number, paper: PaperBet[]): { stopped: boolean; net: number; paperN: number; paperNet: number } {
  const last = recent.filter((r) => r.sec * 1000 >= QUARTER_FROM).slice(-REAL_STOP_N);
  const net = Math.round(last.reduce((t, r) => t + r.net, 0));
  if (!last.length || net > -betCents) return { stopped: false, net, paperN: 0, paperNet: 0 };
  const after = last[last.length - 1]!.sec * 1000;
  const since = paper.filter((b) => (b.result === "won" || b.result === "lost") && Number(b.priceCents) > 0 && Date.parse(b.closeTime ?? "") > after);
  const paperNet = Math.round(since.reduce((t, b) => t + strictNet(Number(b.priceCents), b.result === "won"), 0) * 100) / 100;
  return { stopped: !(since.length >= REAL_STOP_PAPER_N && paperNet > 0), net, paperN: since.length, paperNet };
}
/**
 * Dec 24, 2026 4:20 AM PT (the owner: "Should we lower the bet amount?" then "Yes"): after the safety stop tripped, every
 * real-money rule bets $0.25 ($3 day stop at most), Hour fav included: no pot-size bets, no Hour fav steps, no growing with
 * cash. A rule moves up only after 100 real $0.25 bets that are ahead after fees, a replay and the owner's yes.
 */
/**
 * Dec 24, 2026 6:10 AM PT (the owner: "let's not put real $ in until we start to win again"): no new real-money buys from
 * any rule; paper keeps running. Sales and open bets go on. Set false (with the owner's yes) to put rules back on real money.
 */
export const REAL_MONEY_OFF = true;
export const REAL_MONEY_OFF_LINE = "paper only: no real-money buys until rules win again (the owner, Dec 24)";
/**
 * Dec 24, 2026 7:20 AM PT (the owner: "Yes run the replay and switch to the stricter test", "Let's start winning again"):
 * the old check (last 100 paper bets ahead at paper's own prices) let rules through that lost with real money, because real
 * fills cost 0.5-3c more than paper's price. A rule now bets real money ($0.25, QUARTER_ONLY) only while BOTH its last
 * STRICT_N settled paper bets AND its whole 7-day paper record are ahead with STRICT_ADD_CENTS added to every price and
 * Kalshi's fee counted, and it has at least STRICT_N bets. Replay (7 days of each rule's paper picks, Kalshi results):
 * passing now HYPE Mid50 (last 100 +$9.20 per $1, both halves of the week ahead), HYPE Late50 (+$2.76) and BNB Late50
 * (+$0.94); Early50 (+$10.44 last 100 but behind over the week), SOL Early50, DOGE Late60, Fav80, BTC 73-80 and the
 * rest wait on paper. Rules with no 15-minute paper record (Hour fav, BTC 73-80) wait. Other real-money steps stay off
 * (REAL_MONEY_OFF).
 */
export const STRICT_TEST = true;
export const STRICT_N = 100;
export const STRICT_ADD_CENTS = 2;
/** Net per $1 of a paper bet at priceCents + STRICT_ADD_CENTS, Kalshi's fee counted. */
export function strictNet(priceCents: number, won: boolean): number {
  const q = Math.min(99, priceCents + STRICT_ADD_CENTS);
  const fee = (7 * (100 - q)) / 100;
  return (won ? (100 * (100 - q)) / q - fee : -100 - fee) / 100;
}
/**
 * Dec 24, 2026 11:10 AM PT (the owner: "What about [Fav72] can we go live with this at $0.25"): Fav72 bets rarely (about 5
 * a day), so it goes live at $0.25 with 30+ paper bets instead of 100; both its records must still be ahead at price + 2c
 * with the fee. Replay then (7 days, $5 a bet): 37 bets, 81% won at 76%, +$9 (+$4 with fills 2c worse); the week before
 * 9 bets, +$6 2c worse.
 */
export const STRICT_MIN: Record<string, number> = { fav72: 30 };
export function strictPaperTest(bets: PaperBet[], min = STRICT_N): { ok: boolean; n: number; lastNet: number; allNet: number } {
  const done = bets
    .filter((b) => (b.result === "won" || b.result === "lost") && Number(b.priceCents) > 0)
    .sort((a, b) => Date.parse(a.closeTime ?? "") - Date.parse(b.closeTime ?? ""));
  const sum = (arr: PaperBet[]) => arr.reduce((t, b) => t + strictNet(Number(b.priceCents), b.result === "won"), 0);
  const lastNet = Math.round(sum(done.slice(-STRICT_N)) * 100) / 100;
  const allNet = Math.round(sum(done) * 100) / 100;
  return { ok: done.length >= min && lastNet > 0 && allNet > 0, n: done.length, lastNet, allNet };
}
export const QUARTER_ONLY = true;
/** Each rule's day (and day stop) counts from here, so losses at the old sizes earlier today don't hold it. */
export const QUARTER_FROM = Date.parse("2026-12-24T12:20:00Z");
/**
 * Dec 24, 2026 3:25 PM PT (the owner: "Yes", to letting the live rules pay up to 2c above the price on screen): since noon
 * every unfilled live buy would have won (Fav72 x3, HYPE Mid60 x1) while filled ones went 3-3; an order at exactly the
 * shown ask misses whenever the price ticks up, which happens most when the bet is about to win. The order's limit is
 * the ask + 2c (Kalshi fills at the best ask at or below it); the stake stays within the bet (counted at the limit).
 * The stricter paper test already scores every paper bet at price + 2c.
 */
/** HYPE Mid60 never buys the side opposite HYPE Mid50's paper pick for the same round (T.against, the timer's picks). */
export function againstMid50(tag: string | undefined, mid50Side: "yes" | "no" | undefined, side: "yes" | "no"): boolean {
  return tag === "hype_mid60" && mid50Side !== undefined && mid50Side !== side;
}
export const PAY_UP_CENTS = 2;
export const PAY_UP_IDS = new Set<string>(["hype_mid50", "hype_late50", "fav72", "hype_mid60"]);
export function payUpLimitCents(T: { promoted?: unknown; tag?: string }, askCents: number): number {
  return T.promoted && PAY_UP_IDS.has(T.tag ?? "") ? Math.min(99, askCents + PAY_UP_CENTS) : askCents;
}
export const QUARTER_CENTS = 25;
export const QUARTER_DAY_STOP_CENTS = 300;
/**
 * Dec 24, 2026 11:30 AM PT (the owner: "let's put $1 on this and see what happens", on Fav72): Fav72 bets $1 instead of
 * $0.25, $3 day stop (three losses). Replay then (7 days, $5 a bet): 37 bets, 81% won at 76%, +$9 (+$4 with fills 2c
 * worse); the week before 9 bets, +$6 2c worse. It still bets only while it passes the stricter paper test (STRICT_MIN).
 */
// Dec 24, 2026 12:10 PM PT (the owner: "Yes raise it to $1"): HYPE Mid60 also bets a fixed $1, $3 day stop.
// Dec 25, 2026 7:10 AM PT (the owner: "Yes", every rule at $0.25): Fav72 and HYPE Mid60 back to $0.25 (their $1 bets lost Dec 24).
export const QUARTER_SIZE: Record<string, { cents: number; dayStopCents: number }> = {};
export function quarterCents(tag: string | undefined): number {
  return QUARTER_SIZE[tag ?? ""]?.cents ?? QUARTER_CENTS;
}
// Dec 23, 2026 2:50 PM PT (the owner: "Can't we put these to $0.25 and then raise them as we do as they perform on paper"):
// BNB Late50 back on real money at $0.25 ($3 day stop) while its last 20 paper bets are ahead (TREND_N); it moves to pot-size
// bets only once its last 10 real bets are ahead (flatStep) AND its last 20 paper bets are ahead (BIG_BET_N). Its record
// restarts now (PROMO_FLAT_FROM), so the Dec 20-21 $5 losses don't count. Paper then: last 20 +$6.66 per $1, today 7 of 12.
// Dec 22, 2026 8:20 AM PT (the owner: "Yes" to HYPE Mid50 and Fav80 back on real money): both bet a flat $0.25, $3 day stop
// each (PROMO_FLAT), from Las Vegas midnight Dec 23 (PROMO_FLAT_FROM), only while their last 10 paper bets are ahead
// (TREND_N). Paper then: HYPE Mid50 last 100 bets 64 won, +16c per $1 (last 10: 9 won); Fav80 last 99 bets 87 won, +7c per
// $1 (last 30: 29 won). Moving up needs about 20 real bets that track paper, a replay and the owner's yes.
// Dec 20, 2026 12:40 PM PT (the owner: "Move bnb late50 back to paper"): BNB Late50 off real money again.
// Dec 20, 2026 12:20 PM PT (the owner: "Just BNB Late50 at $0.25 then"): BNB Late50 back on real money at a flat $0.25 a bet,
// $3 day stop (PROMO_FLAT). Replay at $0.25 since Nov 29 (Kalshi results): 500 bets, 53% won at 53%, -$4.95 (-$9.47 with
// fills 2c worse), worst day -$3.94; last week +$3.64. A live read at the smallest size, on the owner's say-so.
// Dec 20, 2026 10:40 AM PT (the owner: "Yes keep money on just those two"): Fav80 and BNB Fav85 too (they could not buy
// anyway: their prices are outside 50-60%). Real money: Hour fav and HYPE Mid50 only.
// Dec 20, 2026 8:35 AM PT (the owner: "So then we put these on paper only too"): Late60 and DOGE Mid50 too (22 days of
// Kalshi results at 50-60%: about break-even together). Real money is Hour fav (HOURFAV) only; Fav80 and BNB Fav85 stay
// listed below but cannot buy (their prices are outside 50-60%).
/** Dec 20, 2026 7:25 AM PT (the owner: "Bitcoin, BNB, DOGE"): these bet real money full-time. A loss no longer pauses them
 * (the promote job keeps them live); it drops the bet back to $5 (PROMO_LADDER), and the $20 day stop still holds.
 * Paper at the $5 ladder over Dec 19-20: Fav80 +$58.55, BNB Late50 +$25.26, BNB Fav85 +$16.22, Late60 +$10.59, DOGE Mid50 +$3.93. */
export const ALWAYS_LIVE = new Set<string>(["hype_late50"]);
/**
 * Dec 20, 2026 10:20 AM PT (the owner: "Yes"): HYPE Mid50 back on real money at a flat $1 a bet (no ladder, no day brake),
 * $10 day stop. 22 days of Kalshi's official results at $5: 637 bets, 60% won at 55% prices, +$215, ahead in every week
 * (+$4.37 a day with fills 2c worse). Real HYPE Dec 18-20 won 32 of 49 yet lost $66 on $15-$28 bets, so the size stays
 * flat. Step to $5 ($25 stop) only on the owner's say-so after about 100 real bets whose fills match paper within ~1c.
 */
// Dec 20, 2026 5:05 PM PT (the owner: "Can't we test $0.25? Right now"): SOL Late60 and BNB Late50 at a flat $0.25, $3 day stop.
// Dec 20, 2026 5:40 PM PT (the owner: "Yes set them to $5 now"): HYPE Mid50, SOL Late60 and BNB Late50 at a flat $5 a bet,
// $25 day stop each (HYPE Late50 held at its $5 step, LATE50_MIN_LEVEL/LATE50_MAX_LEVEL). Replay Nov 29-Dec 20 of the live
// rules with their trend gates, fills 2c worse, at $10: +$50.10 a day average, worst day -$45.65, worst drop -$187; $5 is
// half. $10 waits until the account is big enough that a -$190 drop costs under a third of it.
export const PROMO_FLAT: Record<string, { cents: number; dayStopCents: number }> = { ...Object.fromEntries(AUTO_IDS.map((id) => [id, { cents: 25, dayStopCents: 300 }])), hype_mid50: { cents: 25, dayStopCents: 300 }, fav80: { cents: 25, dayStopCents: 300 }, bnb_late50: { cents: 25, dayStopCents: 300 } };
/** When each PROMO_FLAT rule started at its flat size (its day stop counts from here, or Las Vegas midnight if later). */
export const PROMO_FLAT_FROM: Record<string, number> = { ...Object.fromEntries(AUTO_IDS.map((id) => [id, AUTO_FROM])), hype_mid50: Date.parse("2026-12-22T17:30:00Z"), fav80: Date.parse("2026-12-22T17:30:00Z"), bnb_late50: Date.parse("2026-12-23T22:50:00Z") };
export const PROMO_FIVE = new Set<string>(["hype_early55", "hype_late50", "zec_mid50", "hype_mid50"]);
/** Dec 20, 2026 4:15 AM PT (the owner: "Yes do it all"): one real bet per round on these coins. Once any rule holds a
 * round, the other live rules on that coin skip it (either side), so two rules never stack their losses. */
// Dec 22, 2026: Bitcoin too, now that BTC 73-80 and Fav80 both bet its rounds for real (one of them per round).
export const ONE_BET_PER_ROUND = ["KXHYPE15M-", "KXBTC15M-"] as const;
/** Dec 20, 2026 2:05 PM PT: HYPE Late50 may join a HYPE round another rule holds, on the same side only (the side check
 * in looseTest still skips the other side). */
export const LATE50_JOINS_SAME_SIDE = true;
export function roundTaken(ticker: string, boughtTickers: Set<string>, heldTickers: Set<string>): boolean {
  if (!ONE_BET_PER_ROUND.some((s) => ticker.startsWith(s))) return false;
  return boughtTickers.has(ticker) || heldTickers.has(`${ticker}|yes`) || heldTickers.has(`${ticker}|no`);
}
// Dec 20, 2026 4:10 AM PT (the owner: "Yes" to testing bigger bets on the winners): Fav72 (Bitcoin, 7 of 7 real since the
// $15 switch, +$21.96) and DOGE Mid50 (4 of 5, +$18.67) bet $25 a round ($50 day stop). After the rule's first real loss
// of the day (Las Vegas time) it goes back to $15 until midnight. Judge after 20 real bets at $25.
export const PROMO_RAISED = new Set<string>(["fav72", "doge_mid50"]);
export const PROMO_RAISED_BET = { cents: 2500, dayStopCents: 5000 } as const;
// Dec 20, 2026 7:00 AM PT (the owner, after BNB Late50 lost $15.51 at 6:25 AM: "stop betting $15 ... we were suppose to bet $5
// then gradually increase if it was a trend of wins"): every live rule starts each day (Las Vegas time) at $5 and steps up
// only on its own real-money wins in a row today: $10 after 3, $15 after 6 (Fav72 and DOGE Mid50: $25 after 9). Any loss
// drops it straight back to $5. Day stop $20 a rule.
export const PROMO_LADDER = [
  { wins: 0, cents: 500 },
  { wins: 3, cents: 1000 },
  { wins: 6, cents: 1500 },
] as const;
export const PROMO_LADDER_RAISED = { wins: 9, cents: 2500 } as const;
export const PROMO_DAY_STOP_CENTS = 2000;
export function promoBet(rounds: number, totalCents: number, id?: string, lostToday = false, winStreak = 0): { cents: number; dayStopCents: number } {
  void rounds; void totalCents; void lostToday;
  if (id === HOURFAV_ID) return { cents: HOURFAV.betCents, dayStopCents: HOURFAV.dayStopCents };
  if (id === BTC7380_ID) return { cents: BTC7380.betCents, dayStopCents: BTC7380.dayStopCents };
  if (id && PROMO_FLAT[id]) return { ...PROMO_FLAT[id]! };
  let cents: number = PROMO_LADDER[0].cents;
  for (const st of PROMO_LADDER) if (winStreak >= st.wins) cents = st.cents;
  if (id && PROMO_RAISED.has(id) && winStreak >= PROMO_LADDER_RAISED.wins) cents = PROMO_LADDER_RAISED.cents;
  return { cents, dayStopCents: PROMO_DAY_STOP_CENTS };
}

/** When a 15-minute round closes (epoch ms), from its ticker (e.g. KXBTC15M-26DEC181515-15 = Dec 18 2026 3:15 PM New York). */
export function closeMsOfTicker(ticker: string): number | null {
  const m = /-(\d{2})([A-Z]{3})(\d{2})(\d{2})(\d{2})-/.exec(ticker);
  if (!m) return null;
  const mon = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"].indexOf(m[2]!);
  if (mon < 0) return null;
  const guess = Date.UTC(2000 + Number(m[1]), mon, Number(m[3]), Number(m[4]), Number(m[5]));
  const ny = new Date(new Date(guess).toLocaleString("en-US", { timeZone: "America/New_York" }));
  const utc = new Date(new Date(guess).toLocaleString("en-US", { timeZone: "UTC" }));
  return guess + (utc.getTime() - ny.getTime());
}

/** Which live 15-minute test a Bitcoin buy fill belongs to: under 4 min left = late60; 81c or more = fav80; else band55. */
export function fillRule(f: Fill): "late60" | "fav80" | "band55" {
  const tk = f.ticker ?? f.market_ticker ?? "";
  const close = closeMsOfTicker(tk);
  const at = Date.parse(f.created_time ?? "");
  if (close !== null && Number.isFinite(at) && close - at <= 240_000) return "late60";
  const price = Math.round(Number(f.outcome_side === "no" ? f.no_price_dollars : f.yes_price_dollars) * 100);
  return price >= 81 ? "fav80" : "band55";
}

/** Which live rule a 15-minute buy fill belongs to, from the seconds left when it filled and its price. */
/**
 * Dec 21, 2026 (bug): Hour fav's limit is 70%+, but Kalshi often fills it cheaper (BTC 67%, XRP 66% at 2:30-2:45 AM PT).
 * Those fills read as no rule's, so Hour fav kept retrying a round it already held (repeated 409s) and its step and day
 * stop left them out. Since Dec 21 6:30 AM PT Hour fav is the only real-money rule, so a buy in its rounds and time left
 * down to 62% is its own (the 15-min rules that bought at 50-60% are paper only).
 */
export const HOURFAV_FILL_LO = 62;
export function ruleOfFill(f: Fill): string {
  const tk = f.ticker ?? f.market_ticker ?? "";
  const close = closeMsOfTicker(tk);
  const at = Date.parse(f.created_time ?? "");
  const left = close !== null && Number.isFinite(at) ? (close - at) / 1000 : null;
  const price = Math.round(Number(f.outcome_side === "no" ? f.no_price_dollars : f.yes_price_dollars) * 100);
  // Hour fav (live from Dec 20, 2026 8:30 AM PT): any coin at 70-89% with 2-10 min left in its hours. No other live rule
  // buys at 70%+ for real then (the others buy only at 50-60%).
  if (Number.isFinite(at) && at >= HOURFAV_FROM && left !== null && left >= HOURFAV.smin - 20 && left <= HOURFAV.smax + 1
    && price >= HOURFAV_FILL_LO && price <= HOURFAV.hi + 1 && hourfavRound(tk)) return HOURFAV_ID;
  // BTC 73-80 (live from Dec 21, 2026 9:50 PM PT): Bitcoin outside Hour fav's hours with 5-10 min left, filled at 62-81%.
  if (tk.startsWith("KXBTC15M-") && Number.isFinite(at) && at >= BTC7380_FROM && left !== null && left >= BTC7380.smin - 20
    && left <= BTC7380.smax + 1 && price >= HOURFAV_FILL_LO && price <= BTC7380.hi && !hourfavRound(tk)) return BTC7380_ID;
  // Fav72 (live from Dec 19 4:25 PM PT): Bitcoin at 72-79% with about 9 min left. The older Bitcoin tests have all ended.
  // Dec 24, 2026 7:05 PM PT: with the 2c pay-up (PR #831) Fav72 fills at up to 81c; its 6:45 PM loss filled at 81c and
  // wasn't counted as Fav72's, so the real-money stop (realStop) missed two $1 losses in a row.
  if (tk.startsWith("KXBTC15M-") && left !== null && left >= 500 && left <= 561 && price >= 72 && price <= 79 + PAY_UP_CENTS) return "fav72";
  if (tk.startsWith("KXBTC15M-")) return left !== null && left > 605 ? "early50" : fillRule(f);
  const mine = PROMOTABLE.filter((d) => tk.startsWith(`${d.series}-`) && left !== null && left >= d.smin - 20 && left <= d.smax + 1);
  const best = mine.sort((a, b) => dist(price, a) - dist(price, b))[0];
  return best?.id ?? "other";
}
const dist = (p: number, d: { lo: number; hi: number }) => (p < d.lo ? d.lo - p : p > d.hi ? p - d.hi : 0);

/** The rule's own fills: each tagged test (and Band55) counts only its own fills; the older tests keep every fill of their series. */
function ownFills(fills: Fill[], t: TestCfg): Fill[] {
  const id = t.tag ?? (t.raiseAfterMs !== undefined ? "band55" : null);
  return id ? fills.filter((f) => ruleOfFill(f) === id) : fills;
}

/** True when the account holds more of `outcome` on `ticker` than the other tests' visible buys explain (this test bought it). */
export function alreadyHeld(heldContracts: number, buys: Fill[], ticker: string, outcome: "yes" | "no", t: TestCfg): boolean {
  const mine = new Set(ownFills(buys, t));
  const others = buys
    .filter((f) => (f.ticker ?? f.market_ticker ?? "") === ticker && (f.outcome_side === "no" ? "no" : "yes") === outcome && !mine.has(f))
    .reduce((n, f) => n + Number(f.count_fp ?? 0), 0);
  return heldContracts - others > 0.01;
}

/** True when Bitcoin moved toward `outcome` over the last momS seconds (both prices from the bot's own record). */
export function movedItsWay(outcome: "yes" | "no", now: number | null, then: number | null): boolean {
  if (now === null || then === null || !(now > 0) || !(then > 0)) return false;
  return outcome === "yes" ? now > then : now < then;
}

/** Band55's bet: $0.25, then $1 while its real results since `since` are up `raiseAtCents` or more (after its first hour). */
/** True when the exchange price says the bought side is losing right now (spot on the wrong side of the start line). */
/**
 * Dec 19, 2026 7:30 AM PT (the owner: "don't wait do it, isn't this risk mitigation"): promoted rules don't buy for real at
 * 66-75%. Paper (all coin rules, Dec 17-19): 41 bets at 66-75%, 71% won, about break-even (-0.2c per $1); live Dec 19:
 * 2W 2L, -2%. 56-65% made +3c (paper) / +49% (live), 50-55% +14c (paper). Paper keeps betting that range, to watch it.
 */
export const PROMOTED_SKIP_PRICE = { lo: 66, hi: 75 } as const;
/**
 * Dec 19, 2026 4:10 PM PT (the owner: "we want 55-60% right"): real money buys only at 50-60%. Paper, last 100 bets of each
 * coin rule: 50-55% 93 bets +7.3c per $1, 55-60% 164 bets +10.4c, 60-65% 89 bets +2.1c, 65-70% -7.3c, 75-80% -2.4c,
 * 80-95% 90 bets about +1c. Real fills run about 2c worse than paper, which takes ~3-4c per $1 off at these prices, so
 * only 50-60% stays clearly ahead. Paper keeps betting every range, to watch it.
 */
export const PROMOTED_LIVE_PRICE = { lo: 50, hi: 60 } as const;
/**
 * Dec 20, 2026 11:10 PM PT: SOL Late60 (bought by the bot itself, BOT_LIVE) picks at 60-65% by design, and the 50-60% range
 * skipped every one of its picks ("64% is outside 50-60%") since it went live at 5:05 PM. Fav72, Hour fav and the BOT_LIVE
 * rules buy only their own price range; the 50-60% range applies to the other promoted rules.
 */
export function liveSkipsPrice(tag: string | undefined, priceCents: number): boolean {
  // Dec 22, 2026 (bug): Fav80 buys at 81-85% by design, and this 50-60% range skipped its first live pick ("84% is outside").
  if (tag === "fav72" || tag === "fav80" || tag === HOURFAV_ID || tag === BTC7380_ID || (tag !== undefined && BOT_LIVE[tag] !== undefined)) return false;
  return promotedSkipsPrice(priceCents);
}
export function promotedSkipsPrice(priceCents: number): boolean {
  return priceCents < PROMOTED_LIVE_PRICE.lo || priceCents > PROMOTED_LIVE_PRICE.hi
    || (priceCents >= PROMOTED_SKIP_PRICE.lo && priceCents <= PROMOTED_SKIP_PRICE.hi);
}

/**
 * Dec 19, 2026 8:10 AM PT (after DOGE Mid50 lost $2.05 at 7:45 AM; the owner: "every loss we study & mitigate"): promoted
 * rules don't buy for real when the coin is within 0.02% of the round's start line. Replay of 11 coin rules, Dec 10-19,
 * 2,254 paper bets: within 0.02% 558 bets, 52% won, -8c per $1; further out 1,696 bets, +3.5c per $1. Week total +$13.50
 * (all) vs +$59.72 (0.02% minimum) at $1 a bet; Dec 10-14 -$49.83 vs +$7.06, Dec 15-19 +$63.33 vs +$52.66. Paper unchanged.
 */
export const PROMOTED_MIN_LINE_PCT = 0.02;

/**
 * Dec 19, 2026 (the owner: "Yes", before betting $50-$200): a stop across every rule for the day. Each live rule stops on
 * its own after two bets' worth of losses, but with up to 6 rules live a bad day could lose ~60% before the 7-day safety
 * stop. Now no new real buys once the day (since midnight Las Vegas time, settled trades) is down ALL_RULES_DAY_STOP of what
 * the account was worth at the day's start (cash plus open positions now, less today's profit). Resumes at midnight.
 */
export const ALL_RULES_DAY_STOP = 0.2;
/**
 * Dec 19, 2026 1:00 PM PT (the owner: "simulate how the live setup would be if the balance was larger"): the live setup at
 * $50 lost 5 bets in the 12:45 PM round at once (DOGE Mid50, HYPE Early55, Late50, Mid50 and ZEC Mid50, every coin fell
 * together), $50 to $27.76 in one round. The 20% day stop can't stop that: all five were bought before any settled. Replay
 * of every promoted paper round at $50, 10% a bet: no cap $249.73 after 24 h, $45.21 after 6 h; at most 20% of the account
 * on one round $268.76 and $62.64, ahead in every window from 1 to 40 hours. So the promoted rules together put at most
 * ROUND_CAP of cash plus open positions on any one 15-minute round; the first bet of a round is never cut.
 */
export const ROUND_CAP = 0.2;
/**
 * Dec 19, 2026 3:25 PM PT (the owner, after depositing $288: "Do not lose my $288"): the 20% day stop only blocks buys once
 * today's settled losses reach 20%, so bets already open when it trips could take a bad day to about 35-40%. Now every
 * open bet counts as lost: new bets only fit in what is left of the 20% (day's start x 20% + today's settled profit - open
 * bets), so today's losses can't pass 20% of the day's start, whatever settles.
 */
export function dayRoomCents(dayProfitCents: number, worthNowCents: number, openCents: number, frac = ALL_RULES_DAY_STOP): number {
  const start = worthNowCents - dayProfitCents;
  return Math.max(0, Math.floor(frac * start + dayProfitCents - openCents));
}
/**
 * Dec 21, 2026 4:58 PM PT (the owner: "Yes remove it"): Hour fav is no longer held by the 20% round cap. Replay of today's
 * 4:15-4:45 PM rounds: the 16 bets the cap blocked won 11, about +$4.87 at paper's prices (about break-even after fees
 * and real fills). Hour fav's own day stop still counts open bets as lost, so a round can't put more than that at risk.
 * Its bets still count toward the cap for any other rule. Set to false to restore.
 */
export const HOURFAV_NO_ROUND_CAP = true;
export function roundCapExempt(tag: string | undefined): boolean {
  return HOURFAV_NO_ROUND_CAP && tag === HOURFAV_ID;
}
export type RoundCap = { worthCents: number; heldByRound: Map<string, number>; dayRoom?: { cents: number } };
/** The round a 15-minute ticker belongs to (its close, e.g. "26DEC191600"); every coin's round shares it. */
export function roundOf(ticker: string): string {
  return ticker.split("-")[1] ?? ticker;
}
/** The most a promoted bet may cost in this round: the plain bet for its first bet, else what is left under the cap. */
export function roundCapBetCents(betCents: number, worthCents: number, usedCents: number, cap = ROUND_CAP): number {
  if (!(usedCents > 0)) return betCents;
  return Math.max(0, Math.min(betCents, Math.floor(cap * worthCents - usedCents)));
}
/** Dec 19, 2026 12:40 PM PT (the owner: "reset this only for today as I want the money when it's deposited to go to work
 * immediately"): today the day stop counts only trades closed from this time; from tomorrow, from midnight as usual. */
export const ALL_RULES_DAY_STOP_FROM = "2026-12-19T20:40:00Z";
/** Dec 21, 2026 3:52 PM PT (the owner: "Lift it for today only", when the 20% stop held Hour fav's first $10 window because
 * of this morning's losses from rules now on paper): no 20% stop until midnight Las Vegas time tonight. Each rule's own day
 * stop (Hour fav $35, HYPE Late50 $3) still applies. */
export const ALL_RULES_DAY_STOP_OFF_UNTIL = Date.parse("2026-12-22T08:00:00Z");
export function allRulesDayStopOff(nowMs: number): boolean {
  return nowMs < ALL_RULES_DAY_STOP_OFF_UNTIL;
}
/** Today's settled profit for the day stop: trades closed since midnight, or since ALL_RULES_DAY_STOP_FROM if later. */
export function dayStopProfitCents(trades: { closedAt: string; profitCents: number }[], midnightSec: number, from = ALL_RULES_DAY_STOP_FROM): number {
  const since = Math.max(midnightSec * 1000, Date.parse(from) || 0);
  return trades.filter((t) => Date.parse(t.closedAt) >= since).reduce((s, t) => s + t.profitCents, 0);
}
export function allRulesDayStop(dayProfitCents: number, worthNowCents: number, frac = ALL_RULES_DAY_STOP): boolean {
  const start = worthNowCents - dayProfitCents;
  return start > 0 && dayProfitCents <= -frac * start;
}
/** Dec 19, 2026 11:47 PM PT: the near-line skip for live rules is paused (the owner). */
export const NEAR_LINE_CHECK = false;
export function tooNearLine(spot: number | null, target: number | null | undefined, minPct = PROMOTED_MIN_LINE_PCT): boolean {
  if (spot === null || !(spot > 0) || typeof target !== "number" || !(target > 0)) return false;
  return (Math.abs(spot - target) / target) * 100 < minPct;
}

export function behindLine(outcome: "yes" | "no", spot: number | null, target: number | null | undefined): boolean {
  if (spot === null || !(spot > 0) || typeof target !== "number" || !(target > 0)) return false;
  return outcome === "yes" ? spot < target : spot > target;
}
export function band55BetCents(nowMs: number, totalCents: number, t = BAND55): number {
  return nowMs - t.since >= t.raiseAfterMs && totalCents >= t.raiseAtCents ? t.betCents : t.smallBetCents;
}

/** The side to buy, if any: the one whose ask sits in the band, with the round in the 5-10 minute window. */
/**
 * Dec 22, 2026 9:40 PM PT (bug): paper's pick reaches the live copy 10-20 s after paper made it. Fav80's 9:37 PM pick (82%,
 * 7.7 min left) and BTC 73-80's 6:24 PM pick (76%, 5.3 min left) arrived after their windows had closed, and the live copies
 * neither bought nor said why. A live copy following a paper pick may still buy it for PAPER_PICK_GRACE_S seconds past the
 * window's end (still only paper's side, only in its band).
 */
export const PAPER_PICK_GRACE_S = 30;
export function loosePick(m: Pick<ZecMarket, "secondsLeft" | "upAsk" | "downAsk">, t: TestCfg = LOOSE15, want?: "yes" | "no"): { outcome: "yes" | "no"; priceCents: number } | null {
  const minLeft = want !== undefined && t.paperSides ? t.minSecondsLeft - PAPER_PICK_GRACE_S : t.minSecondsLeft;
  if (m.secondsLeft < minLeft || m.secondsLeft > t.maxSecondsLeft) return null;
  const inBand = (x: number | null) => x != null && Math.ceil(x) >= t.fromCents && Math.ceil(x) <= t.toCents;
  // A promoted rule following its paper pick buys only that side, and only while its ask is still in the band.
  if (want === "yes") return inBand(m.upAsk) ? { outcome: "yes", priceCents: Math.ceil(m.upAsk!) } : null;
  if (want === "no") return inBand(m.downAsk) ? { outcome: "no", priceCents: Math.ceil(m.downAsk!) } : null;
  if (inBand(m.upAsk)) return { outcome: "yes", priceCents: Math.ceil(m.upAsk!) };
  if (inBand(m.downAsk)) return { outcome: "no", priceCents: Math.ceil(m.downAsk!) };
  return null;
}

/** HYPE Late50's live copy may act on paper's rule itself before paper's pick arrives (see looseTest). */
export const LATE50_OWN_PICK = true;
export function ownPicks(t: Pick<TestCfg, "tag" | "momS" | "spotThen" | "btcOpen">): boolean {
  return (LATE50_OWN_PICK && t.tag === LATE50_ID && t.momS !== undefined && t.spotThen !== undefined) || (t.tag === BTC7380_ID && t.btcOpen !== undefined);
}

const missedSaid = new Set<string>();
/** Paper picks of a promoted rule the live copy can't buy right now (ask out of its band), each named once per rule and round. */
export function missedPaperPicks(markets: { market: Pick<ZecMarket, "ticker" | "secondsLeft" | "upAsk" | "downAsk"> }[], t: TestCfg, buyable: string[]): string[] {
  const out: string[] = [];
  for (const { market: m } of markets) {
    const want = t.paperSides?.[m.ticker];
    if (!want || buyable.includes(m.ticker) || m.secondsLeft > t.maxSecondsLeft) continue;
    // A pick that reached the live copy after its window (and grace) closed is named too, so no paper pick goes unexplained.
    const late = m.secondsLeft < t.minSecondsLeft - PAPER_PICK_GRACE_S;
    if (m.secondsLeft < t.minSecondsLeft && !late) continue;
    const k = `${t.tag ?? t.label}|${m.ticker}`;
    if (missedSaid.has(k)) continue;
    missedSaid.add(k);
    if (missedSaid.size > 500) missedSaid.delete(missedSaid.values().next().value as string);
    const ask = want === "yes" ? m.upAsk : m.downAsk;
    out.push(late
      ? `skipped ${m.ticker}, paper's ${want === "yes" ? "Up" : "Down"} pick arrived with ${Math.round(m.secondsLeft)} s left, after its window`
      : `skipped ${m.ticker}, paper took ${want === "yes" ? "Up" : "Down"} but its ask is ${ask == null ? "missing" : `${Math.ceil(ask)}%`} now (band ${t.fromCents}-${t.toCents}%)`);
  }
  return out;
}

/** Contracts for a bet of betCents at priceCents, to 0.01. */
export function looseCount(priceCents: number, betCents: number = LOOSE15.betCents): number {
  return Math.floor((betCents / priceCents) * 100) / 100;
}

/** Midnight Pacific (as epoch seconds) for the day containing nowMs. */
export function pacificMidnightSec(nowMs: number): number {
  const p = new Date(new Date(nowMs).toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
  const offsetMs = new Date(nowMs).getTime() - p.getTime();
  p.setHours(0, 0, 0, 0);
  return Math.floor((p.getTime() + offsetMs) / 1000);
}

type Fill = { ticker?: string; market_ticker?: string; action?: string; outcome_side?: string; book_side?: string; count_fp?: string; yes_price_dollars?: string; no_price_dollars?: string; fee_cost?: string; created_time?: string };
/**
 * Dec 21, 2026 2:00 AM PT (bug): Kalshi reports a buy of NO (Down) as action "sell" on the ask side of the YES book
 * (outcome_side "no", book_side "ask"), so every `action === "buy"` check here skipped every Down bet: Hour fav's step never
 * counted its 9 Down wins at 4:45 PM (it stayed at $1 for the 2 AM window), and the rules' day stops missed their Down losses.
 * A fill opens a position when it moves the book toward its own side: YES on the bid, NO on the ask.
 */
export function isBuyFill(f: { action?: string; outcome_side?: string; book_side?: string }): boolean {
  if (f.book_side === "bid" || f.book_side === "ask") return (f.outcome_side === "no") === (f.book_side === "ask");
  return f.action === "buy";
}
type Settlement = { ticker?: string; revenue?: number; settled_time?: string; market_result?: string };

/** Today's net on settled Bitcoin 15-minute rounds, in cents (what came back minus what was paid, fees included). */
export function dayNetCents(fills: Fill[], settlements: Settlement[], series = LOOSE15.series): number {
  const cost = new Map<string, number>();
  for (const f of fills) {
    const t = f.ticker ?? f.market_ticker ?? "";
    if (!t.startsWith(series) || !isBuyFill(f)) continue;
    const price = Number(f.outcome_side === "no" ? f.no_price_dollars : f.yes_price_dollars);
    cost.set(t, (cost.get(t) ?? 0) + Number(f.count_fp ?? 0) * price * 100 + Number(f.fee_cost ?? 0) * 100);
  }
  let net = 0;
  for (const s of settlements) {
    const t = s.ticker ?? "";
    if (!t.startsWith(series) || !cost.has(t)) continue;
    net += Number(s.revenue ?? 0) - cost.get(t)!;
  }
  return net;
}

/**
 * The test's real results since it went live: settled Bitcoin 15-minute rounds in time order. `day` is the net of rounds
 * settled since dayStartSec; `dropped` is true once the running net has ever been down dropAfterCents (then it stays $0.25).
 */
export function runNet(allFills: Fill[], settlements: Settlement[], dayStartSec: number, t: TestCfg = LOOSE15): { total: number; day: number; dropped: boolean; rounds: number; lostToday: boolean; winStreak: number; recent: { sec: number; net: number }[] } {
  const fills = ownFills(allFills, t);
  const cost = new Map<string, number>();
  // What each round pays this test back: its own contracts on the winning side ($1 each). Without the result, Kalshi's
  // revenue for the round (right while one test holds it).
  const won = new Map<string, { yes: number; no: number }>();
  for (const f of fills) {
    const tk = f.ticker ?? f.market_ticker ?? "";
    if (!tk.startsWith(t.series) || !isBuyFill(f)) continue;
    const w = won.get(tk) ?? { yes: 0, no: 0 };
    w[f.outcome_side === "no" ? "no" : "yes"] += Number(f.count_fp ?? 0);
    won.set(tk, w);
  }
  for (const f of fills) {
    const tk = f.ticker ?? f.market_ticker ?? "";
    if (!tk.startsWith(t.series) || !isBuyFill(f)) continue;
    const price = Number(f.outcome_side === "no" ? f.no_price_dollars : f.yes_price_dollars);
    cost.set(tk, (cost.get(tk) ?? 0) + Number(f.count_fp ?? 0) * price * 100 + Number(f.fee_cost ?? 0) * 100);
  }
  const done = settlements
    .filter((s) => (s.ticker ?? "").startsWith(t.series) && cost.has(s.ticker ?? ""))
    .sort((a, b) => Date.parse(a.settled_time ?? "") - Date.parse(b.settled_time ?? ""));
  let total = 0;
  let day = 0;
  let dropped = false;
  let lostToday = false;
  let winStreak = 0;
  const recent: { sec: number; net: number }[] = [];
  for (const s of done) {
    const w = won.get(s.ticker!)!;
    const back = s.market_result === "yes" ? w.yes * 100 : s.market_result === "no" ? w.no * 100 : Number(s.revenue ?? 0);
    const n = back - cost.get(s.ticker!)!;
    total += n;
    recent.push({ sec: Date.parse(s.settled_time ?? "") / 1000, net: n });
    if (Date.parse(s.settled_time ?? "") / 1000 >= dayStartSec) {
      day += n;
      if (n < 0) lostToday = true;
      winStreak = n < 0 ? 0 : winStreak + 1;
    }
    if (total <= -t.dropAfterCents) dropped = true;
  }
  return { total, day, dropped, rounds: done.length, lostToday, winStreak, recent };
}

/** The bet size now: $1 until the test has been down $1, then $0.25. */
export function looseBetCents(dropped: boolean, t = LOOSE15): number {
  return dropped ? t.smallBetCents : t.betCents;
}

/** Every page (up to 5 x 200) of a Kalshi portfolio list. */
async function readAll<T>(creds: KalshiCredentials, path: string, key: string): Promise<T[]> {
  const out: T[] = [];
  let cursor = "";
  for (let i = 0; i < 5; i++) {
    const r = await kalshi<Record<string, unknown>>(creds, "GET", cursor ? `${path}&cursor=${encodeURIComponent(cursor)}` : path);
    out.push(...((r[key] as T[] | undefined) ?? []));
    cursor = (r["cursor"] as string | undefined) ?? "";
    if (!cursor) break;
  }
  return out;
}

// Kalshi rate-limits hard, so today's fills and results are read at most every 30 s, and a round is tried at most every 20 s.
type ReadCache = { ms: number; since: number; fills: Fill[]; setts: Settlement[] };
let cache: ReadCache | null = null;
type CacheLike = { match(req: Request): Promise<Response | undefined>; put(req: Request, res: Response): Promise<void>; delete(req: Request): Promise<boolean> };
const SHARED_KEY = "https://edart-loose15-reads.internal/fills";
function sharedStore(): CacheLike | null {
  return (globalThis as { caches?: { default?: CacheLike } }).caches?.default ?? null;
}
/** The fills and results another server copy read in the last 30 s, if any (best effort). */
async function sharedRead(since: number, nowMs: number): Promise<ReadCache | null> {
  try {
    const r = await sharedStore()?.match(new Request(SHARED_KEY));
    if (!r) return null;
    const c = (await r.json()) as ReadCache;
    return c.since === since && nowMs - c.ms < 30_000 && nowMs >= c.ms ? c : null;
  } catch {
    return null;
  }
}
async function sharedWrite(c: ReadCache): Promise<void> {
  try {
    await sharedStore()?.put(new Request(SHARED_KEY), new Response(JSON.stringify(c), { headers: { "cache-control": "max-age=30" } }));
  } catch {
    /* the in-memory copy still works */
  }
}
async function sharedDrop(): Promise<void> {
  try {
    await sharedStore()?.delete(new Request(SHARED_KEY));
  } catch {
    /* expires in 30 s anyway */
  }
}
const tried = new Map<string, number>();
/**
 * Dec 20, 2026 4:25 PM PT (the owner: "Yeah we need to fix this!"): Hour fav's buys are immediate-or-cancel at the ask it
 * read, and in its first live round 6 of 7 came back unfilled (the ask had moved) and, with one order id per round, were never
 * tried again. Hour fav now retries an unfilled buy up to HOURFAV_RETRIES times in the same round (fresh price each try),
 * every try still one id across all bot copies: try n's key is the round's key plus "|rN", where N counts this rule's earlier
 * tries on that market that Kalshi shows as filled nothing.
 */
export const HOURFAV_RETRIES = 6;
/** The order key of a live buy: per coin, except Hour fav's, which is per round (one Hour fav order per round across every bot copy). */
export function hourfavRoundKey(label: string, tag: string | undefined, ticker: string): string {
  return tag === HOURFAV_ID && HOURFAV_ONE_PER_ROUND ? `${label}|round|${roundOf(ticker)}` : `${label}|${ticker}`;
}
/**
 * Dec 23, 2026 4:35 PM PT (bug): Hour fav's first $5 buy (4:30 PM round, ZEC Up at 72%) filled only 1.02 contracts (about
 * $0.73): its order is immediate-or-cancel at the ask, and ZEC had about 1 contract offered there. The round then counted as
 * bet, so the rest was never bought. Hour fav now tops up a short fill on the SAME coin and side in that round (never a
 * second coin) while the price is still in its band, up to HOURFAV_TOPUPS more orders, each with its own round order id.
 */
export const HOURFAV_TOPUPS = 4;
export type HeldHF = { cents: number; side: "yes" | "no"; n: number };
/** Hour fav's cost so far (cents) per ticker and side, from its own fills. */
export function hourfavHeld(fills: Fill[]): Map<string, HeldHF> {
  const m = new Map<string, HeldHF>();
  for (const f of fills) {
    const tk = f.ticker ?? f.market_ticker ?? "";
    const side = f.outcome_side === "no" ? "no" : "yes";
    const price = Number(side === "no" ? f.no_price_dollars : f.yes_price_dollars);
    const h = m.get(tk) ?? { cents: 0, side, n: 0 };
    h.cents += Number(f.count_fp ?? 0) * price * 100;
    h.n++;
    m.set(tk, h);
  }
  return m;
}
/** The top-up still owed on a short Hour fav fill (cents), or 0: only below 80% of the bet, same side, under the cap. */
export function hourfavTopUpCents(held: HeldHF | undefined, outcome: "yes" | "no", betCents: number): number {
  if (!held || held.side !== outcome || held.n > HOURFAV_TOPUPS) return 0;
  const owed = Math.floor(betCents - held.cents);
  return held.cents < 0.8 * betCents && owed >= 25 ? owed : 0;
}
export function retryKey(base: string, unfilledIds: Set<string>, max = HOURFAV_RETRIES): string | null {
  for (let n = 0; n <= max; n++) {
    const k = n === 0 ? base : `${base}|r${n}`;
    if (!unfilledIds.has(roundOrderId(k))) return k;
  }
  return null;
}
async function unfilledOrderIds(creds: KalshiCredentials, ticker: string | undefined, sinceSec: number): Promise<Set<string> | null> {
  try {
    const r = await kalshi<{ orders?: { client_order_id?: string; fill_count_fp?: string; status?: string }[] }>(creds, "GET", `/portfolio/orders?${ticker ? `ticker=${encodeURIComponent(ticker)}&` : ""}min_ts=${sinceSec}&limit=200`);
    return new Set((r.orders ?? []).filter((o) => Number(o.fill_count_fp ?? 0) === 0 && o.status !== "resting").map((o) => o.client_order_id ?? ""));
  } catch {
    return null;
  }
}

/** The looser test's step: null when there is nothing to do; otherwise what it bought or why not. */
export async function looseTest(
  creds: KalshiCredentials,
  nowMs: number,
  markets: { coin: string; market: ZecMarket }[],
  okToBuy: boolean,
  heldTickers: Set<string>,
  T: TestCfg = LOOSE15,
  heldCounts?: Map<string, number>,
): Promise<string[] | null> {
  const L = T.label ?? "looser 15-min test";
  if (nowMs < T.since || nowMs >= T.until) return null;
  // A promoted coin rule keeps its own price history from momS seconds before its window opens, so its momentum check
  // has a "then" price when a round reaches its band.
  const lead = (T.momS ?? 0) + 30;
  if (T.promoted && T.momS !== undefined && T.product && markets.some((x) => x.market.ticker.startsWith(T.series) && x.market.secondsLeft >= T.minSecondsLeft && x.market.secondsLeft <= T.maxSecondsLeft + lead))
    await coinbaseSpotSigma(T.product, nowMs).catch(() => null);
  const b7Spot = T.tag === BTC7380_ID && T.btcOpen && markets.some((x) => x.market.ticker.startsWith(T.series) && x.market.secondsLeft >= BTC7380.smin && x.market.secondsLeft <= BTC7380.smax)
    ? ((await coinbaseSpotSigma("BTC-USD", nowMs).then((x) => x.spot).catch(() => null)) ?? (await spotFallback("BTC-USD", nowMs).catch(() => null)))
    : null;
  if (b7Spot !== null) btc7380MergePassed(await b7SharedPassed());
  const b7Before = b7Spot !== null ? b7Passed.size : 0;
  const picks = markets
    .filter((x) => x.market.ticker.startsWith(T.series) && (T.tag !== undefined || !heldTickers.has(x.market.ticker)))
    // Dec 18 5:35 PM PT (the owner: "Do both", after BNB Late50's live copy bought Down at 5:10:28 PM while its paper copy
    // had bought Up at 5:10:10 PM in the same round): a promoted rule's live copy follows its paper copy. With the timer's
    // paperSides it buys a round only after paper has picked it, only paper's side, and only while that ask is in the band
    // (paper already checked the momentum). No paper pick for a round, no live bet.
    // Dec 21, 2026 12:55 PM PT (the owner: "Make sure HYPE Late50 actually bets now"): paper's pick reaches the live copy
    // 10-20 s late (tick log every 10 s, picks every 10 s), and HYPE's ask left the 50-55% band within 2-10 s of the pick in
    // 23 of the last 25 rounds. HYPE Late50's live copy runs paper's own rule on the same 2-second prices before paper's pick
    // arrives (same band, window, 60 s momentum, Up first when both sides are in the band); once paper has picked, it
    // follows that side as before.
    .filter((x) => !T.paperSides || T.paperSides[x.market.ticker] !== undefined || ownPicks(T))
    .map((x) => {
      const paper = T.paperSides?.[x.market.ticker];
      // BTC 73-80's own pick (no paper pick yet): only the side its rule names, never loosePick's either-side default.
      if (T.tag === BTC7380_ID && paper === undefined) {
        const want = btc7380OwnSide(x.market, T.btcOpen?.[x.market.ticker], b7Spot);
        return { ...x, pick: want ? loosePick(x.market, T, want) : null };
      }
      return { ...x, pick: loosePick(x.market, T, paper) };
    })
    .filter((x) => x.pick);
  // Dec 21, 2026 (the hourly order check: HYPE Late50's paper copy took Down at 55% at 10:40:09 AM PT, the ask was 65% four
  // seconds later, and the live copy skipped it without a word): say once per round why a paper pick was not bought.
  if (b7Spot !== null && b7Passed.size > b7Before) await b7SharePassed();
  const missed = [...(T.tag === BTC7380_ID ? btc7380PassedLines() : []), ...(T.paperSides ? missedPaperPicks(markets, T, picks.map((x) => x.market.ticker)) : [])];
  if (!picks.length) return missed.length ? missed.map((m) => `${L}: ${m}`) : null;
  if (!okToBuy) return [`${L}: buys are paused (safety stop or balance floor)`];
  for (const [t, ms] of tried) if (nowMs - ms > 1_200_000) tried.delete(t);
  const key = (tk: string) => `${L}|${tk}`;
  // Every live rule retries a missed buy within seconds (HOURFAV_RETRIES, fresh order id each try); the older tests wait 20 s.
  const fresh = picks.filter((p) => nowMs - (tried.get(key(p.market.ticker)) ?? 0) >= (T.promoted ? 4_000 : 20_000));
  if (!fresh.length) return null;
  // Dec 18 (the owner): from yesterday's start too, for the day brake (src/lib/daybrake.ts); the test's own totals still
  // count only rounds from T.since (runNet ignores what settled before it).
  const since = Math.max(Math.floor(T.since / 1000) - 86400 * 2, pacificMidnightSec(nowMs) - 86400);
  const testSince = Math.floor(T.since / 1000);
  if (!cache || cache.since !== since || nowMs - cache.ms >= 30_000) {
    // Dec 18 6:10 PM PT: the 2-second steps run on many server copies, so the in-memory copy was mostly empty and every
    // promoted rule with a round in play re-read every page each step (Kalshi answered 429 to up to 1 step in 3). The
    // read is shared through the platform's cache for 30 s too.
    const shared = await sharedRead(since, nowMs);
    if (shared) cache = shared;
    else {
      const [f, s] = await Promise.all([
        readAll<Fill>(creds, `/portfolio/fills?min_ts=${since}&limit=200`, "fills"),
        readAll<Settlement>(creds, `/portfolio/settlements?min_ts=${since}&limit=200`, "settlements"),
      ]);
      cache = { ms: nowMs, since, fills: f, setts: s };
      await sharedWrite(cache);
    }
  }
  const fills = { fills: cache.fills };
  const setts = cache.setts.filter((x) => Date.parse(x.settled_time ?? "") / 1000 >= testSince);
  // A flat rule's day counts only from its own flat start (PROMO_FLAT_FROM), so losses at an older, bigger size that same
  // day can't hold it at its new, smaller day stop (HYPE Mid50 sat at "down 15.45" from a 4 AM $15 loss after its 10:20 AM
  // restart at $1).
  const ownFrom0 = T.tag === LATE50_ID ? LATE50_TEST_FROM : T.tag === BTC7380_ID ? BTC7380_FROM : (PROMO_FLAT_FROM[T.tag ?? ""] ?? 0);
  const ownFrom = Math.max(sizeTestDayFrom(T.tag, nowMs, ownFrom0), QUARTER_ONLY ? QUARTER_FROM : 0);
  const run = runNet(cache.fills, setts, Math.max(testSince, pacificMidnightSec(nowMs), Math.floor(ownFrom / 1000)), T);
  let promo = T.promoted ? promoBet(run.rounds, run.total, T.tag, run.lostToday, run.winStreak) : null;
  // Hour fav's step reads every real fill since it went live (the shared read covers only since yesterday).
  if (T.tag === HOURFAV_ID) {
    if (!hfCache || nowMs - hfCache.ms >= 30_000) {
      const [f, s] = await Promise.all([
        readAll<Fill>(creds, `/portfolio/fills?min_ts=${testSince}&limit=200`, "fills"),
        readAll<Settlement>(creds, `/portfolio/settlements?min_ts=${testSince}&limit=200`, "settlements"),
      ]);
      hfCache = { ms: nowMs, fills: f, setts: s };
    }
    promo = HOURFAV_STEPS[hourfavLevel(hfCache.fills, hfCache.setts, nowMs, HOURFAV_START_LEVEL, Math.min(HOURFAV_CAP_LEVEL, hourfavMaxLevel(T.roundCap?.worthCents))).level]!;
    if (T.smallMode) {
      const hp = T.hourfavPaper && Array.isArray(T.hourfavPaper.bets) && nowMs - T.hourfavPaper.ms < 15 * 60_000 ? T.hourfavPaper.bets : null;
      if (!hp) return [`${L}: 20% day stop reached; small bets wait, paper's record couldn't be read`];
      const g = hourfavPaperGate(hp);
      if (!g.ok) return [`${L}: 20% day stop reached; small bets wait on paper, its last ${g.rounds} rounds (one bet each) are ${g.netPerDollar >= 0 ? "+" : ""}${g.netPerDollar.toFixed(2)} per $1 (needs to be ahead)`];
      promo = { cents: HOURFAV_SMALL_CENTS, dayStopCents: promo.dayStopCents };
    }
  }
  if (promo && T.tag !== undefined && FLAT_STEP_IDS.has(T.tag)) {
    const from = Math.floor((PROMO_FLAT_FROM[T.tag] ?? nowMs) / 1000);
    const ck = String(from); // rules sharing a start share one read (ruleBetNets picks each rule's own bets)
    let c = stepCache.get(ck);
    if (!c || nowMs - c.ms >= 30_000) {
      const [f, s] = await Promise.all([
        readAll<Fill>(creds, `/portfolio/fills?min_ts=${from}&limit=200`, "fills"),
        readAll<Settlement>(creds, `/portfolio/settlements?min_ts=${from}&limit=200`, "settlements"),
      ]);
      c = { ms: nowMs, fills: f, setts: s };
      stepCache.set(ck, c);
    }
    promo = flatStep(ruleBetNets(c.fills, c.setts, T.tag), promo);
    // Dec 22, 2026 9:20 AM PT (the owner: "I only want to do this for $0.25 bets to get data"): while the 20% account day
    // stop holds, HYPE Mid50 and Fav80 still bet, at $0.25 only (their own $3 day stop), to gather real fills.
    if (T.smallMode) promo = { cents: FLAT_SMALL_CENTS, dayStopCents: 300 };
  }
  if (T.tag === LATE50_ID) {
    if (!l50Cache || nowMs - l50Cache.ms >= 30_000) {
      const from = Math.floor(LATE50_FROM / 1000);
      const [f, s] = await Promise.all([
        readAll<Fill>(creds, `/portfolio/fills?min_ts=${from}&limit=200`, "fills"),
        readAll<Settlement>(creds, `/portfolio/settlements?min_ts=${from}&limit=200`, "settlements"),
      ]);
      l50Cache = { ms: nowMs, fills: f, setts: s };
    }
    promo = { ...LATE50_TEST };
    // Trend rule: real money only while its last 15 paper bets are ahead. No paper record (feed down) means no bet.
    const pb = await late50PaperBets(nowMs, T.late50Paper);
    if (!pb) return [`${L}: waiting, its paper record couldn't be read`];
    const tr = late50Trend(pb);
    if (!STRICT_TEST && !tr.ok) return [`${L}: waiting on paper, its last ${tr.n} paper bets are ${tr.netPerDollar >= 0 ? "+" : ""}${tr.netPerDollar.toFixed(2)} per $1 (needs to be ahead)`];
  }
  // The 9-11 AM $2.50 size test (SIZE_TEST), never in small mode.
  if (promo && !T.smallMode && sizeTestRule(T.tag) && nowMs >= SIZE_TEST.from && nowMs < SIZE_TEST.until) {
    const tn = sizeTestNet(cache.fills, cache.setts);
    const tb = sizeTestBet(T.tag, nowMs, tn);
    if (tb) promo = { cents: Math.max(promo.cents, tb.cents), dayStopCents: Math.max(promo.dayStopCents, tb.dayStopCents) };
    else promo = { cents: FLAT_SMALL_CENTS, dayStopCents: SIZE_TEST.stopCents + 300 };
  }
  // Each rule's own trend gate (TREND_N): real money only while its last N paper bets are ahead.
  const trendN = T.tag !== undefined && T.tag !== LATE50_ID ? TREND_N[T.tag] : undefined;
  if (trendN !== undefined) {
    const def = PROMOTABLE.find((x) => x.id === T.tag);
    const pb = def ? await rulePaperBets(def, nowMs) : null;
    if (!pb) return [`${L}: waiting, its paper record couldn't be read`];
    const tr = paperTrend(pb, trendN, Math.min(trendN, TREND_MIN));
    if (!STRICT_TEST && !tr.ok) return [`${L}: waiting on paper, its last ${tr.n} paper bets are ${tr.netPerDollar >= 0 ? "+" : ""}${tr.netPerDollar.toFixed(2)} per $1 (needs ${trendN}, ahead)`];
    const big = promo ? bigBetGate(T.tag, promo, pb) : null;
    if (big) promo = big.promo;
  }
  // The stricter paper test (STRICT_TEST): every rule, whatever path brought it here.
  if (STRICT_TEST) {
    if (ALL_PAPER) return [`${L}: paper only: real money stopped (the owner, Dec 24 9:10 PM)`];
    if (PAPER_ONLY.has(T.tag ?? "")) return [`${L}: paper only (the owner, Dec 24): its real bets lost`];
    const def = PROMOTABLE.find((x) => x.id === T.tag);
    if (!def) return [`${L}: waiting on paper, no paper record for the stricter test`];
    const pb = await rulePaperBets(def, nowMs);
    if (!pb) return [`${L}: waiting, its paper record couldn't be read`];
    const st = strictPaperTest(TREND_PLAN.has(T.tag ?? "") ? trendPlanBets(pb) : pb, STRICT_MIN[T.tag ?? ""] ?? STRICT_N);
    const f = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}`;
    if (!st.ok) return [`${L}: waiting on paper (stricter test): last ${Math.min(st.n, STRICT_N)} paper bets ${f(st.lastNet)} per $1, 7 days ${f(st.allNet)}, at real prices (needs ${STRICT_MIN[T.tag ?? ""] ?? STRICT_N}+, both ahead)`];
  }
  if (QUARTER_ONLY && promo) promo = QUARTER_SIZE[T.tag ?? ""] ?? { cents: QUARTER_CENTS, dayStopCents: Math.min(promo.dayStopCents, QUARTER_DAY_STOP_CENTS) };
  // The real-money stop (realStop): a rule whose recent real bets lost a bet's worth goes back to paper by itself.
  let trendMult = 1;
  if (promo && T.promoted) {
    const def = PROMOTABLE.find((x) => x.id === T.tag);
    const pb = def ? await rulePaperBets(def, nowMs) : null;
    const rs = realStop(run.recent, promo.cents, pb ?? []);
    if (TREND_PLAN.has(T.tag ?? "")) {
      trendMult = pb ? trendPlanSize(pb, nowMs) : 1;
      if (trendMult === 0) return [`${L}: trend plan: skipping this round, its last paper bet lost`];
    }
    if (rs.stopped) return [`${L}: back on paper, its last real bets are ${(rs.net / 100).toFixed(2)} (stop at -${(promo.cents / 100).toFixed(2)}); real money again after ${REAL_STOP_PAPER_N} paper bets ahead (${rs.paperN} so far, ${rs.paperNet >= 0 ? "+" : ""}${rs.paperNet.toFixed(2)} per $1)`];
  }
  // Flat or stepped bets (Hour fav, HYPE Late50, PROMO_FLAT): the day stop is exactly the rule's own, never grown with cash.
  const fixedSize = T.tag === HOURFAV_ID || T.tag === LATE50_ID || T.tag === BTC7380_ID || (T.tag !== undefined && PROMO_FLAT[T.tag] !== undefined) || (QUARTER_ONLY && QUARTER_SIZE[T.tag ?? ""] !== undefined);
  // Dec 18 9:00 PM PT (the owner: "too many that have 0 wins and 1 loss, keep that tight so the $ grows"): a 15-minute rule
  // that is down on the day (Las Vegas time) stops betting real money until midnight.
  // Dec 18 10:25 PM PT (the owner: "Remove that rule"): the down-on-the-day stop above is gone; the day stop below stays.
  // The day stop grows with the bet: two bets' worth.
  const dayStop0 = promo ? (fixedSize ? promo.dayStopCents : Math.max(promo.dayStopCents, 2 * Math.floor((T.cashCents ?? 0) * PROMO_SHARE))) : T.dayStopCents;
  const dayStop = QUARTER_ONLY ? Math.min(dayStop0, QUARTER_DAY_STOP_CENTS) : dayStop0;
  if (run.day <= -dayStop) return [`${L}: today is down ${(-run.day / 100).toFixed(2)}; no more bets until tomorrow`];
  const yRun = runNet(cache.fills, setts, Math.max(testSince, pacificMidnightSec(nowMs) - 86400), T);
  const brake = dayBraked(promo ? promo.cents : T.raiseAfterMs !== undefined ? band55BetCents(nowMs, run.total, T as typeof BAND55) : looseBetCents(run.dropped, T as typeof LOOSE15), yRun.day - run.day);
  // A promoted rule never bets more than the free cash (less 10c): a refused order would count toward the refusal breaker.
  // Dec 19 7:50 AM PT (the owner: "as we grow the bet size ... grows just as fast too"): a promoted bet is at least
  // PROMO_SHARE of the free cash, so it grows with the account ($2 floor). Simulated 100 bets from paper results: 10% a
  // bet grew a median $100 to $574 and lost half 0% of the time (5% if the win rate is 6 points lower); 40% grew less
  // (median $1,399) and lost half 17% of the time (64% at 6 points lower).
  const grown = promo && T.cashCents !== undefined && brake.cents === promo.cents ? Math.max(brake.cents, Math.floor(T.cashCents * PROMO_SHARE)) : brake.cents;
  // Hour fav is a flat $0.25 (no day brake, no ladder).
  const betRaw = fixedSize && promo ? Math.min(promo.cents, Math.max(0, (T.cashCents ?? promo.cents + 10) - 10))
    : promo && T.cashCents !== undefined ? Math.min(grown, Math.max(0, T.cashCents - 10)) : brake.cents;
  const betCents0 = QUARTER_ONLY ? Math.min(quarterCents(T.tag), betRaw) : betRaw;
  // The trend plan doubles after 3 paper wins in a row ($0.50), never past the free cash.
  const betCents = trendMult === 2 ? Math.min(2 * betCents0, Math.max(0, (T.cashCents ?? 2 * betCents0 + 10) - 10)) : betCents0;
  if (promo && betCents < 25) return [`${L}: not enough free cash for a bet`];
  // One bet per round: a round already bought today (by this test; by any, for the older tests) is skipped. Late60 and
  // Fav80 may join a round another rule holds, but only on the same side (a buy of the other side would cancel it out).
  const buys = (fills.fills ?? []).filter((f) => isBuyFill(f));
  // Hour fav's $3 day stop is a hard cap: bets still open count as lost, so the day can never end more than $3 down
  // (without this, a round of up to 9 coins could start at $2.99 down and end $5+ down).
  let hfRoom = Infinity;
  if (fixedSize) {
    const settled = new Set(cache.setts.map((x) => x.ticker ?? ""));
    const open = ownFills(buys, T).filter((f) => !settled.has(f.ticker ?? f.market_ticker ?? ""))
      .reduce((n, f) => n + Number(f.count_fp ?? 0) * Number(f.outcome_side === "no" ? f.no_price_dollars : f.yes_price_dollars) * 100 + Number(f.fee_cost ?? 0) * 100, 0);
    hfRoom = dayStop + run.day - open;
  }
  const bought = new Set((T.tag ? ownFills(buys, T) : buys).map((f) => f.ticker ?? f.market_ticker ?? ""));
  const sides = new Map<string, Set<string>>();
  for (const f of buys) {
    const tk = f.ticker ?? f.market_ticker ?? "";
    sides.set(tk, (sides.get(tk) ?? new Set()).add(f.outcome_side === "no" ? "no" : "yes"));
  }
  // The momentum rules read Bitcoin now (this records it in the bot's own price history) and momS seconds ago.
  let nowSpot: number | null = null;
  const product = T.product ?? "BTC-USD";
  if (T.momS !== undefined || T.promoted) nowSpot = (await coinbaseSpotSigma(product, nowMs).then((x) => x.spot).catch(() => null)) ?? (await spotFallback(product, nowMs).catch(() => null));
  const thenSpot = T.momS !== undefined ? priceNear(product, nowMs - T.momS * 1000, 15_000) : null;
  const out: string[] = [];
  const anyBought = new Set(buys.map((f) => f.ticker ?? f.market_ticker ?? ""));
  // Hour fav: one bet per round across every coin (HOURFAV_ONE_PER_ROUND); rounds it already holds a fill in are done.
  const hfRounds = new Set(T.tag === HOURFAV_ID ? ownFills(buys, T).map((f) => roundOf(f.ticker ?? f.market_ticker ?? "")) : []);
  const hfHeld = T.tag === HOURFAV_ID ? hourfavHeld(ownFills(buys, T)) : new Map<string, HeldHF>();
  for (const p of fresh) {
    // A short Hour fav fill on this same coin and side is topped up (HOURFAV_TOPUPS), never a second coin.
    const topUp = T.tag === HOURFAV_ID && p.pick ? hourfavTopUpCents(hfHeld.get(p.market.ticker), p.pick.outcome, betCents) : 0;
    if (bought.has(p.market.ticker) && !topUp) continue;
    if (T.tag === HOURFAV_ID && !hourfavRound(p.market.ticker)) continue;
    if (T.tag === HOURFAV_ID && HOURFAV_ONE_PER_ROUND && hfRounds.has(roundOf(p.market.ticker)) && !topUp) {
      out.push(`${L}: skipped ${p.market.ticker}, Hour fav already bet this round (one bet per round)`);
      continue;
    }
    if (T.tag === BTC7380_ID && hourfavRound(p.market.ticker)) continue;
    // Fav80 stays out of Hour fav's rounds (its 81-85% fills there would read as Hour fav's).
    if (T.tag === "fav80" && hourfavRound(p.market.ticker)) continue;
    // Auto-ladder rules stay out of Hour fav's rounds, so their fills are never counted as Hour fav's (ruleOfFill).
    if (T.tag !== undefined && AUTO_IDS.includes(T.tag) && hourfavRound(p.market.ticker)) continue;
    if (T.promoted && !topUp && !(LATE50_JOINS_SAME_SIDE && T.tag === LATE50_ID) && roundTaken(p.market.ticker, anyBought, heldTickers)) {
      out.push(`${L}: skipped ${p.market.ticker}, another rule already bet this round (one bet per round)`);
      continue;
    }
    const other = p.pick!.outcome === "yes" ? "no" : "yes";
    if (T.tag && (sides.get(p.market.ticker)?.has(other) || heldTickers.has(`${p.market.ticker}|${other}`))) continue;
    // Dec 24, 2026 4:10 PM PT (the owner: "Stop mid60 from betting against mid50", "don't wait for more data"): at 2:15 and
    // 3:30 PM HYPE Mid60 bought Down while HYPE Mid50's paper copy had picked Up in the same round, and Up won both.
    if (againstMid50(T.tag, T.against?.[p.market.ticker], p.pick!.outcome)) {
      out.push(`${L}: skipped ${p.market.ticker}, HYPE Mid50 picked the other side`);
      continue;
    }
    // Dec 18 12:27 PM PT: Late60 bought the same round twice, 43 s apart (Kalshi's fill list lagged on the second look).
    // The account's position is read fresh every step: holding more of this side than the other tests' fills explain
    // means this test already bought it.
    if (T.tag && !topUp && heldCounts && alreadyHeld(heldCounts.get(`${p.market.ticker}|${p.pick!.outcome}`) ?? 0, buys, p.market.ticker, p.pick!.outcome, T)) continue;
    if (T.momS !== undefined && !T.paperSides && !movedItsWay(p.pick!.outcome, nowSpot, thenSpot)) continue;
    // Dec 21, 2026 1:40 PM PT: HYPE Late50's own pick bought Up at 52% while HYPE was 0.005 under its price 60 s before in
    // the tick log, so paper's rule (which reads the tick log) skipped that round: the live copy's 60 s look-back came from
    // this server copy's own price memory. Its own picks now use the tick log's price 60 s back (the timer's spotThen),
    // exactly what paper compares against; no logged price, no own pick.
    if (T.momS !== undefined && T.paperSides && T.paperSides[p.market.ticker] === undefined && !movedItsWay(p.pick!.outcome, nowSpot, T.spotThen?.[p.market.ticker] ?? null)) continue;
    // Dec 18 9:25 PM PT (the owner: "every loss we study & mitigate"): a promoted coin rule doesn't buy a side the coin is
    // already behind on (exchange price on the wrong side of the round's start line). Replay of 173 paper bets of the
    // promoted rules, Dec 18: behind at buy 45 bets, 51% won, -15c per $1; level or ahead 128 bets, 74% won, +20c per $1.
    // Dec 19, 2026 9:23 AM PT: ZEC Mid50 bought Up for real at 47% with ZEC 0.1% under the line (lost $1.91): Coinbase's
    // price read failed, and the behind-the-line and near-the-line checks let a missing price through. A promoted rule
    // now skips the buy when it has no coin price or no start line to check against.
    // Hour fav spans every coin: its price check reads the round's own coin.
    if (T.tag === HOURFAV_ID) {
      const pr = productOfTicker(p.market.ticker) ?? product;
      nowSpot = (await coinbaseSpotSigma(pr, nowMs).then((x) => x.spot).catch(() => null)) ?? (await spotFallback(pr, nowMs).catch(() => null));
    }
    if (T.promoted && (nowSpot === null || !(nowSpot > 0) || typeof p.market.target !== "number" || !(p.market.target > 0))) {
      out.push(`${L}: skipped ${p.market.ticker}, no ${nowSpot === null || !(nowSpot > 0) ? "coin price" : "start line"} to check`);
      continue;
    }
    // Dec 19, 2026 5:35 PM PT (the owner: "Drop the behind-line check"): out of sample it flipped (Dec 8-15 skipped bets
    // -1.4c per $1; unseen Dec 16-19 +21c), and live copies sat out paper's winners. The near-line check stays.
    // Fav72 buys at 72-79% by design (the owner added it live at $0.25, Dec 19 4:25 PM PT), so the 50-60% range skips it.
    if (T.promoted && liveSkipsPrice(T.tag, p.pick!.priceCents)) {
      out.push(`${L}: skipped ${p.market.ticker}, ${p.pick!.priceCents}% is outside 50-60%`);
      continue;
    }
    // Dec 19, 2026 11:47 PM PT (the owner: "Pause" the near-line check; tonight its 9 skipped picks would have won 6 for
    // +$8.51 at $5). Paused, not deleted: set NEAR_LINE_CHECK back to true to restore it.
    if (NEAR_LINE_CHECK && T.promoted && tooNearLine(nowSpot, p.market.target)) {
      out.push(`${L}: skipped ${p.market.ticker}, coin too near the line`);
      continue;
    }
    const round = roundOf(p.market.ticker);
    const used = T.roundCap?.heldByRound.get(round) ?? 0;
    const capped = T.roundCap && !roundCapExempt(T.tag) ? roundCapBetCents(betCents, T.roundCap.worthCents, used) : betCents;
    if (capped < 100 && capped < betCents) {
      out.push(`${L}: skipped ${p.market.ticker}, $${(used / 100).toFixed(2)} already rides on this round (${Math.round(ROUND_CAP * 100)}% cap)`);
      continue;
    }
    // Small bets after the 20% stop (HOURFAV_SMALL_CENTS) are outside the account's day room by the owner's choice.
    const room = T.smallMode ? Infinity : T.roundCap?.dayRoom?.cents ?? Infinity;
    const betHere = Math.min(topUp ? Math.min(topUp, capped) : capped, room);
    if (betHere < 100 && betHere < capped) {
      out.push(`${L}: skipped ${p.market.ticker}, only $${(Math.max(0, room) / 100).toFixed(2)} left under today's ${Math.round(ALL_RULES_DAY_STOP * 100)}% stop with open bets counted as lost`);
      continue;
    }
    if (betHere + 1 > hfRoom) {
      out.push(`${L}: skipped ${p.market.ticker}, only $${(Math.max(0, hfRoom) / 100).toFixed(2)} left under its $${(dayStop / 100).toFixed(2)} day stop with open bets counted as lost`);
      continue;
    }
    tried.set(key(p.market.ticker), nowMs);
    const limitCents = payUpLimitCents(T, p.pick!.priceCents);
    const count = looseCount(limitCents, betHere);
    if (count <= 0) continue;
    const order: Order = { ticker: p.market.ticker, outcome: p.pick!.outcome, action: "buy", count, priceCents: limitCents };
    // One order per test per round, across every bot copy (roundOrderId); Hour fav may retry an unfilled one (retryKey).
    // Dec 23, 2026 2:15 AM PT (bug): bot copies ticking at the same moment each bought a different coin for Hour fav in one
    // round (BTC, SOL and XRP at 2:15; ETH and BTC at 2:30), since each copy's fill list didn't yet show the others' buys.
    // Hour fav's order id now names the round, not the coin, so Kalshi takes only one Hour fav order per round (and try).
    let onceKey = hourfavRoundKey(L, T.tag, order.ticker) + (topUp ? `|top${hfHeld.get(order.ticker)!.n}` : "");
    // Dec 20, 2026 5:50 PM PT (bug): every live rule, not only Hour fav, retries an unfilled buy with a fresh order id
    // (HYPE Mid50 and Late50's $5 buys went unfilled and every retry got "409 order already exists").
    if (T.promoted) {
      const ids = await unfilledOrderIds(creds, T.tag === HOURFAV_ID && HOURFAV_ONE_PER_ROUND ? undefined : order.ticker, Math.floor(nowMs / 1000) - 1200);
      const k = ids ? retryKey(onceKey, ids) : onceKey;
      if (k === null) { out.push(`${L}: skipped ${order.ticker}, ${HOURFAV_RETRIES + 1} tries filled nothing`); continue; }
      onceKey = k;
    }
    const placed = await place(creds, order, T.tag ?? (T.label ? "band55" : "loose15"), 0, onceKey);
    // Dec 20, 2026 4:35 PM PT (the owner: "stop letting this happen"): a live rule's buy that was kept as paper never
    // reaches Kalshi. Say so loudly (promo_log and the hourly order check read this line) instead of "filled 0".
    if (T.promoted && placed.orderId.startsWith("paper-")) {
      out.push(`${L}: ORDER NOT SENT ${order.ticker}: this live rule's buy was kept as paper (rules.ts paperOnly), a bug`);
      continue;
    }
    if (placed.filled > 0) {
      T.roundCap?.heldByRound.set(round, used + placed.filled * order.priceCents);
      hfRounds.add(round);
      hfRoom -= placed.filled * order.priceCents + 1;
      if (T.roundCap?.dayRoom) T.roundCap.dayRoom.cents -= placed.filled * order.priceCents;
      markHighBuy(order.ticker, order.outcome === "yes" ? "up" : "down", nowMs);
      cache = null; // read the new fill next time
      await sharedDrop();
    }
    if (topUp) { const h = hfHeld.get(order.ticker)!; hfHeld.set(order.ticker, { ...h, cents: h.cents + placed.filled * order.priceCents, n: h.n + 1 }); }
    out.push(`${L}: ${topUp ? "TOP-UP " : ""}BUY ${p.coin} ${order.outcome === "yes" ? "Up" : "Down"} at ${p.pick!.priceCents}c${order.priceCents > p.pick!.priceCents ? ` (pays up to ${order.priceCents}c)` : ""} (${order.ticker}), $${(betHere / 100).toFixed(2)}, filled ${placed.filled}, holding to the close${brake.note}`);
  }
  return out.length ? out : null;
}
