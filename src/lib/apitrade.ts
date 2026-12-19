// Trading 15-minute crypto markets (ZEC first) through Kalshi's API: the
// market, the position and the money come from Kalshi, the coin's price and
// its volatility from exchange prices, and the decision from the same pricing
// model as signal mode. `decide` is pure; the rest talks to the network.

import { COINS, dedupeKey, kalshi, onOfferUpTo, type Coin, type KalshiCredentials, type ZecMarket } from "./kalshi";
import { analyse, driftPerSecond, maxBuy, EXIT_BY_SECONDS, expectedReturn, quantLine, signalFor, type Quant, type Readings } from "./quant";
import { buyGuard, HARD_MAX_BET_CENTS, HARD_MAX_BOUNCE_BET_CENTS, minutesText, paperOnly, RULES, type Bounce, type Rules } from "./rules";

/**
 * Bets are sized by the Kelly rule: buying at price c a side whose real
 * chance is p, the growth-optimal share of the balance is (p - c) / (1 - c).
 * The full amount is used: the user wants the fastest growth and accepts the
 * swings (betting more than this would lower long-run growth, not raise
 * it). Never more than the most per buy.
 */
export const KELLY_FRACTION = 1;
/** Smaller bets aren't worth Kalshi's rounded-up fees: skipped. */
export const MIN_STAKE_CENTS = 10;

/** The bet for one buy, in cents, before the user's cap. */
export function kellyCents(fairCents: number, priceCents: number, balanceCents: number, fraction = KELLY_FRACTION): number {
  const p = fairCents / 100;
  const c = priceCents / 100;
  if (!(c > 0 && c < 1) || p <= c) return 0;
  return Math.floor(((p - c) / (1 - c)) * fraction * balanceCents);
}

/**
 * Prices move between reading the book and the order arriving, and an
 * immediate-or-cancel order at exactly the quoted price then fills nothing.
 * Orders may go this many cents past the quote, but never past the most
 * the model would pay (buys) or below what holding is worth (sells).
 */
export const SLIPPAGE_CENTS = 3;

/** A position worth less than this (cents) is dust: unsellable, ignored. */
export const DUST_CENTS = 1;
/** The most one buy may cost, whatever the request says (the app's own cap). */
export const HARD_MAX_STAKE_CENTS = HARD_MAX_BET_CENTS;

export type Limits = { stakeCents: number; maxTradesPerDay: number; maxSpentCentsPerDay: number };
export type Position = { side: "up" | "down" | "none"; contracts: number; entryCents: number; costCents?: number };
export type Day = { buys: number; spentCents: number };

export type Order = {
  ticker: string;
  outcome: "yes" | "no";
  action: "buy" | "sell";
  /** Contracts, to 0.01. */
  count: number;
  /** Price of the outcome bought or sold, in whole cents. */
  priceCents: number;
};

export type Decision = {
  readings: Readings;
  quant: Quant;
  line: string;
  signal: string | null;
  order: Order | null;
  /** Why a buy the model wanted isn't allowed. */
  refused: string | null;
  /** The position traded on (dust left out). */
  position: Position;
  /** A sliver under a cent was held and ignored. */
  dust: boolean;
  /** For a buy: its expected return after fees, as a share of the price (ranks coins). */
  edge: number | null;
  /** When the order book's depth trimmed the bet, why (plain words). */
  depthNote: string | null;
};

const roundDown2 = (x: number) => Math.floor(x * 100 + 1e-9) / 100;

/** One coin's market, looked at now. */
export type Candidate = { coin: Coin; market: ZecMarket; spot: number; sigma: number | null; drift?: number; decision: Decision };

/**
 * Which coin to act on: the one an approval names; else one with a position
 * (one position at a time: it is managed until it is sold or settles); else
 * the buy with the best expected return; else the first (ZEC), to show.
 */
export function choose(candidates: Candidate[], approveTicker?: string): Candidate | null {
  if (candidates.length === 0) return null;
  const approved = approveTicker ? candidates.find((c) => c.market.ticker === approveTicker) : undefined;
  if (approved) return approved;
  const held = candidates.find((c) => c.decision.position.side !== "none");
  if (held) return held;
  const buys = candidates.filter((c) => c.decision.order?.action === "buy" && c.decision.edge !== null);
  if (buys.length > 0) return buys.reduce((best, c) => (c.decision.edge! > best.decision.edge! ? c : best));
  return candidates[0]!;
}

/** What to do now. Pure: everything it needs is passed in. */
export function decide(
  market: ZecMarket,
  spot: number,
  sigma: number | null,
  held: Position,
  balanceCents: number,
  day: Day,
  limits: Limits,
  coin = "ZEC",
  rules: Rules = RULES,
  /** The coin's recent direction (log change per second over rules.trendMinutes); 0 = unknown. */
  recentDrift = 0,
  /** Now, and today's closed-trade profit (Kalshi's numbers), for the rules' guards. */
  /** peakBid: the held side's best bid since it was bought (cents), for judging the trade live. */
  /** heldSeconds: how long the held trade has been held (since its latest buy). */
  context: { nowMs?: number; dayProfitCents?: number | null; tradedHere?: boolean; peakBid?: number | null; heldSeconds?: number | null; blocked?: string | null; openUpCents?: number | null; positionKey?: string; lostHere?: boolean; follow?: { up?: string | null; down?: string | null }; move5?: number | null; move1?: number | null; range1?: number | null; driftKnown?: boolean; prevEfficiency?: number | null; prevSide?: "up" | "down" | null; coinCold?: string | null; lossStreak?: number; openUnderwater?: boolean; trendCoins?: { up: number; down: number } | undefined } = {},
): Decision {
  // Busy hours (the rules' busyHours): smaller bets and, when set, a tighter loss cut.
  const busy = rules.busyHours !== null && inBusyHours(rules.busyHours, context.nowMs ?? Date.now());
  const night = !!rules.nightHours && inBusyHours({ ...rules.nightHours, weekdaysOnly: false }, context.nowMs ?? Date.now());
  // Night hours (the user, Nov 29 ~11:25 AM PT: "test it live ... go live conditionally hourly"): live trades lost from
  // midnight to 8 AM PT (-4.7c and -10.3c per $1 over 51 trades) and won from 8 AM to 8 PM; nightHours.betScale shrinks
  // bets then (still trading, so the data keeps coming).
  const busyScale = (busy ? rules.busyHours!.betScale : 1) * (night && rules.nightHours!.betScale !== undefined ? rules.nightHours!.betScale : 1);
  if (busy && rules.busyHours!.cutLossPct !== undefined) rules = { ...rules, cutLossPct: rules.busyHours!.cutLossPct };
  // Night hours: night prices dip and bounce back, so the loss cut is looser then (when nightHours.cutLossPct is set).
  if (night && rules.nightHours!.cutLossPct !== undefined) rules = { ...rules, cutLossPct: rules.nightHours!.cutLossPct };
  // A daily loss limit that grows with the balance (the rules' dailyLossFraction).
  if (rules.dailyLossFraction !== null) rules = { ...rules, dailyLossLimitCents: Math.max(50, Math.round(balanceCents * rules.dailyLossFraction)) };
  // Switched off for a while by the user (dailyLossOffUntil); the safety stop still applies.
  if (rules.dailyLossOffUntil && (context.nowMs ?? Date.now()) < Date.parse(rules.dailyLossOffUntil)) rules = { ...rules, dailyLossLimitCents: null };
  // A sliver left from an earlier sale (worth under a cent) can't be sold
  // and isn't a position: trade as if flat.
  const heldBid = held.side === "up" ? market.upBid : held.side === "down" ? market.downBid : null;
  const dust = held.side !== "none" && held.contracts * (heldBid ?? held.entryCents) < DUST_CENTS;
  const position: Position = dust ? { side: "none", contracts: 0, entryCents: 0 } : held;
  const readings: Readings = {
    zec_price: Math.round(spot * 10000) / 10000,
    target: market.target,
    seconds_left: market.secondsLeft,
    up_cents: market.upAsk ?? -1,
    down_cents: market.downAsk ?? -1,
    held_side: position.side,
    entry_cents: position.side === "none" ? -1 : Math.round(position.entryCents * 10) / 10,
    balance_dollars: balanceCents / 100,
  };
  // The most per buy, never more than the balance: the pricing model refuses
  // every buy while the balance is under the most per buy, so a $10 cap
  // with $9 left would stop all buying. Kelly sizing picks the bet below it.
  // The ceiling also grows with the money: never more than maxBetFraction of
  // the balance on one buy.
  const stakeCents = Math.max(
    1,
    Math.min(limits.stakeCents, HARD_MAX_STAKE_CENTS, rules.maxBetCents, Math.floor(balanceCents), Math.floor(balanceCents * rules.maxBetFraction)),
  );
  const stake = stakeCents / 100;
  const quant = analyse(readings, [], stake, sigma ?? undefined, rules, recentDrift);
  // Cutting a loss early (when the rules turn it on): a held side whose bid
  // has fallen under a share of the price paid, with time still left, is
  // sold now rather than held to fair value or the last minute.
  const stop = rules.stopLoss;
  if (stop && position.side !== "none" && position.entryCents > 0 && !quant.verdict.startsWith("SELL NOW")) {
    const bid = position.side === "up" ? market.upBid : market.downBid;
    const left = market.secondsLeft;
    if (bid !== null && bid >= 1 && left >= stop.minSecondsLeft && left > EXIT_BY_SECONDS && bid < stop.belowFractionOfEntry * position.entryCents) {
      quant.verdict = `SELL NOW: cut the loss, bid ${Math.floor(bid)}¢ under ${Math.round(stop.belowFractionOfEntry * 100)}% of the ${Math.round(position.entryCents * 10) / 10}¢ paid`;
      quant.sellAt = null;
    }
  }
  // Manual mode replaces every buy and sell decision: no buys, and a held
  // position is sold only at the profit target (also where its standing
  // sell rests), never earlier and never at a loss.
  // The bounce test works the same way for a held position, and buys by
  // price band instead of the model (below).
  const bounce = rules.manualMode ? null : rules.bounce;
  const modeName = rules.manualMode ? "manual mode" : "bounce test";
  let bounceSide: "up" | "down" | null = null;
  let highConf = false;
  let highFiltered: string | null = null;
  let highAskCap: number | null = null; // the high filter's price cap also caps the order's limit price
  let medConf = false;
  let addOnConf = false;
  let againstConf = false;
  let lateConf = false;
  if (rules.manualMode || bounce) {
    if (position.side !== "none" && position.entryCents > 0) {
      const bid = position.side === "up" ? market.upBid : market.downBid;
      const target = Math.min(99, Math.ceil(position.entryCents * (1 + rules.takeProfit)));
      const paid = Math.round(position.entryCents * 10) / 10;
      quant.sellAt = target;
      const lock = rules.lockGain;
      const peak = Math.max(context.peakBid ?? 0, bid ?? 0);
      // In profit only if selling now at the bid still makes money after
      // Kalshi's fee (at least 1 cent an order: on a $0.10 trade that is
      // ~7 cents a contract, so a 1-2 cent rise sold at the market loses).
      const sellFee = bid === null ? 0 : Math.ceil(7 * position.contracts * (bid / 100) * (1 - bid / 100) - 1e-9);
      const inProfit = bid !== null && (Math.floor(bid) - position.entryCents) * position.contracts - sellFee >= 0.5;
      if (rules.cutGrace && rules.cutLossPct !== null && bid !== null && bid > position.entryCents * (1 - Math.min(rules.cutLossPct, rules.cutGrace.resetPct ?? rules.cutLossPct))) cutRecovered(position, context.positionKey);
      // Hold for the $1 only while the trade stays at or above its floor (the higher of the +25% target and
      // holdToSettle.bidCents). Once it has been held there and the bid drops back under the floor, take the profit
      // at once (the user, Nov 28 ~9:50 PM PT, after XRP went 97c -> 9c in the last 75 s: "It reverses, you're in
      // the profit and you don't take a profit is your issue"). The "held" mark is kept between steps like the cut timer.
      const holdFloor = rules.holdToSettle ? Math.max(target, rules.holdToSettle.bidCents) : null;
      const heldKey = `${context.positionKey ?? `${position.side}|${position.contracts}|${Math.round(position.entryCents * 100)}`}|held`;
      // With medium (and low) switched off nothing but high confidence buys under 10 minutes, so the fill time alone marks a
      // high position up to maxSecondsLeft + 10 s (a fee-free buy fills a few seconds late). Before, 590-600 s entries
      // relied on this server copy's in-memory record: Nov 30 2:05 AM PT a BTC Up bought with 599 s left ran its next step
      // on another copy and was sold at +25% (82%) 33 s later; it settled at 100%.
      const highEntryMaxMain = bounce?.confidence?.skipMedium ? bounce.confidence.maxSecondsLeft + 10 : HIGH_ENTRY_MAX_LEFT;
      // Dec 18 3:05 PM PT: with medium and low both off the main bot buys nothing above maxSecondsLeft, so a 15-minute position
      // filled earlier than that was bought by a held-to-the-close rule (src/lib/loose15.ts: Early50 and the promoted coin rules,
      // 600-869 s left). Live ETH Early50 (Up at 56%, 14 min left) was sold at a loss when its next step ran on another
      // server copy without the in-memory record. Such positions now hold to the close too.
      const highEntryMax = bounce?.confidence?.skipMedium && bounce.confidence.skipLow ? 900 : highEntryMaxMain;
      // Medium held to the close (bounce.confidence.medium.hold; Nov 30 7:15 AM PT replay, 4 days, n 61: held +10.7 / +4.2c per
      // $1 after fees, the exits -9.5 to +5.8): a position filled with 10-13 min left (Kalshi fill time) holds to the close.
      const mdHold = bounce?.confidence?.medium;
      const entryLeft = context.heldSeconds != null && context.heldSeconds >= 0 ? market.secondsLeft + context.heldSeconds : null;
      const mediumHeld = !!mdHold?.hold && !bounce?.confidence?.skipMedium && entryLeft !== null && entryLeft >= mdHold.minSecondsLeft - 10 && entryLeft <= mdHold.maxSecondsLeft + 10;
      const lateHold = bounce?.confidence?.late;
      if (mediumHeld) {
        quant.sellAt = null;
        quant.verdict = `HOLD: medium, held to the close (paid ${paid}¢, bid ${bid === null ? "?" : Math.floor(bid)}¢, ${Math.round(market.secondsLeft)}s left)`;
      } else if (!bounce?.confidence?.highHoldToSettle && lateHold && lateHold.hold !== false && (context.nowMs ?? Date.now()) < Date.parse(lateHold.until) + 1_800_000
          && isHighPosition(market.ticker, position.side, market.secondsLeft, context.heldSeconds, context.nowMs ?? Date.now(), lateHold.maxSecondsLeft + 10)) {
        // A late-test position (1-5 min left at 73-82%) holds to the close: the +25% target is out of reach and the paper
        // results are held-to-close results.
        quant.sellAt = null;
        quant.verdict = `HOLD: late test, held to the close (paid ${paid}¢, bid ${bid === null ? "?" : Math.floor(bid)}¢, ${Math.round(market.secondsLeft)}s left)`;
      } else if (!bounce?.confidence?.highHoldToSettle && bounce?.confidence?.against && (context.nowMs ?? Date.now()) < Date.parse(bounce.confidence.against.until) + 1_800_000
          && position.entryCents >= (bounce.fromCents ?? 65) - 3 && position.entryCents <= (bounce.toCents ?? 72) + 3
          && isHighPosition(market.ticker, position.side, market.secondsLeft, context.heldSeconds, context.nowMs ?? Date.now(), bounce.confidence.against.maxSecondsLeft + 10)) {
        // An against-the-move test position holds to the close like its paper record (Nov 30 11:08 AM PT: the first two
        // live 1-cent trades, BTC Up 68% and ETH Up 66%, were cut by the -20% exit within minutes).
        quant.sellAt = null;
        quant.verdict = `HOLD: against-the-move test, held to the close (paid ${paid}¢, bid ${bid === null ? "?" : Math.floor(bid)}¢, ${Math.round(market.secondsLeft)}s left)`;
      } else if (bounce?.confidence?.highHoldToSettle && isHighPosition(market.ticker, position.side, market.secondsLeft, context.heldSeconds, context.nowMs ?? Date.now(), highEntryMax)) {
        // High-confidence trades hold to the close: no target, floor, cut, time limit or last-minute sale (the user's yes,
        // Nov 29 ~17:30 UTC, after the 2-second log replay: those entries ended on the winning side 76% of the time, held
        // to the close +10.7c per $1 in both halves, while the exits turned them into a loss; rnd_log 17:20 UTC).
        quant.sellAt = null;
        quant.verdict = `HOLD: high confidence, held to the close (paid ${paid}¢, bid ${bid === null ? "?" : Math.floor(bid)}¢, ${Math.round(market.secondsLeft)}s left)`;
      } else if (rules.holdToSettle && holdFloor !== null && bid !== null && bid >= holdFloor && market.secondsLeft <= rules.holdToSettle.secondsLeft) {
        // Nearly certain to pay $1 at the close and still above the floor: hold (and save the fee).
        holdMark(heldKey, context.nowMs ?? Date.now());
        quant.sellAt = null;
        quant.verdict = `HOLD: ${Math.floor(bid)}¢ with ${Math.round(market.secondsLeft)}s left; holding for the $1 payout while it stays at ${holdFloor}¢+`;
      } else if (holdFloor !== null && bid !== null && bid >= 1 && bid < holdFloor && isHeld(heldKey)) {
        // It was being held for the $1 and turned back under the floor: take what's there now.
        quant.sellAt = null;
        quant.verdict = `SELL NOW: it was held for the $1 at ${holdFloor}¢+ and turned back (bid ${Math.floor(bid)}¢, paid ${paid}¢); taking the profit`;
      } else if (bid !== null && bid >= target) {
        quant.verdict = `SELL NOW: ${modeName}, bid ${Math.floor(bid)}¢ is ${Math.round(rules.takeProfit * 100)}%+ over the ${paid}¢ paid`;
      } else if (lock && lock.floorPct !== undefined && bid !== null && bid >= 1 && peak >= position.entryCents * (1 + lock.armPct) && bid <= position.entryCents * (1 + lock.floorPct)) {
        // It was up armPct+ and has fallen back to about break-even: get out before the gain turns into a loss (the user,
        // Nov 28 ~9:50 PM PT: "It reverses, you're in the profit and you don't take a profit is your issue"; XRP 75c peaked
        // at 89c and ETH 72c at 88c, both then lost). Sells even if the fee makes it a cent or two below break-even.
        quant.sellAt = null;
        quant.verdict = `SELL NOW: it reached ${Math.floor(peak)}¢ (${Math.round(lock.armPct * 100)}%+ over the ${paid}¢ paid) and fell back to ${Math.floor(bid)}¢; out at about break-even`;
      } else if (lock && inProfit && peak >= position.entryCents * (1 + lock.armPct) && bid! <= peak - lock.giveCents) {
        // It was up and is turning back: take the gain that's left.
        quant.sellAt = null;
        quant.verdict = `SELL NOW: lock in the gain, it reached ${Math.floor(peak)}¢ and is turning back (bid ${Math.floor(bid!)}¢, paid ${paid}¢)`;
      } else if (rules.cutLossPct !== null && bid !== null && bid >= 1 && bid <= position.entryCents * (1 - rules.cutLossPct) && cutDue(rules, position, bid, context.nowMs ?? Date.now(), context.positionKey)) {
        // Cut the loss: the trade has lost cutLossPct of what was paid (and, with cutGrace, didn't bounce back
        // within the grace period, or fell to the hard stop); sell before it rides toward $0.
        quant.sellAt = null;
        quant.verdict = `SELL NOW: cut the loss, bid ${Math.floor(bid)}¢ is ${Math.round(rules.cutLossPct * 100)}%+ under the ${paid}¢ paid${rules.cutGrace ? " and didn't bounce back" : ""}`;
      } else if (rules.cutGrace && rules.cutLossPct !== null && bid !== null && bid >= 1 && bid <= position.entryCents * (1 - rules.cutLossPct)) {
        quant.sellAt = null;
        const waited = cutWaited(position, context.nowMs ?? Date.now(), context.positionKey);
        quant.verdict = `HOLD: ${Math.round(rules.cutLossPct * 100)}%+ down (bid ${Math.floor(bid)}¢, paid ${paid}¢); giving it ${rules.cutGrace.graceSeconds}s to bounce back (${waited === null ? "timer just started" : `${Math.round(waited)}s so far`}), sells at once at -${Math.round(rules.cutGrace.hardPct * 100)}%`;
      } else if (rules.maxHoldSeconds !== null && bid !== null && bid >= 1 && (context.heldSeconds ?? 0) >= rules.maxHoldSeconds) {
        // Swift trading: out after the time limit, whatever the price.
        quant.sellAt = null;
        quant.verdict = `SELL NOW: time's up, held ${Math.round(context.heldSeconds!)}s (bid ${Math.floor(bid)}¢, paid ${paid}¢)`;
      } else if (rules.takeProfitLastSeconds && inProfit && market.secondsLeft <= rules.takeProfitLastSeconds) {
        // The last minutes: a trade in profit is sold now rather than risked on the final seconds (the user, Nov 28
        // ~10 PM PT: "only literally under 2 min left that was foolish"). Trades held for the $1 above their floor
        // are handled above.
        quant.sellAt = null;
        quant.verdict = `SELL NOW: in profit with ${Math.round(market.secondsLeft)}s left; taking it (bid ${Math.floor(bid!)}¢, paid ${paid}¢)`;
      } else if (lock && inProfit && market.secondsLeft <= 75) {
        quant.sellAt = null;
        quant.verdict = `SELL NOW: in profit with under a minute left (bid ${Math.floor(bid!)}¢, paid ${paid}¢)`;
      } else {
        quant.verdict = `HOLD: ${modeName} sells at ${target}¢ (${Math.round(rules.takeProfit * 100)}% over the ${paid}¢ paid)${bid !== null ? `; bid ${Math.floor(bid)}¢` : ""}${lock && peak > 0 ? `, best ${Math.floor(peak)}¢` : ""}`;
      }
    } else if (!bounce) {
      quant.sellAt = null;
      quant.verdict = "NO BUY: manual mode, Monemetrics doesn't buy on its own";
    } else {
      quant.sellAt = null;
      const inBand = (a: number | null) => a !== null && a >= bounce.fromCents && a <= bounce.toCents;
      bounceSide = inBand(market.upAsk) ? "up" : inBand(market.downAsk) ? "down" : null;
      if (bounce.withMove) {
        // Only the side the coin is moving toward.
        const toward = recentDrift > 0 ? "up" : recentDrift < 0 ? "down" : null;
        bounceSide = toward && inBand(toward === "up" ? market.upAsk : market.downAsk) ? toward : null;
      }
      const band = `${bounce.fromCents}-${bounce.toCents}¢`;
      // Confidence (bounce.confidence): 5-10 min left and a calm last minute (no spike) was the one group that made money
      // on the 2-second log (rnd_log 2026-11-29 11:30 UTC); those buys skip the timing, don't-chase and signal A filters.
      // Coins left out of high confidence (bounce.confidence.highExcludeCoins): SOL's high-confidence setups lost in both
      // halves of the 2-second log (n 13, 54% won, -23c per $1 after fees; Nov 29 16:25 UTC study).
      const highExcluded = (bounce.confidence?.highExcludeCoins ?? []).includes(coin.toUpperCase());
      highConf = !highExcluded && isHighConfidence(bounce, bounceSide, market.secondsLeft, context.move1, context.range1);
      // High filter (bounce.confidence.highFilter; win-rate study Nov 30 10:30 PM PT): outside its morning hours a high
      // setup also needs the coin's 15-minute move under maxMove15 and the ask at most maxAskCents. Outside 3-9 AM the
      // kept setups won 79-81% (+17 to +20c per $1, both halves of the 1-minute week AND the 2-second log); the removed
      // ones won 59-60% (about -16c). In 3-9 AM the filter didn't help in either data set, so mornings are left alone.
      const hf = bounce.confidence?.highFilter;
      if (highConf && hf && !inBusyHours({ fromMinutePT: hf.exceptFromMinutePT, toMinutePT: hf.exceptToMinutePT, weekdaysOnly: false }, context.nowMs ?? Date.now())) {
        const mv15 = Math.abs(recentDrift * rules.trendMinutes * 60);
        const ask = bounceSide === "up" ? market.upAsk : market.downAsk;
        if (mv15 >= hf.maxMove15) { highConf = false; highFiltered = `; not high confidence: the coin already moved ${(mv15 * 1e4).toFixed(1)} bp in ${rules.trendMinutes} min (high needs under ${(hf.maxMove15 * 1e4).toFixed(0)} outside the morning)`; }
        else if (ask !== null && ask > hf.maxAskCents) { highConf = false; highFiltered = `; not high confidence: ask ${Math.ceil(ask)}¢ is over ${hf.maxAskCents}¢ (outside the morning)`; }
        if (highConf) highAskCap = hf.maxAskCents;
      }
      // High paused (bounce.confidence.highPausedUntil; the user, Nov 30 5:50 AM PT: "do all of this now"): live high
      // trades won 49%, -26c per $1 over 7 days (1 of 5 this morning). High setups are logged, not bought, until then.
      const hp = bounce.confidence?.highPausedUntil;
      if (highConf && hp && (context.nowMs ?? Date.now()) < Date.parse(hp)) {
        highConf = false;
        highFiltered = `; high confidence paused (paper only) until ${hp}`;
      }
      // Medium confidence (bounce.confidence.medium): an early buy (10-13 min left) only when the previous window ended on
      // this side (the trend is carrying on) and the coin hasn't already run in the last 5 minutes (not chasing).
      medConf = !highConf && isMediumConfidence(bounce, bounceSide, market.secondsLeft, context.move5, context.prevSide);
      // Add-on live test (bounce.confidence.addOn; the user, Nov 29 ~11:25 AM PT: "test it live for an hour"): a calm last
      // minute with 3-5 min left at 65-72%, only in the add-on's hours, medium size, held to the close (entries this late
      // count as high positions for the exits, but not for the high bet ladder, which counts 5-10 min entries).
      const ao = bounce.confidence?.addOn;
      addOnConf = !!ao && !highConf && !medConf && !highExcluded
        && inBusyHours({ fromMinutePT: ao.fromMinutePT, toMinutePT: ao.toMinutePT, weekdaysOnly: false }, context.nowMs ?? Date.now())
        && isHighConfidence({ ...bounce, confidence: { ...bounce.confidence!, minSecondsLeft: ao.minSecondsLeft, maxSecondsLeft: ao.maxSecondsLeft } }, bounceSide, market.secondsLeft, context.move1, context.range1);
      if (addOnConf) medConf = true; // sized like medium
      // Against-the-move live trial (bounce.confidence.against; decision replay Nov 30 6:15 PM PT: with 5-10 min left, the
      // side AGAINST the 15-minute move at 65-72% while the move's own side isn't: 48 setups on the 36 h log, 43 won,
      // +29.9c per $1 held, both halves positive; 13 of 14 on paper). Capped bet (against.maxBetCents), held to the close
      // (entries with 5-10 min left count as high positions for the exits), main 15-minute coins only.
      const ag = bounce.confidence?.against;
      if (ag && !bounceSide && !highConf && !medConf && bounce.withMove && recentDrift !== 0 && /15M-/.test(market.ticker)
          && (context.nowMs ?? Date.now()) < Date.parse(ag.until) && !isTrialCoin(bounce, coin, context.nowMs ?? Date.now())
          && market.secondsLeft >= ag.minSecondsLeft && market.secondsLeft <= ag.maxSecondsLeft) {
        const against = recentDrift > 0 ? "down" : "up";
        // Once per market: a buy recorded on this copy in the last 15 min blocks another (Nov 30 11:20 AM PT: XRP was bought
        // twice 3 s apart before the first fill showed in the positions).
        const boughtHere = HIGH_BUYS.get(`${market.ticker}|${against}`);
        const recent = boughtHere !== undefined && (context.nowMs ?? Date.now()) - boughtHere < 900_000;
        if (!recent && inBand(against === "up" ? market.upAsk : market.downAsk)) { bounceSide = against; againstConf = true; }
      }
      // Late live trial (bounce.confidence.late; paper rule B, 20 trades, 17 won): with 1-5 min left, the side the coin is
      // moving toward at 73-82% after a calm last minute; flat capped bet, held to the close. Main 15-minute coins only.
      const lt = bounce.confidence?.late;
      if (lt && !bounceSide && !highConf && !medConf && !againstConf && bounce.withMove && recentDrift !== 0 && /15M-/.test(market.ticker)
          && !highExcluded && (context.nowMs ?? Date.now()) < Date.parse(lt.until)
          && market.secondsLeft >= lt.minSecondsLeft && market.secondsLeft <= lt.maxSecondsLeft) {
        const toward = recentDrift > 0 ? "up" : "down";
        const a = toward === "up" ? market.upAsk : market.downAsk;
        const cf = bounce.confidence!;
        if (a !== null && a >= lt.fromCents && a <= lt.toCents && context.move1 != null && Math.abs(context.move1) <= cf.maxMove1
            && (cf.maxRange1 === undefined || (context.range1 != null && context.range1 <= cf.maxRange1))) { bounceSide = toward; lateConf = true; }
      }
      const tiered = highConf || medConf || againstConf || lateConf;
      const trial = isTrialCoin(bounce, coin, context.nowMs ?? Date.now());
      if (bounce.coins && !bounce.coins.includes(coin.toUpperCase()) && !trial) {
        bounceSide = null;
        quant.verdict = `NO BUY: bounce test trades ${bounce.coins.join(", ")} only`;
      } else if (!/15M-/.test(market.ticker) && !highConf) {
        // An hourly market (live trial): only the high-confidence setup, held to the close; the 15-minute tiers'
        // timing (window open, previous window) doesn't carry over to an hour.
        quant.verdict = `NO BUY: hourly market, high confidence only${highSkipReason(bounce, bounceSide, market.secondsLeft, context.move1, context.range1)}`;
        bounceSide = null;
      } else if (market.secondsLeft < bounce.minSecondsLeft && !tiered) {
        quant.verdict = `NO BUY: bounce test, under ${minutesText(bounce.minSecondsLeft)} left${highFiltered ?? (highExcluded && isHighConfidence(bounce, bounceSide, market.secondsLeft, context.move1, context.range1) ? `; not high confidence: ${coin.toUpperCase()} is left out of high confidence` : highSkipReason(bounce, bounceSide, market.secondsLeft, context.move1, context.range1))}`;
        bounceSide = null;
      } else if (bounce.maxSecondsLeft !== undefined && market.secondsLeft > bounce.maxSecondsLeft && !medConf) {
        // Prices jump around right after a window opens; wait for them to settle.
        bounceSide = null;
        quant.verdict = `NO BUY: window just opened; buys start ${Math.round((900 - bounce.maxSecondsLeft) / 60)} min in`;
      } else if (context.tradedHere && !bounce.reenter) {
        bounceSide = null;
        quant.verdict = "NO BUY: bounce test, already traded this market";
      } else if (bounce.noRebuyAfterLoss && context.lostHere && !(highConf && bounce.rebuyHighAfterLoss)) {
        // High-confidence setups are exempt with rebuyHighAfterLoss (Nov 29 replay: after a losing medium trade in the
        // same window, the later high setup won 12 of 13, +34.8c per $1 held to the close, both halves positive).
        // A market that just cut a trade is usually still moving the wrong way.
        bounceSide = null;
        quant.verdict = "NO BUY: the last trade in this market lost; no re-buy here";
      } else if (!bounceSide) {
        quant.verdict = bounce.withMove
          ? `NO BUY: buys the side ${coin} is moving toward at ${band}; it's moving ${recentDrift > 0 ? "up" : recentDrift < 0 ? "down" : context.driftKnown === false ? "nowhere (direction unknown: no price from 15 min ago)" : "nowhere (price unchanged in 15 min)"}, Up ${market.upAsk ?? "?"}¢, Down ${market.downAsk ?? "?"}¢`
          : `NO BUY: bounce test buys a side at ${band}; Up ${market.upAsk ?? "?"}¢, Down ${market.downAsk ?? "?"}¢`;
      } else if (
        bounce.againstMove &&
        !(Math.abs(recentDrift * rules.trendMinutes * 60) >= bounce.againstMove && (bounceSide === "up") === recentDrift < 0)
      ) {
        // Only the dip right after a sharp move away from this side.
        const moved = recentDrift * rules.trendMinutes * 60 * 100;
        quant.verdict = `NO BUY: bounce test waits for a ${(bounce.againstMove * 100).toFixed(1)}%+ ${rules.trendMinutes}-minute move against ${bounceSide === "up" ? "Up" : "Down"}; ${coin} moved ${moved >= 0 ? "+" : ""}${moved.toFixed(2)}%`;
        bounceSide = null;
      } else if (!tiered && bounce.maxRiseCents !== undefined && (context.openUpCents === undefined || context.openUpCents === null)) {
        // Don't chase: without the window's opening price, don't buy.
        quant.verdict = `NO BUY: couldn't read where ${coin}'s window opened (don't-chase rule)`;
        bounceSide = null;
      } else if (
        !tiered &&
        bounce.maxRiseCents !== undefined &&
        (bounceSide === "up" ? market.upAsk! : market.downAsk!) > (bounceSide === "up" ? context.openUpCents! : 100 - context.openUpCents!) + bounce.maxRiseCents
      ) {
        // Don't chase: the side already rose since the window opened (those buys
        // came late, near the top, and lost in the replays).
        const opened = bounceSide === "up" ? context.openUpCents! : 100 - context.openUpCents!;
        const ask = bounceSide === "up" ? market.upAsk! : market.downAsk!;
        quant.verdict = `NO BUY: ${bounceSide === "up" ? "Up" : "Down"} already rose ${Math.round(ask - opened)}¢ since the window opened (${Math.round(opened)}¢ -> ${ask}¢); don't chase`;
        bounceSide = null;
      } else if (bounce.coinCooldown && context.coinCold) {
        // A coin that has been losing for the last few hours tends to keep losing for a while.
        quant.verdict = `NO BUY: ${context.coinCold} (coin cooldown)`;
        bounceSide = null;
      } else if (!tiered && bounce.minMove5 !== undefined && !signalAOff(bounce, bounceSide, context.trendCoins, context.nowMs ?? Date.now()) && (context.move5 === undefined || context.move5 === null)) {
        quant.verdict = `NO BUY: couldn't read ${coin}'s last 5 minutes on the exchange (signal A)`;
        bounceSide = null;
      } else if (!tiered && bounce.minMove5 !== undefined && !signalAOff(bounce, bounceSide, context.trendCoins, context.nowMs ?? Date.now()) && (bounceSide === "up" ? context.move5! : -context.move5!) < bounce.minMove5) {
        // Signal A: Kalshi's price ticks toward a side on noise; the coin itself must be moving that way.
        const toward = (bounceSide === "up" ? context.move5! : -context.move5!) * 100;
        quant.verdict = `NO BUY: ${coin} moved ${toward >= 0 ? "+" : ""}${toward.toFixed(3)}% toward ${bounceSide === "up" ? "Up" : "Down"} in 5 min; needs +${(bounce.minMove5 * 100).toFixed(2)}% (signal A)`;
        bounceSide = null;
      } else if (!medConf && bounce.skipAfterTrend && !trendShadow(bounce.skipAfterTrend, context.nowMs ?? Date.now()) && context.prevEfficiency != null && context.prevEfficiency >= bounce.skipAfterTrend.efficiency) {
        quant.verdict = `NO BUY: ${coin}'s previous window moved hard one way (efficiency ${context.prevEfficiency.toFixed(2)}); big runs tend to snap back (signal B)`;
        bounceSide = null;
      } else if (bounce.followLeader && context.follow?.[bounceSide]) {
        // Coins reverse together: a later coin on this side only follows a first one that's holding.
        quant.verdict = `NO BUY: ${context.follow[bounceSide]}`;
        bounceSide = null;
      } else if (bounce.confidence?.skipMedium && medConf && !addOnConf && !highConf && !againstConf) {
        // Medium confidence is skipped (the user, Nov 30 9:25 PM: "turn it off but keep tracking if it would have won ...
        // let's put our focus on high tier"): live medium/low trades sold early made -$0.66 over 16 (held: -$1.61, 6 of 16
        // would have won). The verdict names the side and price so scripts/monitor can track whether it would have won.
        const ask = (bounceSide === "up" ? market.upAsk : market.downAsk)!;
        quant.verdict = `NO BUY: medium confidence, skipped (would buy ${bounceSide === "up" ? "Up" : "Down"} at ${ask}¢)`;
        bounceSide = null;
      } else if (bounce.confidence?.skipLow && !tiered) {
        // Low confidence is skipped (the user, Nov 29: "we did say trade low confidence to get data ... now have a
        // condition tied to passing on this"): the 2-second log replay had the setups at -6.6c per $1 (n 120, halves
        // -8.5 / -5.7) and the live token bets at -2.5c (n 32, both halves negative). High and medium still buy.
        // Checked last, only where a low-confidence buy would have gone out, so every other skip keeps its own reason.
        const ask = (bounceSide === "up" ? market.upAsk : market.downAsk)!;
        quant.verdict = `NO BUY: low confidence, skipped (would buy ${bounceSide === "up" ? "Up" : "Down"} at ${ask}¢)`;
        bounceSide = null;
      } else {
        const ask = (bounceSide === "up" ? market.upAsk : market.downAsk)!;
        quant.verdict = `BUY ${bounceSide === "up" ? "UP" : "DOWN"}: bounce test, ask ${ask}¢ in ${band}; sells at ${Math.min(99, Math.ceil(Math.ceil(ask) * (1 + rules.takeProfit)))}¢`;
        if (!highConf && bounce.lossStreak?.flatAfter !== undefined && ((context.lossStreak ?? 0) >= bounce.lossStreak.flatAfter || (bounce.lossStreak.flatWhileUnderwater && context.openUnderwater)))
          quant.verdict += (context.lossStreak ?? 0) >= bounce.lossStreak.flatAfter ? " · after a loss: token bet until a win" : " · an open trade is 15%+ down: token bet";
        if (bounce.confidence) quant.verdict += highConf ? " · high confidence, bigger bet" : lateConf ? " · late test (73-82%, 1-5 min left), capped, held to the close" : againstConf ? " · against-the-move test, capped, held to the close" : addOnConf ? " · add-on test (calm, 3-5 min left), medium size, held to the close" : medConf ? " · medium confidence (trend carrying on), half bet" : " · low confidence, smaller bet";
        if (highConf && context.lostHere) quant.verdict += " · re-buy after a loss in this market";
        // Signal A in shadow (bounce.minMove5Shadow): buy anyway, but say it would have skipped, for the tally.
        if (bounce.minMove5 !== undefined && signalAOff(bounce, bounceSide, context.trendCoins, context.nowMs ?? Date.now()) && context.move5 != null && (bounceSide === "up" ? context.move5 : -context.move5) < bounce.minMove5)
          quant.verdict += ` · signal A would skip (moved ${((bounceSide === "up" ? context.move5 : -context.move5) * 100).toFixed(3)}%${bounce.minMove5Shadow ? "" : `; off: ${context.trendCoins?.[bounceSide] ?? 0} coins trending ${bounceSide}`})`;
        if (bounce.skipAfterTrend && trendShadow(bounce.skipAfterTrend, context.nowMs ?? Date.now()) && context.prevEfficiency != null && context.prevEfficiency >= bounce.skipAfterTrend.efficiency)
          quant.verdict += ` · signal B would skip (previous window efficiency ${context.prevEfficiency.toFixed(2)})`;
      }
    }
  }
  let line = quantLine(readings, quant, null, coin);
  // A buy that filled only in part (the price moved as the order went out)
  // leaves a small position, and a held position used to stop all buying in
  // that market. While the same side is still a buy as if nothing were
  // held, top it up to the bet's size; a sale always comes first.
  const heldCostCents = position.side === "none" ? 0 : position.contracts * position.entryCents;
  let buyQuant = quant;
  let room = stakeCents;
  if (position.side !== "none") {
    room = Math.floor(stakeCents - heldCostCents);
    buyQuant =
      !quant.verdict.startsWith("SELL NOW") && room >= MIN_STAKE_CENTS
        ? analyse({ ...readings, held_side: "none", entry_cents: -1 }, [], stake, sigma ?? undefined, rules, recentDrift)
        : quant;
  }
  const buySide = buyQuant.verdict.startsWith("BUY UP") ? "up" : buyQuant.verdict.startsWith("BUY DOWN") ? "down" : null;
  const canBuy =
    !rules.manualMode &&
    !bounce &&
    buySide !== null && !quant.verdict.startsWith("SELL NOW") && (position.side === "none" || (position.side === buySide && room >= MIN_STAKE_CENTS));
  let signal = signalFor(readings, quant, stake);
  let order: Order | null = null;
  let refused: string | null = null;
  let edge: number | null = null;
  let depthNote: string | null = null;

  if (quant.verdict.startsWith("SELL NOW") && position.side !== "none" && position.contracts > 0) {
    const bid = position.side === "up" ? market.upBid : market.downBid;
    if (bid !== null && bid >= 1) {
      // In the last minute get out at nearly any price; otherwise never
      // below what holding is worth (sellAt).
      const floor = Math.max(1, Math.floor(bid) - SLIPPAGE_CENTS);
      const lastMinute = quant.verdict.includes("under a minute left") || quant.verdict.includes("cut the loss") || quant.verdict.includes("time's up");
      const locking = quant.verdict.includes("lock in the gain") || quant.verdict.includes("in profit with under a minute left");
      order = {
        ticker: market.ticker,
        outcome: position.side === "up" ? "yes" : "no",
        action: "sell",
        count: roundDown2(position.contracts),
        priceCents: locking
          ? Math.max(floor, Math.ceil(position.entryCents) + 1)
          : lastMinute || quant.sellAt === null
            ? floor
            : Math.max(floor, Math.min(Math.floor(bid), quant.sellAt)),
      };
    }
  } else if (bounce && bounceSide && position.side === "none") {
    // The bounce test's buy: a flat bet at the ask (up to 2 cents past it,
    // never past the band's top + 2), within what is on offer.
    const ask = (bounceSide === "up" ? market.upAsk : market.downAsk)!;
    const price = Math.ceil(ask);
    // Outside the morning the high filter's cap (68%) is a hard ceiling for the order too: Nov 30 11:09 PM an XRP Down
    // passed the filter at 67% and its order filled at 69% (+2 slippage).
    const limit = Math.max(price, Math.min(price + 2, (lateConf && bounce.confidence?.late ? bounce.confidence.late.toCents : bounce.toCents) + 2, highAskCap ?? Infinity));
    // How much: with minBetCents set, by the model's confidence (how far its
    // fair value for this side is over the ask): small when about fair, the
    // full bet only when clearly cheap.
    let size = bounce.betCents;
    if (bounce.minBetCents !== undefined && bounce.minBetCents < bounce.betCents) {
      const fairSide = quant.fairUp === null ? null : bounceSide === "up" ? 100 * quant.fairUp : 100 - 100 * quant.fairUp;
      const edgePts = fairSide === null ? 0 : fairSide - price;
      const share = Math.max(0, Math.min(1, edgePts / (bounce.fullEdgeCents ?? 10)));
      size = Math.round(bounce.minBetCents + (bounce.betCents - bounce.minBetCents) * share);
    }
    // Compounding: a share of the balance, so wins grow the next bet and losses shrink it.
    // High-confidence buys use their own level (bounce.highBetFraction, from high-confidence trades only) times
    // highScale, never more than highLevel.maxFraction of the balance (Level 4 = 8%).
    const highFrac = highConf && bounce.highBetFraction !== undefined && bounce.confidence?.highLevel ? Math.min(bounce.highBetFraction * bounce.confidence.highScale, bounce.confidence.highLevel.maxFraction) : null;
    if (highFrac !== null) size = Math.max(size, Math.round(balanceCents * highFrac));
    else if (bounce.betFraction !== undefined) size = Math.max(size, Math.round(balanceCents * bounce.betFraction));
    // The most per buy rises with the balance in steps (the rules' ceilingSteps), never past the hard ceiling.
    const steps = bounce.ceilingSteps;
    const ceiling = steps ? steps.filter(([from]) => balanceCents >= from).reduce((cap, [, c]) => c, steps[0]![1]) : HARD_MAX_STAKE_CENTS;
    // Strong signal (bounce.strongMove): a bigger bet when the coin itself moved clearly our way.
    const toward = context.move5 == null ? null : bounceSide === "up" ? context.move5 : -context.move5;
    // With bounce.confidence set, the confidence tier replaces the strong-move boost.
    const strongScale = highFrac !== null ? 1 : bounce.confidence ? (highConf ? bounce.confidence.highScale : medConf && bounce.confidence.medium ? bounce.confidence.medium.scale : bounce.confidence.lowScale) : bounce.strongMove && toward !== null && toward >= bounce.strongMove.min ? bounce.strongMove.scale : 1;
    // Losing streak (bounce.lossStreak): smaller bets right away after 2 or 3 losses in a row, back to full after a win.
    const streak = context.lossStreak ?? 0;
    const streakScale = bounce.lossStreak && streak >= 3 ? bounce.lossStreak.after3 : bounce.lossStreak && streak >= 2 ? bounce.lossStreak.after2 : 1;
    // Side and coin scales (bounce.sideScale / bounce.coinScale): smaller bets where the data says a side or coin loses.
    const sideScale = bounce.sideScale?.[bounceSide] ?? 1;
    const coinScale = bounce.coinScale?.[coin.toUpperCase()] ?? 1;
    // Low confidence with bounce.confidence.lowBetCents: a flat token bet (e.g. 10 cents) so the tier keeps producing live
    // data at almost no cost (the user, Nov 29: "if it's truly really low confidence we only bet cents like $0.10").
    // Losing streak (bounce.lossStreak.flatAfter): after that many real-size losses in a row, every tier drops to the
    // token bet until a win, so stacked losses cost cents and earlier profits don't evaporate (the user, Nov 29).
    // High confidence keeps its own size (the user, Nov 29: "at high confidence the next trade could be at level 5"):
    // its ladder already drops on high-confidence losses. The token-after-a-loss rule shrinks only the other tiers.
    const streakFlat =
      !highConf &&
      ((bounce.lossStreak?.flatAfter !== undefined && (context.lossStreak ?? 0) >= bounce.lossStreak.flatAfter) ||
        (bounce.lossStreak?.flatWhileUnderwater === true && context.openUnderwater === true));
    const lowFlat = bounce.confidence?.lowBetCents !== undefined && ((!highConf && !medConf) || streakFlat) ? Math.max(MIN_STAKE_CENTS, bounce.confidence.lowBetCents) + 2 : null; // +2: contracts round down to 0.01, so a bare 10c can land under the minimum stake
    // Medium confidence never climbs (the user, Nov 29: "only high confidence is tied to higher bets"): capped at
    // bounce.confidence.medium.maxFraction of the balance whatever the general level says.
    const medCap = medConf && bounce.confidence?.medium?.maxFraction !== undefined ? Math.round(balanceCents * bounce.confidence.medium.maxFraction) : Infinity;
    const betCents = lowFlat !== null ? Math.min(lowFlat, Math.floor(balanceCents)) : medCap !== Infinity ? Math.max(MIN_STAKE_CENTS + 2, Math.min(medCap, Math.round(Math.min(size * strongScale * sideScale * coinScale, ceiling, HARD_MAX_BOUNCE_BET_CENTS, Math.floor(balanceCents)) * busyScale * streakScale))) : Math.round(Math.min(size * strongScale * sideScale * coinScale, ceiling, HARD_MAX_BOUNCE_BET_CENTS, Math.floor(balanceCents)) * busyScale * streakScale);
    // Morning boost (rules.boostHours): high-confidence bets x highScale in those hours (3-9 AM: 17 of 18 high setups won
    // on the 60 h log, Nov 30). Level 9's 20% x 1.3 = 26% ("Level 12"); after a loss, Level 3's 9% x 1.3 = 11.7%.
    const boost = highConf && rules.boostHours && inBusyHours({ fromMinutePT: rules.boostHours.fromMinutePT, toMinutePT: rules.boostHours.toMinutePT, weekdaysOnly: false }, context.nowMs ?? Date.now()) ? rules.boostHours.highScale : 1;
    // The morning climb (boostHours.climbFraction, set each step from this window's high results): base + step per win,
    // capped; replaces the x highScale size while no high trade in the window has lost.
    const climbF = boost !== 1 ? rules.boostHours?.climbFraction ?? null : null;
    const climbCap = rules.boostHours?.climb?.max ?? 0.3;
    const betBoosted = boost === 1 ? betCents
      : climbF !== null ? Math.min(Math.round(balanceCents * climbF * sideScale * coinScale), Math.floor(balanceCents * climbCap), HARD_MAX_BOUNCE_BET_CENTS)
      : Math.min(Math.round(betCents * boost), Math.floor(balanceCents * 0.3), HARD_MAX_BOUNCE_BET_CENTS);
    // A coin on a live trial bets at most bounce.trialCoins.maxBetCents, whatever its tier says.
    const trialCap = isTrialCoin(bounce, coin, context.nowMs ?? Date.now()) ? bounce.trialCoins!.maxBetCents : lateConf && bounce.confidence?.late ? bounce.confidence.late.maxBetCents : againstConf && bounce.confidence?.against ? bounce.confidence.against.maxBetCents : Infinity;
    // The against-the-move trial bets its flat cap (not the low tier's token), so each trial trade is the same size.
    const agFlat = medConf && !addOnConf && bounce.confidence?.medium?.flatCents ? Math.min(bounce.confidence.medium.flatCents, Math.floor(balanceCents))
      : lateConf && bounce.confidence?.late ? Math.min(bounce.confidence.late.maxBetCents, Math.floor(balanceCents))
      : againstConf && bounce.confidence?.against ? Math.min(bounce.confidence.against.maxBetCents, Math.floor(balanceCents)) : null;
    let count = roundDown2((agFlat ?? Math.min(betBoosted, trialCap)) / limit);
    const levels = market.depth ? (bounceSide === "up" ? market.depth.up : market.depth.down) : null;
    if (levels) count = Math.min(count, roundDown2(onOfferUpTo(levels, limit)));
    const cost = Math.round(count * limit * 100) / 100;
    // Only the daily loss limit of the guards: the test is about price alone.
    const guard = context.blocked ?? buyGuard({ ...rules, onlyWithTrend: false, noBuyHoursET: null }, bounceSide, recentDrift, context.nowMs ?? Date.now(), context.dayProfitCents ?? null);
    if (guard) refused = guard;
    // A 1-cent test (trial cap of 5 cents or less, Nov 30 "as low as we can go") is exempt from the 10-cent minimum.
    else if (count < 0.01 || cost < (trialCap <= 5 ? 0.3 : MIN_STAKE_CENTS)) refused = "nothing worth buying is on offer at that price";
    else if (day.buys >= limits.maxTradesPerDay) refused = `today's ${limits.maxTradesPerDay} buys are used`;
    else if (day.spentCents + cost > limits.maxSpentCentsPerDay)
      refused = `it would pass today's $${(limits.maxSpentCentsPerDay / 100).toFixed(2)} spending limit`;
    else if (cost > balanceCents) refused = "the balance can't cover it";
    else {
      order = { ticker: market.ticker, outcome: bounceSide === "up" ? "yes" : "no", action: "buy", count, priceCents: limit };
      // The against-the-move trial holds to the close too (Nov 30 7:05 PM: its BTC Up bought with 598 s left wasn't
      // marked, read as a medium position on the next step and was cut at -30%).
      if (highConf || againstConf || lateConf) markHighBuy(market.ticker, bounceSide!, context.nowMs ?? Date.now());
      // Ranks coins when several qualify: the cheaper, the more room to bounce.
      edge = (bounce.toCents - price + 1) / 100;
    }
  } else if (canBuy) {
    const up = buyQuant.verdict.startsWith("BUY UP");
    const ask = up ? market.upAsk : market.downAsk;
    const guard = context.blocked ?? buyGuard(rules, up ? "up" : "down", recentDrift, context.nowMs ?? Date.now(), context.dayProfitCents ?? null);
    if (guard) refused = guard;
    else if (ask !== null && ask >= 1) {
      const price = Math.ceil(ask);
      const fair = buyQuant.fairUp === null ? 0 : up ? 100 * buyQuant.fairUp : 100 - 100 * buyQuant.fairUp;
      const kelly = kellyCents(fair, price, balanceCents, rules.kellyFraction);
      // Topping up counts what is already held against the bet's size.
      const betCents = Math.min(room, kelly - heldCostCents);
      // The order's limit: a few cents past the ask for the price to move,
      // never past the most worth paying. Fills happen at the best prices
      // on offer, so it usually costs the ask; the count keeps the bet
      // within its size even at the limit.
      // When the ask is already at the most worth paying, a one-cent move
      // as the order goes out cancels it (most missed buys looked like
      // that). Allow a little more, as long as even that price keeps half
      // the required return; the order still fills at the best price on offer.
      const strict = (up ? buyQuant.buyUpMax : buyQuant.buyDownMax) ?? price;
      const loose = maxBuy(fair, betCents / 100, { ...rules, minReturn: rules.minReturn / 2 });
      const most = Math.max(strict, loose ?? strict);
      const limit = Math.max(price, Math.min(price + SLIPPAGE_CENTS, most));
      let count = roundDown2(betCents / limit);
      // Never ask for more than is on offer up to the limit: past that the
      // order fills only in part, or at worse prices than the edge allows.
      const levels = market.depth ? (up ? market.depth.up : market.depth.down) : null;
      if (levels) {
        const available = roundDown2(onOfferUpTo(levels, limit));
        if (available < count) {
          count = available;
          depthNote = `only ${available} contracts are on offer up to ${limit}¢, so the bet is $${((count * limit) / 100).toFixed(2)}`;
        }
      }
      const cost = Math.round(count * limit * 100) / 100;
      if (betCents < MIN_STAKE_CENTS)
        refused = `the edge only justifies a $${(Math.max(kelly, 0) / 100).toFixed(2)} bet, under the $${(MIN_STAKE_CENTS / 100).toFixed(2)} minimum`;
      else if (expectedReturn(fair, price, betCents / 100) < rules.minReturn)
        refused = `at a $${(betCents / 100).toFixed(2)} bet, Kalshi's rounded-up fees eat the edge`;
      else if (count < 0.01) refused = depthNote ? "nothing is on offer at a price worth paying" : "the buy amount is too small for one hundredth of a contract";
      else if (depthNote && count * limit < MIN_STAKE_CENTS) refused = `${depthNote}, under the $${(MIN_STAKE_CENTS / 100).toFixed(2)} minimum`;
      else if (day.buys >= limits.maxTradesPerDay) refused = `today's ${limits.maxTradesPerDay} buys are used`;
      else if (day.spentCents + cost > limits.maxSpentCentsPerDay)
        refused = `it would pass today's $${(limits.maxSpentCentsPerDay / 100).toFixed(2)} spending limit`;
      else if (cost > balanceCents) refused = "the balance can't cover it";
      else {
        order = { ticker: market.ticker, outcome: up ? "yes" : "no", action: "buy", count, priceCents: limit };
        edge = expectedReturn(fair, price, betCents / 100);
        // The signal names the sized bet, not the cap.
        signal = signalFor(readings, buyQuant, betCents / 100);
      }
    }
  }
  if (refused) signal = null;
  // A buy refused after the verdict was written (daily loss limit, spending limit, balance...) must not still read "BUY":
  // Nov 30 9:45-10:45 PM PT the daily loss limit blocked every buy for an hour while the log said "BUY DOWN ..." and the
  // checks took it for a missed order. Say what blocked it, and what it would have bought.
  if (!order && refused && quant.verdict.startsWith("BUY")) {
    const was = quant.verdict;
    quant.verdict = `NO BUY: ${refused} (setup: ${was.replace(/^BUY /, "would buy ")})`;
    line = line.replace(was, quant.verdict);
  }
  return { readings, quant, line, signal, order, refused, position, dust, edge, depthNote };
}

// --- Exchange prices --------------------------------------------------------

async function json<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return (await res.json()) as T;
}

/** ZEC's price now: the average of Coinbase's and Kraken's mid prices (Kalshi settles on an index of such exchanges). */
export async function zecSpot(): Promise<number> {
  const results = await Promise.allSettled([
    json<{ bid: string; ask: string }>("https://api.exchange.coinbase.com/products/ZEC-USD/ticker").then(
      (t) => (Number(t.bid) + Number(t.ask)) / 2,
    ),
    json<{ result: Record<string, { a: string[]; b: string[] }> }>("https://api.kraken.com/0/public/Ticker?pair=ZECUSD").then(
      (t) => {
        const v = Object.values(t.result)[0]!;
        return (Number(v.a[0]) + Number(v.b[0])) / 2;
      },
    ),
  ]);
  const prices = results.flatMap((r) => (r.status === "fulfilled" && r.value > 0 ? [r.value] : []));
  if (prices.length === 0) throw new Error("no exchange price for ZEC right now");
  return prices.reduce((a, b) => a + b, 0) / prices.length;
}

/**
 * ZEC's volatility per square-root second, from the last hour of one-minute
 * Coinbase candles, recent minutes weighted more (half-life 20 minutes).
 */
export function sigmaFromCloses(closesNewestFirst: number[]): number | null {
  const closes = [...closesNewestFirst].reverse();
  let num = 0;
  let den = 0;
  for (let i = 1; i < closes.length; i++) {
    const r = Math.log(closes[i]! / closes[i - 1]!);
    if (!Number.isFinite(r)) continue;
    const age = closes.length - 1 - i;
    const w = Math.pow(0.5, age / 20);
    num += w * r * r;
    den += w;
  }
  if (den === 0 || closes.length < 15) return null;
  return Math.sqrt(num / den / 60);
}

/** One-minute closes, newest first: [start time (unix s), close]. */
export type Closes = [number, number][];
/** One-minute candles' [start, low, high], newest first. */
export type Ranges = [number, number, number][];

/**
 * The bot's own exchange prices (every ~2 s tick, while the server stays warm), per product. Fix, Nov 29 12:50 UTC:
 * the calm check read Coinbase's 1-minute candles, which lag and can show a half-built minute, so SOL Up was bought
 * as "high confidence" at 12:50 after a 7 bp rise and an 11 bp swing in the minute before (bought 67%, cut at 38%).
 */
const SPOT_HIST = new Map<string, [number, number][]>();
/** Own prices are kept 20 minutes: the calm check needs 2, the 15-minute direction falls back on them (see ownPriceAt). */
const SPOT_KEEP_MS = 1_200_000;
/** The bot's own price at about `ms` (the latest sample at or before it, at most 60 s older); null if none. */
export function ownPriceAt(product: string, ms: number): number | null {
  const h = SPOT_HIST.get(product) ?? [];
  for (let i = h.length - 1; i >= 0; i--) if (h[i]![0] <= ms) return ms - h[i]![0] <= 60_000 ? h[i]![1] : null;
  return null;
}
/** The bot's own recorded price nearest before `ms`, if it is at most tolMs older than `ms`. */
export function priceNear(product: string, ms: number, tolMs: number): number | null {
  const h = SPOT_HIST.get(product) ?? [];
  for (let i = h.length - 1; i >= 0; i--) if (h[i]![0] <= ms) return ms - h[i]![0] <= tolMs ? h[i]![1] : null;
  return null;
}
/** High-confidence buys made by this server copy (ticker|side -> when), so their positions hold to the close. */
const HIGH_BUYS = new Map<string, number>();
export function markHighBuy(ticker: string, side: "up" | "down", ms: number): void {
  for (const [k, t] of HIGH_BUYS) if (ms - t > 1_800_000) HIGH_BUYS.delete(k);
  HIGH_BUYS.set(`${ticker}|${side}`, ms);
}
export function clearHighBuys(): void {
  HIGH_BUYS.clear();
}
/**
 * Whether a held position was a high-confidence buy. Two sources, so a restart doesn't lose it: this copy's own record
 * of the buy, or the fill time from Kalshi (heldSeconds): bought with HIGH_ENTRY_MAX_LEFT s or less left means high,
 * since only high confidence buys under 10 minutes (medium decides at 600 s+, and a fee-free buy can fill up to ~10 s
 * later, so 590-600 s is left to the record). Unknown (no record, no fill time) = not high: the normal exits apply.
 */
export const HIGH_ENTRY_MAX_LEFT = 590;
/** Whether `coin` is on a live trial now (bounce.trialCoins, until its end time): it may buy, at a capped size. */
export function isTrialCoin(bounce: { trialCoins?: { coins: string[]; until: string } } | null | undefined, coin: string, nowMs: number): boolean {
  const tc = bounce?.trialCoins;
  return !!tc && tc.coins.includes(coin.toUpperCase()) && nowMs < Date.parse(tc.until);
}
/**
 * Trial auto-drop (bounce.trialCoins.autoDrop; the user, Nov 29: make the hourly keep/drop decisions automatic): the
 * trial's coins in two groups, 15-minute coins and hourly markets; a group whose trades since `since` (low-confidence
 * token bets left out) number minTrades or more and lose money in total stops buying. Returns the coins still trading. Pure.
 */
export function trialCoinsStillOn(tc: { coins: string[]; autoDrop?: { minTrades: number; since: string } }, trades: { ticker: string; openedAt: string; profitCents: number; tier?: string }[]): string[] {
  if (!tc.autoDrop) return tc.coins;
  const ad = tc.autoDrop;
  const groups = [COINS.filter((c) => tc.coins.includes(c.coin) && !c.hourly), COINS.filter((c) => tc.coins.includes(c.coin) && c.hourly)];
  const off = new Set<string>();
  for (const g of groups) {
    const mine = trades.filter((t) => t.openedAt >= ad.since && t.tier !== "low" && g.some((c) => t.ticker.startsWith(`${c.series}-`)));
    if (mine.length >= ad.minTrades && mine.reduce((s, t) => s + t.profitCents, 0) < 0) for (const c of g) off.add(c.coin);
  }
  return tc.coins.filter((c) => !off.has(c));
}
/** Whether a ticker belongs to a trial coin (active or not): its trades are kept out of the other coins' streaks and levels. */
export function isTrialTicker(bounce: { trialCoins?: { coins: string[] } } | null | undefined, ticker: string): boolean {
  const tc = bounce?.trialCoins;
  return !!tc && COINS.some((c) => tc.coins.includes(c.coin) && ticker.startsWith(`${c.series}-`));
}

export function isHighPosition(ticker: string, side: "up" | "down" | "none", secondsLeft: number, heldSeconds: number | null | undefined, nowMs: number, maxEntryLeft = HIGH_ENTRY_MAX_LEFT): boolean {
  if (side === "none") return false;
  const t = HIGH_BUYS.get(`${ticker}|${side}`);
  if (t !== undefined && nowMs - t <= 1_800_000) return true;
  return heldSeconds !== null && heldSeconds !== undefined && heldSeconds >= 0 && secondsLeft + heldSeconds <= maxEntryLeft;
}
export function recordSpot(product: string, ms: number, spot: number): void {
  const h = SPOT_HIST.get(product) ?? [];
  if (!h.length || ms > h[h.length - 1]![0]) h.push([ms, spot]);
  while (h.length && h[0]![0] < ms - SPOT_KEEP_MS) h.shift();
  SPOT_HIST.set(product, h);
}
export function clearSpotHistory(): void {
  SPOT_HIST.clear();
  QUIET.clear();
}

/** Whether the bot's own prices for `product` reach back a full minute (a sample 60-120 s old, 5+ samples). */
export function spotHistoryCovers(product: string, nowMs: number): boolean {
  const h = (SPOT_HIST.get(product) ?? []).filter(([t]) => t >= nowMs - 120_000 && t <= nowMs);
  return h.length >= 5 && h.some(([t]) => t <= nowMs - 60_000);
}

/** Largest gap allowed between this copy's prices inside the last minute for the calm check to trust its swing. */
export const CALM_MAX_GAP_MS = 8_000;
/**
 * Whether this server copy's prices cover the last minute DENSELY: it reaches back a full minute and no two prices in
 * [now-60 s, now] are more than CALM_MAX_GAP_MS apart. Found Nov 29 10:52 AM PT (XRP Up 64%): the bot runs as several
 * server copies, each with its own price history; one copy logged "swung 5.8 bp" and 2 s later another, with a sparse
 * history that missed the minute's high and low, called the same minute calm and bought. A sparse copy now backfills
 * from Coinbase's trades, and if still sparse the swing is unknown (not high confidence).
 */
export function spotHistoryDense(product: string, nowMs: number): boolean {
  if (!spotHistoryCovers(product, nowMs)) return false;
  const h = SPOT_HIST.get(product) ?? [];
  const base = [...h].reverse().find(([t]) => t <= nowMs - 60_000);
  const pts = [base![0], ...h.filter(([t]) => t > nowMs - 60_000 && t <= nowMs).map(([t]) => t), nowMs];
  const q = QUIET.get(product);
  for (let i = 1; i < pts.length; i++) {
    const a = Math.max(pts[i - 1]!, nowMs - 60_000);
    const b = pts[i]!;
    if (b - a <= CALM_MAX_GAP_MS) continue;
    // A longer gap is fine only inside a stretch Coinbase's own trade record covers completely: nobody traded then,
    // so the price didn't move (the user, Nov 29 1:00 PM: "why don't we do this then see what happens").
    if (q && a >= q.from && b <= q.to + CALM_MAX_GAP_MS) continue;
    return false;
  }
  return true;
}
const BACKFILL_AT = new Map<string, number>();
/**
 * Per coin, the stretch [from, to] that one fetch of Coinbase's recent trades covered with no hole: from its oldest trade
 * to the moment it was fetched. Recorded only when that reaches back past the last minute, so a gap between trades in it
 * is real quiet (no trades), not missing data. XRP/ETH often go 15-20 s without a trade, which made a fresh copy's calm
 * reading "unknown" (15 times on Nov 29, none of them a lost trade).
 */
const QUIET = new Map<string, { from: number; to: number }>();

/**
 * Fills the bot's own price history from Coinbase's recent trades when it doesn't cover the last minute (a fresh server
 * copy starts with none; found Nov 29 13:08 UTC: XRP showed "swing unknown" twice right after a restart, because the
 * 1-minute candles lag a few minutes and gave no fallback). Trades: newest first, [{ time, price }].
 */
export function backfillSpotHistory(product: string, trades: { time: string; price: string }[], nowMs: number): void {
  const add: [number, number][] = trades
    .map((t) => [Date.parse(t.time), Number(t.price)] as [number, number])
    .filter(([t, p]) => Number.isFinite(t) && p > 0 && t >= nowMs - 150_000 && t <= nowMs)
    .sort((a, b) => a[0] - b[0]);
  const times = trades.map((t) => Date.parse(t.time)).filter((t) => Number.isFinite(t) && t <= nowMs);
  if (times.length && Math.min(...times) <= nowMs - 60_000) QUIET.set(product, { from: Math.min(...times), to: nowMs });
  if (!add.length) return;
  const merged = [...add, ...(SPOT_HIST.get(product) ?? [])].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const x of merged) if (!out.length || x[0] > out[out.length - 1]![0]) out.push(x);
  SPOT_HIST.set(product, out.filter(([t]) => t >= nowMs - SPOT_KEEP_MS));
}

/**
 * The last minute's move (log, signed) and swing (log high/low), for the high-confidence calm check. Uses the bot's own
 * prices when they cover the last minute (a sample 50-120 s old); the move is then the larger of that and the candle
 * reading. Without that history, falls back to the candles: moveSince for the move, the high/low of the candles that
 * started in the last 2 minutes for the swing (null when none).
 */
export function calmReading(product: string, spot: number, info: { closes: Closes; ranges?: Ranges }, nowMs = Date.now()): { move1: number | null; range1: number | null } {
  const candleMove = moveSince(spot, info.closes, 1, nowMs);
  const h = (SPOT_HIST.get(product) ?? []).filter(([t]) => t >= nowMs - 120_000 && t <= nowMs);
  const base = [...h].reverse().find(([t]) => t <= nowMs - 60_000);
  if (base && base[0] >= nowMs - 120_000 && h.length >= 5 && spotHistoryDense(product, nowMs)) {
    const own = Math.log(spot / base[1]);
    const lastMin = h.filter(([t]) => t >= nowMs - 60_000).map(([, v]) => v).concat(spot);
    const range1 = Math.log(Math.max(...lastMin) / Math.min(...lastMin));
    const move1 = candleMove !== null && Math.abs(candleMove) > Math.abs(own) ? candleMove : own;
    return { move1, range1 };
  }
  // No fallback to the candles any more (Nov 29 15:51 UTC, BTC Up -$0.79 at Level 3: own prices didn't reach a minute
  // back on that server copy, the lagging candles read calm while BTC had moved 3.1 bp; the same source caused the 12:07
  // and 12:50 misses). Without the bot's own last minute, the move and swing are unknown, so it isn't high confidence.
  void info;
  return { move1: null, range1: null };
}

/**
 * A coin's volatility and recent closes from Coinbase's one-minute candles,
 * kept 30 seconds (while the server stays warm): an hour of candles barely
 * moves in that time, and six coins a second would strain Coinbase's limit.
 * The candles lag a few minutes, so they never give the price.
 */
export async function candleInfo(product: string, now = Date.now()): Promise<{ sigma: number | null; closes: Closes; ranges?: Ranges }> {
  const cached = SIGMA_CACHE.get(product);
  if (cached && now - cached.at < SIGMA_TTL_MS) return cached;
  try {
    const candles = await json<number[][]>(`https://api.exchange.coinbase.com/products/${product}/candles?granularity=60`);
    const closes: Closes = candles.slice(0, 120).map((c) => [c[0]!, c[4]!]);
    const ranges: Ranges = candles.slice(0, 5).map((c) => [c[0]!, c[1]!, c[2]!]);
    const info = { at: now, sigma: sigmaFromCloses(closes.slice(0, 61).map((c) => c[1])), closes, ranges };
    SIGMA_CACHE.set(product, info);
    return info;
  } catch {
    // A failed read keeps the last good candles for up to 10 minutes rather than none (none = direction unknown).
    if (cached && now - cached.at < 600_000) return cached;
    return { sigma: null, closes: [] };
  }
}

/**
 * A coin's price now when the full read (coinbaseSpotSigma) failed: the bot's own price from the last 10 s, else Kraken's
 * mid price (Dec 19, 2026: after promoted rules began skipping buys with no coin price, no live buy went in for 80 min).
 */
export async function spotFallback(product: string, now = Date.now()): Promise<number | null> {
  const own = priceNear(product, now, 10_000);
  if (own !== null && own > 0) return own;
  const pair = `${product.split("-")[0]}USD`;
  const k = await json<{ result?: Record<string, { a: string[]; b: string[] }> }>(`https://api.kraken.com/0/public/Ticker?pair=${pair}`).catch(() => null);
  const r = k?.result ? Object.values(k.result)[0] : undefined;
  const mid = r ? (Number(r.a[0]) + Number(r.b[0])) / 2 : NaN;
  if (!(mid > 0)) return null;
  recordSpot(product, now, mid);
  return mid;
}

/** The close of the candle that started at or just before `unix`; null if none is near. */
export function closeAt(closes: Closes, unix: number): number | null {
  for (const [t, c] of closes) if (t <= unix) return unix - t <= 180 ? c : null;
  return null;
}

/** The coin's recent direction: log change per second from `minutes` ago to `spot`. */
/** Whether nowMs falls in the busy hours (Pacific time). Pure. */
/** When each held position first fell to the soft loss cut (cutGrace), by position. */
const CUT_SINCE = new Map<string, number>();
/**
 * Whether the loss cut should sell now. Without cutGrace: yes (the bid is at the cut).
 * With cutGrace: at once at the hard stop; otherwise only once the bid has stayed at or
 * under the cut for graceSeconds (a bounce back above it starts the wait over).
 */
export function cutDue(rules: Rules, position: Position, bid: number, nowMs: number, key?: string): boolean {
  const g = rules.cutGrace;
  if (!g) return true;
  if (bid <= position.entryCents * (1 - g.hardPct)) return true;
  const k = key ?? `${position.side}|${position.contracts}|${Math.round(position.entryCents * 100)}`;
  const since = CUT_SINCE.get(k);
  if (since === undefined) {
    if (CUT_SINCE.size > 100) CUT_SINCE.clear();
    CUT_SINCE.set(k, nowMs);
    return g.graceSeconds <= 0;
  }
  return nowMs - since >= g.graceSeconds * 1000;
}
/** Seconds since a position's grace timer started, or null if none is running (also shows if the timer was lost). */
export function cutWaited(position: Position, nowMs: number, key?: string): number | null {
  const since = CUT_SINCE.get(key ?? `${position.side}|${position.contracts}|${Math.round(position.entryCents * 100)}`);
  return since === undefined ? null : (nowMs - since) / 1000;
}
/** Marks a position as being held for the $1 payout (kept with the grace timers, so it survives between steps). */
export function holdMark(key: string, nowMs: number): void {
  if (!CUT_SINCE.has(key)) CUT_SINCE.set(key, nowMs);
}
export function isHeld(key: string): boolean {
  return CUT_SINCE.has(key);
}
/** The grace timers, so the server can keep them between steps (it may run each step on a fresh instance). */
export function cutTimerGet(key: string): number | undefined {
  return CUT_SINCE.get(key);
}
/** Restore a grace timer saved by an earlier step, unless this instance already has it. */
export function cutTimerSeed(key: string, sinceMs: number): void {
  if (!CUT_SINCE.has(key) && Number.isFinite(sinceMs)) CUT_SINCE.set(key, sinceMs);
}
/** Forget a position's grace timer once its bid is back above the reset level (cutGrace.resetPct, else the cut). */
export function cutRecovered(position: Position, key?: string): void {
  CUT_SINCE.delete(key ?? `${position.side}|${position.contracts}|${Math.round(position.entryCents * 100)}`);
}

/** Whether signal B only notes (shadow) right now: shadow unless inside its live hours, when set. */
export function trendShadow(s: { shadow: boolean; liveFromMinutePT?: number; liveToMinutePT?: number }, nowMs: number): boolean {
  if (s.liveFromMinutePT !== undefined && s.liveToMinutePT !== undefined)
    return !inBusyHours({ fromMinutePT: s.liveFromMinutePT, toMinutePT: s.liveToMinutePT, weekdaysOnly: false }, nowMs);
  return s.shadow;
}

export function inBusyHours(b: { fromMinutePT: number; toMinutePT: number; weekdaysOnly: boolean }, nowMs: number): boolean {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hourCycle: "h23", weekday: "short", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(nowMs))
      .map((p) => [p.type, p.value]),
  );
  if (b.weekdaysOnly && (parts["weekday"] === "Sat" || parts["weekday"] === "Sun")) return false;
  const m = Number(parts["hour"]) * 60 + Number(parts["minute"]);
  // A window that runs past midnight (from > to, e.g. 8 PM-8 AM) is in when the time is after `from` or before `to`.
  return b.fromMinutePT <= b.toMinutePT ? m >= b.fromMinutePT && m < b.toMinutePT : m >= b.fromMinutePT || m < b.toMinutePT;
}

export function recentDrift(spot: number, closes: Closes, minutes: number, nowMs = Date.now()): number {
  return driftPerSecond(spot, closeAt(closes, Math.floor(nowMs / 1000) - minutes * 60), minutes);
}

/** Another coin's price (Coinbase's live ticker, the middle of bid and ask), volatility and recent direction. */
export async function coinbaseSpotSigma(
  product: string,
  now = Date.now(),
  trendMinutes = RULES.trendMinutes,
): Promise<{ spot: number; sigma: number | null; drift: number; driftKnown: boolean; move5: number | null; move1: number | null; range1: number | null }> {
  const [ticker, info] = await Promise.all([
    json<{ bid: string; ask: string }>(`https://api.exchange.coinbase.com/products/${product}/ticker`),
    candleInfo(product, now),
  ]);
  const spot = (Number(ticker.bid) + Number(ticker.ask)) / 2;
  if (!(spot > 0)) throw new Error(`no exchange price for ${product} right now`);
  recordSpot(product, now, spot);
  // A copy whose own prices don't cover the last minute densely (a restart, or few of the steps reaching this copy) fills
  // it from Coinbase's recent trades; at most every 4 s per coin per copy, to stay well under Coinbase's rate limit.
  if (!spotHistoryDense(product, now) && now - (BACKFILL_AT.get(product) ?? 0) >= 4_000) {
    BACKFILL_AT.set(product, now);
    const trades = await json<{ time: string; price: string }[]>(`https://api.exchange.coinbase.com/products/${product}/trades?limit=1000`).catch(() => []);
    backfillSpotHistory(product, Array.isArray(trades) ? trades : [], now);
  }
  const { move1, range1 } = calmReading(product, spot, info, now);
  // Fix, Nov 29 14:16 UTC: a missing candle read made the 15-minute direction 0 ("moving nowhere") and skipped the coin;
  // 93 of 127 such skips in 24 h were coins that had moved. Fall back on the bot's own prices when the candles have none.
  const sec = Math.floor(now / 1000);
  let then15 = closeAt(info.closes, sec - trendMinutes * 60) ?? ownPriceAt(product, now - trendMinutes * 60_000);
  if (then15 === null) {
    // Last resort (Nov 29 15:03, XRP "direction unknown" 3x after a restart: candles failed and own prices reached back
    // only ~12 min): ask Coinbase for just that one minute's candle.
    const t0 = sec - trendMinutes * 60 - 60;
    const one = await json<number[][]>(`https://api.exchange.coinbase.com/products/${product}/candles?granularity=60&start=${new Date(t0 * 1000).toISOString()}&end=${new Date((t0 + 120) * 1000).toISOString()}`).catch(() => [] as number[][]);
    then15 = Array.isArray(one) ? closeAt(one.map((c) => [c[0]!, c[4]!] as [number, number]).sort((a, b) => b[0] - a[0]), sec - trendMinutes * 60) : null;
  }
  const then5 = closeAt(info.closes, sec - 300) ?? ownPriceAt(product, now - 300_000);
  return { spot, sigma: info.sigma, drift: driftPerSecond(spot, then15, trendMinutes), driftKnown: then15 !== null && then15 > 0, move5: then5 && then5 > 0 ? Math.log(spot / then5) : null, move1, range1 };
}

/** Log change of the coin's price over the last `minutes` (from Coinbase 1-minute closes); null when unknown. */
/** Signal A is off when in shadow, or (minMove5OffInTrend) while enough coins move the same way: a market-wide trend, where it blocked winners. */
export function signalAOff(
  bounce: { minMove5Shadow?: boolean; minMove5OffInTrend?: { coins: number; move: number; alwaysOnFromMinutePT?: number; alwaysOnToMinutePT?: number } },
  side: "up" | "down",
  trend?: { up: number; down: number },
  nowMs = Date.now(),
): boolean {
  if (bounce.minMove5Shadow) return true;
  const mt = bounce.minMove5OffInTrend;
  if (!mt || !trend || trend[side] < mt.coins) return false;
  // Hours when signal A always applies (the weak early-morning stretch in the replay).
  if (mt.alwaysOnFromMinutePT !== undefined && mt.alwaysOnToMinutePT !== undefined) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(nowMs)).map((x) => [x.type, x.value]));
    const mins = Number(p["hour"]) * 60 + Number(p["minute"]);
    if (mins >= mt.alwaysOnFromMinutePT && mins < mt.alwaysOnToMinutePT) return false;
  }
  return true;
}

/** High confidence (bounce.confidence): the side the coin moves toward, with minSecondsLeft-maxSecondsLeft left and the last minute's move at most maxMove1 (no spike). */
/** Why a buy in the high-confidence window isn't high confidence, for the verdict (so checks can see the real blocker). */
export function highSkipReason(bounce: Bounce, side: "up" | "down" | null, secondsLeft: number, move1: number | null | undefined, range1?: number | null): string {
  const c = bounce.confidence;
  if (!c || secondsLeft < c.minSecondsLeft || secondsLeft > c.maxSecondsLeft) return "";
  if (side === null) return `; not high confidence: no ${bounce.fromCents}-${bounce.toCents}¢ price on the side the coin moves toward`;
  if (move1 == null) return "; not high confidence: last-minute move unknown";
  if (Math.abs(move1) <= c.maxMove1 && c.maxRange1 !== undefined)
    return range1 == null ? "; not high confidence: last-minute swing unknown" : `; not high confidence: swung ${(range1 * 1e4).toFixed(1)} bp in the last minute (calm is ${(c.maxRange1 * 1e4).toFixed(1)} or less)`;
  return `; not high confidence: moved ${(Math.abs(move1) * 1e4).toFixed(1)} bp in the last minute (calm is ${(c.maxMove1 * 1e4).toFixed(1)} or less)`;
}

export function isHighConfidence(bounce: Bounce, side: "up" | "down" | null, secondsLeft: number, move1: number | null | undefined, range1?: number | null): boolean {
  const c = bounce.confidence;
  return !!c && side !== null && secondsLeft >= c.minSecondsLeft && secondsLeft <= c.maxSecondsLeft && move1 != null && Math.abs(move1) <= c.maxMove1 && (c.maxRange1 === undefined || (range1 != null && range1 <= c.maxRange1));
}

/** Medium confidence (bounce.confidence.medium): minSecondsLeft-maxSecondsLeft left, the previous window ended on this side, and the coin moved less than maxMove5 toward it in 5 minutes. */
export function isMediumConfidence(bounce: Bounce, side: "up" | "down" | null, secondsLeft: number, move5: number | null | undefined, prevSide: "up" | "down" | null | undefined): boolean {
  const m = bounce.confidence?.medium;
  if (!m || side === null || move5 == null || !prevSide) return false;
  const toward = side === "up" ? move5 : -move5;
  return secondsLeft >= m.minSecondsLeft && secondsLeft <= m.maxSecondsLeft && prevSide === side && toward < m.maxMove5;
}

/**
 * Log change from at least `minutes` ago to `spot`: compares with the close of the 1-minute candle that ENDED at or
 * before then (price between `minutes` and `minutes`+1 ago). Fix, Nov 29: the 1-minute "calm" check used moveOver,
 * whose candle closes at the end of its minute, so "1 minute ago" could be seconds old and a spike inside the current
 * minute looked calm (BTC Up KXBTC15M-26NOV290715-15 bought at 67% after a 39% -> 71% jump, cut 38 s later).
 */
export function moveSince(spot: number, closes: Closes, minutes: number, nowMs = Date.now()): number | null {
  const then = closeAt(closes, Math.floor(nowMs / 1000) - (minutes + 1) * 60);
  return then && then > 0 && spot > 0 ? Math.log(spot / then) : null;
}

export function moveOver(spot: number, closes: Closes, minutes: number, nowMs = Date.now()): number | null {
  const then = closeAt(closes, Math.floor(nowMs / 1000) - minutes * 60);
  return then && then > 0 && spot > 0 ? Math.log(spot / then) : null;
}

const SIGMA_TTL_MS = 30_000;
const SIGMA_CACHE = new Map<string, { at: number; sigma: number | null; closes: Closes; ranges?: Ranges }>();

export async function zecSigma(): Promise<number | null> {
  const candles = await json<number[][]>("https://api.exchange.coinbase.com/products/ZEC-USD/candles?granularity=60");
  return sigmaFromCloses(candles.slice(0, 61).map((c) => c[4]!));
}

// --- Kalshi account ---------------------------------------------------------

type RawPosition = { ticker: string; position_fp?: string; market_exposure_dollars?: string; fees_paid_dollars?: string };

/** The position in one market: side, contracts, and the average price paid. */
export async function position(creds: KalshiCredentials, ticker: string): Promise<Position> {
  const r = await kalshi<{ market_positions?: RawPosition[] }>(creds, "GET", `/portfolio/positions?ticker=${encodeURIComponent(ticker)}`);
  return positionFrom((r.market_positions ?? []).find((m) => m.ticker === ticker));
}

/** Every open position, by market ticker. */
export async function positions(creds: KalshiCredentials): Promise<Map<string, Position>> {
  const r = await kalshi<{ market_positions?: RawPosition[] }>(creds, "GET", "/portfolio/positions?count_filter=position&limit=1000");
  const out = new Map<string, Position>();
  for (const p of r.market_positions ?? []) {
    const pos = positionFrom(p);
    if (pos.side !== "none") out.set(p.ticker, pos);
  }
  return out;
}

export function positionFrom(p: RawPosition | undefined): Position {
  const signed = Number(p?.position_fp ?? 0);
  if (!p || !Number.isFinite(signed) || Math.abs(signed) < 0.01) return { side: "none", contracts: 0, entryCents: 0 };
  const contracts = Math.abs(signed);
  const exposure = Number(p.market_exposure_dollars ?? 0);
  const fees = Number(p.fees_paid_dollars ?? 0);
  return {
    side: signed > 0 ? "up" : "down",
    contracts,
    entryCents: contracts > 0 ? (exposure * 100) / contracts : 0,
    // What the position cost, fees included (cents).
    costCents: Math.round((exposure + (Number.isFinite(fees) ? fees : 0)) * 10000) / 100,
  };
}

type Fill = {
  count_fp?: string;
  yes_price_dollars?: string;
  no_price_dollars?: string;
  outcome_side?: "yes" | "no";
  book_side?: "bid" | "ask";
  action?: "buy" | "sell";
  side?: "yes" | "no";
};

/** Whether a fill bought (YES bid = buy yes; YES ask on the no side = buy no). */
export function fillIsBuy(f: Fill): boolean {
  if (f.action) return f.action === "buy";
  const outcome = f.outcome_side ?? f.side;
  return (outcome === "yes" && f.book_side === "bid") || (outcome === "no" && f.book_side === "ask");
}

/** Buys and money spent on buys since `sinceSec` (the start of the user's day). */
export async function today(creds: KalshiCredentials, sinceSec: number): Promise<Day> {
  const r = await kalshi<{ fills?: Fill[] }>(creds, "GET", `/portfolio/fills?min_ts=${Math.floor(sinceSec)}&limit=1000`);
  let buys = 0;
  let spentCents = 0;
  for (const f of r.fills ?? []) {
    if (!fillIsBuy(f)) continue;
    buys++;
    const outcome = f.outcome_side ?? f.side;
    const price = Number(outcome === "no" ? f.no_price_dollars : f.yes_price_dollars);
    spentCents += Number(f.count_fp ?? 0) * price * 100;
  }
  return { buys, spentCents: Math.round(spentCents * 100) / 100 };
}

/**
 * The V2 order body for an order: the book is the YES side only, so buying
 * YES is a bid at the YES price, buying NO is an ask at 100 minus the NO
 * price, and selling is the reverse.
 */
export function orderBody(order: Order, clientOrderId: string) {
  const yesSide = order.outcome === "yes";
  const bid = (order.action === "buy") === yesSide;
  const yesPriceCents = yesSide ? order.priceCents : 100 - order.priceCents;
  return {
    ticker: order.ticker,
    side: bid ? "bid" : "ask",
    count: order.count.toFixed(2),
    price: (yesPriceCents / 100).toFixed(4),
    time_in_force: "immediate_or_cancel",
    self_trade_prevention_type: "taker_at_cross",
    client_order_id: clientOrderId,
    ...(order.action === "sell" ? { reduce_only: true } : {}),
  };
}

export type Placed = { orderId: string; filled: number; remaining: number; averagePrice: string | null };

/**
 * Kalshi reports an order's average fill price on the YES side, whichever
 * outcome was traded; the app reads it as the price of the outcome bought
 * or sold. A DOWN (no) trade's price is 1 minus the YES price: a DOWN buy
 * filled at YES 70.5c cost 29.5c.
 */
export function outcomeAverage(order: Pick<Order, "outcome">, yesAverage: string | null | undefined): string | null {
  if (yesAverage === undefined || yesAverage === null || yesAverage === "") return null;
  const yes = Number(yesAverage);
  if (!Number.isFinite(yes)) return null;
  return (order.outcome === "no" ? 1 - yes : yes).toFixed(4);
}

/**
 * The client order id of a buy: one per market per 15 seconds, so two callers can't both buy (see dedupeKey). `attempt`
 * is how many earlier tries on this market came back with nothing filled, read from Kalshi's own order list: each
 * unfilled try moves the next one to a fresh id, so a retry inside the same 15 seconds is not refused as a duplicate
 * (Dec 14 8:45 AM PT: a try at 8:45:47 filled nothing and every retry until the window shut got "409: order already
 * exists", so the hour was skipped). Two callers that see the same unfilled tries still make the same id.
 */
export function buyOrderId(ticker: string, attempt = 0, nowMs = Date.now()): string {
  return `edart-b-${dedupeKey(ticker, 15_000, nowMs)}${attempt > 0 ? `-r${Math.floor(attempt)}` : ""}`;
}

/**
 * Dec 18 5:50 PM PT (Band55 bought the 5:30 PM round twice, $1 at 5:20:08 and $1 a few seconds later, $2.02 in all, from
 * two bot copies in different 15-second slots): a 15-minute test's buy uses ONE id per test per round, so Kalshi takes at
 * most one order for it whichever copy sends it. A try that fills nothing is not retried in that round.
 */
export function roundOrderId(onceKey: string): string {
  return `edart-o-${dedupeKey(onceKey, 1e15, 0)}`;
}

export async function place(creds: KalshiCredentials, order: Order, tag?: string, attempt = 0, onceKey?: string): Promise<Placed> {
  // Research is paper only (RULES.paperResearch): a research buy is recorded as unfilled and never sent.
  if (paperOnly(order, tag)) return { orderId: `paper-${tag ?? "research"}`, filled: 0, remaining: order.count, averagePrice: null };
  // The tag (e.g. how old the price was when the order went out) is kept on
  // Kalshi's order record, so a buy that filled nothing can be explained later.
  // Buys get a per-market, per-15-seconds id so two callers can't both buy (see buyOrderId);
  // never a tag there, or the two ids would differ and Kalshi would take both.
  const id =
    order.action === "buy" && onceKey
      ? roundOrderId(onceKey)
      : order.action === "buy"
      ? buyOrderId(order.ticker, attempt)
      : `edart-${Date.now()}-${Math.floor(Math.random() * 1e6)}${tag ? `-${tag}` : ""}`;
  const r = await kalshi<{
    order_id: string;
    fill_count?: string;
    remaining_count?: string;
    average_fill_price?: string;
  }>(creds, "POST", "/portfolio/events/orders", orderBody(order, id));
  return {
    orderId: r.order_id,
    filled: Number(r.fill_count ?? 0),
    remaining: Number(r.remaining_count ?? 0),
    averagePrice: outcomeAverage(order, r.average_fill_price),
  };
}

export function describe(order: Order): string {
  const side = order.outcome === "yes" ? "🟢 UP" : "🔴 DOWN";
  const verb = order.action === "buy" ? "BUY" : "SELL";
  return `${verb} ${side} ${order.count.toFixed(2)} contracts at ${order.priceCents}¢ ($${((order.count * order.priceCents) / 100).toFixed(2)})`;
}
