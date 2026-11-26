import { createFileRoute } from "@tanstack/react-router";
import { balanceCents, credentialsFromEnv, currentZecMarket, keyShape } from "@/lib/kalshi";
import { position, today, zecSigma, zecSpot } from "@/lib/apitrade";
import { RULES } from "@/lib/rules";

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
        // Whether the reads an API trading run needs work: "ok" or the error,
        // no account data.
        const check = async (work: () => Promise<unknown>) => {
          try {
            await work();
            return "ok";
          } catch (e) {
            return e instanceof Error ? e.message : "error";
          }
        };
        const dayStart = Math.floor(Date.now() / 86_400_000) * 86_400;
        const reads =
          creds && kalshi === "ok"
            ? {
                positions: market ? await check(() => position(creds, market!)) : "no market",
                fills: await check(() => today(creds, dayStart)),
                zecPrice: await check(zecSpot),
                zecVolatility: await check(async () => {
                  if ((await zecSigma()) === null) throw new Error("not enough price history");
                }),
              }
            : undefined;
        // While the key doesn't work, say what shape the stored value has.
        const shape = kalshi === "ok" ? undefined : keyShape(process.env["KALSHI_PRIVATE_KEY"]);
        return Response.json({ ok: true, kalshi, market, reads, keyShape: shape, rules: RULES }, { headers: { "Cache-Control": "no-store" } });
      },
    },
  },
});
