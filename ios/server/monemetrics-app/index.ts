// Supabase Edge Function "monemetrics-app": the read-only data feed for the Monemetrics iOS app.
// The app calls it with the project's public anon key; no Kalshi keys or other secrets ever reach the phone.
// Sources: the bot's own activity and health endpoints (server side) and Kalshi's public market data (this hour's ladder width).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const BOT = "https://edart-api.lovable.app";
const KALSHI = "https://api.elections.kalshi.com/trade-api/v2";
const UA = { "User-Agent": "monemetrics-app/1.0" };
// The bot's read-only diagnostics token (same value as the bot's EDART_DIAG_TOKEN), kept as a Supabase function secret.
const DIAG = Deno.env.get("EDART_DIAG_TOKEN") ?? "";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type" };

type Trade = { ticker: string; coin?: string; side: string; contracts: number; boughtAtCents: number; soldAtCents?: number; costCents: number; proceedsCents?: number; feesCents?: number; profitCents: number; openedAt: string; closedAt: string; how: string; tier?: string };
type Market = { event_ticker: string; close_time: string; floor_strike?: number; strike_type?: string; yes_bid_dollars?: string; yes_ask_dollars?: string };

const cents = (s?: string) => (s === undefined || s === null || s === "" ? null : Math.round(Number(s) * 100));

function cross(lad: [number, number][], lvl: number): number | null {
  for (let i = 0; i + 1 < lad.length; i++) {
    const [k1, m1] = lad[i]!, [k2, m2] = lad[i + 1]!;
    if (m1 >= lvl && lvl >= m2 && m1 !== m2) return k1 + ((m1 - lvl) / (m1 - m2)) * (k2 - k1);
  }
  return null;
}

// Same formula as the bot (src/lib/hourly.ts ladderWidthPct): 90%-to-10% strike distance as a % of the 50% strike.
function widthPct(ms: Market[]): number | null {
  const lad: [number, number][] = [];
  for (const m of ms) {
    const b = cents(m.yes_bid_dollars), a = cents(m.yes_ask_dollars);
    if (typeof m.floor_strike !== "number" || b === null || a === null) continue;
    lad.push([m.floor_strike, (b + a) / 2]);
  }
  if (lad.length < 5) return null;
  lad.sort((x, y) => x[0] - y[0]);
  const L = cross(lad, 50), k90 = cross(lad, 90), k10 = cross(lad, 10);
  if (L === null || k90 === null || k10 === null || L <= 0) return null;
  return ((k10 - k90) / L) * 100;
}

const problems: string[] = [];
async function json<T>(url: string): Promise<T | null> {
  try {
    const bot = url.startsWith(BOT) && DIAG ? { "x-edart-diag-token": DIAG } : {};
    const r = await fetch(url, { headers: { ...UA, ...bot, Accept: "application/json" }, signal: AbortSignal.timeout(25000) });
    if (!r.ok) { problems.push(`${new URL(url).pathname}: HTTP ${r.status}`); return null; }
    return (await r.json()) as T;
  } catch (e) {
    problems.push(`${new URL(url).pathname}: ${String(e).slice(0, 120)}`);
    return null;
  }
}

async function hourNow() {
  const d = await json<{ markets?: Market[] }>(`${KALSHI}/markets?series_ticker=KXBTCD&status=open&limit=1000`);
  const ms = (d?.markets ?? []).filter((m) => m.strike_type === "greater");
  if (!ms.length) return null;
  const close = ms.map((m) => m.close_time).sort()[0]!;
  const ev = ms.filter((m) => m.close_time === close);
  return { eventTicker: ev[0]!.event_ticker, closeTime: close, widthPct: widthPct(ev) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  problems.length = 0;
  const [act, health, hour] = await Promise.all([
    json<{ balanceCents?: number; history?: { trades?: Trade[] }; positions?: unknown[] }>(`${BOT}/api/kalshi/activity?historyDays=8`),
    json<{ rules?: Record<string, any> }>(`${BOT}/api/health`),
    hourNow(),
  ]);
  if (!act) return new Response(JSON.stringify({ error: DIAG ? "bot activity unavailable" : "EDART_DIAG_TOKEN is not set on this function", problems }), { status: 502, headers: { ...cors, "Content-Type": "application/json" } });
  const r = health?.rules ?? {};
  const hf = r.hourlyFav ?? {};
  const u = hf.untilLoss ?? {};
  const body = {
    generatedAt: new Date().toISOString(),
    balanceCents: act.balanceCents ?? 0,
    floorCents: r.balanceFloor?.cents ?? 500,
    openPositions: (act.positions ?? []).length,
    trades: (act.history?.trades ?? []).map((t) => ({ ticker: t.ticker, side: t.side, contracts: t.contracts, boughtAtCents: t.boughtAtCents, costCents: t.costCents, profitCents: t.profitCents, openedAt: t.openedAt, closedAt: t.closedAt, how: t.how })),
    rules: {
      series: hf.series ?? "KXBTCD",
      calmMaxWidthPct: hf.calm?.maxWidthPct ?? 0.55,
      fraction: u.fraction ?? 0.25,
      maxCents: u.maxCents ?? 5000,
      jumpyCents: u.jumpyCents ?? 100,
      comeback: u.comeback ? { since: u.comeback.since, wins: u.comeback.wins, smallCents: u.comeback.smallCents } : null,
      jumpyTest: u.jumpyTest ? { since: u.jumpyTest.since, cents: u.jumpyTest.cents, minWidthPct: u.jumpyTest.minWidthPct ?? null } : null,
      calmBand: u.calmBand ? { minWidthPct: u.calmBand.minWidthPct, maxWidthPct: u.calmBand.maxWidthPct, maxCents: u.calmBand.maxCents } : null,
      safetyStopPct: r.drawdownStop?.pct ?? r.drawdownStop?.fraction ?? null,
      jumpyBand: u.jumpyBand ? { minWidthPct: u.jumpyBand.minWidthPct, maxWidthPct: u.jumpyBand.maxWidthPct, cents: u.jumpyBand.cents } : null,
    },
    hour,
    problems,
  };
  return new Response(JSON.stringify(body), { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
});
