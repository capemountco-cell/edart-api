import { createFileRoute } from "@tanstack/react-router";
import { balanceCents, credentialsFromEnv } from "@/lib/kalshi";
import { historyLedger } from "@/lib/ledger";
import { RULES } from "@/lib/rules";

// Trade history for the app's History screen: every closed trade over the
// last `days` days (1-365, default 30), rebuilt from Kalshi's own fills and
// settlements with fees included, grouped by day in the user's time zone
// (`tz`, default America/Los_Angeles). Read-only; token-protected like the
// trading step.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "x-edart-token",
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store" } });

function safeEqual(a: string, b: string) {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i % (x.length || 1)] ?? 0) ^ (y[i % (y.length || 1)] ?? 0);
  return diff === 0 && x.length > 0;
}

/** A time zone name Intl accepts, else the default. */
export function zoneOrDefault(tz: string | null): string {
  const fallback = "America/Los_Angeles";
  if (!tz || tz.length > 64) return fallback;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return fallback;
  }
}

/** Days asked for, kept within 1-365. */
export function daysOrDefault(raw: string | null): number {
  const n = Math.floor(Number(raw ?? 30));
  return Number.isFinite(n) ? Math.min(365, Math.max(1, n)) : 30;
}

export const Route = createFileRoute("/api/kalshi/history")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      GET: async ({ request }) => {
        const expected = process.env["EDART_APP_TOKEN"];
        const token = request.headers.get("x-edart-token") ?? "";
        if (!expected || !safeEqual(token, expected)) return json({ error: "unauthorized" }, 401);
        const creds = credentialsFromEnv();
        if (!creds) return json({ error: "The Kalshi API key isn't set up on the backend." }, 500);
        const url = new URL(request.url);
        const days = daysOrDefault(url.searchParams.get("days"));
        const tz = zoneOrDefault(url.searchParams.get("tz"));
        try {
          const [history, balance] = await Promise.all([historyLedger(creds, days, tz), balanceCents(creds)]);
          // When the current setup (rules version) took effect, so the app can open History on "since the latest
          // setup": the high-confidence ladder's start (the totals the trading reports use as "since the rule change").
          const since = RULES.bounce?.confidence?.highLevel?.since ?? null;
          const setup = since ? { since, name: "High-confidence ladder, hold to close" } : null;
          return json({ ...history, balanceCents: balance, days: history.days, period: { days, tz }, setup });
        } catch (e) {
          return json({ error: e instanceof Error ? e.message : "unknown error" }, 502);
        }
      },
    },
  },
});
