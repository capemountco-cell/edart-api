import { kalshi, type KalshiCredentials } from "@/lib/kalshi";
import { markHighBuy, place, type Order } from "@/lib/apitrade";

/**
 * HOURLY70 LIVE TEST (the owner, Dec 17 12:30 PM PT: "Let's focus on this tied to real money with the min being $0.25").
 * The paper rule Hourly70 made real at $0.25 a bet: at :30 (30 minutes before the close) on Bitcoin's hourly ladder
 * (KXBTCD), buy the side priced 65-74% nearest 70% (YES at its ask, NO at 100 - the YES bid) and hold it to the close.
 * One bet an hour. Paper so far: 2 of 2 won ($3.00 -> $3.92); far too few to know it wins, hence the small size.
 * Limited risk: no new bets once today's (Pacific) Hourly70 results are down maxDayLossBets bets' worth, never under the
 * balance floor or during a safety stop. Its positions (entry 60-80% on KXBTCD) are left alone by the main bot.
 */
export const HOURLY70 = {
  series: "KXBTCD",
  minLeft: 1620, // 27 min
  maxLeft: 1800, // 30 min
  fromCents: 65,
  toCents: 74,
  target: 70,
  betCents: 25,
  maxDayLossBets: 4,
  // Positions and fills priced in this band on the series are this test's (the money-maker buys at 85%+). A buy can fill
  // well under its limit when the book moves (Dec 17 6:30 PM PT: a 65%+ order filled at 59%), so the band reaches down to
  // 40%: at 60% that fill was not counted as this test's, so it bought a second time and the main bot sold the first.
  ownLo: 40,
  ownHi: 80,
} as const;

type Quote = { ticker: string; yb: number | null; ya: number | null };

const cents = (d?: string): number | null => (d == null || d === "" ? null : Math.round(Number(d) * 100));

/** The side priced in the band nearest 70%: YES at its ask, NO at 100 - the YES bid. Lines with no two-sided book are skipped. */
export function pick70(quotes: Quote[], t = HOURLY70): { ticker: string; outcome: "yes" | "no"; priceCents: number } | null {
  let best: { ticker: string; outcome: "yes" | "no"; priceCents: number } | null = null;
  for (const q of quotes) {
    if (q.yb === null || q.ya === null || q.yb <= 0 || q.ya >= 100) continue;
    for (const [outcome, p] of [["yes", q.ya], ["no", 100 - q.yb]] as const) {
      if (p < t.fromCents || p > t.toCents) continue;
      if (!best || Math.abs(p - t.target) < Math.abs(best.priceCents - t.target)) best = { ticker: q.ticker, outcome, priceCents: p };
    }
  }
  return best;
}

/** A KXBTCD position or fill that belongs to this test (priced 60-80%). */
export function isHourly70Position(ticker: string, p: { side: string; entryCents: number }): boolean {
  return ticker.startsWith(`${HOURLY70.series}-`) && p.side !== "none" && p.entryCents >= HOURLY70.ownLo && p.entryCents <= HOURLY70.ownHi;
}

type Fill = { ticker?: string; market_ticker?: string; action?: string; outcome_side?: string; side?: string; count_fp?: string; yes_price_dollars?: string; no_price_dollars?: string; fee_cost?: string };
type Settlement = { ticker?: string; revenue?: number };

function fillPrice(f: Fill): number {
  return Number((f.outcome_side ?? f.side) === "no" ? f.no_price_dollars : f.yes_price_dollars) * 100;
}
export function isHourly70Fill(f: Fill): boolean {
  const t = f.ticker ?? f.market_ticker ?? "";
  const p = fillPrice(f);
  return t.startsWith(`${HOURLY70.series}-`) && f.action !== "sell" && p >= HOURLY70.ownLo && p <= HOURLY70.ownHi;
}

/** Today's net on settled Hourly70 bets, in cents (what came back minus what was paid, fees included). */
export function dayNet70(fills: Fill[], setts: Settlement[]): number {
  const cost = new Map<string, number>();
  for (const f of fills) {
    if (!isHourly70Fill(f)) continue;
    const t = f.ticker ?? f.market_ticker ?? "";
    cost.set(t, (cost.get(t) ?? 0) + Number(f.count_fp ?? 0) * fillPrice(f) + Number(f.fee_cost ?? 0) * 100);
  }
  let net = 0;
  for (const s of setts) if (s.ticker && cost.has(s.ticker)) net += Number(s.revenue ?? 0) - cost.get(s.ticker)!;
  return net;
}

let lastTry = 0;

/** The test's step: null when there is nothing to do; otherwise what it bought or why not. */
export async function hourly70Step(creds: KalshiCredentials, nowMs: number, okToBuy: boolean, sinceSec: number): Promise<string[] | null> {
  const T = HOURLY70;
  const closeSec = Math.ceil(nowMs / 3_600_000) * 3600;
  const left = closeSec - nowMs / 1000;
  if (left < T.minLeft || left > T.maxLeft) return null;
  if (nowMs - lastTry < 20_000) return null;
  lastTry = nowMs;
  if (!okToBuy) return ["hourly70 test: buys are paused (safety stop or balance floor)"];
  const [hour, day, setts] = await Promise.all([
    kalshi<{ fills?: Fill[] }>(creds, "GET", `/portfolio/fills?min_ts=${closeSec - 3600}&limit=200`),
    kalshi<{ fills?: Fill[] }>(creds, "GET", `/portfolio/fills?min_ts=${sinceSec}&limit=200`),
    kalshi<{ settlements?: Settlement[] }>(creds, "GET", `/portfolio/settlements?min_ts=${sinceSec}&limit=200`),
  ]);
  if ((hour.fills ?? []).some(isHourly70Fill)) return null; // already bought this hour
  const net = dayNet70(day.fills ?? [], setts.settlements ?? []);
  if (net <= -T.maxDayLossBets * T.betCents) return [`hourly70 test: today is down ${(-net / 100).toFixed(2)}; no more bets until tomorrow`];
  const list = await kalshi<{ markets?: { ticker: string; close_time: string; yes_bid_dollars?: string; yes_ask_dollars?: string }[] }>(
    creds, "GET", `/markets?series_ticker=${T.series}&status=open&limit=1000`);
  const quotes = (list.markets ?? [])
    .filter((m) => Date.parse(m.close_time) / 1000 === closeSec)
    .map((m) => ({ ticker: m.ticker, yb: cents(m.yes_bid_dollars), ya: cents(m.yes_ask_dollars) }));
  const p = pick70(quotes);
  if (!p) return ["hourly70 test: no line priced 65-74% right now"];
  const count = Math.floor((T.betCents / p.priceCents) * 100) / 100;
  if (count < 0.01) return null;
  const order: Order = { ticker: p.ticker, outcome: p.outcome, action: "buy", count, priceCents: p.priceCents };
  const placed = await place(creds, order, "hourly70");
  if (placed.filled > 0) markHighBuy(order.ticker, order.outcome === "yes" ? "up" : "down", nowMs);
  return [`hourly70 test: BUY ${order.outcome.toUpperCase()} ${order.ticker} at ${order.priceCents}c, ${count} contracts, filled ${placed.filled}, holding to the close`];
}
