// Supabase Edge Function "monemetrics-strict": each 15-minute rule's standing on the bot's stricter paper test, for the
// Monemetrics app's "Going live" card. Read-only, public data (paper picks and Kalshi's public results); the app calls it
// with the project's public anon key. Kept apart from monemetrics-app so that feed's size and speed don't change.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const KALSHI = "https://api.elections.kalshi.com/trade-api/v2";
const SB_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type" };
const out = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function json<T>(url: string): Promise<T | null> {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, { headers: { "User-Agent": "monemetrics-app/1.0", Accept: "application/json" }, signal: AbortSignal.timeout(20000) }).catch(() => null);
    if (r?.ok) return (await r.json()) as T;
    await new Promise((ok) => setTimeout(ok, 1200));
  }
  return null;
}
async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${name}`, { method: "POST", headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(args), signal: AbortSignal.timeout(25000) });
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return (await r.json()) as T;
}

// Dec 24, 2026 (the owner: "how far along is paper from going live, we need to add something like that in the app"): each
// 15-minute rule's standing on the bot's stricter paper test (src/lib/loose15.ts STRICT_TEST, PROMOTABLE, rulePaperBets):
// real money ($0.25) only while it has 100+ settled paper bets in 7 days AND both its last 100 and its whole 7 days are
// ahead, each price + 2c with Kalshi's fee counted. Same picks (paper15_rule_s over 7 days) and Kalshi results as the bot.
// Keep STRICT_DEFS in step with loose15.ts PROMOTABLE.
const STRICT_DEFS = [
  { id: "early50", series: "KXBTC15M", lo: 50, hi: 60, smin: 610, smax: 869, mom: 120 },
  { id: "eth_early50", series: "KXETH15M", lo: 50, hi: 60, smin: 600, smax: 869, mom: 120 },
  { id: "eth_mid65", series: "KXETH15M", lo: 65, hi: 70, smin: 300, smax: 449, mom: 60 },
  { id: "eth_fav55", series: "KXETH15M", lo: 55, hi: 60, smin: 450, smax: 599, mom: 120 },
  { id: "eth_late55", series: "KXETH15M", lo: 55, hi: 75, smin: 180, smax: 299, mom: 60 },
  { id: "hype_mid50", series: "KXHYPE15M", lo: 50, hi: 60, smin: 300, smax: 449, mom: 60 },
  { id: "hype_mid60", series: "KXHYPE15M", lo: 60, hi: 65, smin: 300, smax: 449, mom: 60 },
  { id: "hype_late50", series: "KXHYPE15M", lo: 50, hi: 55, smin: 120, smax: 299, mom: 60 },
  { id: "hype_early55", series: "KXHYPE15M", lo: 55, hi: 60, smin: 600, smax: 869, mom: 120 },
  { id: "bnb_late65", series: "KXBNB15M", lo: 65, hi: 70, smin: 120, smax: 299, mom: 120 },
  { id: "bnb_late50", series: "KXBNB15M", lo: 50, hi: 55, smin: 120, smax: 299, mom: 60 },
  { id: "bnb_fav85", series: "KXBNB15M", lo: 85, hi: 90, smin: 180, smax: 299, mom: 120 },
  { id: "doge_late60", series: "KXDOGE15M", lo: 55, hi: 70, smin: 60, smax: 179, mom: 60 },
  { id: "doge_mid50", series: "KXDOGE15M", lo: 50, hi: 65, smin: 300, smax: 449, mom: 120 },
  { id: "xrp_late60", series: "KXXRP15M", lo: 55, hi: 70, smin: 60, smax: 179, mom: 60 },
  { id: "sol_early50", series: "KXSOL15M", lo: 50, hi: 55, smin: 600, smax: 869, mom: 120 },
  { id: "sol_late60", series: "KXSOL15M", lo: 60, hi: 65, smin: 180, smax: 299, mom: 120 },
  { id: "zec_mid50", series: "KXZEC15M", lo: 50, hi: 65, smin: 300, smax: 449, mom: 60 },
  { id: "fav72", series: "KXBTC15M", lo: 72, hi: 79, smin: 520, smax: 560, mom: 0 },
  { id: "fav80", series: "KXBTC15M", lo: 81, hi: 85, smin: 450, smax: 599, mom: 120 },
  { id: "late60", series: "KXBTC15M", lo: 55, hi: 70, smin: 60, smax: 179, mom: 60 },
];
type StrictStanding = { ok: boolean; bets: number; needBets: number; lastNet: number; weekNet: number };
const STRICT_N = 100;
// Dec 24, 2026 (the owner: Fav72 live at $0.25): loose15.ts STRICT_MIN.
const STRICT_MIN: Record<string, number> = { fav72: 30 };
let strictCache: { ms: number; map: Map<string, StrictStanding> } | null = null;
function strictNet(price: number, won: boolean): number {
  const q = Math.min(99, price + 2);
  const fee = (7 * (100 - q)) / 100;
  return (won ? (100 * (100 - q)) / q - fee : -100 - fee) / 100;
}
async function strictStandings(): Promise<Map<string, StrictStanding>> {
  if (strictCache && Date.now() - strictCache.ms < 5 * 60_000) return strictCache.map;
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const minTs = Math.floor(Date.parse(since) / 1000);
  const series = [...new Set(STRICT_DEFS.map((d) => d.series))];
  const results = new Map<string, string>();
  await Promise.all(series.map(async (sr) => {
    let cursor = "";
    for (let i = 0; i < 3; i++) {
      const k = await json<{ markets?: { ticker: string; result?: string }[]; cursor?: string }>(`${KALSHI}/markets?series_ticker=${sr}&status=settled&min_close_ts=${minTs}&limit=1000${cursor ? `&cursor=${cursor}` : ""}`);
      for (const m of k?.markets ?? []) if (m.result === "yes" || m.result === "no") results.set(m.ticker, m.result);
      if (!k?.cursor) break;
      cursor = k.cursor;
    }
  }));
  const map = new Map<string, StrictStanding>();
  // Four reads at a time, each tried twice: all twenty at once time out.
  const queue = [...STRICT_DEFS];
  const work = async () => { for (let d = queue.shift(); d; d = queue.shift()) await one(d); };
  const one = async (d: (typeof STRICT_DEFS)[number]) => {
    const args = { p_series: d.series, p_since: since, p_lo: d.lo, p_hi: d.hi, p_smin: d.smin, p_smax: d.smax, p_mom_s: d.mom };
    type Pick = { ticker: string; ts: string; side: string; price: number };
    const picks = await rpc<Pick[]>("paper15_rule_s", args).catch(() => rpc<Pick[]>("paper15_rule_s", args)).catch(() => null);
    if (!picks) return;
    const done = picks.filter((p) => results.has(p.ticker) && (p.side === "yes" || p.side === "no")).sort((a, z) => a.ts.localeCompare(z.ts));
    const net = (arr: typeof done) => Math.round(arr.reduce((t, p) => t + strictNet(Number(p.price), results.get(p.ticker) === p.side), 0) * 100) / 100;
    const lastNet = net(done.slice(-STRICT_N)), weekNet = net(done);
    const need = STRICT_MIN[d.id] ?? STRICT_N;
    map.set(d.id, { ok: done.length >= need && lastNet > 0 && weekNet > 0, bets: done.length, needBets: need, lastNet, weekNet });
  };
  await Promise.all([work(), work(), work(), work()]);
  if (map.size === STRICT_DEFS.length) strictCache = { ms: Date.now(), map };
  return map;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const map = await strictStandings().catch(() => new Map<string, StrictStanding>());
  if (!map.size) return out({ error: "paper records unavailable" }, 502);
  return out({ generatedAt: new Date().toISOString(), needBets: STRICT_N, addCents: 2, rules: Object.fromEntries(map) });
});
