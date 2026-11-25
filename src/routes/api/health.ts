import { createFileRoute } from "@tanstack/react-router";
import { balanceCents, credentialsFromEnv, currentZecMarket } from "@/lib/kalshi";

// Public status. `kalshi` says only whether the Kalshi API key signs in
// ("ok", "missing" or the error); no balance or other account data.
export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async () => {
        const creds = credentialsFromEnv();
        let kalshi = "missing";
        if (creds) {
          try {
            await balanceCents(creds);
            kalshi = "ok";
          } catch (e) {
            kalshi = e instanceof Error ? e.message : "error";
          }
        }
        let market: string | null = null;
        try {
          market = (await currentZecMarket())?.ticker ?? null;
        } catch {
          market = null;
        }
        return Response.json({ ok: true, kalshi, market }, { headers: { "Cache-Control": "no-store" } });
      },
    },
  },
});
