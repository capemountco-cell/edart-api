import { dayBraked, yesterdayNetCents } from "@/lib/daybrake";
import { btcLive, btcTicker } from "./btcprice";
import { kalshi, type KalshiCredentials } from "@/lib/kalshi";
import { place, type Order } from "@/lib/apitrade";
import { pacificMidnightSec, PROMO_LADDER, PROMO_DAY_STOP_CENTS } from "@/lib/loose15";

/**
 * ONE-OFF hourly Bitcoin test the user asked for (Nov 28, ~6:35 PM PT): "if it's positive just place a small
 * test there". Replay (112 hours, Nov 23-28, Kalshi KXBTCD hourly above/below markets): buying with 10-13 min
 * left, same rules as the 15-minute bot, was the one positive variant: 19 trades, 79% won, +5.3c per $1
 * (t 0.7, 1 of 9 variants, so possibly luck). This buys at most ONE contract, only inside a fixed window
 * tonight, and holds it to the settlement (worst case: the price paid, at most 80c).
 *
 * The rule, as in the replay: among the hour's strikes, a side priced 58-80c whose price rose over the last
 * minute (moving our way), no higher than its price when the hour opened (don't chase), with Bitcoin up
 * 0.04%+ toward that side over 5 minutes (signal A). Picks the one nearest 68c.
 */
export const HOURLY_TEST = {
  series: "KXBTCD",
  /** Only tonight: the 03:00-04:00 UTC market (7-8 PM PT), 10-13 minutes left. */
  fromMs: Date.parse("2026-11-29T03:47:00Z"),
  toMs: Date.parse("2026-11-29T03:50:30Z"),
  loCents: 58,
  hiCents: 80,
  centerCents: 68,
  minMove5: 0.0004,
  contracts: 1,
} as const;

type RawMarket = { ticker: string; close_time: string; open_time: string; strike_type?: string; floor_strike?: number; yes_bid_dollars?: string; yes_ask_dollars?: string; status?: string };
export type Candle = { end_period_ts: number; yes_bid?: { close_dollars?: string }; yes_ask?: { close_dollars?: string } };

const cents = (d: string | undefined) => (d === undefined || d === "" ? null : Math.round(Number(d) * 1000) / 10);
const mid = (c: Candle) => {
  const b = cents(c.yes_bid?.close_dollars), a = cents(c.yes_ask?.close_dollars);
  return b === null || a === null ? null : (a + b) / 2;
};

/** Bitcoin's move (%) over the last complete clock hour before the market's hour (Coinbase 1-hour candle opening at
 * closeSec - 2 h, i.e. the hour before entry); null if it can't be read. */
/** Bitcoin's % move over the last full clock hour before the hour closing at closeSec (the hour starting closeSec - 2 h).
 * Dec 7 2:45 PM PT: one failed Coinbase read capped a $25 band bet at $10, so Coinbase is tried twice, then Kraken; null
 * only when every source fails. */
export async function btcLastHourMovePct(closeSec: number, f: typeof fetch = fetch): Promise<number | null> {
  const hourStart = closeSec - 2 * 3600;
  const pct = (open: number, close: number) => (open > 0 && close > 0 ? ((close - open) / open) * 100 : null);
  const coinbase = async (): Promise<number | null> => {
    const start = new Date((closeSec - 3 * 3600) * 1000).toISOString(), end = new Date((closeSec - 3600) * 1000).toISOString();
    const r = await f(`https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=3600&start=${start}&end=${end}`, { headers: { "User-Agent": "edart-api" } });
    if (!r.ok) return null;
    const rows = (await r.json()) as number[][]; // [time, low, high, open, close, volume]
    const c = Array.isArray(rows) ? rows.find((x) => x[0] === hourStart) : undefined;
    return c ? pct(Number(c[3]), Number(c[4])) : null;
  };
  const kraken = async (): Promise<number | null> => {
    const r = await f(`https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=60&since=${closeSec - 4 * 3600}`, { headers: { "User-Agent": "edart-api" } });
    if (!r.ok) return null;
    const j = (await r.json()) as { result?: Record<string, unknown> };
    const rows = Object.entries(j.result ?? {}).find(([k]) => k !== "last")?.[1] as (string | number)[][] | undefined;
    const c = Array.isArray(rows) ? rows.find((x) => Number(x[0]) === hourStart) : undefined; // [time, open, high, low, close, ...]
    return c ? pct(Number(c[1]), Number(c[4])) : null;
  };
  for (const src of [coinbase, coinbase, kraken]) {
    try {
      const v = await src();
      if (v !== null && Number.isFinite(v)) return v;
    } catch {
      /* try the next source */
    }
  }
  return null;
}

/** The jumpy-chase cap (cfg.untilLoss.jumpyChase): in a jumpy hour, when Bitcoin moved at least minMovePct toward our side
 * in the last hour (or the move can't be read), the most the bet may cost; else null. */
export function jumpyChaseCap(cfg: HourlyFav, jumpy: boolean, side: "yes" | "no", lastHourMovePct: number | null): number | null {
  const j = cfg.untilLoss?.jumpyChase;
  if (!j || !jumpy) return null;
  if (lastHourMovePct === null) return j.maxCents;
  const toward = side === "yes" ? lastHourMovePct : -lastHourMovePct;
  return toward >= j.minMovePct ? j.maxCents : null;
}

/** Bitcoin's log move over about the last 5 minutes: live price against the candle that closed 5 minutes ago (btcprice.ts). */
async function btcMove5(): Promise<number | null> {
  return (await btcLive()).move5;
}

/**
 * Momentum test (Dec 14 PM PT, the owner: "Yes test this out with real money and just a small bet say $1 or so"): when
 * Bitcoin moved more than minMovePct away from the line, toward the side bought, over the last 5 complete minutes, the
 * money-maker's bet gets an extra `cents`. Replay of 289 bets (Nov 29 - Dec 14): those hours won 51 of 51; every other
 * bucket won 88-97%. The extra is real money, kept small until the live record says more.
 */
export const MOMENTUM_TEST = { minMovePct: 0.2, cents: 100, bigCents: 10_000, bigUntil: "2026-12-21T21:45:00Z" } as const;

/**
 * Dec 16 (the owner: "Bet $25 instead", after the 10:45 AM PT $100 loss): when Bitcoin jumped `minMovePct`%+ toward the line
 * (against the side) in the 5 minutes before the buy, bet at most `cents`. Replay of 190 bets Dec 6-16: those hours won 14 of
 * 18 (78%) at 90-95% prices, -$153.
 */
export const JUMP_AGAINST = { minMovePct: 0.25, cents: 2500, smallCashCents: 10_000, smallShare: 0.04 } as const;

/**
 * Dec 16 (the owner: "Yes but instead of 4% make it 25% with one"): the three warning signs that predicted the losses in the
 * 336-bet record (Nov 29 - Dec 16): a weak hour, Bitcoin jumping 0.25%+ toward the line in the last 5 minutes, and a line
 * closer than 0.4x the hour's width. 0 signs lost 2 of 132 (1.5%), 1 sign 13 of 176 (7.4%), 2+ signs 7 of 28 (25%), and the
 * split held in both halves of the record. 0 signs: full size; 1 sign: at most 25% of the cash; 2+: skip the hour.
 */
/** Dec 16 (1:45 PM PT hour skipped: a $30.02 bet with $30.02 cash, Kalshi "insufficient balance"): the most a buy at
 * `price` can cost and still leave room for Kalshi's fee (7% x contracts x P x (1 - P), rounded up) plus a cent. */
export function cashRoomCents(balanceCents: number, price: number): number {
  return Math.max(0, Math.floor((balanceCents - 2) / (1 + 0.07 * (100 - price) / 100)));
}

// Dec 18 6:20 AM PT (the owner: "Raise it to 0.5"): closeRatio 0.4 -> 0.5. Replay of 604 :45 bets (Nov 18 - Dec 18):
// a line 0.4-0.5 of the width away won 91.0% at ~92% (-1.6c per $1, 166 bets); 0.5-0.6 93.5% (+0.8c); 0.6-0.8 98.6% (+5.7c).
// The 4:45 AM Dec 18 loss (-$3.87) was at 0.45.
// Dec 18 7:05 AM PT (the owner: "Yes" to 1-sign bets at 10% of the cash, clean hours staying at 50%): oneSignShare
// 0.25 -> 0.1. Compounding replay of 592 :45 bets (Nov 18 - Dec 18, today's signs): 1-sign hours won 94.2% at ~92.8%
// (226 bets, about break-even); at 25% $10 became $88.77 with a 76.5% worst drop, at 10% $94.52 with a 50% worst drop.
// Dec 18 9:15 AM PT (the owner: "Yes" to the roomy-line rule): closeRatio 0.5 -> 0.6, and roomyLine: when the usual pick has
// a warning sign, buy another line priced loCents-hiCents with none (roomyPick). Replay of 683 :45 hours (Nov 18 - Dec 18,
// every line on the ladder): every Clean loss under the 0.5 bar was 0.57-0.60 away; 0.6+ won 67 of 67. From $10 with
// today's sizing: $78.58 (worst drop 86%) -> $357.73 (75%); Nov 18-Dec 3 $94 -> $127, Dec 3-18 $8 -> $28. Caveat: 0.6 was
// chosen after seeing those losses, and switching at 0.5 did worse ($42.51), so the gain depends on the bar.
// Dec 18 11:55 AM PT (the owner: "Yes" to "cut the money-maker to 20% on Clean hours only"): oneSignSkip, 1 sign skips the
// hour (was at most 10% of the cash). On the 135 real bets Dec 10-18 from $300, with HALF_CASH_CAP 0.2: $217.92 vs $105.77.
export const WARNING_SIGNS = { jumpPct: 0.25, closeRatio: 0.6, oneSignShare: 0.1, oneSignSkip: true, roomyLine: true } as const;

/**
 * Dec 18 1:40 AM PT (the owner: "it doesn't matter the balance anymore it always never ignores the warning signs"): how
 * the warning signs size a bet, at every balance (until then the under-$25 all-in ignored them). 2+ signs: null (skip the
 * hour); 1 sign: at most WARNING_SIGNS.oneSignShare of the cash; none: unchanged. The note goes into the bot's verdict.
 */
export function signSizedCents(betCents: number, balanceCents: number, signs: string[]): { cents: number; note: string } | null {
  if (signs.length >= 2) return null;
  // Dec 18 11:55 AM PT (the owner: "Yes" to the money-maker on Clean hours only): any warning sign skips the hour.
  if (signs.length >= 1 && WARNING_SIGNS.oneSignSkip) return null;
  if (signs.length === 0) return { cents: betCents, note: " (no warning signs)" };
  const cap = Math.max(1, Math.floor(balanceCents * WARNING_SIGNS.oneSignShare));
  return { cents: Math.min(betCents, cap), note: ` (1 warning sign: ${signs[0]}; at most ${Math.round(WARNING_SIGNS.oneSignShare * 100)}% of the cash)` };
}

export function warningSigns(o: { weak: boolean; side: "yes" | "no"; move5: number | null; spot: number | null; strike: number | undefined; widthPct: number | null }): string[] {
  const out: string[] = [];
  if (o.weak) out.push("weak hour");
  if (o.move5 !== null && Number.isFinite(o.move5) && (o.side === "yes" ? -o.move5 : o.move5) * 100 >= WARNING_SIGNS.jumpPct) out.push("Bitcoin jumped toward the line");
  if (o.spot && o.strike && o.widthPct && o.widthPct > 0) {
    const cushion = ((o.side === "yes" ? o.spot - o.strike : o.strike - o.spot) / o.spot) * 100;
    if (cushion / o.widthPct < WARNING_SIGNS.closeRatio) out.push("line close for the width");
  }
  return out;
}

/**
 * Dec 17 (the owner, after the 6 AM PT loss of $33.47 on $36.84 cash: "Cap each hourly bet at 25% of the cash while the
 * account is under $100" and "Bet $1 in very jumpy hours (ladder width 1.0% or more)"): the last word on size, after every
 * other rule. 30-day replay of the real bets (Kalshi settlements, widths from hourly_log): wide hours won 111 of 120 but
 * netted -$114.39 ($118.51 won, $232.90 lost); at $1 they net -$0.53. An owner one-off bet keeps its size.
 */
/**
 * Dec 17 11:00 AM PT (since Dec 18 1 AM PT capped at half the cash by HALF_CASH_CAP) (the owner, at $3.29 after the 6:45 AM loss: "Yes only because it's $3 - any balance under $25 should
 * bet this way"): under $25 of cash the money-maker bets the whole balance every hour it buys, with no size caps. Since
 * Dec 18 1:40 AM PT the warning signs apply here too (signSizedCents): 1 sign caps it at 25% of the cash, 2+ skip. The owner's Lower tap and the fee room still apply; at $25 and over the
 * usual sizes, caps and skips come back.
 */
export const ALL_IN = { underCents: 2500 } as const;
/**
 * Dec 17 11:05 AM PT (the owner: "1 loss every 20 bets at 18 or so we simply bet lower ... Loss isn't the issue it's how
 * much we lose"): see STREAK_CUT below, which now applies at every balance. Earlier text: the all-in bet drops after a run until a
 * loss restarts the count, so a loss late in a long run costs a quarter of the account, not all of it. Note: past streaks
 * did not predict losses (Dec 6: losses came after 14, 12, 2, 4, 9, 39 and 34 wins), so this caps a loss, it can't time one.
 */
export function allInCents(balanceCents: number, oneOff: boolean): number | null {
  if (oneOff || !(balanceCents > 0) || balanceCents >= ALL_IN.underCents) return null;
  return Math.floor(balanceCents);
}

/**
 * Dec 17 11:10 AM PT (the owner: "Not simply under $25 this was suppose to be a rule in general"): at any balance, once the
 * money-maker has won STREAK_CUT.wins in a row, the bet is cut to `half` of its usual size and never more than `maxShare`
 * of the cash, until a loss restarts the count. Returns the cut bet and why, or null when it doesn't lower the bet.
 */
export const STREAK_CUT = { wins: 18, half: 0.5, maxShare: 0.25 } as const;
export function streakCutCents(betCents: number, balanceCents: number, wins: number): { cents: number; why: string } | null {
  if (wins < STREAK_CUT.wins || !(betCents > 0)) return null;
  const cut = Math.max(1, Math.floor(Math.min(betCents * STREAK_CUT.half, balanceCents * STREAK_CUT.maxShare)));
  if (cut >= betCents) return null;
  return { cents: cut, why: `${wins} wins in a row: half the bet, at most 25% of the cash, until a loss` };
}

/**
 * Dec 18 1:00 AM PT (the owner, after the 12:45 AM all-in bet fell from 92% to 61% before the close: "Yes cap every bet at
 * 50% of the cash"): at any balance, and over every other rule (all-in under $25, raises, one-off bets), a money-maker bet
 * is never more than half the cash, so one loss can't take the whole balance. Returns the capped bet, or null when the bet
 * is already within it.
 */
// Dec 18 9:50 AM PT (the owner: "Yes lower it", after the 4:45 AM Clean loss of $3.87 at half the cash): share 0.5 -> 0.35,
// so a Clean bet is at most 35% of the cash (1 sign stays at most 10%). Replay of 683 :45 hours with the roomy-line rule, from
// $10: half the cash $357.73 (worst drop 75%; Dec 3-18 $28.18), 35% $148.92 (worst drop 61%; Dec 3-18 $21.73). (Corrected
// 10:15 AM PT: the first figures told to the owner, 35% $68.54 with an 11% worst drop, were from a script bug that cut the data.)
// Dec 18 11:55 AM PT (the owner: "Yes" to 20% on Clean hours only, plus the day brake): share 0.35 -> 0.2. Real bets
// Dec 10-18 from $300: 35% $105.77, 20% Clean only $217.92, plus the day brake $240.89 (all below $300: at ~92% the
// money-maker won about 92% of real bets against a ~94% break-even, so a smaller bet loses less, it does not make money).
// Dec 18 2:50 PM PT (the owner: "Yes" to cutting the money-maker from 20% to 10% of the cash): share 0.2 -> 0.1.
// Dec 19 3:45 PM PT (the owner: "$5 bets", "stop betting at this size"): at most $5 a bet, whatever the cash.
export const HALF_CASH_CAP = { share: 0.1, maxCents: 500 } as const;
export function halfCashCapCents(betCents: number, balanceCents: number): number | null {
  if (!(betCents > 0) || !(balanceCents > 0)) return null;
  const cap = Math.min(HALF_CASH_CAP.maxCents, Math.max(1, Math.floor(balanceCents * HALF_CASH_CAP.share)));
  return betCents > cap ? cap : null;
}

export const SMALL_ACCOUNT = { underCents: 10_000, share: 0.25, wideWidthPct: 1.0, wideCents: 100 } as const;

/** The capped bet and why, or null when neither cap lowers it. */
export function smallAccountCapCents(betCents: number, balanceCents: number, widthPct: number | null): { cents: number; why: string } | null {
  let cents = betCents;
  const why: string[] = [];
  if (widthPct !== null && Number.isFinite(widthPct) && widthPct >= SMALL_ACCOUNT.wideWidthPct && cents > SMALL_ACCOUNT.wideCents) {
    cents = SMALL_ACCOUNT.wideCents;
    why.push(`very jumpy hour (width ${widthPct.toFixed(2)}%): $1`);
  }
  if (balanceCents < SMALL_ACCOUNT.underCents) {
    const cap = Math.max(1, Math.floor(balanceCents * SMALL_ACCOUNT.share));
    if (cents > cap) { cents = cap; why.push("under $100 cash: at most 25% of it"); }
  }
  return cents < betCents ? { cents, why: why.join("; ") } : null;
}

/** The capped bet when Bitcoin jumped toward the line in the last 5 minutes, or null. `move5` is the 5-minute log move. */
export function jumpAgainstCapCents(side: "yes" | "no", move5: number | null, betCents: number, balanceCents: number): number | null {
  if (move5 === null || !Number.isFinite(move5)) return null;
  const against = (side === "yes" ? -move5 : move5) * 100;
  // Dec 16 (the owner: "it should be a % of the balance if the account is below $100"): under $100 cash, 4% of it (about $1 at $25).
  const cap = balanceCents < JUMP_AGAINST.smallCashCents ? Math.max(1, Math.floor(balanceCents * JUMP_AGAINST.smallShare)) : JUMP_AGAINST.cents;
  if (against < JUMP_AGAINST.minMovePct || betCents <= cap) return null;
  return Math.min(cap, Math.floor(balanceCents));
}

/**
 * Dec 15 (the owner: "from now on bet $100 here let's test this out now, not wait"; "big bet only when the signal fires
 * and the cap doesn't"): until bigUntil (the sell-at-70% week, which covers $99+ bets), a signal hour bets at least $100.
 * The $10 jumpy-chase cap still wins (`chased`: no test at all; the live-test size is capped at it, Dec 16), and so does the pre-buy check's $1 (`small`). A bigger
 * bet from another rule is kept. Never above the balance. After bigUntil the test goes back to the $1 extra.
 * Returns the bet and whether the hour counts as a test hour.
 */
export function momentumBetCents(side: "yes" | "no", move5: number | null, balanceCents: number, betCents: number, chased: boolean, small: boolean, nowMs: number): { betCents: number; test: boolean } {
  if (chased || small || move5 === null || !Number.isFinite(move5)) return { betCents, test: false };
  if ((side === "yes" ? move5 : -move5) * 100 <= MOMENTUM_TEST.minMovePct) return { betCents, test: false };
  if (nowMs < Date.parse(MOMENTUM_TEST.bigUntil)) return { betCents: Math.max(betCents, Math.min(MOMENTUM_TEST.bigCents, Math.floor(balanceCents))), test: true };
  return { betCents: betCents + momentumExtraCents(side, move5, balanceCents, betCents), test: true };
}

/** The extra cents for the momentum test, or 0: `move5` is Bitcoin's 5-minute log move, `side` the side bought. */
export function momentumExtraCents(side: "yes" | "no", move5: number | null, balanceCents: number, betCents: number): number {
  if (move5 === null || !Number.isFinite(move5)) return 0;
  const toward = (side === "yes" ? move5 : -move5) * 100;
  if (toward <= MOMENTUM_TEST.minMovePct) return 0;
  return Math.max(0, Math.min(MOMENTUM_TEST.cents, Math.floor(balanceCents) - betCents));
}

/**
 * Sell-early test (Dec 14 1:40 PM PT, the owner: "Yes turn on sell at 70% for a week"; 2:10 PM PT: "make this conditional tied
 * to confidence, we only do this if high confidence is that we need to mitigate risk, otherwise it reverts back to past
 * level"; "I thought it was $100"). A money-maker bet is sold before the close only when it is a $100 bet (costs $99 or more:
 * a flat $100 bet often costs $99.xx) and its side's bid falls to SELL_EARLY.atCents (70%) or lower after the buy minute. 2:30 PM
 * PT (the owner: "Yes set it to 70% for $100 bets"): 70%, not 50%, because the Dec 12 $341 loss gapped 92% -> 61% -> 21% in
 * two minutes: selling at 70% would have lost about $120, at 50% about $267. Anything else is held to the close as before. Replay of 241 bets (Nov 29 - Dec 14), real sizes:
 * hold +$68.44, sell at 70% +$188.32 (sold 16 losers, 23 winners), sell at 50% +$168.95 (sold 16 losers, 12 winners); without
 * the $341 Dec 12 loss: hold +$409.41, 70% +$308.35, 50% +$436.05. $90+ bets alone (31): hold +$161.38, 50% +$235.25 (fired
 * once), 70% +$244.28 (fired 3 times). $20-90 bets: hold -$93.86, 50% -$56.21; under $20: hold +$0.93, 50% -$10.08. Ends by itself at `until`.
 */
// One-week live test of bet sizes (Dec 14, the owner: "for this week only ... test all of this live and gather live data").
// Dec 15 11:40 PM PT (the owner: "Do this", then picked "$300 line, $300/$150" and "Yes, make them"): every hour type bets the
// big size only on its strong part and the small size on the rest. Under $300 cash: $100 / $25. From $300: $300 / $150.
// Dec 15 11:40 PM PT (the owner: "no keep this indefinite"): no end date.
export const LIVE_TEST = { minCashCents: 30000, below: { full: 10000, part: 2500 }, above: { full: 30000, part: 15000 }, shareFromCents: 10_000, strongShare: 0.2, weakShare: 0.05, pushStrongShare: 0.5, pushUntilCents: 150_000 } as const;

/**
 * Whether this hour is the strong part of its type. Record since Nov 29, every bet, sold-early bets by how the hour closed:
 * Still 6/6. Sweet spot under 93% 15/15, at 93%+ 9/11 ($5+ bets). Mild under 0.62% and under 93% 17/18; under 0.62% at 93%+
 * 10/11; 0.62-0.7% 27/30. Choppy 0.8%+ at 93%+ 23/23, the rest 15/18 ($5+ bets). Wild 1.5%+ 47/47; 1.2-1.5% under 93% 18/19;
 * 1.2-1.5% at 93%+ 16/18. An unknown width or price counts as the weak part.
 */
export function liveTestStrong(kind: string, widthPct: number | null, priceCents: number | null): boolean {
  const w = widthPct, p = priceCents;
  if (kind === "Still") return true;
  if (kind === "Sweet spot" || kind === "Sweet spot after a loss") return p !== null && p < 93;
  if (kind === "Mild") return w !== null && w < 0.62 && p !== null && p < 93;
  if (kind === "Choppy") return w !== null && w >= 0.8 && p !== null && p >= 93;
  if (kind === "Wild") return (w !== null && w >= 1.5) || (p !== null && p < 93);
  return false;
}

/** The bet for this hour type (strong part: full size, else the smaller one), or null without an hour type. */
export function liveTestCents(kind: string | null, widthPct: number | null, comeback: boolean, balanceCents: number, nowMs: number, priceCents: number | null = null): number | null {
  void comeback; // Dec 15: the strong/weak split replaces the $1 comeback after a loss.
  void nowMs;
  if (!kind) return null;
  const sizes = balanceCents < LIVE_TEST.minCashCents ? LIVE_TEST.below : LIVE_TEST.above;
  const strong = liveTestStrong(kind, widthPct, priceCents);
  const c = strong ? sizes.full : sizes.part;
  // Dec 16 (the owner: "Add this when the balance is past $100"): from $100 cash a bet is at most 20% of the cash in a strong
  // hour and 5% in a weak one, so no single loss empties the account. Under $100 the sizes stay as they are (the owner's call).
  // Dec 16 (the owner: "we bet $500 then make the $500 back and then yes can do as you're saying"): from $100 to $1,500 cash a
  // strong hour bets half the cash (up to the $500 cap); from $1,500 back to 20%. Weak hours stay at 5%.
  if (strong && balanceCents >= LIVE_TEST.shareFromCents && balanceCents < LIVE_TEST.pushUntilCents) {
    return Math.min(Math.floor(balanceCents * LIVE_TEST.pushStrongShare), BOOST_HARD_CAP_CENTS, Math.floor(balanceCents));
  }
  const share = balanceCents >= LIVE_TEST.shareFromCents ? Math.floor(balanceCents * (strong ? LIVE_TEST.strongShare : LIVE_TEST.weakShare)) : Infinity;
  return Math.min(c, share, BOOST_HARD_CAP_CENTS, Math.floor(balanceCents));
}

// Dec 15 6 PM PT (the owner: "remove sell-early, if it turns out it cost me this time"): the 5:45 PM $99.59 bet was sold
// at about 70% for -$24.91 and its side then won (holding: +$9.89). Ended here; every bet is held to the close again.
export const SELL_EARLY = { atCents: 70, minCostCents: 9900, until: "2026-12-16T02:05:00Z", slipCents: 3 } as const;

/** Our side's bid (cents) on a market: YES bid for an up position, 100 - YES ask for a down one. */
export function sideBidCents(m: { yes_bid_dollars?: string; yes_ask_dollars?: string } | undefined, side: "up" | "down"): number | null {
  if (!m) return null;
  if (side === "up") { const b = cents(m.yes_bid_dollars); return b === null ? null : b; }
  const a = cents(m.yes_ask_dollars);
  return a === null || a <= 0 ? null : 100 - a;
}

/** Whether the sell-early test sells now: on, after the buy minute (:46 on), a $100 bet ($99+), and the bid at or under 70%. */
export function sellEarlyDue(nowMs: number, bid: number | null, costCents: number): boolean {
  if (nowMs >= Date.parse(SELL_EARLY.until) || bid === null || bid <= 0 || costCents < SELL_EARLY.minCostCents) return false;
  const min = new Date(nowMs).getUTCMinutes();
  return min >= 46 && bid <= SELL_EARLY.atCents;
}

/** The sell-early step: null when the money-maker holds nothing or nothing is due; otherwise what it did. */
export async function hourlyFavSellEarly(creds: KalshiCredentials, nowMs: number, cfg: HourlyFav | null, held: [string, { side: string; entryCents: number; contracts: number; costCents?: number }][]): Promise<string | null> {
  if (!cfg || nowMs >= Date.parse(SELL_EARLY.until) || new Date(nowMs).getUTCMinutes() < 46) return null;
  const mine = held.filter(([t, p]) => isHourlyFavPosition(cfg, t, p) && (p.side === "up" || p.side === "down") && p.contracts > 0);
  if (!mine.length) return null;
  const out: string[] = [];
  for (const [ticker, p] of mine) {
    const side = p.side as "up" | "down";
    const cost = p.costCents ?? p.contracts * p.entryCents;
    if (cost < SELL_EARLY.minCostCents) continue; // small bets are held to the close, no market read
    const r = await kalshi<{ market?: RawMarket }>(creds, "GET", `/markets/${encodeURIComponent(ticker)}`).catch(() => null);
    const bid = sideBidCents(r?.market, side);
    if (!sellEarlyDue(nowMs, bid, cost)) continue;
    // A limit a few cents under the bid so the sale fills in a falling market; Kalshi fills at the best bids above it.
    const order: Order = { ticker, outcome: side === "up" ? "yes" : "no", action: "sell", count: Math.floor(p.contracts * 100) / 100, priceCents: Math.max(1, Math.floor(bid!) - SELL_EARLY.slipCents) };
    const placed = await place(creds, order, "sell70");
    out.push(`sell-early test: SELL ${order.outcome.toUpperCase()} ${ticker} ${order.count} contracts, bid ${bid}% at or under ${SELL_EARLY.atCents}% (paid ${Math.round(p.entryCents)}%), filled ${placed.filled}, average ${placed.averagePrice ?? "none"}`);
  }
  return out.length ? out.join("; ") : null;
}

/** The one-off hourly test step. Null outside its window; otherwise what it did or why it didn't buy. */
export async function hourlyTest(creds: KalshiCredentials, nowMs: number): Promise<{ verdict: string; order?: Order; filled?: number } | null> {
  const T = HOURLY_TEST;
  if (nowMs < T.fromMs || nowMs > T.toMs) return null;
  // At most one trade: skip if anything in this series was bought since the window opened.
  const fills = await kalshi<{ fills?: { ticker: string; action?: string }[] }>(creds, "GET", `/portfolio/fills?min_ts=${Math.floor(T.fromMs / 1000) - 60}&limit=200`);
  if ((fills.fills ?? []).some((f) => f.ticker.startsWith(T.series))) return { verdict: "hourly test: already bought one; done" };

  const closeSec = Math.ceil(nowMs / 3_600_000) * 3600;
  const list = await kalshi<{ markets?: RawMarket[] }>(creds, "GET", `/markets?series_ticker=${T.series}&status=open&limit=1000`);
  const ms = (list.markets ?? []).filter((m) => Date.parse(m.close_time) / 1000 === closeSec && m.strike_type === "greater");
  if (!ms.length) return { verdict: `hourly test: no open ${T.series} markets closing at ${new Date(closeSec * 1000).toISOString()}` };
  const left = closeSec - nowMs / 1000;
  if (left < 600 || left > 780) return { verdict: `hourly test: ${Math.round(left)}s left, buys only with 600-780s left` };

  const move5 = await btcMove5();
  if (move5 === null) return { verdict: "hourly test: no Bitcoin price" };

  // Sides priced in the band, nearest 68c first; check at most 4 (each needs its price history).
  const cands: { m: RawMarket; side: "yes" | "no"; ask: number }[] = [];
  for (const m of ms) {
    const ya = cents(m.yes_ask_dollars), yb = cents(m.yes_bid_dollars);
    if (ya !== null && ya >= T.loCents && ya <= T.hiCents) cands.push({ m, side: "yes", ask: ya });
    if (yb !== null && 100 - yb >= T.loCents && 100 - yb <= T.hiCents) cands.push({ m, side: "no", ask: Math.round((100 - yb) * 10) / 10 });
  }
  cands.sort((a, b) => Math.abs(a.ask - T.centerCents) - Math.abs(b.ask - T.centerCents));
  const why: string[] = [];
  for (const c of cands.slice(0, 4)) {
    const sg = c.side === "yes" ? 1 : -1;
    if (move5 * sg < T.minMove5) { why.push(`${c.m.ticker} ${c.side} ${c.ask}c: Bitcoin moved ${(move5 * 100).toFixed(3)}% in 5 min, not 0.04%+ its way`); continue; }
    const openSec = Math.floor(Date.parse(c.m.open_time) / 1000);
    const cs = await kalshi<{ candlesticks?: Candle[] }>(creds, "GET", `/series/${T.series}/markets/${encodeURIComponent(c.m.ticker)}/candlesticks?start_ts=${openSec}&end_ts=${Math.ceil(nowMs / 1000)}&period_interval=1`);
    const bars = (cs.candlesticks ?? []).filter((b) => mid(b) !== null && b.end_period_ts * 1000 <= nowMs);
    if (bars.length < 3) { why.push(`${c.m.ticker}: too little price history`); continue; }
    const open = mid(bars[0]!)!, last = mid(bars[bars.length - 1]!)!, prev = mid(bars[bars.length - 2]!)!;
    const openSide = c.side === "yes" ? open : 100 - open;
    if ((last - prev) * sg <= 0) { why.push(`${c.m.ticker} ${c.side} ${c.ask}c: not moving its way in the last minute`); continue; }
    if (c.ask > openSide) { why.push(`${c.m.ticker} ${c.side} ${c.ask}c: already above its ${openSide.toFixed(0)}c hour-open price (don't chase)`); continue; }
    const order: Order = { ticker: c.m.ticker, outcome: c.side, action: "buy", count: T.contracts, priceCents: Math.ceil(c.ask) };
    const placed = await place(creds, order, "hourly");
    return { verdict: `hourly test: BUY ${c.side === "yes" ? "above" : "below"} ${c.m.floor_strike} (${c.m.ticker}) at ${order.priceCents}c, holding to the ${new Date(closeSec * 1000).toISOString()} close`, order, filled: placed.filled };
  }
  return { verdict: `hourly test: no buy (${cands.length} sides in 58-80c)${why.length ? `: ${why.join("; ")}` : ""}` };
}

/**
 * HOURLY FAVOURITE TRIAL (research chat, Nov 30 01:20 UTC; the user's standing rule: "never say no to live data you
 * implement this always for an hour ... and we limit the bet amount"). Rule found Nov 26 (1 pass of 747 tests,
 * 259 trades, 96.5% won, +3.9c per $1) and held out of sample Nov 26-29 (36 trades, 36 won, +7.6c per $1, halves
 * +7.3 / +7.8): about 15 minutes before an hourly KXBTCD close, buy NO on a strike whose NO costs 90-95c, strike
 * within ~2% of Bitcoin's price, hold to settlement. Break-even is about 93-94% wins; one loss costs ~12 wins.
 * Capped bet (maxBetCents), at most one trade per hour, held to the close: the main bot leaves these alone.
 */
export { hourlyFavConfig, type HourlyFav } from "@/lib/rules";
import type { PreBuy } from "@/lib/rules";
import type { HourlyFav, CloseFav, ModelEdge } from "@/lib/rules";

/** A position this trial holds (either side of the series at the favourite's price): the main bot must leave it alone.
 * The hourly 68% trial buys at 65-72%, so the price tells them apart. */
export function isHourlyFavPosition(cfg: HourlyFav | null, ticker: string, p: { side: string; entryCents: number }): boolean {
  return !!cfg && ticker.startsWith(`${cfg.series}-`) && p.side !== "none" && p.entryCents >= cfg.loCents - 5;
}

/** A fill of this trial: the series, at the favourite's price on the side bought (Kalshi's action field is not reliable
 * for this: a NO buy comes back as "sell"). */
export function isHourlyFavFill(cfg: HourlyFav, f: { ticker: string; outcome_side?: string; side?: string; yes_price_dollars?: string; no_price_dollars?: string }): boolean {
  if (!f.ticker.startsWith(`${cfg.series}-`)) return false;
  const side = f.outcome_side ?? f.side;
  const px = Number((side === "no" ? f.no_price_dollars : f.yes_price_dollars) ?? 0) * 100;
  return px >= cfg.loCents - 5;
}

/** Bitcoin's latest price (Coinbase 1-minute close). */
async function btcSpot(): Promise<number | null> {
  return (await btcLive()).spot;
}

/** Picks the strike and side: NO (100 - YES bid) or YES (YES ask) priced loCents-hiCents, strike within strikeBand
 * of spot, nearest the band's middle. Either side ("neighbouring versions agree": either side at 90-95c with 15 min
 * left, 71 trades, 98.6% won, +6.3c per $1). */
export function pickFavourite(cfg: HourlyFav, ms: RawMarket[], spot: number, onlySide?: "yes" | "no"): { m: RawMarket; side: "yes" | "no"; priceCents: number } | null {
  return favCandidates(cfg, ms, spot, onlySide)[0] ?? null;
}

/** Every strike and side priced loCents-hiCents within strikeBand of spot, nearest the band's middle first. */
function favCandidates(cfg: HourlyFav, ms: RawMarket[], spot: number, onlySide?: "yes" | "no"): { m: RawMarket; side: "yes" | "no"; priceCents: number }[] {
  const mid = (cfg.loCents + cfg.hiCents) / 2;
  const c: { m: RawMarket; side: "yes" | "no"; priceCents: number }[] = [];
  for (const m of ms) {
    if (typeof m.floor_strike !== "number" || Math.abs(m.floor_strike / spot - 1) > cfg.strikeBand) continue;
    const yb = cents(m.yes_bid_dollars), ya = cents(m.yes_ask_dollars);
    if (yb !== null && yb > 0) c.push({ m, side: "no", priceCents: Math.round((100 - yb) * 10) / 10 });
    if (ya !== null && ya < 100) c.push({ m, side: "yes", priceCents: ya });
  }
  const ok = c.filter((x) => x.priceCents >= cfg.loCents && x.priceCents <= cfg.hiCents && (!onlySide || x.side === onlySide));
  ok.sort((a, b) => Math.abs(a.priceCents - mid) - Math.abs(b.priceCents - mid));
  return ok;
}

/**
 * Dec 18 (the owner: "Yes" to the roomy-line rule, WARNING_SIGNS.roomyLine): when the usual pick has a warning sign, the
 * line priced loCents-hiCents nearest the middle that has none (same signs the bet is sized by: weak hour at that price,
 * Bitcoin's 5-minute jump toward the line, line closer than closeRatio x the width). Null = keep the usual pick.
 */
export function roomyPick(
  cfg: HourlyFav, ms: RawMarket[], spot: number, pick: { m: RawMarket; side: "yes" | "no"; priceCents: number },
  widthPct: number | null, move5: number | null, kind: string | null,
): { m: RawMarket; side: "yes" | "no"; priceCents: number; from: string; why: string[] } | null {
  if (!WARNING_SIGNS.roomyLine) return null;
  const signsOf = (x: { m: RawMarket; side: "yes" | "no"; priceCents: number }) => warningSigns({
    weak: kind ? !liveTestStrong(kind, widthPct, Math.ceil(x.priceCents)) : false, side: x.side, move5, spot, strike: x.m.floor_strike, widthPct,
  });
  const why = signsOf(pick);
  if (why.length === 0) return null;
  const alt = favCandidates(cfg, ms, spot).find((x) => !(x.m.ticker === pick.m.ticker && x.side === pick.side) && signsOf(x).length === 0);
  return alt ? { ...alt, from: `${pick.side.toUpperCase()} ${pick.m.ticker} at ${pick.priceCents}%`, why } : null;
}

/** Sticky line (cfg.stickyLine): after an unfilled try this hour, the pick is the first missed order's own line (same
 * ticker and side) if its price is still loCents to hiCents; null = no bet this hour; undefined = rule off
 * or no miss yet (pick normally). `missed` are this hour's unfilled money-maker orders, any order. */
export function stickyPick(
  cfg: HourlyFav, ms: RawMarket[], missed: { ticker: string; outcome_side?: string; side?: string; created_time?: string }[],
  spot: number | null = null, nowMs = Date.now(),
): { m: RawMarket; side: "yes" | "no"; priceCents: number; switched?: true; chased?: true } | null | undefined {
  if (!cfg.stickyLine || missed.length === 0) return undefined;
  const first = [...missed].sort((a, b) => (a.created_time ?? "").localeCompare(b.created_time ?? ""))[0]!;
  const side = (first.outcome_side ?? first.side) === "no" ? "no" : "yes";
  const m = ms.find((x) => x.ticker === first.ticker);
  if (!m) return null;
  const yb = cents(m.yes_bid_dollars), ya = cents(m.yes_ask_dollars);
  // A side priced at 100 (no YES bid, or no YES ask) counts as run up: nobody sells it below 100.
  const priceCents = side === "no" ? (yb !== null ? (yb > 0 ? Math.round((100 - yb) * 10) / 10 : 100) : null) : (ya !== null ? (ya < 100 ? ya : 100) : null);
  if (priceCents !== null && priceCents > cfg.hiCents && spot !== null && switchUpOn(cfg, nowMs)) {
    // Dec 15 1:25 PM PT (the owner: "add that line-switch test"): the first line ran UP past hiCents, so the market moved
    // our way. Switch to another line of the same side still priced loCents-hiCents. Never when it fell below loCents.
    // Replay of Dec 11-15: 7 of 13 skipped hours had such a line at 90-92% a minute later and all 7 won; the one earlier
    // switch (Dec 6 6:45 PM, 47,200 NO at 93%) lost. Ends at switchUp.until, or sooner by hand after a switched loss.
    const alt = pickFavourite(cfg, ms.filter((x) => x.ticker !== m.ticker), spot, side);
    if (alt) return { ...alt, switched: true };
    // Dec 15 4 PM PT (the owner, after the 3:45 PM skip won: "All it has to do is bet less if it's truly unsure $100 could
    // have been $50 and it would have been better then skipping"): no other line in range, so buy the same line anyway at
    // up to chase.maxCents, at the smaller chase.cents bet, instead of skipping the hour.
    const ch = cfg.switchUp?.chase;
    if (ch && priceCents <= ch.maxCents) return { m, side, priceCents, chased: true };
    return null;
  }
  if (priceCents === null || priceCents < cfg.loCents || priceCents > cfg.hiCents) return null;
  return { m, side, priceCents };
}

/** The line-switch test (cfg.switchUp) is on until its end time. */
export function switchUpOn(cfg: HourlyFav, nowMs: number): boolean {
  return !!cfg.switchUp && nowMs < Date.parse(cfg.switchUp.until);
}

/** Past the normal buy window (under cfg.minLeft seconds left), the line-switch may still buy until switchUp.minLeft
 * seconds are left. Dec 15 3:55 PM PT (the owner, after the 3:45 PM skip: "have it stop doing this"): the 44,599.99 NO
 * line ran past 95% within seconds and the next line down only reached 94% at 3:48, two minutes after the window closed;
 * it won. Only a switched pick (first line ran UP past hiCents) buys late; nothing else does. */
export function switchLate(cfg: HourlyFav, left: number, nowMs: number): boolean {
  const ml = cfg.switchUp?.minLeft;
  return ml !== undefined && switchUpOn(cfg, nowMs) && left < cfg.minLeft && left >= ml;
}

/** The strike where the YES mid-price ladder (sorted by strike, mids falling) crosses `lvl` (0-100), interpolated. */
function ladderCross(lad: [number, number][], lvl: number): number | null {
  for (let i = 0; i + 1 < lad.length; i++) {
    const [k1, m1] = lad[i]!, [k2, m2] = lad[i + 1]!;
    if (m1 >= lvl && lvl >= m2 && m1 !== m2) return k1 + ((m1 - lvl) / (m1 - m2)) * (k2 - k1);
  }
  return null;
}

/** How jumpy the market expects the hour to be: the distance between the strikes priced 90% and 10% YES, as a % of the
 * implied Bitcoin level (the 50% strike). Null when the ladder can't tell. Dec 2 replay (599 hours): under 0.55% the
 * 90-95% favourite won 97% (+4c per $1), at 0.55%+ 91% (-2c per $1), in both halves. */
export function ladderWidthPct(ms: RawMarket[]): number | null {
  const lad: [number, number][] = [];
  for (const m of ms) {
    const b = cents(m.yes_bid_dollars), a = cents(m.yes_ask_dollars);
    if (typeof m.floor_strike !== "number" || b === null || a === null) continue;
    lad.push([m.floor_strike, (b + a) / 2]);
  }
  if (lad.length < 5) return null;
  lad.sort((x, y) => x[0] - y[0]);
  const L = ladderCross(lad, 50), k90 = ladderCross(lad, 90), k10 = ladderCross(lad, 10);
  if (L === null || k90 === null || k10 === null || L <= 0) return null;
  return ((k10 - k90) / L) * 100;
}

/** A jumpy-hour 1-cent bet (cfg.calm): kept out of the level and the cap ladder so a 1-cent result doesn't move them. */
export function isCalmTestTrade(cfg: HourlyFav, t: { openedAt: string; costCents?: number }): boolean {
  // A jumpy-hour bet costs at most jumpyMaxCents (+ fees); calm bets start at the cap ladder's $2 step, so cost tells them apart.
  const limit = cfg.calm?.jumpyMaxCents ? Math.max(cfg.calm.jumpyMaxCents, cfg.calm.jumpyBetCents) + 5 : (cfg.calm?.jumpyBetCents ?? 0) * 2 + 1;
  return !!cfg.calm && t.openedAt >= cfg.calm.since && typeof t.costCents === "number" && t.costCents <= limit;
}

/** Jumpy-hour wins in a row (newest first, since calm.jumpySince); a jumpy loss ends the count. */
export function jumpyWinStreak(cfg: HourlyFav, trades: { ticker: string; profitCents: number; openedAt: string; costCents?: number }[]): number {
  const since = cfg.calm?.jumpySince;
  if (!since) return 0;
  const mine = trades.filter((t) => t.ticker.startsWith(`${cfg.series}-`) && t.openedAt >= since && isCalmTestTrade(cfg, t)).sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  let n = 0;
  for (const t of mine) { if (t.profitCents > 0) n++; else break; }
  return n;
}

/** The until-first-loss share (cfg.untilLoss): while no money-maker trade opened since `since` has lost, the bet is this
 * fraction of the balance; null once one has lost (or when not set). */
export function untilLossFraction(cfg: HourlyFav, trades: { ticker: string; profitCents: number; openedAt: string }[]): number | null {
  const u = cfg.untilLoss;
  if (!u) return null;
  if (u.keepAfterLoss) return u.fraction;
  const lost = trades.some((t) => t.ticker.startsWith(`${cfg.series}-`) && t.openedAt >= u.since && t.profitCents <= 0);
  return lost ? null : u.fraction;
}

/** Money-maker wins in a row (this series, any size, newest first); a loss ends the count. */
export function winStreak(cfg: HourlyFav, trades: { ticker: string; profitCents: number; openedAt: string }[]): number {
  const mine = trades.filter((t) => t.ticker.startsWith(`${cfg.series}-`)).sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  let n = 0;
  for (const t of mine) { if (t.profitCents > 0) n++; else break; }
  return n;
}

/** The streak cap on the share (cfg.untilLoss.maxStreak): after that many wins in a row, the small bet in cents; else null. */
export function streakCapCents(cfg: HourlyFav, trades: { ticker: string; profitCents: number; openedAt: string }[]): number | null {
  const u = cfg.untilLoss;
  if (!u?.maxStreak) return null;
  return winStreak(cfg, trades) >= u.maxStreak ? (u.afterStreakCents ?? 1) : null;
}

/** The calendar day in Pacific time (YYYY-MM-DD) of a moment, for the daily win cap. */
const dayPT = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));

/** The daily win cap (cfg.untilLoss.dailyWins, Dec 5 the user: "$50 ... after 10 wins it drops down to $1"): once the
 * money-maker has won that many times today (Pacific day, by when the trade opened), the bet in cents for the rest of the
 * day (afterDailyCents); else null. */
export function dailyCapCents(cfg: HourlyFav, trades: { ticker: string; profitCents: number; openedAt: string }[], nowMs: number): number | null {
  const u = cfg.untilLoss;
  if (!u?.dailyWins) return null;
  const today = dayPT(nowMs);
  const wins = trades.filter((t) => t.ticker.startsWith(`${cfg.series}-`) && t.profitCents > 0 && dayPT(Date.parse(t.openedAt)) === today).length;
  return wins >= u.dailyWins ? (u.afterDailyCents ?? 100) : null;
}

/** The comeback rule (cfg.untilLoss.comeback, Dec 6 2:15 AM PT, the owner): walking the money-maker's trades since
 * comeback.since, oldest first: a loss, or dailyWins wins in a Pacific day while betting full, switches to small bets;
 * after the 10-win switch a loss must come first; in small mode `wins` wins in a row switch back to full. Returns the
 * small bet in cents while in small mode, else null. */
/** Dec 12: the hard cap on a boosted bet ($350), whatever the balance. */
export const BOOST_HARD_CAP_CENTS = 50000; // Dec 16 (the owner: "Yes raise it"): $500, was $350

/** Dec 12: the boosted share (cfg.untilLoss.balanceShare.boost) for this hour, or null: only before `until`, only Sweet spot
 * and Wild hours with a readable width. Wild never while the comeback (small bets after a loss) runs; Sweet spot also during
 * the comeback (Dec 12 ~2:50 PM PT, the owner: "I wanted a larger bet ... $400-$450 balance asap", Sweet spot busiest on weekends). */
export function boostShareOf(cfg: HourlyFav, jumpy: boolean, widthPct: number | null, trades: { ticker: string; profitCents: number; openedAt: string }[], nowMs: number): { share: number; kind: string } | null {
  const bo = cfg.untilLoss?.balanceShare?.boost;
  if (!bo || !(nowMs < Date.parse(bo.until)) || widthPct === null) return null;
  const bs = balanceShareOf(cfg, jumpy, widthPct, trades);
  if (!bs) return null;
  if (bs.kind === "Sweet spot" || bs.kind === "Sweet spot after a loss") return { share: bo.sweetSpot, kind: bs.kind };
  // Dec 14 ~2:20 PM PT (the owner: "we have sweet spot and still be $100 bets for right now because it's taking too long for
  // our account to grow"): Still gets the flat bet too; like Sweet spot it keeps it after a loss (Still never had the $1 pause).
  if (bs.kind === "Still" && bo.still) return { share: bo.still, kind: "Still" };
  if (comebackSmallCents(cfg, trades) !== null) return null;
  if (bs.kind === "Wild") return { share: bo.wild, kind: "Wild" };
  return null;
}

/** Dec 13 (the owner: "set Sweet spot and Wild hours to a flat $100 per bet"): the flat boosted bet (boost.cents, hard cap
 * $350) when the cash covers it, else null: with less cash than that, the boosted hour bets its share instead. */
export function boostFlatCents(cfg: HourlyFav, balanceCents: number): number | null {
  const c = cfg.untilLoss?.balanceShare?.boost?.cents;
  return c !== undefined && balanceCents >= c ? Math.min(c, BOOST_HARD_CAP_CENTS) : null;
}

/** Dec 12: the most a bet may cost as a share of the cash, by hour type (cfg.untilLoss.balanceShare), or null when unset.
 * Sweet spot uses sweetSpotComeback while the comeback runs after a loss. An unreadable width counts as Wild. */
export function balanceShareOf(cfg: HourlyFav, jumpy: boolean, widthPct: number | null, trades: { ticker: string; profitCents: number; openedAt: string }[]): { share: number; kind: string } | null {
  const b = cfg.untilLoss?.balanceShare;
  if (!b) return null;
  const u = cfg.untilLoss!;
  if (!jumpy) {
    if (sweetSpotOf(cfg, jumpy, widthPct)) return comebackSmallCents(cfg, trades) !== null ? { share: b.sweetSpotComeback, kind: "Sweet spot after a loss" } : { share: b.sweetSpot, kind: "Sweet spot" };
    return { share: b.still, kind: "Still" };
  }
  if (widthPct !== null && u.nearCalm && widthPct >= u.nearCalm.minWidthPct && widthPct < u.nearCalm.maxWidthPct) return { share: b.mild, kind: "Mild" };
  if (widthPct !== null && u.jumpyBand && widthPct >= u.jumpyBand.minWidthPct && widthPct < u.jumpyBand.maxWidthPct) return { share: b.choppy, kind: "Choppy" };
  return { share: b.wild, kind: "Wild" };
}

/** Dec 12: the Sweet spot rule (cfg.untilLoss.sweetSpot) when this is a Sweet spot hour (calm, width in the calm-raise
 * band), else null. */
export function sweetSpotOf(cfg: HourlyFav, jumpy: boolean, widthPct: number | null): { cents: number; comebackCents: number } | null {
  const ss = cfg.untilLoss?.sweetSpot, cr = cfg.untilLoss?.calmRaise;
  if (!ss || !cr || jumpy || !cfg.calm || widthPct === null) return null;
  return widthPct >= cr.minWidthPct && widthPct < cr.maxWidthPct ? ss : null;
}

export function comebackSmallCents(cfg: HourlyFav, trades: { ticker: string; profitCents: number; openedAt: string }[]): number | null {
  const u = cfg.untilLoss;
  const c = u?.comeback;
  if (!u || !c) return null;
  const mine = trades.filter((t) => t.ticker.startsWith(`${cfg.series}-`) && t.openedAt >= c.since).sort((a, b) => a.openedAt.localeCompare(b.openedAt));
  let state: "full" | "wait" | "small" = "full";
  let wins = 0, fullWins = 0, day = "";
  for (const t of mine) {
    const won = t.profitCents > 0;
    if (state === "full") {
      const d = dayPT(Date.parse(t.openedAt));
      if (d !== day) { day = d; fullWins = 0; }
      if (!won) { state = "small"; wins = 0; }
      else if (u.dailyWins && ++fullWins >= u.dailyWins) state = "wait";
    } else if (state === "wait") {
      if (!won) { state = "small"; wins = 0; }
    } else if (won) {
      if (++wins >= c.wins) { state = "full"; fullWins = 0; day = dayPT(Date.parse(t.openedAt)); }
    } else wins = 0;
  }
  return state === "full" ? null : c.smallCents;
}

/** The jumpy-hour bet in cents (cfg.untilLoss.jumpyCents). Dec 6 11:50 AM PT (the owner: "bet $10 instead of $1 when it's
 * jumpy to test, a single loss drops it back to $1"): while no money-maker trade opened since jumpyTest.since has lost,
 * jumpyTest.cents; after the first such loss, jumpyCents again. */
export function jumpyCentsNow(cfg: HourlyFav, trades: { ticker: string; profitCents: number; openedAt: string }[], widthPct: number | null = null, widths: Record<string, number> | null = null): number | undefined {
  const u = cfg.untilLoss;
  if (!u) return undefined;
  // Dec 7 4:05 AM PT (the owner: "$5 only in the 0.9-1.2% band, apply it now"): a jumpy hour whose ladder width is in
  // [jumpyBand.minWidthPct, jumpyBand.maxWidthPct) bets jumpyBand.cents instead of jumpyCents. 31-day replay: width
  // 0.9-1.2% lost 5.9% (+0.2c per $1), the only jumpy band near break-even. The comeback and chase caps still apply.
  const b = u.jumpyBand;
  const base = u.jumpyCents;
  const inBand = !!b && widthPct !== null && widthPct >= b.minWidthPct && widthPct < b.maxWidthPct;
  let banded = inBand && b ? b.cents : base;
  // Dec 10 PM PT (the owner: "choppy ... raise that to $50"): live since Dec 7, every Choppy loss was at width 0.7-0.8%
  // (10 bets, 7 won, -61c per $1) while 0.8-1.2% won 24 of 24; band hours under jumpyBand.low.maxWidthPct bet low.cents.
  // Dec 7 9:55 PM PT (the owner: "Let's bet $25 for band ... I just want to test", chose "until the first band loss");
  // Dec 10 1:30 AM PT (the owner: "keep Choppy at $150 only while it keeps winning, and drop it back to $50 after its first
  // loss"): band hours bet jumpyBand.test.cents until the first loss since test.since in a band hour at or above the low
  // sub-band (by the bot's logged widths, keyed by event ticker), then jumpyBand.cents. Without widths (or a loss whose
  // hour has no logged width) any money-maker loss ends it: the safe side.
  if (inBand && b?.test) {
    const since = b.test.since;
    const floor = b.low?.maxWidthPct ?? b.minWidthPct;
    const counts = (ticker: string) => {
      const w = widths?.[ticker.split("-T")[0]!];
      return w === undefined || (w >= floor && w < b.maxWidthPct);
    };
    const lostSince = trades.some((x) => x.ticker.startsWith(`${cfg.series}-`) && x.openedAt >= since && x.profitCents <= 0 && counts(x.ticker));
    // Dec 10 1:45 AM PT (the owner: "a range for choppy $250-$300 depending on how confident you are"): live, Choppy at
    // 0.8-1.0% won 27 of 29 and at 1.0-1.2% 24 of 27 (with the -$49.65 loss), so the wider part bets test.wide.cents.
    if (!lostSince) banded = b.test.wide && widthPct! >= b.test.wide.minWidthPct ? b.test.wide.cents : b.test.cents;
  }
  if (inBand && b?.low && widthPct! < b.low.maxWidthPct) banded = b.low.cents;
  // Dec 12 (the owner, "if it will help"): live Nov 29-Dec 12 by Kalshi's results, Choppy at 1.0-1.2% won 26 of 30 and lost
  // 5c per $1 (0.8-1.0%: 38 of 40, +2.5c), so band hours from jumpyBand.high.minWidthPct bet high.cents, test or not.
  if (inBand && b?.high && widthPct! >= b.high.minWidthPct) banded = b.high.cents;
  // Dec 10 7 AM PT (the owner: "Should I raise Wild to $100? ... if we're not confident it drops"): live, Wild (width
  // 1.2%+) won 74 of 75 at about 92%. A Wild hour with a readable width bets wildTest.cents until the first Wild loss
  // since wildTest.since (by logged widths; a loss with no logged width counts), then jumpyCents. Unreadable hours stay.
  const wt = u.wildTest;
  const wildFrom = b?.maxWidthPct ?? 1.2;
  if (wt && widthPct !== null && widthPct >= wildFrom) {
    const wild = (ticker: string) => {
      const w = widths?.[ticker.split("-T")[0]!];
      return w === undefined || w >= wildFrom;
    };
    const lostWild = trades.some((x) => x.ticker.startsWith(`${cfg.series}-`) && x.openedAt >= wt.since && x.profitCents <= 0 && wild(x.ticker));
    if (!lostWild) banded = wt.cents;
  }
  const t = u.jumpyTest;
  if (!t) return banded;
  // Dec 6 12:30 PM PT (the owner: "Only bet $10 when width is above 0.9%"): narrower (or unreadable) jumpy hours stay at jumpyCents.
  if (t.minWidthPct !== undefined && (widthPct === null || widthPct < t.minWidthPct)) return banded;
  const lost = trades.some((x) => x.ticker.startsWith(`${cfg.series}-`) && x.openedAt >= t.since && x.profitCents <= 0);
  return lost ? banded : t.cents;
}

/** Dec 10 (audit): how many days of trades the until-loss rules need. The bot read only the safety stop's 7 days, so a
 * Choppy, Mild or Wild loss would fall out of view a week later and the big bet would quietly come back. Covers every
 * test's `since` (plus a day), at least `min` days, at most 45. */
export function untilLossLookbackDays(cfg: HourlyFav, nowMs: number, min = 7): number {
  const u = cfg.untilLoss;
  const sinces = [u?.jumpyBand?.test?.since, u?.nearCalm?.test?.since, u?.wildTest?.since, u?.grow?.since].filter((s): s is string => !!s).map(Date.parse).filter(Number.isFinite);
  if (!sinces.length) return min;
  const days = Math.ceil((nowMs - Math.min(...sinces)) / 86_400_000) + 1;
  return Math.max(min, Math.min(45, days));
}

/** Dec 9 PM PT: the most a calm raise may cost, whatever the share (the share and the cash still bind first). */
export const CALM_RAISE_HARD_CAP_CENTS = 100000;

/** Lower bound of a win rate from `wins` of `n` (Wilson score, z standard errors): the rate we can trust, not the best guess. */
export function wilsonLow(wins: number, n: number, z: number): number {
  if (n <= 0) return 0;
  const p = wins / n, z2 = z * z;
  return (p + z2 / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
}

/** Kelly share of the balance for a contract bought at priceCents that pays 100 when it wins with chance q (0 when no edge). */
export function kellyShare(q: number, priceCents: number): number {
  const p = priceCents / 100;
  if (!(p > 0 && p < 1)) return 0;
  return Math.max(0, (q - p) / (1 - p));
}

/** Live money-maker bets since calmRaise.since whose hour (by the bot's logged width, `widths` keyed by event ticker) was in
 * the raise band; one result per hour (an hour's fills summed). */
export function calmRaiseLive(cfg: HourlyFav, trades: { ticker: string; profitCents: number; openedAt: string }[], widths: Record<string, number> | null): { wins: number; bets: number } {
  const cr = cfg.untilLoss?.calmRaise;
  if (!cr || !widths) return { wins: 0, bets: 0 };
  const byEvent = new Map<string, number>();
  for (const t of trades) {
    if (!t.ticker.startsWith(`${cfg.series}-`) || t.openedAt < cr.since) continue;
    const ev = t.ticker.split("-T")[0]!;
    const w = widths[ev];
    if (typeof w !== "number" || w < cr.minWidthPct || w >= cr.maxWidthPct) continue;
    byEvent.set(ev, (byEvent.get(ev) ?? 0) + t.profitCents);
  }
  let wins = 0;
  for (const p of byEvent.values()) if (p > 0) wins++;
  return { wins, bets: byEvent.size };
}

/** The calm-raise share at this price: Kelly on the trusted (lower-bound) win rate of the replay plus live record, capped at
 * maxFraction. More live wins raise the trusted rate and the share; a loss lowers them. */
export function calmRaiseShare(cfg: HourlyFav, priceCents: number, trades: { ticker: string; profitCents: number; openedAt: string }[], widths: Record<string, number> | null): { share: number; wins: number; bets: number; low: number } | null {
  const cr = cfg.untilLoss?.calmRaise;
  if (!cr) return null;
  const live = calmRaiseLive(cfg, trades, widths);
  const wins = cr.priorWins + live.wins, bets = cr.priorBets + live.bets;
  const low = wilsonLow(wins, bets, cr.z);
  return { share: Math.min(kellyShare(low, priceCents), cr.maxFraction, 0.6), wins, bets, low };
}

/** True when the owner tapped Raise in the app for the buy closing at closeSec (any one-tap row for that hour counts). */
export function ownerRaiseTapped(closeSec: number, ov: { closeSec: number; cents: number } | null | undefined): boolean {
  return !!ov && ov.closeSec === closeSec && ov.cents !== LOWER_TAP.marker;
}

/** Dec 16 (the owner: "if it's risky we want to be able to one tap lower a bet"): the app's Lower tap stores cents = marker
 * in monemetrics.bet_override (a Raise tap stores 100). That hour's bet becomes a quarter of what the bot would bet (min $1),
 * applied after every other sizing step, warning signs included. */
export const LOWER_TAP = { marker: 200, share: 0.25 } as const;
export function ownerLowerTapped(closeSec: number, ov: { closeSec: number; cents: number } | null | undefined): boolean {
  return !!ov && ov.closeSec === closeSec && ov.cents === LOWER_TAP.marker;
}
export function loweredCents(betCents: number): number {
  return Math.min(betCents, Math.max(100, Math.floor(betCents * LOWER_TAP.share)));
}

/** Dec 8 8:10 AM PT (the owner: "Make a bigger bet it should be 50% of calm as it's calm"): a jumpy hour whose ladder width
 * is in [nearCalm.minWidthPct, nearCalm.maxWidthPct) (just above the calm cutoff) bets nearCalm.cents (hard cap $100),
 * even above the share. The comeback ($1 after a loss) and the jumpy-chase cap still apply; null when not in that range. */
export function nearCalmCents(cfg: HourlyFav, widthPct: number | null, trades: { ticker: string; profitCents: number; openedAt: string }[] = [], widths: Record<string, number> | null = null): number | null {
  const n = cfg.untilLoss?.nearCalm;
  if (!n || widthPct === null || widthPct < n.minWidthPct || widthPct >= n.maxWidthPct) return null;
  // Dec 10 1:30 AM PT (the owner: "$150 ... drop back after its first loss ... do that for all of them"): near-calm hours
  // bet nearCalm.test.cents until the first loss since test.since in a near-calm hour (by the bot's logged widths; a loss
  // without a logged width counts, the safe side), then nearCalm.cents.
  let cents = n.cents;
  if (n.test) {
    const since = n.test.since;
    const counts = (ticker: string) => {
      const w = widths?.[ticker.split("-T")[0]!];
      return w === undefined || (w >= n.minWidthPct && w < n.maxWidthPct);
    };
    if (!trades.some((x) => x.ticker.startsWith(`${cfg.series}-`) && x.openedAt >= since && x.profitCents <= 0 && counts(x.ticker))) cents = n.test.cents;
  }
  return Math.min(cents, 25000); // hard cap $250 (Dec 11 PM PT, the owner: "raise mild and wild to $250 then as they haven't lost yet"; $200 earlier Dec 11, $150 from Dec 8)
}

/** Dec 11: the hour types whose bet can grow with the balance (cfg.untilLoss.grow), by ladder width. Choppy is the part
 * of the band at or above low.maxWidthPct (the $1 part never grows). */
export type GrowKind = "mild" | "choppy" | "wild";
export function growKind(cfg: HourlyFav, w: number | null | undefined): GrowKind | null {
  const u = cfg.untilLoss;
  if (!u || typeof w !== "number") return null;
  const n = u.nearCalm, b = u.jumpyBand;
  if (n && w >= n.minWidthPct && w < n.maxWidthPct) return "mild";
  if (b && w >= (b.low?.maxWidthPct ?? b.minWidthPct) && w < b.maxWidthPct) return "choppy";
  if (u.wildTest && w >= (b?.maxWidthPct ?? 1.2)) return "wild";
  return null;
}

/** The type's until-loss test amount at this width (what it bets while it keeps winning), or null. */
export function growTestCents(cfg: HourlyFav, kind: GrowKind, w: number): number | null {
  const u = cfg.untilLoss!;
  if (kind === "mild") return u.nearCalm?.test ? Math.min(u.nearCalm.test.cents, 25000) : null;
  if (kind === "wild") return u.wildTest?.cents ?? null;
  const t = u.jumpyBand?.test;
  if (!t) return null;
  if (u.jumpyBand?.high && w >= u.jumpyBand.high.minWidthPct) return null; // Dec 12: wide Choppy stays at $1, never grows
  return t.wide && w >= t.wide.minWidthPct ? t.wide.cents : t.cents;
}

/** Live bets of one type since grow.since (one result per hour, by the bot's logged widths; hours without a width are left out). */
export function growLive(cfg: HourlyFav, kind: GrowKind, trades: { ticker: string; profitCents: number; openedAt: string }[], widths: Record<string, number> | null): { wins: number; bets: number } {
  const g = cfg.untilLoss?.grow;
  if (!g || !widths) return { wins: 0, bets: 0 };
  const byEvent = new Map<string, number>();
  for (const t of trades) {
    if (!t.ticker.startsWith(`${cfg.series}-`) || t.openedAt < g.since) continue;
    const ev = t.ticker.split("-T")[0]!;
    if (growKind(cfg, widths[ev]) !== kind) continue;
    byEvent.set(ev, (byEvent.get(ev) ?? 0) + t.profitCents);
  }
  let wins = 0;
  for (const p of byEvent.values()) if (p > 0) wins++;
  return { wins, bets: byEvent.size };
}

/** The most a grown bet may cost, whatever the share. */
export const GROW_HARD_CAP_CENTS = 100000;

/** Dec 11 (the owner: "Make bets grow with the balance, carefully"): the grown bet for a Mild, Choppy or Wild hour that is
 * betting its until-loss test amount (`betCents` equal to it: no loss, comeback or cap has changed it), or null when it
 * doesn't grow. Below grow.minBets live bets of that type, or when the math share is not above the fixed amount, null. */
export function growCents(cfg: HourlyFav, widthPct: number | null, betCents: number, priceCents: number, balanceCents: number, trades: { ticker: string; profitCents: number; openedAt: string }[], widths: Record<string, number> | null): { cents: number; kind: GrowKind; wins: number; bets: number; low: number; share: number } | { cents: null; kind: GrowKind; wins: number; bets: number; why: string } | null {
  const g = cfg.untilLoss?.grow;
  const kind = growKind(cfg, widthPct);
  if (!g || !kind || widthPct === null) return null;
  const fixed = growTestCents(cfg, kind, widthPct);
  if (fixed === null || betCents !== fixed) return null;
  const { wins, bets } = growLive(cfg, kind, trades, widths);
  if (bets < g.minBets) return { cents: null, kind, wins, bets, why: `${bets} of ${g.minBets} bets needed` };
  const low = wilsonLow(wins, bets, g.z);
  const share = Math.min(kellyShare(low, priceCents) * g.kellyPart, g.maxFraction);
  const grown = Math.min(Math.floor(balanceCents * share), fixed * g.maxMultiple, GROW_HARD_CAP_CENTS, Math.floor(balanceCents));
  if (grown <= fixed) return { cents: null, kind, wins, bets, why: `math share ${Math.round(share * 1000) / 10}% is not above the fixed bet` };
  return { cents: grown, kind, wins, bets, low, share };
}

/** The most one share bet may cost (cfg.untilLoss.maxCents, hard cap $50). Dec 6 12:40 PM PT (the owner: "0.4% to
 * 0.55% ... bets should be $100"): a calm hour whose ladder width is in [calmBand.minWidthPct, calmBand.maxWidthPct) may
 * cost up to calmBand.maxCents (hard cap $100). 31-day replay: width 0.4-0.55% lost 2.0% (+4.6c per $1, both halves). */
export function shareCapCents(cfg: HourlyFav, widthPct: number | null): number {
  const u = cfg.untilLoss;
  const base = Math.min(u?.maxCents ?? 1000, 5000);
  const b = u?.calmBand;
  if (b && widthPct !== null && widthPct >= b.minWidthPct && widthPct < b.maxWidthPct) return Math.min(b.maxCents, 10000);
  return base;
}

/** The one-off fixed bet (cfg.oneBet) when this hour (closing at closeSec) is the one it names, else null. */
export function oneBetCents(cfg: HourlyFav, closeSec: number): number | null {
  return cfg.oneBet && closeSec * 1000 === Date.parse(cfg.oneBet.close) ? cfg.oneBet.cents : null;
}

/** The jumpy-hour bet: enough to win about jumpyWinCents at this price (capped at jumpyMaxCents) until jumpySmallAfterWins
 * jumpy wins in a row, then jumpyBetCents. Without jumpyWinCents, always jumpyBetCents. */
export function jumpyBet(cfg: HourlyFav, priceCents: number, streak: number): number {
  const c = cfg.calm;
  if (!c) return Infinity;
  if (!c.jumpyWinCents || streak >= (c.jumpySmallAfterWins ?? Infinity) || priceCents >= 100) return c.jumpyBetCents;
  return Math.min(c.jumpyMaxCents ?? c.jumpyBetCents, Math.ceil((c.jumpyWinCents * priceCents) / (100 - priceCents)));
}

/** Trades across midnight for the hourly favourite's level and cap ladder (Dec 2 12:45 AM PT: the day ledger restarts at
 * midnight PT, so the ladder fell from $1.00 back to $0.25 after three wins). Recent trades plus today's, one per trade. */
export function mergeTrades<T extends { ticker: string; openedAt: string }>(recent: T[], today: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const t of [...today, ...recent]) { const k = `${t.ticker}|${t.openedAt}`; if (!seen.has(k)) { seen.add(k); out.push(t); } }
  return out;
}

/** The trial's step. Null outside its window (quiet); otherwise what it did or why it didn't buy. */
/** The trial's level: startLevel, plus stepUp for each win in a row since the last loss (its own trades since `since`). */
export function hourlyFavLevel(cfg: HourlyFav, trades: { ticker: string; boughtAtCents: number; profitCents: number; openedAt: string; costCents?: number }[]): number {
  const mine = trades
    .filter((t) => t.ticker.startsWith(`${cfg.series}-`) && t.boughtAtCents >= cfg.loCents - 5 && t.openedAt >= cfg.since && !isCalmTestTrade(cfg, t))
    .sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  let wins = 0;
  for (const t of mine) { if (t.profitCents > 0) wins++; else break; }
  // Dec 2 9:35 AM PT (the user: on a winning streak go back to a higher level): after jumpAfterWins wins in a row, the top level.
  if (cfg.jumpAfterWins && wins >= cfg.jumpAfterWins) return cfg.ladder.length;
  return Math.min(cfg.ladder.length, cfg.startLevel + cfg.stepUp * wins);
}

/** The per-trade cap now: a live trial's cap (at most $1, until its end) replaces maxBetCents; otherwise maxBetCents. */
export function hourlyFavCap(cfg: HourlyFav, nowMs: number, trades: { ticker: string; profitCents: number; openedAt: string; costCents?: number }[] = []): number {
  if (cfg.trial && nowMs < Date.parse(cfg.trial.until)) return cfg.trial.maxBetCents;
  const lad = cfg.capLadder;
  if (lad) {
    // The ladder's own trades (this series, since it started), oldest first.
    const series = trades.filter((t) => t.ticker.startsWith(`${cfg.series}-`) && !isCalmTestTrade(cfg, t)).sort((a, b) => a.openedAt.localeCompare(b.openedAt));
    const mine = series.filter((t) => t.openedAt >= lad.since);
    const recent = series.filter((t) => t.openedAt >= (lad.windowSince ?? lad.since)).slice(-lad.window);
    // Too many losses lately: back to the normal (1 cent) cap until the ladder is restarted.
    if (recent.filter((t) => t.profitCents <= 0).length >= lad.losses) return cfg.maxBetCents ?? Infinity;
    // Loss limit on the ladder since it (re)started: back to the normal cap until the user decides.
    if (lad.stopLossCents && mine.reduce((s, t) => s + t.profitCents, 0) <= -lad.stopLossCents) return cfg.maxBetCents ?? Infinity;
    let i = 0;
    for (const t of mine) i = t.profitCents > 0 ? Math.min(i + 1, lad.steps.length - 1) : Math.max(i - 1, 0);
    return lad.steps[i]!;
  }
  return cfg.maxBetCents ?? Infinity;
}

/**
 * Dec 20, 2026 7:10 AM PT (the owner: "Put it back and yeah with the rule"): the money-maker is back on real money, only at
 * 93-95% (real bets Dec 6-20: 97 of 101 won, +3.7c per $1; 90-92% lost 6.2c per $1), sized like the live 15-minute rules:
 * $5 at the start of each Las Vegas day, $10 after 3 real wins in a row today, $15 after 6, back to $5 after a loss, and no
 * more bets once today is down $20. Each hour counts once (all its money-maker trades, opened at :40 or later).
 */
export const MONEY_MAKER_BAND = { loCents: 93, hiCents: 95 } as const;
export function moneyMakerLadder(trades: { ticker: string; profitCents: number; openedAt: string }[], series: string, nowMs: number): { cents: number; streak: number; dayNetCents: number } {
  const since = pacificMidnightSec(nowMs) * 1000;
  const byHour = new Map<string, { at: number; net: number }>();
  for (const t of trades) {
    const at = Date.parse(t.openedAt);
    if (!t.ticker.startsWith(`${series}-`) || !(at >= since) || new Date(at).getUTCMinutes() < 40) continue;
    const ev = t.ticker.split("-T")[0]!;
    const h = byHour.get(ev) ?? { at, net: 0 };
    h.net += t.profitCents;
    byHour.set(ev, h);
  }
  let streak = 0, dayNetCents = 0;
  for (const h of [...byHour.values()].sort((a, b) => a.at - b.at)) {
    dayNetCents += h.net;
    streak = h.net < 0 ? 0 : streak + 1;
  }
  let cents: number = PROMO_LADDER[0].cents;
  for (const st of PROMO_LADDER) if (streak >= st.wins) cents = st.cents;
  return { cents, streak, dayNetCents };
}

export async function hourlyFavStep(
  creds: KalshiCredentials, nowMs: number, cfg: HourlyFav | null,
  ctx: { balanceCents: number; trades: { ticker: string; boughtAtCents: number; profitCents: number; openedAt: string; costCents?: number }[]; blocked: string | null; held: [string, { side: string; entryCents: number }][]; override?: { closeSec: number; cents: number } | null; widths?: Record<string, number> | null },
): Promise<{ verdict: string; order?: Order; filled?: number } | null> {
  if (!cfg || nowMs >= Date.parse(cfg.until) + 15 * 60_000) return null;
  const closeSec = Math.ceil(nowMs / 3_600_000) * 3600;
  if (closeSec * 1000 > Date.parse(cfg.until) + 60_000) return null; // only markets closing by `until`
  const left = closeSec - nowMs / 1000;
  const late = switchLate(cfg, left, nowMs);
  if ((left < cfg.minLeft && !late) || left > cfg.maxLeft) return null;
  // At most one trade an hour. Kalshi records a NO buy as action "sell" (outcome_side "no"), so the old check on
  // action === "buy" never matched and a second copy bought again in the next 15-second id bucket (Nov 30 6:45 PM:
  // 2.29 + 2.06 contracts). Now: any fill on the series this hour at the favourite's price, whatever its action, or
  // any open position or resting order on the series at that price.
  const fills = await kalshi<{ fills?: { ticker: string; outcome_side?: string; side?: string; yes_price_dollars?: string; no_price_dollars?: string }[] }>(
    creds, "GET", `/portfolio/fills?min_ts=${closeSec - 3600}&limit=200`);
  if ((fills.fills ?? []).some((f) => isHourlyFavFill(cfg, f)))
    return { verdict: "hourly favourite: already bought this hour; holding to the close" };
  // With a 60 s buy window (Nov 30 11:05 AM PT: two 10:45 orders at 95% both went unfilled in the old 20 s), a fill
  // can lag the next try: an executed or resting order this hour counts as bought too.
  const orders = await kalshi<{ orders?: { ticker: string; status?: string; fill_count_fp?: string; outcome_side?: string; side?: string; yes_price_dollars?: string; no_price_dollars?: string; created_time?: string }[] }>(
    creds, "GET", `/portfolio/orders?min_ts=${closeSec - 3600}&limit=200`).catch(() => ({ orders: [] }));
  if ((orders.orders ?? []).some((o) => (o.status === "executed" || o.status === "resting" || Number(o.fill_count_fp ?? 0) > 0) && isHourlyFavFill(cfg, o)))
    return { verdict: "hourly favourite: already bought this hour (order); holding to the close" };
  if (ctx.held.some(([t, p]) => isHourlyFavPosition(cfg, t, p)))
    return { verdict: "hourly favourite: already holding one; holding to the close" };
  if (ctx.blocked) return { verdict: `hourly favourite: no buy (${ctx.blocked})` };
  const spot = await btcSpot();
  if (spot === null) return { verdict: "hourly favourite: no Bitcoin price" };
  const list = await kalshi<{ markets?: RawMarket[] }>(creds, "GET", `/markets?series_ticker=${cfg.series}&status=open&limit=1000`);
  const ms = (list.markets ?? []).filter((m) => Date.parse(m.close_time) / 1000 === closeSec && m.strike_type === "greater");
  // After an unfilled try this hour (the ask moved), pay retryUpCents more on the next one (cfg.retryUpCents).
  const missedOrders = (orders.orders ?? []).filter((o) => isHourlyFavFill(cfg, o) && Number(o.fill_count_fp ?? 0) === 0 && o.status !== "resting");
  const missed = missedOrders.length > 0;
  const sticky = stickyPick(cfg, ms, missedOrders, spot, nowMs);
  // Past the normal window only a switched line buys (switchLate); otherwise stay quiet, the hour's verdict is already logged.
  if (late && !(sticky && sticky.switched)) return null;
  if (sticky === null) return { verdict: `hourly favourite: STICKY: first line moved out of range after an unfilled try; no switch to another line this hour${switchUpOn(cfg, nowMs) ? " (it fell, or no other line at " + cfg.loCents + "-" + cfg.hiCents + "%)" : ""}` };
  let pick = sticky ?? pickFavourite(cfg, ms, spot);
  if (!pick) return { verdict: `hourly favourite: no strike within ${(cfg.strikeBand * 100).toFixed(0)}% with a side at ${cfg.loCents}-${cfg.hiCents}% (${ms.length} strikes)` };
  // Dec 18 (the owner: "Yes"): the roomy-line rule (roomyPick). Never on a sticky/switched line after an unfilled try.
  let roomyNote = "";
  if (!sticky && cfg.calm) {
    const w0 = ladderWidthPct(ms);
    const jumpy0 = !(w0 !== null && w0 < cfg.calm.maxWidthPct);
    const kind0 = balanceShareOf(cfg, jumpy0, w0, ctx.trades)?.kind ?? null;
    const move0 = await btcMove5().catch(() => null);
    const r = roomyPick(cfg, ms, spot, pick, w0, move0, kind0);
    if (r) {
      pick = { m: r.m, side: r.side, priceCents: r.priceCents };
      roomyNote = ` [roomy line: switched from ${r.from} (${r.why.join(", ")})]`;
    }
  }
  // Dec 13 PM PT (the owner, after both of the day's losses were bought at 96c): the retry never pays above hiCents. Over 9
  // days the 96c fills won 8 of 10 (-$44.71) while 94-95c won 48 of 48; an unfilled 95c order is skipped instead.
  const price = sticky?.chased ? Math.min(Math.ceil(pick.priceCents), cfg.switchUp!.chase!.maxCents)
    : Math.min(Math.ceil(pick.priceCents) + (missed && cfg.retryUpCents ? cfg.retryUpCents : 0), cfg.hiCents);
  const level = hourlyFavLevel(cfg, ctx.trades);
  // The user (Nov 30 6:50 PM: "I said bet low"): an optional hard cap per trade on top of the level.
  let betCents = Math.min(Math.floor(ctx.balanceCents * cfg.ladder[level - 1]!), hourlyFavCap(cfg, nowMs, ctx.trades));
  // Calm vs jumpy hour (cfg.calm): a wide ladder (or one that can't be read) bets jumpyBetCents only.
  let mood = "";
  let jumpy = false;
  let widthPct: number | null = null;
  if (cfg.calm) {
    const w = ladderWidthPct(ms);
    widthPct = w;
    const calm = w !== null && w < cfg.calm.maxWidthPct;
    jumpy = !calm;
    const streak = calm ? 0 : jumpyWinStreak(cfg, ctx.trades);
    if (!calm) betCents = Math.min(betCents, jumpyBet(cfg, price, streak));
    mood = `, ${calm ? "calm" : "jumpy"} hour (width ${w === null ? "unknown" : w.toFixed(2) + "%"}${calm || !cfg.calm.jumpyWinCents ? "" : `, ${streak} jumpy wins in a row`})`;
  }
  // One-off fixed bet for a single hour (cfg.oneBet), replacing every sizing rule above for that hour only.
  const share = untilLossFraction(cfg, ctx.trades);
  if (share !== null) {
    betCents = Math.min(Math.floor(ctx.balanceCents * share), shareCapCents(cfg, widthPct));
    mood += `, ${Math.round(share * 100)}% until a loss`;
    // Dec 6 4:05 PM PT (the owner: "If it's a calm hour bet let's make all of those bets $100 ... Only until Monday ... rules
    // still apply if we lose"): a calm hour bets calmFixed.cents (hard cap $350 since Dec 9) until calmFixed.until; since Dec 10
    // the comeback rule below no longer drops it after a loss. The safety stop and floor still apply.
    const cf = cfg.untilLoss!.calmFixed;
    if (cf && !jumpy && cfg.calm && nowMs < Date.parse(cf.until)) {
      betCents = Math.min(cf.cents, 35000, Math.floor(ctx.balanceCents)); // hard cap $350 (Dec 9 3:10 PM PT, owner; was $200)
      mood += `, calm hour: fixed ${Math.round(betCents / 100)} dollar bet`;
    }
    // Dec 12 (the owner, after the 8:45 AM $341 Sweet spot loss): a Sweet spot hour bets sweetSpot.cents, not the calm bet.
    const ss = sweetSpotOf(cfg, jumpy, widthPct);
    if (ss) {
      betCents = Math.min(ss.cents, 35000, Math.floor(ctx.balanceCents));
      mood += `, Sweet spot: fixed ${Math.round(betCents) / 100} dollar bet`;
    }
    const small = streakCapCents(cfg, ctx.trades);
    if (small !== null) {
      betCents = small;
      mood += `, ${cfg.untilLoss!.maxStreak}+ wins in a row: small bet until a loss`;
    }
    const daily = cfg.untilLoss!.comeback ? null : dailyCapCents(cfg, ctx.trades, nowMs);
    if (daily !== null) {
      betCents = Math.min(daily, Math.floor(ctx.balanceCents));
      mood += `, ${cfg.untilLoss!.dailyWins} wins today: small bet until midnight PT`;
    }
    // Dec 10 PM PT (the owner: "let's change this so it doesn't"): the comeback ($1 after a loss) applies to jumpy hours;
    // Still hours keep their calm bet after a loss. Dec 12 (the owner): Sweet spot hours take the comeback again, at
    // sweetSpot.comebackCents ($50) instead of $1. The safety stop and the floor still apply.
    const back = jumpy ? comebackSmallCents(cfg, ctx.trades) : ss && comebackSmallCents(cfg, ctx.trades) !== null ? ss.comebackCents : null;
    if (back !== null) {
      betCents = Math.min(back, Math.floor(ctx.balanceCents));
      mood += `, comeback: small bet until ${cfg.untilLoss!.comeback!.wins} wins in a row after a loss`;
    }
    // Confidence check (Dec 6 5 AM PT, the owner: "knowing when to reduce the bet ... tied to a confidence scoring"): a jumpy
    // hour (ladder width >= calm.maxWidthPct, or unreadable) bets jumpyCents even at full size. 31-day replay: narrow hours
    // 97.3% won (+3.7c per $1), wide 91.3% (-2.8c), both halves; 5 of the 7 live losses (incl. Dec 4 -$7.89, Dec 6 -$14.30) were wide.
    const jc = jumpyCentsNow(cfg, ctx.trades, widthPct, ctx.widths ?? null);
    if (jc !== undefined && jumpy && betCents > jc) {
      betCents = Math.min(jc, Math.floor(ctx.balanceCents));
      mood += ", jumpy hour: low-confidence small bet";
    } else if (jc !== undefined && jumpy && back === null && cfg.untilLoss?.jumpyFixed && betCents < jc) {
      // Dec 8 2:55 PM PT (the owner: "Raise other jumpy to $125"): with jumpyFixed, the jumpy bet is jumpyCents even above
      // the share (hard cap $350 since Dec 11 PM PT, the owner: "Choppy should be raised to $350"; was $300 from Dec 10
      // 1:40 AM PT, the owner: "choppy ... make it $300", until its first loss). Band
      // hours keep jumpyBand.cents, near-calm hours nearCalm.cents (below); the comeback ($1 after a loss) and the jumpy-chase
      // cap still apply.
      betCents = Math.min(jc, 35000, Math.floor(ctx.balanceCents));
      mood += `, jumpy hour: fixed ${Math.round(betCents) / 100} dollar bet`;
    }
    const nc = nearCalmCents(cfg, widthPct, ctx.trades, ctx.widths ?? null);
    if (nc !== null && jumpy && back === null) {
      betCents = Math.min(nc, Math.floor(ctx.balanceCents));
      mood += `, near-calm hour: fixed ${Math.round(betCents) / 100} dollar bet`;
    }
    // Dec 11 (the owner: "Make bets grow with the balance, carefully ... wait until each type has 20-30 bets before
    // raising"): a Mild, Choppy or Wild hour betting its until-loss amount bets a share of the balance from that type's own
    // live record (grow), never below the fixed amount. The jumpy-chase cap below still applies.
    const gr = jumpy && back === null ? growCents(cfg, widthPct, betCents, price, ctx.balanceCents, ctx.trades, ctx.widths ?? null) : null;
    if (gr && gr.cents !== null) {
      betCents = gr.cents;
      mood += `, grows with balance: ${Math.round(betCents) / 100} dollar bet (${Math.round(gr.share * 1000) / 10}% of the balance; ${gr.kind} ${gr.wins} of ${gr.bets} won, trusted ${(gr.low * 100).toFixed(1)}% at ${price}%)`;
    } else if (gr) {
      mood += `, no growth yet (${gr.kind}: ${gr.why})`;
    }
  }
  // Dec 6 5:35 PM PT (the owner: "no more than $10 in a jumpy hour right after Bitcoin jumped 0.5% or more toward our
  // side"): 31-day replay, jumpy hours after a 0.5%+ last-hour move toward the side lost 11.7% (60 bets, -6c per $1, both
  // halves) vs 6.1% against it; the Dec 6 4:45 PM $50 loss came right after a +1.4% hour.
  let chased = false;
  let chaseCapCents: number | null = null;
  let chaseMove: number | null = null;
  if (cfg.untilLoss?.jumpyChase && jumpy) {
    const mv = await btcLastHourMovePct(closeSec);
    const cap = jumpyChaseCap(cfg, jumpy, pick.side, mv);
    if (cap !== null) { chased = true; chaseCapCents = cap; chaseMove = mv; }
    if (cap !== null && betCents > cap) {
      betCents = Math.min(cap, Math.floor(ctx.balanceCents));
      mood += `, jumpy hour after a ${mv === null ? "unknown" : mv.toFixed(2) + "%"} last-hour move: capped`;
    }
  }
  // Dec 9 PM PT (the owner: "raise only when the math supports it ... automatically raise the bet too ... the rest don't
  // raise"): calm hours in the raise band bet the Kelly share on the trusted win rate (replay + live), never below the normal
  // calm bet; a calm hour under the band is raised the same way only when the owner tapped Raise. Near-calm, band and other
  // jumpy hours ignore the tap. The comeback ($1 after a loss), the safety stop and the floor still win.
  const cr = cfg.untilLoss?.calmRaise;
  const tapped = ownerRaiseTapped(closeSec, ctx.override);
  if (cr && cfg.calm && !jumpy && widthPct !== null && comebackSmallCents(cfg, ctx.trades) === null) {
    const inBand = widthPct >= cr.minWidthPct && widthPct < cr.maxWidthPct;
    if (inBand && cfg.untilLoss?.sweetSpot) {
      mood += ", Sweet spot: fixed bet, no calm raise";
    } else if (inBand || (tapped && widthPct < cr.minWidthPct)) {
      const r = calmRaiseShare(cfg, price, ctx.trades, ctx.widths ?? null)!;
      const raised = Math.min(Math.floor(ctx.balanceCents * r.share), CALM_RAISE_HARD_CAP_CENTS, Math.floor(ctx.balanceCents));
      const how = inBand ? "calm raise" : "calm raise (owner tap)";
      if (raised > betCents) {
        betCents = raised;
        mood += `, ${how}: ${Math.round(betCents) / 100} dollar bet (${Math.round(r.share * 100)}% of the balance; ${r.wins} of ${r.bets} won, trusted ${(r.low * 100).toFixed(1)}% at ${price}%)`;
      } else {
        mood += `, ${how}: the math share (${Math.round(r.share * 100)}% at ${price}%) is not above the normal bet`;
      }
    } else if (tapped) {
      mood += ", owner raise tap ignored (only calm hours can be raised)";
    }
  } else if (tapped) {
    mood += `, owner raise tap ignored (${comebackSmallCents(cfg, ctx.trades) !== null ? "comeback after a loss" : "only calm hours can be raised"})`;
  }
  // Dec 12 (the owner: "Restart it with bets as a share of the balance"): the last word on size, after every rule above.
  const bs = balanceShareOf(cfg, jumpy, widthPct, ctx.trades);
  // Dec 12 (the owner: "for the next two days risk 50% of the balance", Sweet spot + Wild, after-a-loss pause kept).
  // Dec 13 (the owner: "Remove that deadline ... it should always be that rule"): boost.until is 2099, so it no longer ends.
  const boost = boostShareOf(cfg, jumpy, widthPct, ctx.trades, nowMs);
  if (boost !== null && !chased) {
    const flat = boostFlatCents(cfg, ctx.balanceCents);
    betCents = flat ?? Math.min(Math.floor(ctx.balanceCents * boost.share), BOOST_HARD_CAP_CENTS);
    mood += flat !== null ? `, boost: flat bet (${boost.kind}): ${Math.round(betCents) / 100} dollar bet`
      : `, boost: ${Math.round(boost.share * 100)}% of the balance (${boost.kind}): ${Math.round(betCents) / 100} dollar bet`;
  } else if (bs) {
    const cap = Math.floor(ctx.balanceCents * bs.share);
    if (betCents > cap) {
      betCents = cap;
      mood += `, ${Math.round(bs.share * 100)}% of the balance (${bs.kind}): ${Math.round(betCents) / 100} dollar bet`;
    }
  }
  // Dec 14 (the owner): this week's live test of the Dec 11 sizes, the last word on size once the cash is $400+.
  // Dec 16 (the owner: "yes", to "fix the bot so these hours bet $10"): a chased hour used to skip the live test and fall
  // back to the old $1 comeback (Dec 15 11:45 PM: $0.99 on a strong Choppy hour). It now takes the live-test size, capped at
  // the chase cap ($10).
  const ltRaw = liveTestCents(bs?.kind ?? null, widthPct, comebackSmallCents(cfg, ctx.trades) !== null, ctx.balanceCents, nowMs, price);
  const lt = ltRaw !== null && chaseCapCents !== null ? Math.min(ltRaw, chaseCapCents, Math.floor(ctx.balanceCents)) : ltRaw;
  if (lt !== null) {
    betCents = lt;
    mood += chaseCapCents !== null
      ? `, live test (${bs!.kind}) capped after a ${chaseMove === null ? "unknown" : chaseMove.toFixed(2) + "%"} last-hour move: ${Math.round(betCents) / 100} dollar bet`
      : `, live test: ${Math.round(betCents) / 100} dollar bet (${bs!.kind})`;
  }
  // One-off fixed bet for a single hour (cfg.oneBet), replacing every sizing rule above for that hour only. Dec 15 1:55 PM PT
  // (the owner: "Can we raise this to $100", a Wild hour at $50): moved after the balance share and the live test, which
  // used to overwrite it. The price checks below still apply.
  const one = oneBetCents(cfg, closeSec);
  if (one !== null) {
    betCents = Math.min(one, Math.floor(ctx.balanceCents));
    mood += ", one-off bet";
  }
  // A chased line (priced above hiCents after the first try missed) bets the smaller switchUp.chase.cents, never more.
  if (sticky?.chased) {
    betCents = Math.min(betCents, cfg.switchUp!.chase!.cents, Math.floor(ctx.balanceCents));
    mood += `, ran-up line: smaller ${Math.round(betCents) / 100} dollar bet instead of skipping`;
  }
  // Dec 11 (the owner: "Yes"): fair value and the live price right before the buy (cfg.preBuy; watch mode only logs them).
  let small = false;
  if (cfg.preBuy) {
    const [live, fair] = await Promise.all([
      kalshi<{ market?: RawMarket }>(creds, "GET", `/markets/${encodeURIComponent(pick.m.ticker)}`).then((r) => sidePriceCents(r.market, pick.side)).catch(() => null),
      fairSideChance(pick.m.floor_strike, pick.side, closeSec, nowMs),
    ]);
    const chk = preBuyCheck(cfg.preBuy, Math.ceil(pick.priceCents), live, fair);
    mood += chk.note;
    if (chk.skip) return { verdict: `hourly favourite: no buy this try (${pick.side.toUpperCase()} ${pick.m.ticker}${mood})` };
    small = chk.small;
    if (chk.small && betCents > cfg.preBuy.smallCents) betCents = Math.min(cfg.preBuy.smallCents, Math.floor(ctx.balanceCents));
  }
  const move5 = await btcMove5().catch(() => null);
  const mt = momentumBetCents(pick.side, move5, ctx.balanceCents, betCents, chased, small, nowMs);
  // Written right after the contract count, not at the end: the hour log keeps only the first 300 characters of a verdict.
  let momentum = "";
  if (mt.test) {
    const big = nowMs < Date.parse(MOMENTUM_TEST.bigUntil);
    const extra = mt.betCents - betCents;
    betCents = mt.betCents;
    // This week the logged amount is the whole bet (the whole bet is the test), in the "+N dollar" form the app feed
    // already reads as the test's money (ios/server/monemetrics-app momentumOf).
    momentum = big ? ` [momentum test: +${Math.round(betCents) / 100} dollar (Bitcoin ${(((pick.side === "yes" ? 1 : -1) * move5!) * 100).toFixed(2)}% toward the side in 5 min)]`
      : ` [momentum test: +${extra / 100} dollar (Bitcoin ${(((pick.side === "yes" ? 1 : -1) * move5!) * 100).toFixed(2)}% toward the side in 5 min)]`;
  } else if (move5 !== null) {
    momentum = ` [momentum ${(((pick.side === "yes" ? 1 : -1) * move5) * 100).toFixed(2)}% in 5 min]`;
  }
  // Dec 15 (the owner: "Keeping losses small is key"): under $400 the live test's $25 and $1 sizes are a cap the momentum
  // test cannot lift back to $100 (a one-off bet still can).
  const ltCap = lt !== null && one === null && !liveTestStrong(bs!.kind, widthPct, price) ? lt : null;
  if (ltCap !== null && betCents > ltCap) {
    betCents = ltCap;
    // Not a test bet any more: logged as a plain momentum reading, so the app shows no "$100 TEST" tag on a $25 bet.
    if (mt.test && move5 !== null) momentum = ` [momentum ${(((pick.side === "yes" ? 1 : -1) * move5) * 100).toFixed(2)}% in 5 min]`;
    momentum += ` (capped at ${Math.round(ltCap) / 100} dollar: ${bs!.kind})`;
  }
  // Dec 16 (the owner: "Bet $25 instead"): a jump toward the line in the last 5 minutes caps the bet, after every raise.
  const jump = jumpAgainstCapCents(pick.side, move5, betCents, ctx.balanceCents);
  if (jump !== null) {
    betCents = jump;
    if (mt.test && move5 !== null) momentum = ` [momentum ${(((pick.side === "yes" ? 1 : -1) * move5) * 100).toFixed(2)}% in 5 min]`;
    momentum += ` (cut to ${Math.round(jump) / 100} dollar: Bitcoin jumped toward the line)`;
  }
  // Dec 16 (the owner): warning signs size the bet last: 2+ skip the hour, 1 caps it at 25% of the cash.
  const spotNow = await btcSpot().catch(() => null);
  const signs = warningSigns({ weak: bs?.kind ? !liveTestStrong(bs.kind, widthPct, price) : false, side: pick.side, move5, spot: spotNow, strike: pick.m.floor_strike, widthPct });
  // Dec 16 (the owner: "the bets we skip let's paper trade instead so we can assess if we should have skipped"): the skip
  // logs the bet it would have made; the app's feed settles it on paper from Kalshi's result.
  const wins = winStreak(cfg, ctx.trades);
  const allIn = allInCents(ctx.balanceCents, one !== null);
  if (allIn !== null) {
    betCents = allIn;
    momentum += " (under $25: whole balance)";
  }
  // Dec 18 1:40 AM PT (the owner: "it doesn't matter the balance anymore it always never ignores the warning signs"): the
  // signs size the bet at every balance, the all-in included (signSizedCents).
  const sized = signSizedCents(betCents, ctx.balanceCents, signs);
  if (sized === null) return { verdict: `hourly favourite: no buy (${signs.length} warning signs: ${signs.join(", ")}) ${pick.side.toUpperCase()} ${pick.m.ticker} at ${price}%, paper ${Math.round(betCents) / 100} dollar` };
  // Dec 16: logged either way, so the app can count bets by sign count (its "bets since the last loss" bars).
  betCents = sized.cents;
  momentum += sized.note;
  momentum += roomyNote; // after the sign note: the hour log keeps the first 300 characters
  const acct = one === null && allIn === null ? smallAccountCapCents(betCents, ctx.balanceCents, widthPct) : null;
  if (acct) {
    betCents = acct.cents;
    momentum += ` (${acct.why})`;
  }
  const cut = one === null ? streakCutCents(betCents, ctx.balanceCents, wins) : null;
  if (cut) {
    betCents = cut.cents;
    momentum += ` (${cut.why})`;
  }
  const half = halfCashCapCents(betCents, ctx.balanceCents);
  if (half !== null) {
    betCents = half;
    momentum += ` (at most ${Math.round(HALF_CASH_CAP.share * 100)}% of the cash: ${Math.round(half) / 100} dollar)`;
  }
  // Dec 18 (the owner): the day brake, half size the day after the money-maker lost money (src/lib/daybrake.ts). Its own
  // bets only: KXBTCD trades opened at :40 or later (Hourly70 buys at :30).
  if (one === null) {
    const brake = dayBraked(betCents, yesterdayNetCents(ctx.trades.filter((t) => t.ticker.startsWith(`${cfg.series}-`) && new Date(t.openedAt).getUTCMinutes() >= 40), nowMs));
    if (brake.note) { betCents = brake.cents; momentum += brake.note; }
  }
  if (ownerLowerTapped(closeSec, ctx.override)) {
    const was = betCents;
    betCents = loweredCents(betCents);
    momentum += ` (owner lower tap: ${Math.round(was) / 100} -> ${Math.round(betCents) / 100} dollar bet)`;
  }
  // Dec 20, 2026 7:10 AM PT: the $5 step-up ladder and the 93-95% band decide the bet (see moneyMakerLadder).
  if (price < MONEY_MAKER_BAND.loCents || price > MONEY_MAKER_BAND.hiCents) return { verdict: `hourly favourite: no buy (${price}% is outside 93-95%)` };
  const mm = moneyMakerLadder(ctx.trades, cfg.series, nowMs);
  if (mm.dayNetCents <= -PROMO_DAY_STOP_CENTS) return { verdict: `hourly favourite: no buy (today is down ${(-mm.dayNetCents / 100).toFixed(2)}; day stop)` };
  betCents = Math.min(mm.cents, Math.floor(ctx.balanceCents));
  momentum += ` (step-up: ${Math.round(betCents) / 100} dollar bet, ${mm.streak} wins in a row today)`;
  const room = cashRoomCents(ctx.balanceCents, price);
  if (betCents > room) { betCents = room; momentum += ` (fee room: ${Math.round(room) / 100} dollar)`; }
  const count = Math.floor((betCents / price) * 100) / 100;
  if (count < 0.01) return { verdict: "hourly favourite: bet too small" };
  const order: Order = { ticker: pick.m.ticker, outcome: pick.side, action: "buy", count, priceCents: price };
  // Each unfilled try on this line moves the next one to a fresh order id (see buyOrderId), so a retry in the same 15 seconds goes out.
  const attempt = missedOrders.filter((o) => o.ticker === pick.m.ticker).length;
  const placed = await place(creds, order, "hfav", attempt);
  return { verdict: `hourly favourite: BUY ${pick.side.toUpperCase()} (${pick.side === "yes" ? "above" : "below"} ${pick.m.floor_strike}) ${pick.m.ticker} at ${price}%${missed && cfg.retryUpCents ? ` (retry +${cfg.retryUpCents})` : ""}${sticky?.switched ? " (line-switch test: first line ran up, switched)" : sticky?.chased ? " (ran up past " + cfg.hiCents + "%: smaller bet instead of skipping)" : sticky ? " (sticky: same line)" : ""}, ${count} contracts${momentum} (Level ${level}${mood}), holding to the close`, order, filled: placed.filled };
}

/** The timings the near-close favourite buys at: cfg.windows when set, else its single minLeft-maxLeft window. */
export function closeFavWindows(cfg: CloseFav): { minLeft: number; maxLeft: number }[] {
  return cfg.windows && cfg.windows.length ? cfg.windows : [{ minLeft: cfg.minLeft, maxLeft: cfg.maxLeft }];
}

/**
 * The underlying a near-close series bets on, so one move counts as one bet (Nov 30 11:00 AM PT: oil 15-minute, Brent
 * and oil hourly were all bought on the same oil move and lost together). Every Treasury yield is one group; WTI and
 * Brent are oil; the S&P, Nasdaq and Dow each one; an FX pair or metal is its own.
 */
export function underlyingOf(series: string): string {
  const k0 = series.replace(/^KX/, "");
  if (/YRRATE/.test(k0)) return "RATES";
  if (/^(WTI|BRENT)/.test(k0)) return "OIL";
  if (/^(INX|SPX)/.test(k0)) return "SPX";
  if (/^(NDQ|NASDAQ100)/.test(k0)) return "NDX";
  if (/^(DJIA|DJI)/.test(k0)) return "DOW";
  // Currency pairs: the first six letters are the pair (USDCADAD, EURUSDHA, USDJPY15M -> one group each).
  const fx = /^(USD|EUR|GBP|AUD|NZD)[A-Z]{3}/.exec(k0);
  if (fx) return fx[0];
  // Daily / hourly / 15-minute versions of one thing: GOLDD, GOLDH, GOLD15M -> GOLD; ETHD -> ETH.
  const k = k0.replace(/(15M|AH|HA|H)$/, "").replace(/(DUD|UD|AD|Z|AB)$/, "");
  const daily = /^(BTC|ETH|SOL|XRP|DOGE|BNB|HYPE|ZEC|NEAR|GOLD|SILVER)D$/.exec(k);
  return daily ? daily[1]! : k;
}

/** The price-trend variant: a favourite that slipped in the last minute is skipped. Since Nov 30 2:30 PM PT (the user
 * approved) the coin-flip is per market AND close time, so every market alternates between the check and plain buying
 * and the two halves compare like with like (before, half the markets had the check for good, so a bad market such as
 * copper skewed the comparison). scripts/monitor/micro_tally.py recomputes the same flip from the ticker. */
export function trendVariant(group: string, closeSec: number): boolean {
  const key = group + ":" + closeSec;
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return h % 2 === 0;
}

/** The price of `side` about a minute ago from 1-minute candles (the last candle that ended 55+ s before now): YES at the
 * ask, NO at 100 - YES bid. Null when there's no such candle. */
export function priceMinuteAgo(cs: Candle[], side: "yes" | "no", nowMs: number): number | null {
  const ago = cs.filter((b) => b.end_period_ts * 1000 <= nowMs - 55_000).pop();
  const yb = ago ? cents(ago.yes_bid?.close_dollars) : null, ya = ago ? cents(ago.yes_ask?.close_dollars) : null;
  return side === "yes" ? ya : yb === null ? null : Math.round((100 - yb) * 10) / 10;
}

/** How many time slots the near-close favourite spreads its series over (about 6 market reads per tick). */
export function closeFavSlots(n: number): number {
  return Math.max(1, Math.ceil(n / 6));
}

/** Whether a position belongs to the near-close favourite trial (its series, bought at its price band or better). */
export function isCloseFavPosition(cfg: CloseFav | null | undefined, ticker: string, p: { entryCents: number }): boolean {
  return !!cfg && cfg.series.some((s) => ticker.startsWith(s + "-")) && p.entryCents >= cfg.loCents - 5;
}

/** The near-close favourite trial's step: with minLeft-maxLeft seconds left in a 15-minute market of one of its series,
 * buy the side priced loCents-hiCents (YES at the ask, NO at 100 - YES bid), a flat betCents, once per market, held to
 * the close. Null when there's nothing to do (quiet). */
/** The research bet now: a live trial's size until its end, else betCents. */
export function closeFavBet(cfg: CloseFav, nowMs: number, trades: { ticker: string; boughtAtCents: number; profitCents: number; openedAt: string }[] = [], key = 0): number {
  // sizeLadder (Dec 3 12:05 PM PT, the user: "test up to $1 all denominations so we measure what was filled"): each
  // attempt takes the next size in turn (key = the close's 15-minute index + the series' place), so every size gets tried.
  const ladder = cfg.sizeLadder && cfg.sizeLadder.length ? cfg.sizeLadder[((key % cfg.sizeLadder.length) + cfg.sizeLadder.length) % cfg.sizeLadder.length]! : null;
  const base = cfg.trial && nowMs < Date.parse(cfg.trial.until) ? cfg.trial.betCents : ladder ?? cfg.betCents;
  const d = cfg.lossDrop;
  if (!d) return base;
  // This entry's own trades (its series, bought in its band), newest first: losses in a row since lossDrop.since.
  const mine = trades.filter((t) => t.openedAt >= d.since && t.boughtAtCents >= cfg.loCents - 1 && cfg.series.some((x) => t.ticker.startsWith(x + "-"))).sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  let lost = 0;
  for (const t of mine) { if (t.profitCents < 0) lost++; else break; }
  return lost >= d.losses ? d.betCents : base;
}

export async function closeFavStep(
  creds: KalshiCredentials, nowMs: number, cfg: CloseFav | null | undefined,
  ctx: { blocked: string | null; held: [string, { side: string; entryCents: number }][]; trades?: { ticker: string; boughtAtCents: number; profitCents: number; openedAt: string }[] },
): Promise<string[] | null> {
  if (!cfg || nowMs >= Date.parse(cfg.until)) return null;
  const closeSec = Math.ceil(nowMs / 900_000) * 900;
  const left = closeSec - nowMs / 1000;
  // Several timings side by side (Nov 30: 3, 5 and 10 minutes before the close), each its own 1-cent trade per market.
  const win = closeFavWindows(cfg).find((w) => left >= w.minLeft && left <= w.maxLeft);
  if (!win) return null;
  const out: string[] = [];
  // "Already bought" counts only this timing's buys (fills since this window opened), so each timing gets its trade.
  // Orders show up at once, fills can lag a tick: count both (executed or resting orders), so two ticks in the same slot
  // can't each buy the market (Nov 30 10:10 AM PT: palladium was bought twice in one timing).
  const winStart = Math.floor(closeSec - win.maxLeft - 5);
  const [fillsRaw, ordersRaw] = await Promise.all([
    kalshi<{ fills?: { ticker: string }[] }>(creds, "GET", "/portfolio/fills?min_ts=" + winStart + "&limit=200"),
    kalshi<{ orders?: { ticker: string; status?: string; fill_count_fp?: string }[] }>(creds, "GET", "/portfolio/orders?min_ts=" + winStart + "&limit=200").catch(() => ({ orders: [] })),
  ]);
  const fills = { fills: [...(fillsRaw.fills ?? []), ...(ordersRaw.orders ?? []).filter((o) => o.status === "executed" || o.status === "resting" || Number(o.fill_count_fp ?? 0) > 0)] };
  // Many series (Nov 30: every 15-minute market the main bot doesn't trade): spread them over the window, about 6 per
  // slot, so each tick makes only a few market reads (Kalshi's rate limit) and every series is still checked.
  // Hourly series (Nov 30: gold/oil/FX/index ladders) close on the hour: read them only in the windows before :00.
  const active = cfg.series.filter((x) => /15M$/.test(x) || closeSec % 3600 === 0);
  const slots = closeFavSlots(active.length);
  const slotLen = (win.maxLeft - win.minLeft) / slots;
  const slot = Math.min(slots - 1, Math.max(0, Math.floor((win.maxLeft - left) / slotLen)));
  const mine = active.filter((_, i) => i % slots === slot);
  const lists = await Promise.all(mine.map((series) =>
    kalshi<{ markets?: RawMarket[] }>(creds, "GET", "/markets?series_ticker=" + series + "&status=open&min_close_ts=" + closeSec + "&max_close_ts=" + closeSec + "&limit=1000").then((l) => ({ series, list: l }), () => ({ series, list: { markets: [] as RawMarket[] } }))));
  const boughtGroups = new Set<string>();
  for (const { series, list } of lists) {
    const ms = (list.markets ?? []).filter((x) => Date.parse(x.close_time) / 1000 === closeSec);
    if (!ms.length) continue;
    // One trade per underlying per timing: a ladder counts as one market, and oil/Brent, every yield, the 15-minute and
    // hourly versions of one thing count as one bet.
    const group = underlyingOf(series);
    const sameGroup = (t: string) => underlyingOf(t.split("-")[0]!) === group;
    if (boughtGroups.has(group) || (fills.fills ?? []).some((f) => sameGroup(f.ticker)) || ctx.held.some(([t, p]) => ms.some((m) => m.ticker === t) && !isCloseFavPosition(cfg, t, p))) { out.push("close favourite " + series + ": already bought " + group + " this timing; holding to the close"); continue; }
    if (ctx.blocked) { out.push("close favourite " + series + ": no buy (" + ctx.blocked + ")"); continue; }
    const pickOf = (m: RawMarket) => {
      const yb = cents(m.yes_bid_dollars), ya = cents(m.yes_ask_dollars);
      const c: { side: "yes" | "no"; price: number }[] = [];
      if (ya !== null && ya < 100) c.push({ side: "yes", price: ya });
      if (yb !== null && yb > 0) c.push({ side: "no", price: Math.round((100 - yb) * 10) / 10 });
      // skip: a sub-range not to buy (Dec 1 12:35 AM PT, the user: "stop buying in the 5-10% range and keep only 3-5% and 10-15%").
      const skipped = (p: number) => !!cfg.skip && p >= cfg.skip.loCents && p <= cfg.skip.hiCents;
      return c.find((x) => x.price >= cfg.loCents && x.price <= cfg.hiCents && !skipped(x.price)) ?? null;
    };
    // On a ladder, the strike whose favourite is nearest the middle of the band.
    const mid = (cfg.loCents + cfg.hiCents) / 2;
    // Never a market we already hold (Nov 30 7:50 PM PT: the underdog test bought gold YES 8% on the strike the favourite
    // test held NO 95%; Kalshi nets opposite sides, so the favourite trade read as sold early and both records blurred).
    const best = ms.filter((m) => !ctx.held.some(([t]) => t === m.ticker)).map((m) => ({ m, pick: pickOf(m) })).filter((x) => x.pick).sort((a, b) => Math.abs(a.pick!.price - mid) - Math.abs(b.pick!.price - mid))[0];
    if (!best) { out.push("close favourite " + series + ": no side at " + cfg.loCents + "-" + cfg.hiCents + "%"); continue; }
    const m = best.m, pick = best.pick!;
    // Price-trend variant: skip a favourite whose price dropped over the last minute (1-minute candles; one extra read,
    // only when there's something to buy). The other half (by market and close time) buys regardless, to compare.
    const useTrend = cfg.trend !== false && trendVariant(group, closeSec);
    if (useTrend || cfg.stableMinCents !== undefined) {
      const cs = await kalshi<{ candlesticks?: Candle[] }>(creds, "GET", `/series/${series}/markets/${encodeURIComponent(m.ticker)}/candlesticks?start_ts=${Math.floor(nowMs / 1000) - 180}&end_ts=${Math.ceil(nowMs / 1000)}&period_interval=1`).catch(() => ({ candlesticks: [] as Candle[] }));
      const before = priceMinuteAgo(cs.candlesticks ?? [], pick.side, nowMs);
      if (useTrend && before !== null && pick.price < before - 0.5) { out.push("close favourite " + series + ": trend variant skip, " + pick.side.toUpperCase() + " slipped " + before + "% -> " + pick.price + "% in the last minute"); continue; }
      // Steady-favourite filter (Dec 3): skip a favourite that wasn't already stableMinCents+ a minute ago (it just jumped).
      if (cfg.stableMinCents !== undefined && (before === null || before < cfg.stableMinCents)) { out.push("close favourite " + series + ": not steady, " + pick.side.toUpperCase() + " " + (before === null ? "unknown" : before + "%") + " a minute ago -> " + pick.price + "% now"); continue; }
    }
    // Under 1%, the exact 0.1c-step price (Dec 2 2:20 PM PT): rounding 0.3% up to 1% would buy a third of the contracts.
    // Over 99% too (Dec 3, the steady-favourite test): rounding 99.4% up would ask for 100c, which can never pay.
    const price = pick.price < 1 || pick.price > 99 ? Math.min(99.9, Math.max(0.1, Math.round(pick.price * 10) / 10)) : Math.ceil(pick.price);
    const bet = closeFavBet(cfg, nowMs, ctx.trades, Math.floor(closeSec / 900) + cfg.series.indexOf(series));
    // lossDrop.betCents 0 (Dec 3 12:55 PM PT, the user: "bet $2 ... the moment it loses, first loss, turn it off"): stopped.
    if (bet <= 0) { out.push("close favourite " + series + ": stopped after a loss (lossDrop), no more real bets"); continue; }
    const count = Math.floor((bet / price) * 100) / 100;
    if (count < 0.01) continue;
    const order: Order = { ticker: m.ticker, outcome: pick.side, action: "buy", count, priceCents: price };
    const placed = await place(creds, order, "cfav");
    boughtGroups.add(group);
    out.push("close favourite " + Math.round(win.minLeft / 60) + "-min " + series + ": BUY " + pick.side.toUpperCase() + " " + m.ticker + " at " + price + "%, " + count + " contracts, holding to the close" + (placed.filled ? "" : " (not filled yet)"));
  }
  return out.length ? out : null;
}

/** Standard normal CDF (Abramowitz-Stegun 7.1.26, |error| < 1.5e-7). */
export function normCdf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Kalshi's price (cents) to buy `side` on one market: YES at the ask, NO at 100 - the YES bid. */
export function sidePriceCents(m: RawMarket | undefined, side: "yes" | "no"): number | null {
  if (!m) return null;
  if (side === "yes") { const a = cents(m.yes_ask_dollars); return a !== null && a > 0 && a < 100 ? a : null; }
  const b = cents(m.yes_bid_dollars);
  return b !== null && b > 0 && b < 100 ? Math.round((100 - b) * 10) / 10 : null;
}

/** Dec 11 (the owner: "Yes", to a fair-value check and a fill check before each buy; see HourlyFav.preBuy). `planned` is the
 * price the bot chose from the market list, `live` Kalshi's price for the line just before buying, `fair` the model's chance
 * (0-100) that our side wins. Watch mode only describes; act mode skips a bet whose price fell maxDropCents or more, and
 * makes it small when fair value is minEdgeCents or more below the price. A reading that failed (null) never blocks a bet. */
export function preBuyCheck(cfg: PreBuy, planned: number, live: number | null, fair: number | null): { skip: boolean; small: boolean; note: string } {
  const drop = live === null ? null : Math.round((planned - live) * 10) / 10;
  const short = fair === null ? null : Math.round((planned - fair) * 10) / 10;
  const fell = drop !== null && drop >= cfg.maxDropCents;
  const weak = short !== null && short >= cfg.minEdgeCents;
  const act = cfg.mode === "act";
  let note = `, fair value ${fair === null ? "unknown" : fair.toFixed(1) + "%"} vs price ${planned}%`;
  note += live === null ? ", live price unknown" : drop !== null && drop > 0 ? `, live price ${live}% (fell ${drop}c)` : `, live price ${live}%`;
  if (fell || weak) note += ` (${act ? "" : "watch only: would "}${fell ? "skip: price fell just before buying" : `bet small: fair value ${short} points under the price`})`;
  return { skip: act && fell, small: act && !fell && weak, note };
}

/** The model's chance (0-100) that `side` of `strike` wins at closeSec: Coinbase spot and the last hour's 1-minute volatility. */
async function fairSideChance(strike: number | undefined, side: "yes" | "no", closeSec: number, nowMs: number): Promise<number | null> {
  try {
    if (typeof strike !== "number") return null;
    const r = await fetch("https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60", { headers: { "User-Agent": "edart-api" }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const rows = ((await r.json()) as number[][]).filter((x) => Array.isArray(x) && x[0]! * 1000 <= nowMs - 30_000).slice(0, 61);
    const closes = rows.map((x) => x[4]!).reverse();
    // Dec 18: the newest candle runs 2-3 minutes behind, so "now" is the live ticker (btcprice.ts).
    const vol = minuteVol(closes), spot = (await btcTicker()) ?? closes[closes.length - 1];
    if (!vol || !spot) return null;
    const up = modelChanceAbove(spot, strike, vol, (closeSec - nowMs / 1000) / 60);
    return Math.round((side === "yes" ? up : 100 - up) * 10) / 10;
  } catch { return null; }
}

/** Per-minute volatility (root mean square of 1-minute log returns) from closes, oldest first. */
export function minuteVol(closes: number[]): number | null {
  const r: number[] = [];
  for (let i = 1; i < closes.length; i++) if (closes[i]! > 0 && closes[i - 1]! > 0) r.push(Math.log(closes[i]! / closes[i - 1]!));
  if (r.length < 20) return null;
  return Math.sqrt(r.reduce((s, x) => s + x * x, 0) / r.length);
}

/** The confidence model's chance (0-100) that the price ends ABOVE the strike: spot vs strike in units of the last hour's
 * volatility over the minutes left (Dec 2 9:50 AM PT, the user: "apply a new confidence algorithm ... bet low $0.01"). */
export function modelChanceAbove(spot: number, strike: number, volPerMin: number, minutesLeft: number): number {
  return 100 * normCdf(Math.log(spot / strike) / (volPerMin * Math.sqrt(Math.max(minutesLeft, 0.5))));
}

/** Among a ladder's strikes, the side whose model chance beats its price by the most (at least minEdge points), priced
 * loCents-hiCents. YES at the ask, NO at 100 - YES bid. */
export function pickModelEdge(cfg: ModelEdge, ms: RawMarket[], spot: number, volPerMin: number, minutesLeft: number):
  { m: RawMarket; side: "yes" | "no"; priceCents: number; modelCents: number; edge: number } | null {
  let best: { m: RawMarket; side: "yes" | "no"; priceCents: number; modelCents: number; edge: number } | null = null;
  for (const m of ms) {
    if (typeof m.floor_strike !== "number" || Math.abs(m.floor_strike / spot - 1) > 0.03) continue;
    const up = modelChanceAbove(spot, m.floor_strike, volPerMin, minutesLeft);
    const yb = cents(m.yes_bid_dollars), ya = cents(m.yes_ask_dollars);
    const c: { side: "yes" | "no"; priceCents: number; modelCents: number }[] = [];
    if (ya !== null && ya > 0 && ya < 100) c.push({ side: "yes", priceCents: ya, modelCents: up });
    if (yb !== null && yb > 0 && yb < 100) c.push({ side: "no", priceCents: Math.round((100 - yb) * 10) / 10, modelCents: 100 - up });
    for (const x of c) {
      const edge = x.modelCents - x.priceCents;
      if (x.priceCents < cfg.loCents || x.priceCents > cfg.hiCents || edge < cfg.minEdge) continue;
      if (!best || edge > best.edge) best = { m, ...x, edge };
    }
  }
  return best;
}

/** A model-edge test position: its series and a 1-cent-sized cost (held to the close; the main bot leaves it alone). */
export function isModelEdgePosition(cfg: ModelEdge | null | undefined, ticker: string, p: { contracts: number; entryCents: number; costCents?: number }): boolean {
  return !!cfg && cfg.series.some((s) => ticker.startsWith(s + "-")) && (p.costCents ?? p.contracts * p.entryCents) <= cfg.betCents * 3 + 1;
}

const COINBASE: Record<string, string> = { KXETHD: "ETH-USD", KXSOLD: "SOL-USD", KXXRPD: "XRP-USD", KXDOGED: "DOGE-USD", KXBTCD: "BTC-USD" };

/** The 1-cent model-edge (confidence) test: minLeft-maxLeft seconds before an hourly close, on each series, buy the side
 * whose model chance beats its price by minEdge points or more, betCents, once per series per hour, held to the close. */
export async function modelEdgeStep(creds: KalshiCredentials, nowMs: number, cfg: ModelEdge | null | undefined, ctx: { blocked: string | null }): Promise<string[] | null> {
  if (!cfg || nowMs >= Date.parse(cfg.until)) return null;
  const closeSec = Math.ceil(nowMs / 3_600_000) * 3600;
  const left = closeSec - nowMs / 1000;
  if (left < cfg.minLeft || left > cfg.maxLeft) return null;
  if (ctx.blocked) return [`model-edge test: no buy (${ctx.blocked})`];
  const winStart = Math.floor(closeSec - cfg.maxLeft - 5);
  const [fills, orders] = await Promise.all([
    kalshi<{ fills?: { ticker: string }[] }>(creds, "GET", `/portfolio/fills?min_ts=${winStart}&limit=200`),
    kalshi<{ orders?: { ticker: string; status?: string; fill_count_fp?: string }[] }>(creds, "GET", `/portfolio/orders?min_ts=${winStart}&limit=200`).catch(() => ({ orders: [] })),
  ]);
  const done = new Set<string>([...(fills.fills ?? []).map((f) => f.ticker), ...(orders.orders ?? []).filter((o) => o.status === "executed" || o.status === "resting" || Number(o.fill_count_fp ?? 0) > 0).map((o) => o.ticker)]);
  const out: string[] = [];
  for (const series of cfg.series) {
    if ([...done].some((t) => t.startsWith(series + "-"))) { out.push(`model-edge ${series}: already bought this hour`); continue; }
    const prod = COINBASE[series];
    if (!prod) continue;
    const r = await fetch(`https://api.exchange.coinbase.com/products/${prod}/candles?granularity=60`, { headers: { "User-Agent": "edart-api" } });
    if (!r.ok) { out.push(`model-edge ${series}: no price`); continue; }
    const rows = ((await r.json()) as number[][]).filter((x) => Array.isArray(x) && x[0]! * 1000 <= nowMs - 30_000).slice(0, 61);
    const closes = rows.map((x) => x[4]!).reverse();
    // Dec 18: the newest candle runs 2-3 minutes behind, so "now" is the live ticker (btcprice.ts).
    const vol = minuteVol(closes), spot = (await btcTicker()) ?? closes[closes.length - 1];
    if (!vol || !spot) { out.push(`model-edge ${series}: volatility unknown`); continue; }
    const list = await kalshi<{ markets?: RawMarket[] }>(creds, "GET", `/markets?series_ticker=${series}&status=open&limit=1000`);
    const ms = (list.markets ?? []).filter((m) => Date.parse(m.close_time) / 1000 === closeSec && m.strike_type === "greater");
    const pick = pickModelEdge(cfg, ms, spot, vol, left / 60);
    if (!pick) { out.push(`model-edge ${series}: no side beats its price by ${cfg.minEdge}+ points`); continue; }
    const price = Math.ceil(pick.priceCents);
    const count = Math.max(0.01, Math.floor((cfg.betCents / price) * 100) / 100);
    const placed = await place(creds, { ticker: pick.m.ticker, outcome: pick.side, action: "buy", count, priceCents: price }, "medge");
    out.push(`model-edge ${series}: BUY ${pick.side.toUpperCase()} ${pick.m.ticker} at ${price}% (model ${pick.modelCents.toFixed(1)}%, edge +${pick.edge.toFixed(1)}), ${count} contracts, filled ${placed.filled ?? 0}`);
  }
  return out.length ? out : null;
}
