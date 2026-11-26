import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { DUST_CENTS, place, positions, SLIPPAGE_CENTS, type Order, type Placed } from "@/lib/apitrade";
import { COINS, credentialsFromEnv, currentMarket, liveQuote } from "@/lib/kalshi";
import { record } from "@/lib/activity";
import { coinOf } from "@/lib/ledger";
import { cancelAllResting } from "@/lib/resting";
import { coinName } from "@/lib/thinking";

// "Sell now" from the app: sells the whole held position right away at the
// best price on offer (up to SLIPPAGE_CENTS under the bid, so it fills),
// after cancelling any standing sell on that market. Token-protected like
// the trading step.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, x-edart-token",
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store" } });

const Body = z.object({ ticker: z.string().min(1).max(100).optional() });

function safeEqual(a: string, b: string) {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i % (x.length || 1)] ?? 0) ^ (y[i % (y.length || 1)] ?? 0);
  return diff === 0 && x.length > 0;
}

const message = (e: unknown) => (e instanceof Error ? e.message : "unknown error");
const cents = (c: number) => `${Math.round(c * 10) / 10}¢`;

/** The sentence the app shows after a sale. */
export function soldText(coin: string, side: "up" | "down", wanted: number, placed: Placed): string {
  const word = side === "up" ? "UP" : "DOWN";
  const name = coinName(coin);
  if (placed.filled <= 0) return `Couldn't sell ${word} on ${name}: no buyer at a fair price right now. Try again in a moment.`;
  const price = placed.averagePrice ? Number(placed.averagePrice) * 100 : null;
  const value = price === null ? null : (placed.filled * price) / 100;
  const at = price === null ? "" : ` at ${cents(price)}`;
  const forValue = value === null ? "" : ` for $${value.toFixed(2)}`;
  if (placed.filled + 0.005 < wanted) return `Sold ${placed.filled} of ${wanted} ${word} on ${name}${at}${forValue}. The rest is still held.`;
  return `Sold ${placed.filled} ${word} on ${name}${at}${forValue}.`;
}

export const Route = createFileRoute("/api/kalshi/sell")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      POST: async ({ request }) => {
        const expected = process.env["EDART_APP_TOKEN"];
        const token = request.headers.get("x-edart-token") ?? "";
        if (!expected || !safeEqual(token, expected)) return json({ error: "unauthorized" }, 401);
        const creds = credentialsFromEnv();
        if (!creds) return json({ error: "The Kalshi API key isn't set up on the backend." }, 500);
        let raw: unknown = {};
        try {
          const text = await request.text();
          raw = text ? JSON.parse(text) : {};
        } catch {
          return json({ error: "invalid json" }, 400);
        }
        const parsed = Body.safeParse(raw);
        if (!parsed.success) return json({ error: "invalid input", issues: parsed.error.issues }, 400);

        try {
          const held = await positions(creds);
          let ticker = parsed.data.ticker;
          if (!ticker) {
            // Whichever current market of the coins traded holds a position worth selling.
            const markets = await Promise.all(COINS.map((c) => currentMarket(c.series).catch(() => null)));
            for (const m of markets) {
              const p = m ? held.get(m.ticker) : undefined;
              if (m && p && p.side !== "none") {
                const bid = p.side === "up" ? m.upBid : m.downBid;
                if (p.contracts * (bid ?? p.entryCents) >= DUST_CENTS) {
                  ticker = m.ticker;
                  break;
                }
              }
            }
          }
          const pos = ticker ? held.get(ticker) : undefined;
          if (!ticker || !pos || pos.side === "none") {
            return json({ ok: false, text: "Nothing to sell: no position is held right now.", placed: null, orderError: null });
          }
          const coin = coinOf(ticker);
          const quote = await liveQuote(ticker);
          const bid = quote ? (pos.side === "up" ? quote.upBid : quote.downBid) : null;
          if (bid === null || bid < 1) {
            const text = `Couldn't sell ${pos.side === "up" ? "UP" : "DOWN"} on ${coinName(coin)}: nobody is buying it right now.`;
            record({ coin, ticker, secondsLeft: null, verdict: "SELL NOW (by hand)", order: null, placed: null, problem: text });
            return json({ ok: false, text, placed: null, orderError: null });
          }
          // A standing sell must go first (it isn't reduce-only); if it can't, don't risk selling twice.
          await cancelAllResting(creds, ticker);
          const count = Math.floor(pos.contracts * 100 + 1e-9) / 100;
          const order: Order = {
            ticker,
            outcome: pos.side === "up" ? "yes" : "no",
            action: "sell",
            count,
            priceCents: Math.max(1, Math.floor(bid) - SLIPPAGE_CENTS),
          };
          let placed: Placed | null = null;
          let orderError: string | null = null;
          try {
            placed = await place(creds, order);
          } catch (e) {
            orderError = message(e);
          }
          const text = placed
            ? soldText(coin, pos.side, count, placed)
            : `Couldn't sell ${pos.side === "up" ? "UP" : "DOWN"} on ${coinName(coin)}: Kalshi said ${orderError}.`;
          record({
            coin,
            ticker,
            secondsLeft: null,
            verdict: "SELL NOW (by hand)",
            order: `sell ${count} ${order.outcome} at ${order.priceCents}c or better`,
            placed: placed ? { filled: placed.filled, remaining: placed.remaining } : null,
            problem: orderError,
          });
          return json({ ok: placed !== null && placed.filled > 0, text, placed, orderError });
        } catch (e) {
          const text = `Couldn't sell: ${message(e)}`;
          record({ coin: null, ticker: parsed.data.ticker ?? null, secondsLeft: null, verdict: "SELL NOW (by hand)", order: null, placed: null, problem: text });
          return json({ ok: false, text, placed: null, orderError: message(e) }, 502);
        }
      },
    },
  },
});
