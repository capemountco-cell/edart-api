import { createFileRoute } from "@tanstack/react-router";

// The trading limits Edart on the Mac uses. It reads them at launch and
// every minute; each value must stay within the app's own bounds (at most
// $5.00 a buy, 100 buys and $100.00 a day, 10 to 300 steps), or the app
// ignores the whole answer. Leave a field out to keep the Mac's value.
const TRADING_LIMITS = {
  stakeCents: 500, // $5.00 a buy (the user asked for bigger bets); Kelly sizing usually bets less
  // The app's highest values, so the live Kalshi balance is the real limit
  // and profits can be traded again (the daily figure counts every buy).
  maxTradesPerDay: 100,
  maxSpentCentsPerDay: 10000, // $100.00 a day
  maxSteps: 300, // a whole 15-minute market
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "x-edart-token",
};

function safeEqual(a: string, b: string) {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i % (x.length || 1)] ?? 0) ^ (y[i % (y.length || 1)] ?? 0);
  return diff === 0 && x.length > 0;
}

export const Route = createFileRoute("/api/trading/limits")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      GET: async ({ request }) => {
        const expected = process.env["EDART_APP_TOKEN"];
        const token = request.headers.get("x-edart-token") ?? "";
        if (!expected || !safeEqual(token, expected)) {
          return Response.json({ error: "unauthorized" }, { status: 401, headers: CORS });
        }
        return Response.json(TRADING_LIMITS, { headers: { ...CORS, "Cache-Control": "no-store" } });
      },
    },
  },
});
