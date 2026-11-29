import { kalshi, type KalshiCredentials } from "@/lib/kalshi";
import { place, type Order } from "@/lib/apitrade";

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
type Candle = { end_period_ts: number; yes_bid?: { close_dollars?: string }; yes_ask?: { close_dollars?: string } };

const cents = (d: string | undefined) => (d === undefined || d === "" ? null : Math.round(Number(d) * 1000) / 10);
const mid = (c: Candle) => {
  const b = cents(c.yes_bid?.close_dollars), a = cents(c.yes_ask?.close_dollars);
  return b === null || a === null ? null : (a + b) / 2;
};

/** Bitcoin's log move over the last 5 complete minutes (Coinbase 1-minute closes). */
async function btcMove5(): Promise<number | null> {
  const r = await fetch("https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60", { headers: { "User-Agent": "edart-api" } });
  if (!r.ok) return null;
  const rows = (await r.json()) as number[][]; // newest first: [time, low, high, open, close, volume]
  if (!Array.isArray(rows) || rows.length < 7) return null;
  const now = rows[1]![4]!, before = rows[6]![4]!; // rows[0] is the minute still forming
  return now > 0 && before > 0 ? Math.log(now / before) : null;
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
