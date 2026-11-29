import { kalshi, type KalshiCredentials, type ZecMarket } from "@/lib/kalshi";
import { place, type Order } from "@/lib/apitrade";

/**
 * ONE-HOUR live test of the "snap-back" (fade) bet, the user's idea (Nov 28 ~7:45 PM PT: "we can go hour by hour
 * ... it doesn't have to be a full unlock"). After one side of a 15-minute market has jumped 20c+ since the window
 * opened and sits at 58-80c with 10-13 min left (the buys don't-chase blocks), buy the OTHER, cheap side and hold it
 * to the settlement. 5-day replay (Nov 23-28): 905 trades, 35% won, +7.3c per $1, but +15.8c / -1.0c in the two
 * halves (t 1.66), so unproven; tonight's blocked chases lost -9.6c per $1 on 2-second prices (141 buys), which is
 * what makes the other side interesting. Tiny on purpose: 1 contract (5-45c) per market, at most MAX_TRADES, only
 * inside the window, never below the balance floor. The main bot leaves these positions alone (entry under 50c).
 */
export const FADE_TEST = {
  // CANCELLED before it started (Nov 29 ~04:05 UTC): on Nov 28's real 2-second prices the fade lost -26c per $1
  // (47 trades, 23% won), so the window is closed. Set a new window only after a new paper test passes.
  fromMs: Date.parse("2026-11-29T05:00:00Z"),
  toMs: Date.parse("2026-11-29T05:00:00Z") - 1,
  minRiseCents: 20,
  loCents: 58,
  hiCents: 80,
  minSecondsLeft: 600,
  maxSecondsLeft: 780,
  minPriceCents: 5,
  maxPriceCents: 45,
  contracts: 1,
  maxTrades: 8,
} as const;

/** A held position the main bot must leave alone: a fade-test buy (the main bot never buys under 58c). */
export function isFadePosition(entryCents: number, nowMs: number): boolean {
  return entryCents > 0 && entryCents < 50 && nowMs >= FADE_TEST.fromMs && nowMs <= FADE_TEST.toMs + 20 * 60_000;
}

/** Which side to buy, if any: the cheap side opposite a jump of minRiseCents+ that now sits in the 58-80c band. */
export function fadePick(m: Pick<ZecMarket, "secondsLeft" | "upAsk" | "downAsk">, openUpCents: number | null): { outcome: "yes" | "no"; priceCents: number } | null {
  const T = FADE_TEST;
  if (openUpCents == null || m.secondsLeft < T.minSecondsLeft || m.secondsLeft > T.maxSecondsLeft) return null;
  const inBand = (x: number | null) => x != null && x >= T.loCents && x <= T.hiCents;
  const cheap = (x: number | null) => x != null && x >= T.minPriceCents && x <= T.maxPriceCents;
  if (inBand(m.upAsk) && m.upAsk! >= openUpCents + T.minRiseCents && cheap(m.downAsk)) return { outcome: "no", priceCents: Math.ceil(m.downAsk!) };
  if (inBand(m.downAsk) && m.downAsk! >= 100 - openUpCents + T.minRiseCents && cheap(m.upAsk)) return { outcome: "yes", priceCents: Math.ceil(m.upAsk!) };
  return null;
}

/** The fade-test step: null outside its window; otherwise what it bought or why not. */
export async function fadeTest(
  creds: KalshiCredentials,
  nowMs: number,
  markets: { coin: string; market: ZecMarket }[],
  openUp: Map<string, number | null>,
  aboveFloor: boolean,
  heldTickers: Set<string>,
): Promise<string[] | null> {
  const T = FADE_TEST;
  if (nowMs < T.fromMs || nowMs > T.toMs) return null;
  if (!aboveFloor) return ["fade test: under the balance floor; no buys"];
  const picks = markets.map((x) => ({ ...x, pick: fadePick(x.market, openUp.get(x.market.ticker) ?? null) })).filter((x) => x.pick && !heldTickers.has(x.market.ticker));
  if (!picks.length) return null;
  // At most maxTrades, and one per market: count this window's cheap buys from Kalshi's own fills.
  // A buy of YES is a bid, a buy of NO an ask (see orderBody); a cheap buy is one whose own price is under 50c.
  const fills = await kalshi<{ fills?: { ticker?: string; market_ticker?: string; book_side?: string; outcome_side?: string; yes_price_dollars?: string }[] }>(creds, "GET", `/portfolio/fills?min_ts=${Math.floor(T.fromMs / 1000)}&limit=200`);
  const fadeFills = (fills.fills ?? []).filter((f) => {
    const yes = Number(f.yes_price_dollars);
    return /15M-/.test(f.ticker ?? f.market_ticker ?? "") && ((f.outcome_side === "yes" && f.book_side === "bid" && yes < 0.5) || (f.outcome_side === "no" && f.book_side === "ask" && 1 - yes < 0.5));
  });
  const done = new Set(fadeFills.map((f) => f.ticker ?? f.market_ticker ?? ""));
  let count = done.size;
  const out: string[] = [];
  for (const p of picks) {
    if (count >= T.maxTrades) { out.push(`fade test: ${T.maxTrades} trades reached; done`); break; }
    if (done.has(p.market.ticker)) continue;
    const order: Order = { ticker: p.market.ticker, outcome: p.pick!.outcome, action: "buy", count: T.contracts, priceCents: p.pick!.priceCents };
    const placed = await place(creds, order, "fade");
    count += placed.filled > 0 ? 1 : 0;
    out.push(`fade test: BUY ${p.coin} ${order.outcome === "yes" ? "Up" : "Down"} at ${order.priceCents}c (${order.ticker}), filled ${placed.filled}, holding to the close`);
  }
  return out.length ? out : null;
}
