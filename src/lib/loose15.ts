import { dayBraked } from "@/lib/daybrake";
import { kalshi, type KalshiCredentials, type ZecMarket } from "@/lib/kalshi";
import { markHighBuy, place, type Order } from "@/lib/apitrade";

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
  until: Date.parse("2026-12-25T08:00:00Z"),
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

type TestCfg = { since: number; until: number; series: string; fromCents: number; toCents: number; minSecondsLeft: number; maxSecondsLeft: number; betCents: number; smallBetCents: number; dropAfterCents: number; dayStopCents: number; label?: string; raiseAfterMs?: number };

/** Band55's bet: $0.25, then $1 while its real results since `since` are up `raiseAtCents` or more (after its first hour). */
export function band55BetCents(nowMs: number, totalCents: number, t = BAND55): number {
  return nowMs - t.since >= t.raiseAfterMs && totalCents >= t.raiseAtCents ? t.betCents : t.smallBetCents;
}

/** The side to buy, if any: the one whose ask sits in the band, with the round in the 5-10 minute window. */
export function loosePick(m: Pick<ZecMarket, "secondsLeft" | "upAsk" | "downAsk">, t: TestCfg = LOOSE15): { outcome: "yes" | "no"; priceCents: number } | null {
  if (m.secondsLeft < t.minSecondsLeft || m.secondsLeft > t.maxSecondsLeft) return null;
  const inBand = (x: number | null) => x != null && Math.ceil(x) >= t.fromCents && Math.ceil(x) <= t.toCents;
  if (inBand(m.upAsk)) return { outcome: "yes", priceCents: Math.ceil(m.upAsk!) };
  if (inBand(m.downAsk)) return { outcome: "no", priceCents: Math.ceil(m.downAsk!) };
  return null;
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

type Fill = { ticker?: string; market_ticker?: string; action?: string; outcome_side?: string; count_fp?: string; yes_price_dollars?: string; no_price_dollars?: string; fee_cost?: string };
type Settlement = { ticker?: string; revenue?: number; settled_time?: string };

/** Today's net on settled Bitcoin 15-minute rounds, in cents (what came back minus what was paid, fees included). */
export function dayNetCents(fills: Fill[], settlements: Settlement[], series = LOOSE15.series): number {
  const cost = new Map<string, number>();
  for (const f of fills) {
    const t = f.ticker ?? f.market_ticker ?? "";
    if (!t.startsWith(series) || f.action !== "buy") continue;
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
export function runNet(fills: Fill[], settlements: Settlement[], dayStartSec: number, t: TestCfg = LOOSE15): { total: number; day: number; dropped: boolean } {
  const cost = new Map<string, number>();
  for (const f of fills) {
    const tk = f.ticker ?? f.market_ticker ?? "";
    if (!tk.startsWith(t.series) || f.action !== "buy") continue;
    const price = Number(f.outcome_side === "no" ? f.no_price_dollars : f.yes_price_dollars);
    cost.set(tk, (cost.get(tk) ?? 0) + Number(f.count_fp ?? 0) * price * 100 + Number(f.fee_cost ?? 0) * 100);
  }
  const done = settlements
    .filter((s) => (s.ticker ?? "").startsWith(t.series) && cost.has(s.ticker ?? ""))
    .sort((a, b) => Date.parse(a.settled_time ?? "") - Date.parse(b.settled_time ?? ""));
  let total = 0;
  let day = 0;
  let dropped = false;
  for (const s of done) {
    const n = Number(s.revenue ?? 0) - cost.get(s.ticker!)!;
    total += n;
    if (Date.parse(s.settled_time ?? "") / 1000 >= dayStartSec) day += n;
    if (total <= -t.dropAfterCents) dropped = true;
  }
  return { total, day, dropped };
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
let cache: { ms: number; since: number; fills: Fill[]; setts: Settlement[] } | null = null;
const tried = new Map<string, number>();

/** The looser test's step: null when there is nothing to do; otherwise what it bought or why not. */
export async function looseTest(
  creds: KalshiCredentials,
  nowMs: number,
  markets: { coin: string; market: ZecMarket }[],
  okToBuy: boolean,
  heldTickers: Set<string>,
  T: TestCfg = LOOSE15,
): Promise<string[] | null> {
  const L = T.label ?? "looser 15-min test";
  if (nowMs < T.since || nowMs >= T.until) return null;
  const picks = markets
    .filter((x) => x.market.ticker.startsWith(T.series) && !heldTickers.has(x.market.ticker))
    .map((x) => ({ ...x, pick: loosePick(x.market, T) }))
    .filter((x) => x.pick);
  if (!picks.length) return null;
  if (!okToBuy) return [`${L}: buys are paused (safety stop or balance floor)`];
  for (const [t, ms] of tried) if (nowMs - ms > 1_200_000) tried.delete(t);
  const fresh = picks.filter((p) => nowMs - (tried.get(p.market.ticker) ?? 0) >= 20_000);
  if (!fresh.length) return null;
  // Dec 18 (the owner): from yesterday's start too, for the day brake (src/lib/daybrake.ts); the test's own totals still
  // count only rounds from T.since (runNet ignores what settled before it).
  const since = Math.max(Math.floor(T.since / 1000) - 86400 * 2, pacificMidnightSec(nowMs) - 86400);
  const testSince = Math.floor(T.since / 1000);
  if (!cache || cache.since !== since || nowMs - cache.ms >= 30_000) {
    const [f, s] = await Promise.all([
      readAll<Fill>(creds, `/portfolio/fills?min_ts=${since}&limit=200`, "fills"),
      readAll<Settlement>(creds, `/portfolio/settlements?min_ts=${since}&limit=200`, "settlements"),
    ]);
    cache = { ms: nowMs, since, fills: f, setts: s };
  }
  const fills = { fills: cache.fills };
  const setts = cache.setts.filter((x) => Date.parse(x.settled_time ?? "") / 1000 >= testSince);
  const run = runNet(cache.fills, setts, Math.max(testSince, pacificMidnightSec(nowMs)), T);
  if (run.day <= -T.dayStopCents) return [`${L}: today is down ${(-run.day / 100).toFixed(2)}; no more bets until tomorrow`];
  const yRun = runNet(cache.fills, setts, Math.max(testSince, pacificMidnightSec(nowMs) - 86400), T);
  const brake = dayBraked(T.raiseAfterMs !== undefined ? band55BetCents(nowMs, run.total, T as typeof BAND55) : looseBetCents(run.dropped, T as typeof LOOSE15), yRun.day - run.day);
  const betCents = brake.cents;
  // One bet per round: a round already bought today (by either test) is skipped.
  const bought = new Set((fills.fills ?? []).filter((f) => f.action === "buy").map((f) => f.ticker ?? f.market_ticker ?? ""));
  const out: string[] = [];
  for (const p of fresh) {
    if (bought.has(p.market.ticker)) continue;
    tried.set(p.market.ticker, nowMs);
    const count = looseCount(p.pick!.priceCents, betCents);
    if (count <= 0) continue;
    const order: Order = { ticker: p.market.ticker, outcome: p.pick!.outcome, action: "buy", count, priceCents: p.pick!.priceCents };
    const placed = await place(creds, order, T.label ? "band55" : "loose15");
    if (placed.filled > 0) {
      markHighBuy(order.ticker, order.outcome === "yes" ? "up" : "down", nowMs);
      cache = null; // read the new fill next time
    }
    out.push(`${L}: BUY ${p.coin} ${order.outcome === "yes" ? "Up" : "Down"} at ${order.priceCents}c (${order.ticker}), $${(betCents / 100).toFixed(2)}, filled ${placed.filled}, holding to the close${brake.note}`);
  }
  return out.length ? out : null;
}
