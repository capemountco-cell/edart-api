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
  // Dec 17 7:10 AM PT (the owner: "Let's switch to paper trading for 15 min bets"): ended; the nightly check paper-scores it.
  until: Date.parse("2026-12-17T15:10:00Z"),
  series: "KXBTC15M-",
  fromCents: 65,
  toCents: 72,
  minSecondsLeft: 300,
  maxSecondsLeft: 600,
  betCents: 100,
  maxDayLossBets: 3,
} as const;

/** The side to buy, if any: the one whose ask sits in the band, with the round in the 5-10 minute window. */
export function loosePick(m: Pick<ZecMarket, "secondsLeft" | "upAsk" | "downAsk">, t = LOOSE15): { outcome: "yes" | "no"; priceCents: number } | null {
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
): Promise<string[] | null> {
  const T = LOOSE15;
  if (nowMs >= T.until) return null;
  const picks = markets
    .filter((x) => x.market.ticker.startsWith(T.series) && !heldTickers.has(x.market.ticker))
    .map((x) => ({ ...x, pick: loosePick(x.market) }))
    .filter((x) => x.pick);
  if (!picks.length) return null;
  if (!okToBuy) return ["looser 15-min test: buys are paused (safety stop or balance floor)"];
  for (const [t, ms] of tried) if (nowMs - ms > 1_200_000) tried.delete(t);
  const fresh = picks.filter((p) => nowMs - (tried.get(p.market.ticker) ?? 0) >= 20_000);
  if (!fresh.length) return null;
  const since = pacificMidnightSec(nowMs);
  if (!cache || cache.since !== since || nowMs - cache.ms >= 30_000) {
    const [f, s] = await Promise.all([
      kalshi<{ fills?: Fill[] }>(creds, "GET", `/portfolio/fills?min_ts=${since}&limit=200`),
      kalshi<{ settlements?: Settlement[] }>(creds, "GET", `/portfolio/settlements?min_ts=${since}&limit=200`),
    ]);
    cache = { ms: nowMs, since, fills: f.fills ?? [], setts: s.settlements ?? [] };
  }
  const fills = { fills: cache.fills };
  const net = dayNetCents(cache.fills, cache.setts);
  if (net <= -T.maxDayLossBets * T.betCents) return [`looser 15-min test: today is down ${(-net / 100).toFixed(2)}; no more bets until tomorrow`];
  // One bet per round: a round already bought today (by either test) is skipped.
  const bought = new Set((fills.fills ?? []).filter((f) => f.action === "buy").map((f) => f.ticker ?? f.market_ticker ?? ""));
  const out: string[] = [];
  for (const p of fresh) {
    if (bought.has(p.market.ticker)) continue;
    tried.set(p.market.ticker, nowMs);
    const count = looseCount(p.pick!.priceCents);
    if (count <= 0) continue;
    const order: Order = { ticker: p.market.ticker, outcome: p.pick!.outcome, action: "buy", count, priceCents: p.pick!.priceCents };
    const placed = await place(creds, order, "loose15");
    if (placed.filled > 0) {
      markHighBuy(order.ticker, order.outcome === "yes" ? "up" : "down", nowMs);
      cache = null; // read the new fill next time
    }
    out.push(`looser 15-min test: BUY ${p.coin} ${order.outcome === "yes" ? "Up" : "Down"} at ${order.priceCents}c (${order.ticker}), filled ${placed.filled}, holding to the close`);
  }
  return out.length ? out : null;
}
