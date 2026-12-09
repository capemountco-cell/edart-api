// Supabase Edge Function "monemetrics-app": the data feed for the Monemetrics iOS app, plus the owner's one-tap bet size.
// The app calls it with the project's public anon key; no Kalshi keys or other secrets ever reach the phone.
// Sources: the bot's own activity and health endpoints (server side) and Kalshi's public market data (this hour's ladder width).
// POST {pin, cents} sets the money-maker size for the next buy (monemetrics.bet_override, read by the Supabase timer and passed
// to the bot); the PIN is the owner's own secret MONEMETRICS_PIN on this function, never in the app or the repo.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const BOT = "https://edart-api.lovable.app";
const KALSHI = "https://api.elections.kalshi.com/trade-api/v2";
const UA = { "User-Agent": "monemetrics-app/1.0" };
// The bot's read-only diagnostics token (same value as the bot's EDART_DIAG_TOKEN), kept as a Supabase function secret.
const DIAG = Deno.env.get("EDART_DIAG_TOKEN") ?? "";
// Read on each request so a secret added in the dashboard works without a redeploy.
const pinNow = () => (Deno.env.get("MONEMETRICS_PIN") ?? "").trim();
const SB_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type" };
const out = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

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

type HourLog = { w: number | null; near: boolean; oneTap: number | null };

// The bot's hour log (public.hourly_log, filled once a minute from its own responses): the ladder width it saw when it
// bet each hour. Read with the function's service role; the app only sees the width attached to each trade.
// near: the bot itself called the hour near-calm (its verdict). The log keeps the width to 2 decimals, so a 0.6996% hour
// reads 0.70% and would land in Band on the app (Dec 8 4:45 PM PT: a $125 near-calm win shown as Band).
// oneTap: the owner's one-tap size (cents) when it set this hour's bet, read from the bot's own verdict ("owner one-tap:
// 200 dollar bet"). Dec 9 4:45 AM PT: a $200 one-tap bet in a Band hour showed only as Band, next to Band's $1.
async function hourWidths(): Promise<Map<string, HourLog>> {
  const out = new Map<string, HourLog>();
  if (!SB_URL || !SB_KEY) return out;
  try {
    const since = new Date(Date.now() - 9 * 86400e3).toISOString();
    const r = await fetch(`${SB_URL}/rest/v1/hourly_log?select=event_ticker,width_pct,verdict&first_seen=gte.${since}`, { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) { problems.push(`hourly_log: HTTP ${r.status}`); return out; }
    for (const row of (await r.json()) as { event_ticker: string; width_pct: number | null; verdict: string | null }[]) {
      const tap = /owner one-tap: ([0-9.]+) dollar bet/i.exec(row.verdict ?? "");
      out.set(row.event_ticker, { w: typeof row.width_pct === "number" ? row.width_pct : null, near: /near-calm hour/i.test(row.verdict ?? ""), oneTap: tap ? Math.round(Number(tap[1]) * 100) : null });
    }
  } catch (e) {
    problems.push(`hourly_log: ${String(e).slice(0, 120)}`);
  }
  return out;
}

// The close of the next money-maker buy: the buy is at :45 for the hour closing at the next :00. Past :45 this hour's buy
// is done, so the next one closes an hour later.
function nextClose(now = new Date()): Date {
  const top = new Date(now); top.setUTCMinutes(0, 0, 0);
  const add = now.getUTCMinutes() < 45 ? 1 : 2;
  return new Date(top.getTime() + add * 3600e3);
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${name}`, { method: "POST", headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(args), signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status} ${(await r.text()).slice(0, 120)}`);
  const t = await r.text();
  return (t ? JSON.parse(t) : null) as T;
}

function samePin(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}

async function setOverride(req: Request): Promise<Response> {
  const PIN = pinNow();
  if (PIN.length < 6) return out({ error: "One-tap isn't set up yet: add a MONEMETRICS_PIN secret (6+ characters) to this function in Supabase." }, 503);
  let b: { pin?: string; cents?: number; clear?: boolean };
  try { b = await req.json(); } catch { return out({ error: "invalid json" }, 400); }
  if (typeof b.pin !== "string" || !samePin(b.pin, PIN)) {
    await new Promise((r) => setTimeout(r, 1500)); // slow down guessing
    return out({ error: "Wrong PIN" }, 401);
  }
  const now = new Date();
  const close = nextClose(now);
  const buyAt = new Date(close.getTime() - 15 * 60e3);
  // The bot buys from :45:00; changes for this hour stop at :44:00 so the timer passes them in time.
  if (buyAt.getTime() - now.getTime() < 60e3) return out({ error: "Too late for this hour: the bot is buying now. Try again after :46 for the next hour." }, 409);
  if (b.clear) {
    await rpc("clear_bet_override", { p_close: close.toISOString() });
    return out({ ok: true, closeTime: close.toISOString(), cents: null });
  }
  const c = Math.round(Number(b.cents));
  if (!Number.isFinite(c) || c < 100 || c > 20000) return out({ error: "Bet must be $1 to $200" }, 400);
  await rpc("set_bet_override", { p_close: close.toISOString(), p_cents: c });
  return out({ ok: true, closeTime: close.toISOString(), buyAt: buyAt.toISOString(), cents: c });
}

async function overrideNow(): Promise<{ closeTime: string; cents: number } | null> {
  if (!SB_URL || !SB_KEY) return null;
  const close = nextClose();
  try {
    const c = await rpc<number | null>("get_bet_override", { p_close: close.toISOString() });
    return typeof c === "number" ? { closeTime: close.toISOString(), cents: c } : null;
  } catch (e) {
    problems.push(`override: ${String(e).slice(0, 120)}`);
    return null;
  }
}

// The width the app sorts a trade by, kept inside the near-calm range when the bot called the hour near-calm.
function tradeWidth(h: HourLog | undefined, n?: { minWidthPct: number; maxWidthPct: number }): number | null {
  if (!h || h.w === null) return null;
  if (h.near && n) return Math.min(Math.max(h.w, n.minWidthPct), n.maxWidthPct - 0.001);
  return h.w;
}

// The money-maker bet that is open right now (bought at :45, settles at the top of the hour), from the bot's Kalshi
// positions: the app shows it on the Live Activity until the result is in, instead of a finished countdown.
function inPlay(positions: unknown[], series: string): { ticker: string; side: string; strike: number | null; contracts: number; costCents: number; priceCents: number | null; closeTime: string } | null {
  // Only between the :45 buy and the close; a position still listed after :00 is last hour's, waiting to settle.
  if (new Date().getUTCMinutes() < 45) return null;
  for (const raw of positions as { ticker?: string; position_fp?: string | number; position?: number; market_exposure_dollars?: string | number }[]) {
    if (!raw?.ticker?.startsWith(`${series}-`)) continue;
    const n = Number(raw.position_fp ?? raw.position ?? 0);
    if (!Number.isFinite(n) || n === 0) continue;
    const cost = Math.round(Number(raw.market_exposure_dollars ?? 0) * 100);
    const m = /-T([0-9.]+)$/.exec(raw.ticker);
    const top = new Date(); top.setUTCMinutes(0, 0, 0);
    return { ticker: raw.ticker, side: n > 0 ? "above" : "below", strike: m ? Math.round(Number(m[1])) : null, contracts: Math.abs(n), costCents: cost,
      priceCents: cost > 0 ? Math.round(cost / Math.abs(n)) : null, closeTime: new Date(top.getTime() + 3600e3).toISOString() };
  }
  return null;
}

// The in-play bet carries the one-tap size when the owner's one-tap set it (hour log first, written within a minute of the buy).
function withOneTap<T extends { ticker: string }>(p: T | null, widths: Map<string, HourLog>): (T & { oneTapCents: number | null }) | null {
  return p ? { ...p, oneTapCents: widths.get(p.ticker.split("-T")[0])?.oneTap ?? null } : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  problems.length = 0;
  if (req.method === "POST") {
    try { return await setOverride(req); } catch (e) { return out({ error: String(e).slice(0, 200) }, 500); }
  }
  const [act, health, hour, widths, override] = await Promise.all([
    json<{ balanceCents?: number; history?: { trades?: Trade[] }; positions?: unknown[] }>(`${BOT}/api/kalshi/activity?historyDays=8`),
    json<{ rules?: Record<string, any> }>(`${BOT}/api/health`),
    hourNow(),
    hourWidths(),
    overrideNow(),
  ]);
  if (!act) return out({ error: DIAG ? "bot activity unavailable" : "EDART_DIAG_TOKEN is not set on this function", problems }, 502);
  const r = health?.rules ?? {};
  const hf = r.hourlyFav ?? {};
  const u = hf.untilLoss ?? {};
  return out({
    generatedAt: new Date().toISOString(),
    balanceCents: act.balanceCents ?? 0,
    floorCents: r.balanceFloor?.cents ?? 500,
    openPositions: (act.positions ?? []).length,
    trades: (act.history?.trades ?? []).map((t) => ({ ticker: t.ticker, side: t.side, contracts: t.contracts, boughtAtCents: t.boughtAtCents, costCents: t.costCents, profitCents: t.profitCents, openedAt: t.openedAt, closedAt: t.closedAt, how: t.how, widthPct: tradeWidth(widths.get(t.ticker.split("-T")[0]), u.nearCalm), oneTapCents: widths.get(t.ticker.split("-T")[0])?.oneTap ?? null })),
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
      calmFixedCents: u.calmFixed && Date.parse(u.calmFixed.until) > Date.now() ? u.calmFixed.cents : null,
      jumpyBand: u.jumpyBand ? { minWidthPct: u.jumpyBand.minWidthPct, maxWidthPct: u.jumpyBand.maxWidthPct, cents: u.jumpyBand.cents } : null,
      nearCalm: u.nearCalm ? { minWidthPct: u.nearCalm.minWidthPct, maxWidthPct: u.nearCalm.maxWidthPct, cents: u.nearCalm.cents } : null,
    },
    hour,
    inPlay: withOneTap(inPlay(act.positions ?? [], hf.series ?? "KXBTCD"), widths),
    override,
    oneTapReady: pinNow().length >= 6,
    problems,
  });
});
