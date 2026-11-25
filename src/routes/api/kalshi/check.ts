import { createFileRoute } from "@tanstack/react-router";
import { balanceCents, credentialsFromEnv, currentZecMarket, KalshiError } from "@/lib/kalshi";

// Read-only check that the Kalshi API key works: reads the cash balance
// (signed) and the current ZEC 15-minute market (public). Places nothing,
// and never returns anything about the key itself.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "x-edart-token",
};
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store" } });

function safeEqual(a: string, b: string) {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i % (x.length || 1)] ?? 0) ^ (y[i % (y.length || 1)] ?? 0);
  return diff === 0 && x.length > 0;
}

const why = (e: unknown) => (e instanceof KalshiError || e instanceof Error ? e.message : "unknown error");

export const Route = createFileRoute("/api/kalshi/check")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      GET: async ({ request }) => {
        const expected = process.env["EDART_APP_TOKEN"];
        const token = request.headers.get("x-edart-token") ?? "";
        if (!expected || !safeEqual(token, expected)) return json({ error: "unauthorized" }, 401);

        const creds = credentialsFromEnv();
        const [balance, market] = await Promise.allSettled([
          creds ? balanceCents(creds) : Promise.reject(new Error("KALSHI_API_KEY_ID or KALSHI_PRIVATE_KEY is missing")),
          currentZecMarket(),
        ]);
        return json({
          keyConfigured: creds !== null,
          balance: balance.status === "fulfilled" ? { cents: balance.value } : { error: why(balance.reason) },
          market: market.status === "fulfilled" ? market.value : { error: why(market.reason) },
        });
      },
    },
  },
});
