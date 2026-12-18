/**
 * Dec 18 8:05 AM PT (the 7:45 AM PT money-maker loss): Coinbase's 1-minute candles run 2-3 minutes behind (measured
 * 8:04 AM PT: newest candle 8:02, $230 off the live price). The bot read "Bitcoin now" from the newest candle and its
 * 5-minute move from candles [1] and [6], so at 7:45 it saw 7:37-7:42 (a drop) while Bitcoin was already climbing toward
 * the line: the "jumped toward the line" and "line close for the width" signs both missed, and the hour that should have
 * been skipped (2 signs) was bought and lost. Now "now" is Coinbase's live ticker and the move is measured against the
 * candle that closed about 5 minutes before now, found by its timestamp, not its position.
 */
const UA = { "User-Agent": "edart-api" };

/** The close of the newest candle that closed at least 5 minutes before nowSec (rows: [time, low, high, open, close, ...]). */
export function closeFiveMinAgo(rows: number[][], nowSec: number): number | null {
  let best: number[] | null = null;
  for (const x of rows) {
    if (!Array.isArray(x) || typeof x[0] !== "number" || typeof x[4] !== "number") continue;
    if (x[0] + 60 > nowSec - 300) continue; // closed less than 5 minutes ago
    if (nowSec - 300 - (x[0] + 60) > 180) continue; // more than 8 minutes old: too stale to call a 5-minute move
    if (!best || x[0] > best[0]!) best = x;
  }
  return best && best[4]! > 0 ? best[4]! : null;
}

/** Bitcoin's live price (Coinbase ticker), or null. */
export async function btcTicker(f: typeof fetch = fetch): Promise<number | null> {
  try {
    const r = await f("https://api.exchange.coinbase.com/products/BTC-USD/ticker", { headers: UA, signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const p = Number(((await r.json()) as { price?: string }).price);
    return Number.isFinite(p) && p > 0 ? p : null;
  } catch {
    return null;
  }
}

/** Bitcoin now (live ticker; the newest candle only if the ticker fails) and its log move over about the last 5 minutes. */
export async function btcLive(nowMs = Date.now(), f: typeof fetch = fetch): Promise<{ spot: number | null; move5: number | null }> {
  const [tick, rows] = await Promise.all([
    btcTicker(f),
    f("https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60", { headers: UA, signal: AbortSignal.timeout(5000) })
      .then((r) => (r.ok ? (r.json() as Promise<number[][]>) : []))
      .catch(() => [] as number[][]),
  ]);
  const list = Array.isArray(rows) ? rows : [];
  const spot = tick ?? (list[0]?.[4] && list[0][4] > 0 ? list[0][4] : null);
  const before = closeFiveMinAgo(list, Math.floor(nowMs / 1000));
  return { spot, move5: spot && before ? Math.log(spot / before) : null };
}
