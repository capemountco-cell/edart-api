import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { decide, describe, place, position, today, zecSigma, zecSpot, HARD_MAX_STAKE_CENTS } from "@/lib/apitrade";
import { balanceCents, credentialsFromEnv, currentZecMarket } from "@/lib/kalshi";

// One step of an API trading run, called by Edart about once a second.
// "watch" only reports; "trade" places the order the model decides on; an
// `approve` places an order the user confirmed, if a fresh look still
// decides on the same order. Limits are checked on every order.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, x-edart-token",
};
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store" } });

const Body = z.object({
  stakeCents: z.number().int().min(1).max(HARD_MAX_STAKE_CENTS),
  maxTradesPerDay: z.number().int().min(0).max(1000),
  maxSpentCentsPerDay: z.number().int().min(0).max(1_000_000),
  /** Start of the user's day, Unix seconds: today's buys count from here. */
  daySinceSec: z.number().int().min(0),
  mode: z.enum(["watch", "trade"]),
  approve: z.object({ ticker: z.string(), outcome: z.enum(["yes", "no"]), action: z.enum(["buy", "sell"]) }).optional(),
});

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

export const Route = createFileRoute("/api/kalshi/tick")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      POST: async ({ request }) => {
        const expected = process.env["EDART_APP_TOKEN"];
        const token = request.headers.get("x-edart-token") ?? "";
        if (!expected || !safeEqual(token, expected)) return json({ error: "unauthorized" }, 401);
        const creds = credentialsFromEnv();
        if (!creds) return json({ error: "The Kalshi API key isn't set up on the backend." }, 500);

        let raw: unknown;
        try {
          raw = await request.json();
        } catch {
          return json({ error: "invalid json" }, 400);
        }
        const parsed = Body.safeParse(raw);
        if (!parsed.success) return json({ error: "invalid input", issues: parsed.error.issues }, 400);
        const body = parsed.data;

        try {
          const market = await currentZecMarket();
          if (!market) return json({ line: "📊 No ZEC 15-minute market is open right now.", nextLookMs: 15000 });
          const [spot, sigma, pos, balance, day] = await Promise.all([
            zecSpot(),
            zecSigma().catch(() => null),
            position(creds, market.ticker),
            balanceCents(creds),
            today(creds, body.daySinceSec),
          ]);
          const d = decide(market, spot, sigma, pos, balance, day, body);
          const lookMs = Math.max(1000, d.quant.lookMs);

          const matchesApproval =
            body.approve !== undefined &&
            d.order !== null &&
            d.order.ticker === body.approve.ticker &&
            d.order.outcome === body.approve.outcome &&
            d.order.action === body.approve.action;
          const shouldPlace = d.order !== null && (body.mode === "trade" || matchesApproval);

          let placed = null;
          let orderError: string | null = null;
          if (shouldPlace && d.order) {
            try {
              placed = await place(creds, d.order);
            } catch (e) {
              orderError = message(e);
            }
          }
          return json({
            ticker: market.ticker,
            secondsLeft: market.secondsLeft,
            line: d.line,
            signal: d.signal,
            order: d.order ? { ...d.order, text: describe(d.order) } : null,
            refused: d.refused,
            placed,
            orderError,
            approvalExpired: body.approve !== undefined && !matchesApproval,
            nextLookMs: lookMs,
            // Structured numbers for the app's charts and panels.
            state: {
              coin: "ZEC",
              ticker: market.ticker,
              closeTime: market.closeTime,
              secondsLeft: market.secondsLeft,
              target: market.target,
              spot,
              upAsk: market.upAsk,
              upBid: market.upBid,
              downAsk: market.downAsk,
              downBid: market.downBid,
              fairUp: d.quant.fairUp,
              sigmaPerMin: sigma === null ? null : sigma * Math.sqrt(60),
              verdict: d.quant.verdict,
              buyUpMax: d.quant.buyUpMax,
              buyDownMax: d.quant.buyDownMax,
              sellAt: d.quant.sellAt,
              position: d.position,
              dustIgnored: d.dust,
              balanceCents: balance,
              day,
            },
          });
        } catch (e) {
          return json({ error: message(e) }, 502);
        }
      },
    },
  },
});
