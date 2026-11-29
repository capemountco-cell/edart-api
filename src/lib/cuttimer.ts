import { cutTimerGet, cutTimerSeed } from "@/lib/apitrade";

/**
 * The loss cut's 60-second grace timer lives in memory, but the server can run consecutive 2-second steps on
 * different instances, which lose it: on Nov 29 04:05-04:06 UTC a DOGE trade's timer restarted ("0s so far")
 * while its bid stayed under -30%, so the grace never ran out. These helpers keep each held position's timer in
 * the platform's cache (Cloudflare's Cache API) between steps. Best effort: any failure leaves the in-memory timer.
 */
const BASE = "https://edart-cut-timer.internal/";
type CacheLike = { match(req: Request): Promise<Response | undefined>; put(req: Request, res: Response): Promise<void>; delete(req: Request): Promise<boolean> };
function store(): CacheLike | null {
  const c = (globalThis as { caches?: { default?: CacheLike } }).caches;
  return c?.default ?? null;
}
const req = (key: string) => new Request(BASE + encodeURIComponent(key));

/** Before deciding: restore saved timers for these position keys. */
export async function loadCutTimers(keys: string[]): Promise<void> {
  const c = store();
  if (!c) return;
  await Promise.all(
    keys.map(async (k) => {
      try {
        const r = await c.match(req(k));
        if (r) cutTimerSeed(k, Number(await r.text()));
      } catch {
        /* keep the in-memory timer */
      }
    }),
  );
}

/** After deciding: save the running timers, and drop the ones that stopped (bounced back or sold). */
export async function saveCutTimers(keys: string[]): Promise<void> {
  const c = store();
  if (!c) return;
  await Promise.all(
    keys.map(async (k) => {
      try {
        const since = cutTimerGet(k);
        if (since === undefined) await c.delete(req(k));
        else await c.put(req(k), new Response(String(since), { headers: { "Cache-Control": "max-age=1200" } }));
      } catch {
        /* best effort */
      }
    }),
  );
}
