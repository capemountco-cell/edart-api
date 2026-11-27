import { createFileRoute } from "@tanstack/react-router";
import { credentialsFromEnv, kalshi, KalshiError } from "@/lib/kalshi";

// The account's Kalshi API usage level (how many requests a second Kalshi
// allows it). GET reads the level and limits (diagnostics key); POST claims
// the free Advanced level, which Kalshi grants permanently to accounts whose
// recent orders came through the API (the server timer's key, since it
// changes the account).

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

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
const limits = (creds: NonNullable<ReturnType<typeof credentialsFromEnv>>) => kalshi<Record<string, unknown>>(creds, "GET", "/account/limits");

export const Route = createFileRoute("/api/kalshi/api-level")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const expected = process.env["EDART_DIAG_TOKEN"];
        if (!expected || !safeEqual(request.headers.get("x-edart-diag-token") ?? "", expected)) return json({ error: "unauthorized" }, 401);
        const creds = credentialsFromEnv();
        if (!creds) return json({ error: "The Kalshi API key isn't set up on the backend." }, 500);
        try {
          const progress = await kalshi<Record<string, unknown>>(creds, "GET", "/account/api_usage_level/volume_progress").catch((e) => ({ error: why(e) }));
          return json({ limits: await limits(creds), progress });
        } catch (e) {
          return json({ error: why(e) }, 502);
        }
      },
      POST: async ({ request }) => {
        const expected = process.env["EDART_RUNNER_TOKEN"];
        if (!expected || expected.length < 32 || !safeEqual(request.headers.get("x-edart-token") ?? "", expected)) return json({ error: "unauthorized" }, 401);
        const creds = credentialsFromEnv();
        if (!creds) return json({ error: "The Kalshi API key isn't set up on the backend." }, 500);
        // Kalshi answered 400 to a POST with no body: try an empty JSON body,
        // then one naming the Predictions instance (the only one it supports).
        let upgrade = "not tried";
        for (const body of [{}, { exchange_instance: "event_contract" }]) {
          try {
            await kalshi(creds, "POST", "/account/api_usage_level/upgrade", body);
            upgrade = "granted";
            break;
          } catch (e) {
            upgrade = e instanceof KalshiError && e.status === 403 ? "not eligible: no API-placed order among the last 100" : why(e);
            if (!(e instanceof KalshiError && e.status === 400)) break;
          }
        }
        try {
          return json({ upgrade, limits: await limits(creds) });
        } catch (e) {
          return json({ upgrade, limitsError: why(e) });
        }
      },
    },
  },
});
