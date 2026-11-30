// Guard rails checked on every trading step, so a bug can't run until
// someone notices it:
// - a size cap per market (no double buys, whatever causes them),
// - a sale never sells more than is held on that side (no flips),
// - a breaker that stops buying after Kalshi refuses many orders in a row.

import type { Order, Position } from "./apitrade";
import type { Rules } from "./rules";
import { HARD_MAX_BOUNCE_BET_CENTS } from "./rules";
import { inBusyHours } from "./apitrade";

/** The bounce setup's normal bet for this balance and time (cents), as decide() sizes it. */
export function bounceBetCents(balanceCents: number, rules: Rules, nowMs: number): number {
  const b = rules.bounce;
  if (!b) return 0;
  let size = b.betCents;
  if (b.betFraction !== undefined) size = Math.max(size, Math.round(balanceCents * b.betFraction));
  const steps = b.ceilingSteps;
  const ceiling = steps ? steps.filter(([from]) => balanceCents >= from).reduce((cap, [, c]) => c, steps[0]![1]) : HARD_MAX_BOUNCE_BET_CENTS;
  const scale = rules.busyHours !== null && inBusyHours(rules.busyHours, nowMs) ? rules.busyHours.betScale : 1;
  return Math.round(Math.min(size, ceiling, HARD_MAX_BOUNCE_BET_CENTS, Math.floor(balanceCents)) * scale);
}

/** Most held in one market, as a multiple of the normal bet. */
export const SIZE_CAP = 1.3;

/**
 * Whether a buy keeps the market within the size cap: what is held on that
 * side now (re-read from Kalshi) plus the order's cost, at most SIZE_CAP
 * normal bets. Pure.
 */
export function withinSizeCap(fresh: Position, order: Order, betCents: number): boolean {
  if (order.action !== "buy" || betCents <= 0) return true;
  const side = order.outcome === "yes" ? "up" : "down";
  const heldCost = fresh.side === side ? fresh.contracts * fresh.entryCents : 0;
  // Nothing held on that side: a first buy, already sized and capped by decide() (ladder, morning climb up to its max,
  // HARD_MAX_BOUNCE_BET_CENTS). The cap is for stacking onto a held position. Nov 30 3:07 AM PT the first morning-climb
  // buy ($2.30, 12%) was refused "this market already holds a full bet" with nothing held, since the cap was sized
  // from the normal bet.
  if (heldCost <= 0) return true;
  return heldCost + order.count * order.priceCents <= SIZE_CAP * betCents + 1;
}

/**
 * A sale trimmed to what is held on that side now (re-read from Kalshi), or
 * null when nothing is: selling more than is held would open the other side. Pure.
 */
export function sellWithinHeld(order: Order, fresh: Position): Order | null {
  if (order.action !== "sell") return order;
  const side = order.outcome === "yes" ? "up" : "down";
  if (fresh.side !== side) return null;
  const count = Math.floor(Math.min(order.count, fresh.contracts) * 100 + 1e-9) / 100;
  return count >= 0.01 ? { ...order, count } : null;
}

// --- Refusal breaker (per server) --------------------------------------------

/** Kalshi refusals in a row before trying the known fixes (moving cash between shards). */
export const BREAKER_TRY_FIX = 10;
/** ...and before stopping buys for BREAKER_PAUSE_MS. */
export const BREAKER_TRIP = 20;
export const BREAKER_PAUSE_MS = 5 * 60_000;

export type Breaker = { refusals: number; last: string | null; trippedAt: number | null };
export const breaker: Breaker = { refusals: 0, last: null, trippedAt: null };

/** Counts an order Kalshi refused (its error text), or clears the count when one goes through. */
export function noteOrder(b: Breaker, result: { placed: boolean; kalshiError: string | null }): void {
  if (result.placed) {
    b.refusals = 0;
    b.last = null;
    b.trippedAt = null;
  } else if (result.kalshiError) {
    b.refusals++;
    b.last = result.kalshiError;
  }
}

/**
 * What the breaker says now: "fix" (try the known fixes), a reason to stop
 * buying, or null. After the pause it lets buying try again. Pure apart from
 * resetting the count once a pause is over.
 */
export function breakerState(b: Breaker, nowMs: number): { tryFix: boolean; blocked: string | null } {
  if (b.trippedAt !== null && nowMs - b.trippedAt >= BREAKER_PAUSE_MS) {
    b.trippedAt = null;
    b.refusals = 0;
  }
  if (b.refusals >= BREAKER_TRIP) {
    if (b.trippedAt === null) b.trippedAt = nowMs;
    return {
      tryFix: true,
      blocked: `breaker: Kalshi refused ${b.refusals} orders in a row (last: ${b.last ?? "unknown"}); no new buys for 5 minutes, then it tries again`,
    };
  }
  return { tryFix: b.refusals >= BREAKER_TRY_FIX, blocked: null };
}

/**
 * The bet level from recent results (bounce.autoLevel), so the bot raises and lowers its own bets with
 * no deploy: the middle level by default, the top one when the last trades made `up` or more per $1,
 * the bottom one when they made `down` or less. Returns the rules with that level's share and minimum.
 */
export function autoLevelRules(rules: Rules, recent: { closedAt: string; profitCents: number; costCents: number }[]): { rules: Rules; level: number | null; perDollar: number | null } {
  const al = rules.bounce?.autoLevel;
  if (!al || !rules.bounce) return { rules, level: null, perDollar: null };
  const last = [...recent].sort((a, b) => b.closedAt.localeCompare(a.closedAt)).slice(0, al.lastTrades);
  const cost = last.reduce((s, t) => s + t.costCents, 0);
  const perDollar = last.length >= al.minTrades && cost > 0 ? last.reduce((s, t) => s + t.profitCents, 0) / cost : null;
  const mid = Math.floor((al.levels.length - 1) / 2);
  let i = mid;
  if (perDollar !== null && perDollar >= al.up) i = al.levels.length - 1;
  else if (perDollar !== null && perDollar <= al.down) i = 0;
  const [betFraction, betCents] = al.levels[i]!;
  return { rules: { ...rules, bounce: { ...rules.bounce, betFraction, betCents } }, level: i + 1, perDollar };
}

/** Seconds left in a 15-minute market when a trade was opened, from the ticker's close time (Eastern). */
export function secondsLeftAtEntry(ticker: string, openedAt: string): number | null {
  const m = /-(\d\d)([A-Z]{3})(\d\d)(\d\d)(\d\d)-/.exec(ticker);
  if (!m) return null;
  const month = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"].indexOf(m[2]!);
  if (month < 0) return null;
  // The close time is Eastern; find its UTC offset (-5 in winter, -4 in summer) for that date.
  const guess = Date.UTC(2000 + Number(m[1]), month, Number(m[3]), Number(m[4]), Number(m[5]));
  const etHour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(new Date(guess + 5 * 3_600_000)));
  const offset = ((Number(m[4]) - etHour + 24) % 24) === 0 ? 5 : 4;
  const close = guess + offset * 3_600_000;
  return (close - Date.parse(openedAt)) / 1000;
}

/**
 * The high-confidence bet level (bounce.confidence.highLevel), from high-confidence trades only (the user, Nov 29:
 * "add more level unlocks tied to high confidence not low"). Steps through the ladder only while those trades make
 * money: fewer than minTrades or losing -> ladder[0]; up to +up per $1 over the last minTrades -> ladder[1]; +up or
 * better -> ladder[2]; +up or better over the last fullTrades -> ladder[3]; over the last topTrades -> ladder[4] (Level 5). Returns the bet fraction, or null when off.
 */
export function highLevelFraction(rules: Rules, recent: { ticker: string; openedAt: string; closedAt: string; profitCents: number; costCents: number }[], nowMs = Date.now()): number | null {
  const c = rules.bounce?.confidence;
  const hl = c?.highLevel;
  if (!c || !hl || hl.ladder.length === 0) return null;
  // A time-limited level the user set by hand (Nov 29 15:30 UTC: "temporarily raise it to level 3 for the next hour,
  // then see if we should reduce it"); it ends on its own at `until`.
  // Several can be set (e.g. Level 9 for an hour, then Level 4 for days): the active one ending soonest applies, so a
  // short raise falls back to the longer one on its own (the user, Nov 29: "raise the bid level to 9 just for the next hour").
  // The against-the-move trial (confidence.against) also buys with 5-10 min left, at a flat capped bet: its trades
  // (cost at most its cap) are not high-confidence trades and must not move the high ladder or its brakes.
  const agCap = c.against ? c.against.maxBetCents + 2 : -1;
  const isHigh = (t: { ticker: string; openedAt: string; costCents: number }) => { const s = secondsLeftAtEntry(t.ticker, t.openedAt); return s !== null && s >= c.minSecondsLeft - 5 && s <= c.maxSecondsLeft + 5 && !(t.costCents <= agCap); };
  type Ov = { fraction: number; until: string; from?: string; onLossFraction?: number };
  const active = ([hl.override, ...(hl.overrides ?? [])] as (Ov | undefined)[]).filter((o): o is Ov => !!o && nowMs < Date.parse(o.until)).sort((a, b) => Date.parse(a.until) - Date.parse(b.until));
  // Automatic brakes (the user, Nov 29: "Can't you always do this ... wouldn't you catch a lot more"), checked on every
  // step so they act within a minute instead of at the next 15-minute check:
  const lastHigh = recent.filter(isHigh).sort((a, b) => b.closedAt.localeCompare(a.closedAt));
  // Streak brake: after `losses` high-confidence losses in a row, the lowest level until a high-confidence win, whatever
  // level was set by hand (a bad run at Level 4-9 can't compound while nobody is watching).
  const sb = hl.streakBrake;
  if (sb && lastHigh.length >= sb.losses && lastHigh.slice(0, sb.losses).every((t) => t.profitCents < -0.5)) return hl.ladder[0]!;
  if (active.length) {
    const o = active[0]!;
    // A raise that steps down on its first loss (the user, Nov 29: "the first loss bring it back to level 3"): once a
    // high-confidence trade opened since `from` closes at a loss, `onLossFraction` applies for the rest of the window.
    if (o.onLossFraction !== undefined && o.from && recent.some((t) => t.openedAt >= o.from! && t.profitCents < -0.5 && isHigh(t))) return o.onLossFraction;
    // Step-down on any raise (highLevel.raiseStepDown): while the latest high-confidence trade is a loss, one ladder level
    // below the level set by hand; a high-confidence win puts it back.
    if (hl.raiseStepDown && lastHigh.length && lastHigh[0]!.profitCents < -0.5) {
      const below = hl.ladder.filter((f) => f < o.fraction - 1e-9);
      if (below.length) return below[below.length - 1]!;
    }
    return o.fraction;
  }
  const high = recent
    .filter((t) => (!hl.since || t.openedAt >= hl.since) && isHigh(t))
    .sort((a, b) => b.closedAt.localeCompare(a.closedAt));
  const per = (n: number) => { const l = high.slice(0, n); const cost = l.reduce((s, t) => s + t.costCents, 0); return cost > 0 ? l.reduce((s, t) => s + t.profitCents, 0) / cost : null; };
  const top = hl.ladder.length - 1;
  const earned = ((): number => {
    if (high.length < hl.minTrades) return hl.ladder[0]!;
    const recentPer = per(hl.minTrades)!;
    if (recentPer < 0) return hl.ladder[0]!;
    if (recentPer < hl.up) return hl.ladder[Math.min(1, top)]!;
    // Levels 4-9 (the user, Nov 29: "after level 5 add level 6 that can be unlocked up to level 9", top bet 20%): level k
    // (index k-1, k >= 4) needs stepTrades x (k-3) high-confidence trades at +up per $1 or better over those trades.
    if (hl.stepTrades !== undefined) {
      for (let i = top; i >= 3; i--) {
        const n = hl.stepTrades * (i - 2);
        if (high.length >= n && (per(n) ?? -1) >= hl.up) return hl.ladder[i]!;
      }
      return hl.ladder[Math.min(2, top)]!;
    }
    // Level 5 (the user, Nov 29: "add another level to unlock level 5 10%"): only after topTrades high-confidence trades at +up.
    if (hl.topTrades !== undefined && top >= 4 && high.length >= hl.topTrades && (per(hl.topTrades) ?? -1) >= hl.up) return hl.ladder[top]!;
    if (high.length >= hl.fullTrades && (per(hl.fullTrades) ?? -1) >= hl.up) return hl.ladder[Math.min(3, top)]!;
    return hl.ladder[Math.min(2, top)]!;
  })();
  // Hour by hour (the user, Nov 29: "we still should do hour by hour and assess ... we turn it on and off based on that
  // hour's performance"): at least Level 3 while the last hour's high-confidence trades are net positive; with none in
  // the hour, the most recent high-confidence trade decides. It only ever raises the bet, never lowers an earned level.
  if (hl.hourBoost) {
    const since = new Date(nowMs - hl.hourBoost.lookbackMinutes * 60_000).toISOString();
    const lastHour = high.filter((t) => t.closedAt >= since);
    const net = lastHour.length ? lastHour.reduce((s, t) => s + t.profitCents, 0) : high.length ? high[0]!.profitCents : 0;
    if (net > 0) return Math.max(earned, hl.hourBoost.fraction);
  }
  return earned;
}


/**
 * Morning climb (rules.boostHours.climb; the user, Nov 30 9:50 PM: "continues to increase the levels past 12 ... go to
 * 40% and stop", and "once it starts to lose we rush to offset any further losses"). Inside the boost window, the high
 * bet is base + step x (high-confidence wins in this window), at most max, as a share of the balance. Any high-confidence
 * loss in the window ends the climb for the window (null: the normal level applies, i.e. Level 3 after a loss, x highScale).
 * Null outside the window or without a climb.
 */
export function boostClimbFraction(rules: Rules, recent: { ticker: string; openedAt: string; profitCents: number; costCents: number }[], nowMs = Date.now()): number | null {
  const bo = rules.boostHours;
  const c = rules.bounce?.confidence;
  if (!bo?.climb || !c || !inBusyHours({ fromMinutePT: bo.fromMinutePT, toMinutePT: bo.toMinutePT, weekdaysOnly: false }, nowMs)) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(nowMs)).map((p) => [p.type, p.value]));
  const m = Number(parts["hour"]) * 60 + Number(parts["minute"]);
  const startMs = nowMs - (((m - bo.fromMinutePT + 1440) % 1440) * 60_000 + 60_000);
  const agCap = c.against ? c.against.maxBetCents + 2 : -1;
  const mine = recent.filter((t) => {
    const s = secondsLeftAtEntry(t.ticker, t.openedAt);
    return Date.parse(t.openedAt) >= startMs && s !== null && s >= c.minSecondsLeft - 5 && s <= c.maxSecondsLeft + 5 && !(t.costCents <= agCap);
  });
  if (mine.some((t) => t.profitCents < -0.5)) return null;
  const wins = mine.filter((t) => t.profitCents > 0.5).length;
  return Math.min(bo.climb.max, bo.climb.base + bo.climb.step * wins);
}
