// Supabase Edge Function "monemetrics-app": the data feed for the Monemetrics iOS app, plus the owner's one-tap bet size.
// The app calls it with the project's public anon key; no Kalshi keys or other secrets ever reach the phone.
// Sources: the bot's own activity and health endpoints (server side) and Kalshi's public market data (this hour's ladder width).
// POST {pin, raise: true} asks the bot to raise the next buy (monemetrics.bet_override, read by the Supabase timer and passed
// to the bot); {pin, clear: true} undoes it. Since Dec 9 PM PT a tap is a Raise request, not a size: the bot raises only calm
// hours, by the Kelly share on the trusted win rate (src/lib/hourly.ts calmRaiseShare). The PIN is the owner's own secret
// MONEMETRICS_PIN on this function, never in the app or the repo.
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

// Dec 9 4:30 PM PT (the owner: "let's start from today & every 24 hours this gets updated"): each hour type's win rate comes
// from live bets only, counted from Dec 9 00:00 PT (the day the owner asked) up to the last midnight PT, so it moves once a day. No replay numbers.
const RATE_SINCE = "2026-12-09T08:00:00Z";
// Mirrors src/lib/hourly.ts LIVE_TEST (the one-week test of the Dec 11 sizes).
const LIVE_TEST_UNTIL = "2026-12-21T21:45:00Z";
const RATE_DAYS = () => Math.max(8, Math.ceil((Date.now() - Date.parse(RATE_SINCE)) / 86400e3) + 1);

// The last midnight in Pacific time (00:00 America/Los_Angeles) at or before `now`.
function midnightPT(now = new Date()): Date {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
    .formatToParts(now).filter((x) => x.type !== "literal").map((x) => [x.type, Number(x.value)]));
  const local = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const offset = Math.round((local - Math.floor(now.getTime() / 1000) * 1000) / 60e3) * 60e3;
  return new Date(Date.UTC(p.year, p.month - 1, p.day) - offset);
}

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

// Dec 13 (the owner, after a card read "Choppy 0.93%" for an hour the bot bought as Sweet spot at 0.49%: "card was out of
// date / can we fix that it's really bad"): the ladder narrows as the hour runs out, about with the square root of the time
// left, so a width read before :45 is too wide for the :45 buy. Over 77 hours the raw :30 reading named the :45 hour type
// 27% of the time; scaled to the 15 minutes left at :45 it named it 66% (average miss 0.09 points, was 0.33).
function widthAtBuy(w: number | null, msLeft: number): number | null {
  if (w === null) return null;
  const mins = Math.min(75, Math.max(15, msLeft / 60e3));
  return Math.round(w * Math.sqrt(15 / mins) * 1000) / 1000;
}

const problems: string[] = [];
// Dec 21 (the owner: "Paper isn't looking great why?"): every feed load asked Kalshi for ~150 single markets at once (each
// paper hourly bet's result), so Kalshi answered 429 and whole coin lists dropped out of the paper cards. Kalshi calls now go
// 6 at a time, a 429 is retried twice after a pause, and a settled market's result (which never changes) is kept between loads.
let kalshiBusy = 0;
const kalshiWait: (() => void)[] = [];
async function kalshiSlot<T>(f: () => Promise<T>): Promise<T> {
  if (kalshiBusy >= 6) await new Promise<void>((res) => kalshiWait.push(res));
  kalshiBusy++;
  try { return await f(); } finally { kalshiBusy--; kalshiWait.shift()?.(); }
}
const settledResult = new Map<string, string>();
async function marketResult(ticker: string): Promise<string | undefined> {
  const hit = settledResult.get(ticker);
  if (hit) return hit;
  const d = await json<{ market?: { result?: string } }>(`${KALSHI}/markets/${encodeURIComponent(ticker)}`);
  const res = d?.market?.result;
  if (res === "yes" || res === "no") settledResult.set(ticker, res);
  return res;
}
async function json<T>(url: string): Promise<T | null> {
  try {
    const bot = url.startsWith(BOT) && DIAG ? { "x-edart-diag-token": DIAG } : {};
    const go = () => fetch(url, { headers: { ...UA, ...bot, Accept: "application/json" }, signal: AbortSignal.timeout(25000) });
    const k = url.startsWith(KALSHI);
    let r = k ? await kalshiSlot(go) : await go();
    for (let i = 0; k && r.status === 429 && i < 2; i++) {
      await new Promise((res) => setTimeout(res, 800 * (i + 1)));
      r = await kalshiSlot(go);
    }
    if (!r.ok) { problems.push(`${new URL(url).pathname}: HTTP ${r.status}`); return null; }
    return (await r.json()) as T;
  } catch (e) {
    problems.push(`${new URL(url).pathname}: ${String(e).slice(0, 120)}`);
    return null;
  }
}

// Dec 14 (the owner: "Show the sell-early results in the History tab"): for a money-maker bet the bot sold before the close,
// what holding to the close would have made or lost, from how Kalshi settled the market (settle fee left out).
async function heldResults(trades: Trade[], series: string): Promise<Map<string, number>> {
  const sold = trades.filter((t) => t.how === "sold" && t.ticker.startsWith(series)).slice(-20);
  const out = new Map<string, number>();
  await Promise.all(sold.map(async (t) => {
    const res = await marketResult(t.ticker);
    if (res !== "yes" && res !== "no") return;
    const won = (res === "yes") === (t.side === "up" || t.side === "yes");
    out.set(`${t.ticker}|${t.openedAt}`, Math.round((won ? t.contracts * 100 : 0) - t.costCents));
  }));
  return out;
}

// Dec 16 (the owner: "show each hour's warning-sign count"): the bot's three warning signs (src/lib/hourly.ts warningSigns)
// for the line it would buy right now: a weak hour, Bitcoin 0.25%+ toward the line in the last 5 minutes, a line closer than
// 0.6x the width (0.4 until Dec 18 6:20 AM PT, 0.5 until 9:15 AM PT; a sign-free line priced 90-95% is bought instead when there is one). 0 signs: full size; 1: at most 10% of the cash (25% until Dec 18); 2+: the bot skips. null when no line is priced 90-95% yet.
function strongPart(w: number, p: number): boolean {
  if (w < 0.4) return true;
  if (w < 0.55) return p < 93;
  if (w < 0.7) return w < 0.62 && p < 93;
  if (w < 1.2) return w >= 0.8 && p >= 93;
  return w >= 1.5 || p < 93;
}
async function hourSigns(ev: Market[], w: number | null): Promise<{ signs: string[]; side: string; strike: number; priceCents: number } | null> {
  if (w === null || w <= 0) return null;
  // Dec 18: Bitcoin "now" is Coinbase's live ticker (the 1-minute candles run 2-3 minutes behind); the 5-minute move is
  // measured against the candle that closed 5 minutes ago (src/lib/btcprice.ts).
  const c = await json<number[][]>("https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60");
  if (!Array.isArray(c) || c.length < 7) return null;
  const t = await json<{ price?: string }>("https://api.exchange.coinbase.com/products/BTC-USD/ticker").catch(() => null);
  const live = Number(t?.price);
  const spot = Number.isFinite(live) && live > 0 ? live : c[0]![4]!;
  const nowSec = Date.now() / 1000;
  const old = c.find((x) => x[0]! + 60 <= nowSec - 300 && x[0]! + 60 >= nowSec - 480);
  const move5 = old ? Math.log(spot / old[4]!) : 0;
  const cand: { side: "yes" | "no"; price: number; strike: number }[] = [];
  for (const m of ev) {
    if (typeof m.floor_strike !== "number" || Math.abs(m.floor_strike - spot) / spot > 0.02) continue;
    const ya = cents(m.yes_ask_dollars), yb = cents(m.yes_bid_dollars);
    if (ya !== null && ya >= 90 && ya <= 95) cand.push({ side: "yes", price: ya, strike: m.floor_strike });
    if (yb !== null && 100 - yb >= 90 && 100 - yb <= 95) cand.push({ side: "no", price: 100 - yb, strike: m.floor_strike });
  }
  if (cand.length === 0) return null;
  cand.sort((x, y) => Math.abs(x.price - 92.5) - Math.abs(y.price - 92.5));
  const signsOf = (x: { side: "yes" | "no"; price: number; strike: number }) => {
    const signs: string[] = [];
    if (!strongPart(w, x.price)) signs.push("weak hour");
    if ((x.side === "yes" ? -move5 : move5) * 100 >= 0.25) signs.push("Bitcoin jumped toward the line");
    const cushion = ((x.side === "yes" ? spot - x.strike : x.strike - spot) / spot) * 100;
    if (cushion / w < 0.6) signs.push("line close for the width");
    return signs;
  };
  // Dec 18 roomy-line rule: when the usual line has a sign, the bot buys a sign-free line priced 90-95% if there is one.
  let best = cand[0]!, signs = signsOf(best);
  if (signs.length > 0) {
    const alt = cand.find((x) => signsOf(x).length === 0);
    if (alt) { best = alt; signs = []; }
  }
  return { signs, side: best.side === "yes" ? "above" : "below", strike: Math.round(best.strike), priceCents: best.price };
}

async function hourNow() {
  const d = await json<{ markets?: Market[] }>(`${KALSHI}/markets?series_ticker=KXBTCD&status=open&limit=1000`);
  const all = (d?.markets ?? []).filter((m) => m.strike_type === "greater");
  const pick = (ms: Market[]) => {
    if (!ms.length) return null;
    const close = ms.map((m) => m.close_time).sort()[0]!;
    const ev = ms.filter((m) => m.close_time === close);
    return { eventTicker: ev[0]!.event_ticker, closeTime: close, widthPct: widthPct(ev) };
  };
  // The next hour's width as it should read at the :45 buy (widthAtBuy); the reading as it is now stays in nowWidthPct.
  const atBuy = (h: ReturnType<typeof pick>) => h && { ...h, nowWidthPct: h.widthPct, widthPct: widthAtBuy(h.widthPct, Date.parse(h.closeTime) - Date.now()) };
  const left = (m: Market) => Date.parse(m.close_time) - Date.now();
  // The hour the NEXT bet is on: from :45 the bot has already bought this hour, and its ladder narrows toward the close
  // (Dec 9 3:53 PM PT: a Choppy $1 hour read "Sweet spot $350 NOW" after the buy). So only hours more than 15 minutes
  // from their close count; that also skips an hour Kalshi still lists just after it closed (Dec 9 3:06 PM PT: 0.35%
  // "Calm" while the real hour read 1.52%).
  // Kalshi opens the next hour's market around the top of the hour, so from :45 to :00 there may be none yet; then there
  // is no next reading (null), never a later market (Dec 9 3:57 PM PT: the daily 2 PM-next-day market read 10.46%, "Wild").
  const nextMs = all.filter((m) => left(m) > 15 * 60e3 && left(m) <= 75 * 60e3);
  const nb = atBuy(pick(nextMs));
  const next = nb && { ...nb, warn: await hourSigns(nextMs.filter((m) => m.close_time === nb.closeTime), nb.widthPct).catch(() => null) };
  // The hour in play (bought at :45, closing within 15 minutes): only for the "after the buy" line.
  const live = pick(all.filter((m) => left(m) > 30e3 && left(m) <= 15 * 60e3));
  return { next, live };
}

// Dec 16 (the owner: "when approx do these bets result in a loss ... a progress bar"): each bet's warning-sign count from the
// bot's verdict ("(no warning signs)", "(1 warning sign: ...)"). From SIGNS_SINCE, when the bot started sizing by the signs,
// a bet with neither text had none. Earlier bets: null (the app seeds them from the Nov 29 - Dec 16 record).
const SIGNS_SINCE = "2026-12-16T21:00:00Z";
function signsOf(v: string, firstSeen: string): number | null {
  const m = /\(([0-9]+) warning signs?:/i.exec(v);
  if (m) return Number(m[1]);
  if (/no warning signs/i.test(v)) return 0;
  return firstSeen >= SIGNS_SINCE ? 0 : null;
}

type HourLog = { signs: number | null; w: number | null; near: boolean; oneTap: number | null; raise: number | null; raiseBy: "auto" | "tap" | null; close: string | null; why: string | null; betCents: number | null; atCents: number | null; liveCents: number | null; momentumPct: number | null; momentumExtraCents: number | null };

// Dec 9 8 PM PT (the owner: "I don't get what it's even telling me"): the bet size's reason in plain words, from the
// bot's own verdict. Later rules in the bot override earlier ones, so the checks run from the last to the first.
function whyOf(v: string, w: number | null = null): string | null {
  const $ = (n: string) => "$" + Math.round(Number(n));
  let m: RegExpExecArray | null;
  // Dec 16 (the owner's Today's bets showed "Small bet after a loss" for a $25 live-test bet): the newest steps come last in
  // the bot and win: the owner's Lower tap, a warning sign's 25% cap, the jump cap, then the live test's size.
  if ((m = /owner lower tap: ([0-9.]+) -> ([0-9.]+) dollar bet/i.exec(v))) return `Lowered by your tap: ${$(m[1]!)} to $${Number(m[2]).toFixed(2)}`;
  if ((m = /\(1 warning sign: ([^;]+); at most (\d+)% of the cash\)/i.exec(v))) return `1 warning sign (${m[1]}): at most ${m[2]}% of the cash`;
  if (/Bitcoin jumped toward the line\)/i.test(v)) return "Cut: Bitcoin jumped toward the line";
  if ((m = /live test(?: \(([^)]+)\) capped| : [0-9.]+ dollar bet \(([^)]+)\)|: [0-9.]+ dollar bet \(([^)]+)\))/i.exec(v))) {
    const kind = m[1] ?? m[2] ?? m[3] ?? "";
    const price = ((b) => b ? Number(b[1]) : null)(/ at ([0-9]+)%, /.exec(v));
    const strong = w !== null && price !== null ? strongPart(w, price) : null;
    const signs = /no warning signs/i.test(v) ? " · no warning signs" : "";
    if (m[1]) return `${kind}: held to $10 after a big move last hour`;
    return strong === null ? `${kind} hour: this week's size${signs}` : `${strong ? "Strong" : "Weak"} ${kind} hour: ${strong ? "full" : "smaller"} size${signs}`;
  }
  // Dec 12: the share-of-balance cap is the bot's last sizing step, so it wins over every reason below.
  if ((m = /boost: flat bet \(([^)]+)\): ([0-9.]+) dollar bet/i.exec(v))) return `Flat ${$(m[2]!)} bet (${m[1]})`;
  if ((m = /([0-9]+)% of the balance \(([^)]+)\): ([0-9.]+) dollar bet/i.exec(v))) return `${m[1]}% of the balance (${m[2]}): $${Number(m[3]).toFixed(2)}`;
  if ((m = /Sweet spot: fixed ([0-9.]+) dollar bet/i.exec(v)) && !/comeback: small bet/i.test(v)) return `Sweet spot: fixed ${$(m[1]!)} bet`;
  if ((m = /calm raise( \(owner tap\))?: ([0-9.]+) dollar bet/i.exec(v))) return `Raised to ${$(m[2]!)}${m[1] ? " by your tap" : ""}`;
  if ((m = /owner one-tap: ([0-9.]+) dollar bet/i.exec(v))) return `Your one-tap ${$(m[1]!)} bet`;
  if ((m = /after a (-?[0-9.]+)% last-hour move: capped/i.exec(v))) return `Held to $10: Bitcoin moved ${Math.abs(Number(m[1])).toFixed(2)}% last hour`;
  if (/last-hour move: capped/i.test(v)) return "Held to $10 after a big move last hour";
  if ((m = /comeback: small bet until ([0-9]+) wins/i.exec(v))) return `Small bet after a loss, until ${m[1]} wins in a row`;
  // Dec 11: a Mild, Choppy or Wild bet grown with the balance (src/lib/hourly.ts growCents), once the type has 25 live bets.
  if ((m = /grows with balance: ([0-9.]+) dollar bet/i.exec(v))) return `Grew to ${$(m[1]!)} with the balance`;
  if (/wins in a row: small bet until a loss/i.test(v)) return "Small bet after a long winning streak";
  if (/wins today: small bet/i.test(v)) return "Small bet: enough wins today";
  if (/low-confidence small bet/i.test(v)) return "Small bet: a low-confidence hour";
  if ((m = /(near-calm|jumpy|calm) hour: fixed ([0-9.]+) dollar bet/i.exec(v))) return `Fixed ${$(m[2]!)} bet for this type`;
  return null;
}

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
    const since = new Date(Math.min(Date.now() - 9 * 86400e3, Date.parse(RATE_SINCE))).toISOString();
    const r = await fetch(`${SB_URL}/rest/v1/hourly_log?select=event_ticker,width_pct,verdict,first_seen&first_seen=gte.${since}`, { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) { problems.push(`hourly_log: HTTP ${r.status}`); return out; }
    for (const row of (await r.json()) as { event_ticker: string; width_pct: number | null; verdict: string | null; first_seen: string }[]) {
      const v = row.verdict ?? "";
      const tap = /owner one-tap: ([0-9.]+) dollar bet/i.exec(v);
      // Dec 9 PM PT: "calm raise: 236.5 dollar bet" (automatic) or "calm raise (owner tap): ..." (the owner's Raise tap).
      const rz = /calm raise( \(owner tap\))?: ([0-9.]+) dollar bet/i.exec(v);
      const raise = rz ? Math.round(Number(rz[2]) * 100) : null;
      out.set(row.event_ticker, { signs: /hourly favourite/i.test(v) ? signsOf(v, new Date(row.first_seen).toISOString()) : null, w: typeof row.width_pct === "number" ? row.width_pct : null, near: /near-calm hour/i.test(v),
        oneTap: tap ? Math.round(Number(tap[1]) * 100) : rz?.[1] ? raise : null, raise, raiseBy: rz ? (rz[1] ? "tap" : "auto") : null,
        // The buy is at :45, so the hour it bets on closes at the next top of the hour.
        close: /hourly favourite/i.test(v) ? topOfNextHour(row.first_seen) : null, why: /hourly favourite/i.test(v) ? whyOf(v, typeof row.width_pct === "number" ? row.width_pct : null) : null,
        // "BUY NO (...) at 92%, 10.86 contracts": what the buy cost, so the app can show a bet that is still settling.
        betCents: ((b) => b ? Math.round(Number(b[1]) * Number(b[2])) : null)(/ at ([0-9]+)%, ([0-9.]+) contracts/.exec(v)),
        // The order's price and the market's price when the bot looked (fair-value check), to say why an order didn't fill.
        atCents: ((b) => b ? Number(b[1]) : null)(/ at ([0-9]+)%, /.exec(v)), liveCents: ((b) => b ? Number(b[1]) : null)(/live price ([0-9]+)%/.exec(v)),
        // Dec 14 (the owner: "Show the momentum test results in the app"): Bitcoin's 5-minute move toward the side bought
        // ("momentum test: +1 dollar (Bitcoin 0.25% toward the side in 5 min)" or "momentum 0.12% in 5 min") and the test's extra.
        ...momentumOf(v) });
    }
  } catch (e) {
    problems.push(`hourly_log: ${String(e).slice(0, 120)}`);
  }
  return out;
}

function momentumOf(v: string): { momentumPct: number | null; momentumExtraCents: number | null } {
  const t = /momentum test: \+([0-9.]+) dollar \(Bitcoin (-?[0-9.]+)% toward/i.exec(v);
  if (t) return { momentumPct: Number(t[2]), momentumExtraCents: Math.round(Number(t[1]) * 100) };
  const m = /momentum (-?[0-9.]+)% in 5 min/i.exec(v);
  return m ? { momentumPct: Number(m[1]), momentumExtraCents: 0 } : { momentumPct: null, momentumExtraCents: null };
}

function topOfNextHour(iso: string): string | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t); d.setUTCMinutes(0, 0, 0);
  return new Date(d.getTime() + 3600e3).toISOString();
}

// Dec 9 PM PT (the owner: "show it without me watching"): each hour's type at the :30 forecast next to the type at the
// :45 buy, for the last 24 hours, so the app can list the changes even when it was closed. Widths only; the app names them.
// decided: the bot logged a buy for the hour (a decided bet that left no trade did not go through); why: its size reason.
type HourChange = { closeTime: string; forecastWidthPct: number | null; betWidthPct: number | null; near: boolean; decided: boolean; why: string | null; betCents: number | null; skip: string | null };

// Dec 11 10 PM PT (the owner, on 8:45 "no trade went through" and 9:45 "didn't log a bet": "Why did we miss two bets?" ...
// show the reason for every skipped hour): the bot's own buy-window verdicts (public.hourly_skip_log, skip-log.sql) in plain
// words. The order's price and the live price come from the hour log, whose verdict is kept whole.
function skipOf(verdicts: string[], h: HourLog | undefined): string | null {
  const vs = verdicts.map((v) => v.replace(/^hourly favourite( error)?: ?/i, ""));
  const has = (re: RegExp) => vs.some((v) => re.test(v));
  if (h?.close || has(/^BUY (YES|NO)/)) {
    const at = h?.atCents ?? ((m) => m ? Number(m[1]) : null)(vs.map((v) => / at ([0-9]+)%, /.exec(v)).find(Boolean) ?? null);
    if (at !== null && h?.liveCents && h.liveCents > at) return `Price ran to ${h.liveCents}¢ before the ${at}¢ order filled`;
    return at !== null ? `The ${at}¢ order didn't fill before the price moved` : "The order didn't fill before the price moved";
  }
  const ws = vs.map((v) => /^no buy \(([0-9]+) warning signs: ([^)]+)\)/.exec(v)).find(Boolean);
  if (ws) return `Skipped: ${ws[1]} warning signs (${ws[2]})`;
  const band = vs.map((v) => /side at ([0-9]+)-([0-9]+)%/.exec(v)).find(Boolean);
  if (band) return `Skipped: no line was priced ${band[1]}–${band[2]}¢`;
  if (has(/drawdown|safety stop/i)) return "Skipped: the safety stop paused betting";
  if (has(/floor/i)) return "Skipped: the balance is at its floor";
  if (has(/409|order already exists/i)) return "The order didn't go through at Kalshi";
  if (has(/error|HTTP [0-9]{3}/i)) return "Skipped: Kalshi didn't answer in time";
  const last = vs[vs.length - 1];
  return last ? `Skipped: ${last.slice(0, 90)}` : null;
}
// Dec 13 (the owner: History needs a "Skipped" filter): `skipped` is every hour of the last 8 days with no trade and its
// reason, for History; `changes` stays the last 24 hours.
type Paper = { side: string; ticker: string; priceCents: number; stakeCents: number; result: "won" | "lost" | null; profitCents: number | null };
type Skipped = { closeTime: string; why: string | null; paper?: Paper | null };

// Dec 16 (the owner: "the bets we skip let's paper trade instead so we can assess if we should have skipped"): a warning-sign
// skip's verdict names the bet it would have made ("... NO KXBTCD-...-T43899.99 at 93%, paper 25 dollar"); Kalshi's result
// settles it. Profit is before fees, like a held bet: stake x (100 - price) / price on a win, minus the stake on a loss.
function paperOf(verdicts: string[]): Omit<Paper, "result" | "profitCents"> | null {
  for (const v of verdicts) {
    const m = /warning signs: [^)]+\) (YES|NO) (KXBTCD-\S+) at ([0-9.]+)%(?:, paper ([0-9.]+) dollar)?/.exec(v);
    if (m) return { side: m[1] === "YES" ? "above" : "below", ticker: m[2]!, priceCents: Number(m[3]), stakeCents: m[4] ? Math.round(Number(m[4]) * 100) : 2500 };
  }
  return null;
}
async function settlePaper(p: Omit<Paper, "result" | "profitCents">): Promise<Paper> {
  const res = await marketResult(p.ticker);
  if (res !== "yes" && res !== "no") return { ...p, result: null, profitCents: null };
  const won = (res === "yes") === (p.side === "above");
  return { ...p, result: won ? "won" : "lost", profitCents: won ? Math.round(p.stakeCents * (100 - p.priceCents) / p.priceCents) : -p.stakeCents };
}
const usd = (c: number) => `$${(Math.abs(c) / 100).toFixed(2)}`;
async function hourChanges(widths: Map<string, HourLog>): Promise<{ changes: HourChange[]; skipped: Skipped[] }> {
  const since = new Date(Date.now() - 24 * 3600e3).toISOString();
  const since8 = new Date(Date.now() - 8 * 86400e3).toISOString();
  const skipped: Skipped[] = [];
  const byClose = new Map<string, HourChange>();
  for (const h of widths.values()) {
    if (!h.close || h.close < since) continue;
    byClose.set(h.close, { closeTime: h.close, forecastWidthPct: null, betWidthPct: h.w, near: h.near, decided: true, why: h.why, betCents: h.betCents, skip: null });
  }
  try {
    const f = await rpc<{ close_time: string; width_pct: number | null }[]>("list_hour_forecasts", { p_since: since });
    for (const r of f ?? []) {
      const k = new Date(r.close_time).toISOString();
      const e = byClose.get(k) ?? { closeTime: k, forecastWidthPct: null, betWidthPct: null, near: false, decided: false, why: null, betCents: null, skip: null };
      e.forecastWidthPct = typeof r.width_pct === "number" ? r.width_pct : null;
      byClose.set(k, e);
    }
  } catch (e) {
    problems.push(`forecasts: ${String(e).slice(0, 120)}`);
  }
  try {
    const r = await fetch(`${SB_URL}/rest/v1/hourly_skip_log?select=close_time,last_verdict,verdicts,bought&close_time=gte.${since8}`, { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) problems.push(`skip log: HTTP ${r.status}`);
    else {
      const logs = new Map([...widths.values()].filter((h) => h.close).map((h) => [h.close!, h]));
      for (const row of (await r.json()) as { close_time: string; last_verdict: string | null; verdicts: string[] | null; bought: boolean }[]) {
        if (row.bought) continue;
        const k = new Date(row.close_time).toISOString();
        const vs = [...(row.verdicts ?? []), row.last_verdict ?? ""].filter(Boolean);
        const pp = paperOf(vs.map((v) => v.replace(/^hourly favourite: ?/i, "")));
        const paper = pp ? await settlePaper(pp) : null;
        const base = skipOf(vs, logs.get(k));
        const why = paper ? `${base} · paper ${usd(paper.stakeCents)}: ${paper.result === null ? "waiting for the result" : paper.result === "won" ? `would have won ${usd(paper.profitCents!)}` : `would have lost ${usd(paper.profitCents!)}`}` : base;
        skipped.push({ closeTime: k, why, paper });
        if (k < since) continue;
        const e = byClose.get(k) ?? { closeTime: k, forecastWidthPct: null, betWidthPct: null, near: false, decided: false, why: null, betCents: null, skip: null };
        e.skip = why;
        byClose.set(k, e);
      }
    }
  } catch (e) {
    problems.push(`skip log: ${String(e).slice(0, 120)}`);
  }
  const newest = <T extends { closeTime: string }>(a: T, b: T) => (a.closeTime < b.closeTime ? 1 : -1);
  return { changes: [...byClose.values()].sort(newest), skipped: skipped.sort(newest) };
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
  let b: { pin?: string; cents?: number; clear?: boolean; raise?: boolean; lower?: boolean; pushToken?: string; sandbox?: boolean };
  try { b = await req.json(); } catch { return out({ error: "invalid json" }, 400); }
  if (typeof b.pin !== "string" || !samePin(b.pin, PIN)) {
    await new Promise((r) => setTimeout(r, 1500)); // slow down guessing
    return out({ error: "Wrong PIN" }, 401);
  }
  if (b.pushToken !== undefined) return await registerPush(b);
  const now = new Date();
  const close = nextClose(now);
  const buyAt = new Date(close.getTime() - 15 * 60e3);
  // The bot buys from :45:00; changes for this hour stop at :44:00 so the timer passes them in time.
  if (buyAt.getTime() - now.getTime() < 60e3) return out({ error: "Too late for this hour: the bot is buying now. Try again after :46 for the next hour." }, 409);
  if (b.clear) {
    await rpc("clear_bet_override", { p_close: close.toISOString() });
    return out({ ok: true, closeTime: close.toISOString(), cents: null });
  }
  // Dec 16 (the owner: "if it's risky we want to be able to one tap lower a bet"): a Lower tap stores 200, which the bot
  // reads as "bet a quarter of what you would" (src/lib/hourly.ts LOWER_TAP).
  if (b.lower === true) {
    await rpc("set_bet_override", { p_close: close.toISOString(), p_cents: 200 });
    return out({ ok: true, closeTime: close.toISOString(), buyAt: buyAt.toISOString(), lower: true, cents: 200 });
  }
  // Any tap (raise: true, or a size from an older app) is a Raise request; the stored cents are only a marker.
  if (b.raise !== true && !Number.isFinite(Number(b.cents))) return out({ error: "Nothing to set" }, 400);
  await rpc("set_bet_override", { p_close: close.toISOString(), p_cents: 100 });
  return out({ ok: true, closeTime: close.toISOString(), buyAt: buyAt.toISOString(), raise: true, cents: 100 });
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

// Same math as the bot (src/lib/hourly.ts wilsonLow, kellyShare, calmRaiseLive): the trusted win rate of calm hours in the
// raise band (31-day replay + live bets since `since`) and the share of the balance the bot bets there at a given price.
function wilsonLow(wins: number, n: number, z: number): number {
  if (n <= 0) return 0;
  const p = wins / n, z2 = z * z;
  return (p + z2 / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
}
function calmRaiseNow(cr: any, trades: Trade[], widths: Map<string, HourLog>, series: string) {
  if (!cr) return null;
  const byEvent = new Map<string, number>();
  for (const t of trades) {
    if (!t.ticker.startsWith(`${series}-`) || t.openedAt < cr.since) continue;
    const ev = t.ticker.split("-T")[0]!;
    const w = widths.get(ev)?.w;
    if (typeof w !== "number" || w < cr.minWidthPct || w >= cr.maxWidthPct) continue;
    byEvent.set(ev, (byEvent.get(ev) ?? 0) + t.profitCents);
  }
  let liveWins = 0;
  for (const p of byEvent.values()) if (p > 0) liveWins++;
  const wins = cr.priorWins + liveWins, bets = cr.priorBets + byEvent.size;
  const low = wilsonLow(wins, bets, cr.z);
  const share = (priceCents: number) => Math.min(Math.max(0, (low - priceCents / 100) / (1 - priceCents / 100)), cr.maxFraction, 0.6);
  return { minWidthPct: cr.minWidthPct, maxWidthPct: cr.maxWidthPct, wins, bets, liveWins, liveBets: byEvent.size, trustedPct: low * 100,
    shareAt: { "92": share(92), "93": share(93), "94": share(94), "95": share(95) } };
}

// Dec 10 1:45 AM PT (the owner: Mild $150 and Choppy $300 "only while it keeps winning"): the bet a type makes now, the
// same rule as the bot (src/lib/hourly.ts jumpyCentsNow, nearCalmCents): test.cents until the first loss since test.since in
// an hour of that width (a loss whose hour has no logged width counts), then the base cents.
function untilLossCents(base: number, test: { since: string; cents: number } | undefined, trades: Trade[], widths: Map<string, HourLog>, lo: number, hi: number, series: string): number {
  if (!test) return base;
  const lost = trades.some((t) => {
    if (!t.ticker.startsWith(`${series}-`) || t.openedAt < test.since || t.profitCents > 0) return false;
    const w = widths.get(t.ticker.split("-T")[0]!)?.w;
    return w === null || w === undefined || (w >= lo && w < hi);
  });
  return lost ? base : test.cents;
}

// The money still in open positions (cents): what they cost, from Kalshi's market exposure.
function openCents(positions: unknown[]): number {
  let c = 0;
  for (const p of positions as { position_fp?: string | number; position?: number; market_exposure_dollars?: string | number }[]) {
    if (Number(p?.position_fp ?? p?.position ?? 0) === 0) continue;
    const e = Math.round(Number(p?.market_exposure_dollars ?? 0) * 100);
    if (Number.isFinite(e) && e > 0) c += e;
  }
  return c;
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

// Dec 22, 2026 2 AM PT (the owner, Hour fav's three $15 bets riding: "why can't I see the bets"): every real bet still
// open at Kalshi (any coin, any rule), so the app's History lists them before they settle. From the bot's Kalshi positions
// and fills; each market's close time and our side's price right now come from Kalshi.
async function openBets(positions: unknown[], fills: unknown[]): Promise<{ ticker: string; side: string; contracts: number; costCents: number; priceCents: number | null; openedAt: string | null; closeTime: string | null; winNowPct: number | null }[]> {
  const out: { ticker: string; side: string; contracts: number; costCents: number; priceCents: number | null; openedAt: string | null; closeTime: string | null; winNowPct: number | null }[] = [];
  const firstFill = new Map<string, string>();
  for (const f of fills as { ticker?: string; created_time?: string }[]) {
    if (!f?.ticker || !f.created_time) continue;
    const had = firstFill.get(f.ticker);
    if (!had || Date.parse(f.created_time) < Date.parse(had)) firstFill.set(f.ticker, f.created_time);
  }
  for (const raw of (positions as { ticker?: string; position_fp?: string | number; position?: number; market_exposure_dollars?: string | number }[]).slice(0, 20)) {
    if (!raw?.ticker) continue;
    const n = Number(raw.position_fp ?? raw.position ?? 0);
    if (!Number.isFinite(n) || n === 0) continue;
    const cost = Math.round(Number(raw.market_exposure_dollars ?? 0) * 100);
    const d = await json<{ market?: Market & { close_time?: string; last_price_dollars?: string; status?: string } }>(`${KALSHI}/markets/${encodeURIComponent(raw.ticker)}`);
    const m = d?.market;
    if (m?.close_time && Date.parse(m.close_time) < Date.now() - 30 * 60e3) continue; // settled, waiting on Kalshi's books
    const b = cents(m?.yes_bid_dollars), a = cents(m?.yes_ask_dollars);
    const yes = b !== null && a !== null && a > 0 ? (b + a) / 2 : cents(m?.last_price_dollars);
    const ours = yes === null ? null : n > 0 ? yes : 100 - yes;
    out.push({ ticker: raw.ticker, side: n > 0 ? "yes" : "no", contracts: Math.abs(n), costCents: cost, priceCents: cost > 0 ? Math.round(cost / Math.abs(n)) : null,
      openedAt: firstFill.get(raw.ticker) ?? null, closeTime: m?.close_time ?? null, winNowPct: ours === null ? null : Math.max(0, Math.min(100, Math.round(ours))) });
  }
  return out;
}

// Dec 9 5 PM PT (the owner: "actually show a % in confidence in winning ... could be up arrow"): after the buy, the
// market's price for our side right now is its chance of winning (YES = the yes mid, NO = 100 - the yes mid).
async function winChance<T extends { ticker: string; side: string }>(p: T | null): Promise<(T & { winNowPct: number | null; winNowAt: string | null }) | null> {
  if (!p) return null;
  const d = await json<{ market?: Market & { last_price_dollars?: string } }>(`${KALSHI}/markets/${encodeURIComponent(p.ticker)}`);
  const m = d?.market;
  const b = cents(m?.yes_bid_dollars), a = cents(m?.yes_ask_dollars);
  const yes = b !== null && a !== null && a > 0 ? (b + a) / 2 : cents(m?.last_price_dollars);
  const ours = yes === null ? null : p.side === "above" ? yes : 100 - yes;
  return { ...p, winNowPct: ours === null ? null : Math.max(0, Math.min(100, Math.round(ours))), winNowAt: ours === null ? null : new Date().toISOString() };
}

// The in-play bet carries the one-tap size when the owner's one-tap set it (hour log first, written within a minute of the buy).
function withOneTap<T extends { ticker: string }>(p: T | null, widths: Map<string, HourLog>): (T & { oneTapCents: number | null; raiseCents: number | null; raiseBy: "auto" | "tap" | null }) | null {
  const h = p ? widths.get(p.ticker.split("-T")[0]) : undefined;
  return p ? { ...p, oneTapCents: h?.oneTap ?? null, raiseCents: h?.raise ?? null, raiseBy: h?.raiseBy ?? null } : null;
}

// ---- The :45 push (Dec 9 PM PT, the owner: the hour's type can change between the :30 forecast and the :45 buy; say so,
// and whether the change is good or bad). Apple push needs three function secrets: APNS_KEY_P8 (the .p8 key's text),
// APNS_KEY_ID and APNS_TEAM_ID. The cron jobs authenticate with the vault secret monemetrics_job_token (check_job_token). The phone registers its push token with the owner's PIN.
const TOPIC = "com.monemetrics.app";
const apnsReady = () => !!(Deno.env.get("APNS_KEY_P8") && Deno.env.get("APNS_KEY_ID") && Deno.env.get("APNS_TEAM_ID"));
type Kind = "calm" | "calmBest" | "nearCalm" | "band" | "other";
// Calmer is better: a change toward the front of this order is good, toward the back bad (Sweet spot best, Wild worst).
const KIND_ORDER: Kind[] = ["calmBest", "calm", "nearCalm", "band", "other"];
const KINDS: Kind[] = ["calm", "calmBest", "nearCalm", "band", "other"];
const KIND_NAME: Record<Kind, string> = { calmBest: "Sweet spot", calm: "Still", nearCalm: "Mild", band: "Choppy", other: "Wild" };

function kindOf(w: number | null, u: any, calmMax: number, near = false): Kind {
  if (w === null) return "other";
  if (w < calmMax) return u.calmRaise && w >= u.calmRaise.minWidthPct && w < u.calmRaise.maxWidthPct ? "calmBest" : "calm";
  if (near || (u.nearCalm && w >= u.nearCalm.minWidthPct && w < u.nearCalm.maxWidthPct)) return "nearCalm";
  if (u.jumpyBand && w >= u.jumpyBand.minWidthPct && w < u.jumpyBand.maxWidthPct) return "band";
  return "other";
}

type KindRate = { kind: Kind; wins: number; bets: number; profitCents: number; costCents: number };
// Live win record per hour type (one bet per hour; won when the hour's trades made money), from RATE_SINCE to the last midnight PT.
// Dec 11 6:30 AM PT (the owner: "The loss needs to be reflected in the % ... Let's update this per loss, wins don't need an
// update"): an hour lost since midnight counts right away; today's wins join at the next midnight.
function kindRates(trades: Trade[], widths: Map<string, HourLog>, u: any, calmMax: number, series: string, now = new Date()) {
  const through = midnightPT(now);
  const since = new Date(RATE_SINCE);
  const byEvent = new Map<string, { kind: Kind; profit: number; cost: number; today: boolean }>();
  for (const t of trades) {
    if (!t.ticker.startsWith(`${series}-`)) continue;
    const at = Date.parse(t.openedAt);
    if (!(at >= since.getTime())) continue;
    const ev = t.ticker.split("-T")[0]!;
    const h = widths.get(ev);
    if (!h || h.w === null) continue;
    const e = byEvent.get(ev) ?? { kind: kindOf(h.w, u, calmMax, h.near), profit: 0, cost: 0, today: false };
    e.profit += t.profitCents; e.cost += t.costCents;
    if (at >= through.getTime()) e.today = true;
    byEvent.set(ev, e);
  }
  const rows: KindRate[] = KINDS.map((kind) => ({ kind, wins: 0, bets: 0, profitCents: 0, costCents: 0 }));
  for (const e of byEvent.values()) {
    if (e.today && e.profit > 0) continue; // today's wins wait for midnight
    const r = rows.find((x) => x.kind === e.kind)!;
    r.bets++; if (e.profit > 0) r.wins++;
    r.profitCents += e.profit; r.costCents += e.cost;
  }
  return { since: since.toISOString(), through: through.toISOString(), rows };
}

let jwtCache: { token: string; at: number } | null = null;
function b64url(b: ArrayBuffer | string): string {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : new Uint8Array(b);
  let bin = "";
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
async function apnsJwt(): Promise<string> {
  if (jwtCache && Date.now() - jwtCache.at < 40 * 60e3) return jwtCache.token;
  const pem = (Deno.env.get("APNS_KEY_P8") ?? "").split("\n").filter((l: string) => !l.startsWith("-----")).join("").replace(/\s/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = b64url(JSON.stringify({ alg: "ES256", kid: Deno.env.get("APNS_KEY_ID") }));
  const claims = b64url(JSON.stringify({ iss: Deno.env.get("APNS_TEAM_ID"), iat: Math.floor(Date.now() / 1000) }));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(`${head}.${claims}`));
  jwtCache = { token: `${head}.${claims}.${b64url(sig)}`, at: Date.now() };
  return jwtCache.token;
}

async function pushAll(title: string, body: string): Promise<{ sent: number; failed: string[] }> {
  const devices = await rpc<{ token: string; sandbox: boolean }[]>("list_push_devices", {});
  const jwt = await apnsJwt();
  let sent = 0;
  const failed: string[] = [];
  for (const d of devices ?? []) {
    const host = d.sandbox ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
    const r = await fetch(`${host}/3/device/${d.token}`, {
      method: "POST", signal: AbortSignal.timeout(10000),
      headers: { authorization: `bearer ${jwt}`, "apns-topic": TOPIC, "apns-push-type": "alert", "apns-priority": "10" },
      body: JSON.stringify({ aps: { alert: { title, body }, sound: "default", "interruption-level": "time-sensitive" } }),
    });
    if (r.ok) { sent++; continue; }
    const why = (await r.text()).slice(0, 80);
    failed.push(`${r.status} ${why}`);
    if (r.status === 410 || /BadDeviceToken|Unregistered/.test(why)) await rpc("remove_push_device", { p_token: d.token }).catch(() => {});
  }
  return { sent, failed };
}

// Dec 17 (the owner: "update the paper trading app side to showcase all of this ... it needs to operate like live trading"):
// each paper rule is its own $3 account that bets like the real bot ($1 a bet, or what's left under $1; bust at 5c or less),
// shows its open bet while the round runs, and settles on Kalshi's result. 15-minute picks come from the bot's own price log
// (public.paper15_picks over public.tick_log); the hourly rule's pick is saved in public.paper_bets at :30 (the forecast
// job, from Kalshi's live prices) or, if that run was missed, from Kalshi's 1-minute candles. Paper only: nothing is sent.
type PaperRuleBet = { ticker: string; side: "yes" | "no"; label: string; priceCents: number; stakeCents: number; placedAt: string; closeTime: string; result: "won" | "lost" | null; profitCents: number | null };
type PaperRule = { id: string; name: string; what: string; startCents: number; startedAt: string; balanceCents: number; wins: number; losses: number; bust: boolean; open: PaperRuleBet | null; bets: PaperRuleBet[]; liveSince: string | null; livePaused: boolean; promotable?: boolean };
const PAPER_RULES = [
  { id: "fav72", name: "Fav72 15-min", what: "Buys the side at 72–79% with 9 min left", since: "2026-12-17T17:30:00Z" },
  { id: "hourly70", name: "Hourly70", what: "At :30, buys the hourly line nearest 70%", since: "2026-12-17T18:00:00Z" },
  // Dec 19, 2026 11:10 AM PT (the owner: "Yes" to a paper-only money-maker): the money-maker is off real money since Dec 18
  // 8:35 PM PT; its pick goes on paper here so it can prove itself. At :45 (15 min left), the hourly line with a side priced
  // 90-95% within 2% of Bitcoin, nearest 92.5% (src/lib/hourly.ts pickFavourite). Only the pick: the real bot's warning-sign
  // skips and line switches are not copied. From Kalshi's 1-minute candles, like a missed Hourly70 :30.
  { id: "money_maker", name: "Money-maker", what: "At :45, buys the hourly line at 90–95%", since: "2026-12-19T08:00:00Z" },
  // Dec 20, 2026 2:55 AM PT (the owner: "Yes" to tracking 80-89% hourly on paper): real hourly buys at 80-89% won 20 of 21
  // (+12.8c per $1, Dec 10-19) against -0.9c at 90-95%. Same :45 pick as the money-maker, but 80-89%, nearest 85%. Paper only.
  { id: "hourly85", name: "Hourly85", what: "At :45, buys the hourly line at 80–89%", since: "2026-12-20T10:00:00Z" },
  // Dec 18 1:15 AM PT (the owner: "Put the 55-80% 15-min band on paper too"): 55-80% with 5-10 min left (paper15_band55).
  { id: "band55", name: "Band55 15-min", what: "55–80%, 5–10 min", since: "2026-12-18T09:15:00Z" },
  // Dec 18 11:30 AM PT (the owner: "cut looser and strict and replace with others"): Looser and Strict removed. The three
  // rules that made money in BOTH halves of a 1,889-round backtest (Nov 28 - Dec 18, 819 rules tested; most did not hold up)
  // go on paper from 11:30 AM PT, each buying only when Bitcoin has just moved toward its side (paper15_rule).
  { id: "late60", name: "Late60 15-min", what: "55–70%, 1–3 min left, Bitcoin moving its way", since: "2026-12-18T19:30:00Z", lo: 55, hi: 70, smin: 60, smax: 179, mom: 60 },
  { id: "fav80", name: "Fav80 15-min", what: "80–85%, 7½–10 min left, Bitcoin moving its way", since: "2026-12-18T19:30:00Z", lo: 80, hi: 85, smin: 450, smax: 599, mom: 120 },
  { id: "early50", name: "Early50 15-min", what: "50–60%, 10–14 min left, Bitcoin moving its way", since: "2026-12-18T19:30:00Z", lo: 50, hi: 60, smin: 600, smax: 869, mom: 120 },
  // Dec 18 12:35 PM PT (the owner: "shouldn't we be paper trading other coins too - see if we can get an edge there"): the
  // same 819-rule backtest on 7 other coins' 15-minute rounds (Nov 28 - Dec 18, ~1,800-1,900 rounds each). Per coin, the
  // rule with the best worse-half (80+ bets in each half), or Bitcoin's own Late60/Early50 where it held up on that coin.
  // Backtest profit per $1 after fees, first half / second half, in each `what`'s comment. Paper only, from 1 PM PT.
  { id: "eth_early50", name: "ETH Early50", what: "ETH 50–60%, 10–14 min left, ETH moving its way", since: "2026-12-18T21:00:00Z", series: "KXETH15M", lo: 50, hi: 60, smin: 600, smax: 869, mom: 120 }, // +5.6c / +5.6c, 864 bets
  { id: "eth_mid65", name: "ETH Mid65", what: "ETH 65–70%, 5–7½ min left, ETH moving its way", since: "2026-12-18T21:00:00Z", series: "KXETH15M", lo: 65, hi: 70, smin: 300, smax: 449, mom: 60 }, // +7.6c / +7.8c, 384
  { id: "hype_mid50", name: "HYPE Mid50", what: "HYPE 50–60%, 5–7½ min left, HYPE moving its way", since: "2026-12-18T21:00:00Z", series: "KXHYPE15M", lo: 50, hi: 60, smin: 300, smax: 449, mom: 60 }, // +5.3c / +13.9c, 395
  { id: "bnb_late65", name: "BNB Late65", what: "BNB 65–70%, 2–5 min left, BNB moving its way", since: "2026-12-18T21:00:00Z", series: "KXBNB15M", lo: 65, hi: 70, smin: 120, smax: 299, mom: 120 }, // +6.1c / +6.1c, 261
  { id: "doge_late60", name: "DOGE Late60", what: "DOGE 55–70%, 1–3 min left, DOGE moving its way", since: "2026-12-18T21:00:00Z", series: "KXDOGE15M", lo: 55, hi: 70, smin: 60, smax: 179, mom: 60 }, // +4.4c / +6.8c, 274
  { id: "xrp_late60", name: "XRP Late60", what: "XRP 55–70%, 1–3 min left, XRP moving its way", since: "2026-12-18T21:00:00Z", series: "KXXRP15M", lo: 55, hi: 70, smin: 60, smax: 179, mom: 60 }, // +4.2c / +6.4c, 268
  { id: "sol_early50", name: "SOL Early50", what: "SOL 50–55%, 10–14 min left, SOL moving its way", since: "2026-12-18T21:00:00Z", series: "KXSOL15M", lo: 50, hi: 55, smin: 600, smax: 869, mom: 120 }, // +5.5c / +3.6c, 588
  // Dec 18 1:15 PM PT (the owner: "Add more coin paper accounts so we bet more often"): the next rules per coin that made
  // +2.5c or more per $1 in BOTH halves (80+ bets each) and don't overlap an account above (time window and price band).
  // XRP had none. Paper only, from 1:30 PM PT.
  { id: "eth_fav55", name: "ETH Fav55", what: "ETH 55–60%, 7½–10 min left, ETH moving its way", since: "2026-12-18T21:30:00Z", series: "KXETH15M", lo: 55, hi: 60, smin: 450, smax: 599, mom: 120 }, // +7.8c / +5.8c, 432
  { id: "eth_late55", name: "ETH Late55", what: "ETH 55–75%, 3–5 min left, ETH moving its way", since: "2026-12-18T21:30:00Z", series: "KXETH15M", lo: 55, hi: 75, smin: 180, smax: 299, mom: 60 }, // +5.8c / +3.3c, 508
  { id: "hype_late50", name: "HYPE Late50", what: "HYPE 50–55%, 2–5 min left, HYPE moving its way", since: "2026-12-18T21:30:00Z", series: "KXHYPE15M", lo: 50, hi: 55, smin: 120, smax: 299, mom: 60 }, // +7.3c / +10.2c, 176
  { id: "hype_early55", name: "HYPE Early55", what: "HYPE 55–60%, 10–14 min left, HYPE moving its way", since: "2026-12-18T21:30:00Z", series: "KXHYPE15M", lo: 55, hi: 60, smin: 600, smax: 869, mom: 120 }, // +5.7c / +2.5c, 744
  { id: "bnb_late50", name: "BNB Late50", what: "BNB 50–55%, 2–5 min left, BNB moving its way", since: "2026-12-18T21:30:00Z", series: "KXBNB15M", lo: 50, hi: 55, smin: 120, smax: 299, mom: 60 }, // +8.5c / +12.4c, 199
  { id: "bnb_fav85", name: "BNB Fav85", what: "BNB 85–90%, 3–5 min left, BNB moving its way", since: "2026-12-18T21:30:00Z", series: "KXBNB15M", lo: 85, hi: 90, smin: 180, smax: 299, mom: 120 }, // +2.8c / +2.6c, 320
  { id: "doge_mid50", name: "DOGE Mid50", what: "DOGE 50–65%, 5–7½ min left, DOGE moving its way", since: "2026-12-18T21:30:00Z", series: "KXDOGE15M", lo: 50, hi: 65, smin: 300, smax: 449, mom: 120 }, // +4.8c / +4.1c, 549
  { id: "sol_late60", name: "SOL Late60", what: "SOL 60–65%, 3–5 min left, SOL moving its way", since: "2026-12-18T21:30:00Z", series: "KXSOL15M", lo: 60, hi: 65, smin: 180, smax: 299, mom: 120 }, // +9.5c / +4.2c, 209
  { id: "zec_mid50", name: "ZEC Mid50", what: "ZEC 50–65%, 5–7½ min left, ZEC moving its way", since: "2026-12-18T21:30:00Z", series: "KXZEC15M", lo: 50, hi: 65, smin: 300, smax: 449, mom: 60 }, // +3.3c / +2.5c, 504
  // Dec 20, 2026 8 AM PT (the owner: "Yes move BNB Late50 to paper and add the three paper rules"): from a 22-day study of
  // Kalshi's official results (18,298 rounds, 9 coins). Prices alone matched the win rate in every band, so these test the
  // few extra signals that held up in both halves. Every 15-minute coin; picks from public.paper15_research
  // (paper15-research.sql). Paper only, from 8:15 AM PT. Study edge per $1 before fees, first half / second half:
  { id: "lock95", name: "Lock95", what: "Any coin: the side at 95–98% with 20–40 s left", since: "2026-12-20T16:15:00Z", research: true }, // +1.8c / +1.3c, 323
  // Dec 21, 2026 10:15 AM PT (the owner: "Yes"): Lock98, paper only. A week of Kalshi results (first tick at 97-99% with
  // 20-45 s left): 98-98.9% 342 bets, 339 won, +0.57c per $1 after the taker fee; 97-97.9% -0.59c; 99% -0.50c.
  { id: "lock98", name: "Lock98", what: "Any coin: the side at 98–98.9% with 20–45 s left", since: "2026-12-21T18:15:00Z", research: true },
  { id: "run30", name: "Run30", what: "Any coin 0.3%+ past its start, 5–10 min left: its side at 60–95%", since: "2026-12-20T16:15:00Z", research: true }, // +2.3c / -0.4c early, +1.1c / +0.4c mid
  { id: "hourfav", name: "Hour fav", what: "Any coin: 70–89% with 2–10 min left, rounds closing 4–4:45 PM or 2–2:45 AM", since: "2026-12-20T16:15:00Z", research: true }, // +3.3c / +5.3c (4 PM), +2.0c / +5.5c (2 AM)
] as const;
const ruleSince = (id: string) => PAPER_RULES.find((r) => r.id === id)!.since;
const PAPER_START_CENTS = 300;
const sbHeaders = () => ({ apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` });
const MON3 = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** Kalshi's hourly event ticker for an hour closing at `close` (named by the close hour in New York time). */
function hourEvent(close: Date): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "2-digit", month: "numeric", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
    .formatToParts(close).filter((x) => x.type !== "literal").map((x) => [x.type, x.value]));
  return `KXBTCD-${p.year}${MON3[Number(p.month) - 1]}${p.day}${p.hour}`;
}

/** The Hourly70 pick: of each line's YES at its ask and NO at 100 - its bid, the one priced 65-74% nearest 70%. */
function pick70(quotes: { ticker: string; strike: number | null; yb: number | null; ya: number | null }[]) {
  let best: { ticker: string; side: "yes" | "no"; priceCents: number; strike: number | null } | null = null;
  for (const q of quotes) {
    const c: { side: "yes" | "no"; p: number | null }[] = [{ side: "yes", p: q.ya }, { side: "no", p: q.yb === null ? null : 100 - q.yb }];
    for (const { side, p } of c) {
      if (p === null || p < 65 || p >= 75 || (q.yb ?? 0) <= 0 || (q.ya ?? 100) >= 100) continue;
      if (!best || Math.abs(p - 70) < Math.abs(best.priceCents - 70)) best = { ticker: q.ticker, side, priceCents: p, strike: q.strike };
    }
  }
  return best;
}

async function savePaperBet(rule: string, b: { ticker: string; side: string; priceCents: number }, placedAt: string, closeTime: string) {
  if (!SB_URL || !SB_KEY) return;
  await fetch(`${SB_URL}/rest/v1/paper_bets?on_conflict=rule,ticker`, { method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates" },
    body: JSON.stringify({ rule, ticker: b.ticker, side: b.side, price_cents: b.priceCents, placed_at: placedAt, close_time: closeTime }), signal: AbortSignal.timeout(10000) }).catch(() => {});
}

/** At :30 (the forecast job): save this hour's Hourly70 pick from Kalshi's live prices. */
async function paperHourlyNow(): Promise<unknown> {
  const close = nextClose();
  if (close.getTime() - Date.now() > 31 * 60e3 || close.getTime() - Date.now() < 25 * 60e3) return { skipped: "not :30" };
  const ev = hourEvent(close);
  const d = await json<{ markets?: Market[] & { ticker: string }[] }>(`${KALSHI}/markets?event_ticker=${ev}&limit=300`);
  const ms = (d?.markets ?? []) as (Market & { ticker: string })[];
  const p = pick70(ms.map((m) => ({ ticker: m.ticker, strike: m.floor_strike ?? null, yb: cents(m.yes_bid_dollars), ya: cents(m.yes_ask_dollars) })));
  if (p) await savePaperBet("hourly70", p, new Date().toISOString(), close.toISOString());
  return p;
}

/** The money-maker's pick: of each line within 2% of Bitcoin, YES at its ask or NO at 100 - its bid priced 90-95%, nearest 92.5%. */
function pickFav(quotes: { ticker: string; strike: number | null; yb: number | null; ya: number | null }[], spot: number, lo = 90, hi = 95, aim = 92.5) {
  let best: { ticker: string; side: "yes" | "no"; priceCents: number; strike: number | null } | null = null;
  for (const q of quotes) {
    if (q.strike === null || Math.abs(q.strike / spot - 1) > 0.02) continue;
    const c: { side: "yes" | "no"; p: number | null }[] = [
      { side: "yes", p: q.ya !== null && q.ya < 100 ? q.ya : null },
      { side: "no", p: q.yb !== null && q.yb > 0 ? Math.round((100 - q.yb) * 10) / 10 : null },
    ];
    for (const { side, p } of c) {
      if (p === null || p < lo || p > hi) continue;
      if (!best || Math.abs(p - aim) < Math.abs(best.priceCents - aim)) best = { ticker: q.ticker, side, priceCents: p, strike: q.strike };
    }
  }
  return best;
}

/** A missed :30 (no saved row): the pick from Kalshi's 1-minute candles ending at close - 30 min, lines within 1.5% of Bitcoin then.
 * With rule "money_maker": at close - 15 min, the money-maker's 90-95% pick. */
async function paperHourlyBackfill(close: Date, rule: "hourly70" | "money_maker" | "hourly85" = "hourly70"): Promise<void> {
  const at = Math.floor(close.getTime() / 1000) - (rule === "hourly70" ? 1800 : 900);
  const sp = await fetch(`${SB_URL}/rest/v1/tick_log?select=spot&ticker=like.KXBTC15M-*&ts=lte.${new Date(at * 1000).toISOString()}&spot=not.is.null&order=ts.desc&limit=1`, { headers: sbHeaders(), signal: AbortSignal.timeout(10000) })
    .then((r) => r.ok ? r.json() : []).catch(() => []) as { spot: number }[];
  const spot = sp[0]?.spot;
  if (!spot) return;
  const d = await json<{ markets?: { ticker: string; floor_strike?: number }[] }>(`${KALSHI}/markets?event_ticker=${hourEvent(close)}&limit=300`);
  const near = (d?.markets ?? []).filter((m) => m.floor_strike && Math.abs(m.floor_strike - spot) / spot < 0.015);
  if (!near.length) return;
  const c = await json<{ markets?: { market_ticker?: string; ticker?: string; candlesticks?: { end_period_ts: number; yes_bid?: { close_dollars?: string }; yes_ask?: { close_dollars?: string } }[] }[] }>(
    `${KALSHI}/markets/candlesticks?market_tickers=${near.slice(0, 100).map((m) => m.ticker).join(",")}&start_ts=${at - 180}&end_ts=${at}&period_interval=1`);
  const quotes = (c?.markets ?? []).map((m) => {
    const k = (m.candlesticks ?? []).filter((x) => x.end_period_ts <= at).sort((a, b) => b.end_period_ts - a.end_period_ts)[0];
    const tk = (m.market_ticker ?? m.ticker)!;
    return { ticker: tk, strike: near.find((n) => n.ticker === tk)?.floor_strike ?? null, yb: cents(k?.yes_bid?.close_dollars), ya: cents(k?.yes_ask?.close_dollars) };
  });
  const p = rule === "money_maker" ? pickFav(quotes, spot) : rule === "hourly85" ? pickFav(quotes, spot, 80, 89.9, 85) : pick70(quotes);
  if (p) await savePaperBet(rule, p, new Date(at * 1000).toISOString(), close.toISOString());
}

/** C contracts at P: won = C*(100-P) minus Kalshi's fee (ceil 7% * C * P * (1-P)), lost = C*P. */
function paperProfit(stakeCents: number, priceCents: number, won: boolean): number {
  const c = Math.floor(stakeCents / priceCents * 100) / 100;
  if (!won) return -Math.round(c * priceCents * 100) / 100;
  const fee = Math.ceil(7 * c * (priceCents / 100) * (1 - priceCents / 100) - 1e-9);
  return Math.round((c * (100 - priceCents) - fee) * 100) / 100;
}

/**
 * Dec 23, 2026 6:45 AM PT (the owner: "Why is it taking so long to update again"): the feed took 11-13 s because every load
 * recomputed ~28 paper rules from the tick log (about 3 s each, some hitting the database's 8 s limit). The app's feed now
 * reads the last computed paper rules from public.app_paper_cache and recomputes them in the background once they are
 * PAPER_FRESH_MS old, so the phone gets its answer in a couple of seconds and the paper cards are at most a refresh behind.
 */
const PAPER_FRESH_MS = 45_000;
const PAPER_STALE_MS = 30 * 60_000;
let paperBusy: Promise<PaperRule[] | null> | null = null;
function paperRefresh(): Promise<PaperRule[] | null> {
  paperBusy ??= (async () => {
    try {
      const p = await paperRules().catch(() => null);
      if (p && p.length) {
        await fetch(`${SB_URL}/rest/v1/app_paper_cache?on_conflict=id`, { method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json", Prefer: "resolution=merge-duplicates" },
          body: JSON.stringify({ id: 1, body: p, made_at: new Date().toISOString() }), signal: AbortSignal.timeout(10000) }).catch(() => {});
      }
      return p;
    } finally { paperBusy = null; }
  })();
  return paperBusy;
}
async function paperCached(): Promise<PaperRule[] | null> {
  if (!SB_URL || !SB_KEY) return null;
  const rows = await fetch(`${SB_URL}/rest/v1/app_paper_cache?id=eq.1&select=body,made_at`, { headers: sbHeaders(), signal: AbortSignal.timeout(5000) })
    .then((r) => r.ok ? r.json() : []).catch(() => []) as { body: PaperRule[]; made_at: string }[];
  const c = rows[0];
  const age = c ? Date.now() - Date.parse(c.made_at) : Infinity;
  if (c && age < PAPER_FRESH_MS) return c.body;
  if (c && age < PAPER_STALE_MS) {
    const bg = paperRefresh();
    // deno-lint-ignore no-explicit-any
    (globalThis as any).EdgeRuntime?.waitUntil?.(bg);
    return c.body;
  }
  return await paperRefresh();
}

async function paperRules(): Promise<PaperRule[] | null> {
  if (!SB_URL || !SB_KEY) return null;
  const since15 = "2026-12-17T16:00:00Z";
  const momRules = PAPER_RULES.filter((r) => "mom" in r) as unknown as { id: string; since: string; series?: string; lo: number; hi: number; smin: number; smax: number; mom: number }[];
  // Other coins' rounds (and results) for the coin rules, read from each one's start.
  // The research rules bet every 15-minute coin, from their own start.
  const researchRules = PAPER_RULES.filter((r) => "research" in r) as unknown as { id: string; since: string }[];
  const researchFrom = Math.min(...researchRules.map((r) => Date.parse(r.since)));
  const coinSeries = [...new Set([...momRules.filter((r) => r.series && r.series !== "KXBTC15M").map((r) => r.series!),
    ...(researchRules.length ? ["KXETH15M", "KXSOL15M", "KXXRP15M", "KXDOGE15M", "KXBNB15M", "KXHYPE15M", "KXZEC15M", "KXNEAR15M"] : [])])];
  const coinMarkets = Promise.all(coinSeries.map((cs) => {
    const from = Math.min(researchFrom, ...momRules.filter((r) => r.series === cs).map((r) => Date.parse(r.since)));
    return json<{ markets?: { ticker: string; close_time: string; result?: string }[] }>(`${KALSHI}/markets?series_ticker=${cs}&min_close_ts=${Math.floor(from / 1000)}&limit=1000`).catch(() => null);
  }));
  const [picks, saved, k15, b55, momPicks, coinK] = await Promise.all([
    rpc<{ ticker: string; loose_ts: string | null; loose_up_ask: number | null; loose_down_ask: number | null; fav_ts: string | null; fav_up_ask: number | null; fav_down_ask: number | null; strict_ts: string | null; strict_side: string | null; strict_price: number | null }[]>("paper15_picks", { p_since: since15 }).catch(() => []),
    fetch(`${SB_URL}/rest/v1/paper_bets?select=rule,ticker,side,price_cents,placed_at,close_time&order=close_time.asc&limit=2000`, { headers: sbHeaders(), signal: AbortSignal.timeout(10000) })
      .then((r) => r.ok ? r.json() : []).catch(() => []) as Promise<{ rule: string; ticker: string; side: "yes" | "no"; price_cents: number; placed_at: string; close_time: string }[]>,
    json<{ markets?: { ticker: string; close_time: string; result?: string }[] }>(`${KALSHI}/markets?series_ticker=KXBTC15M&min_close_ts=${Math.floor(Date.parse(since15) / 1000)}&limit=1000`),
    rpc<{ ticker: string; ts: string; up_ask: number | null; down_ask: number | null }[]>("paper15_band55", { p_since: ruleSince("band55") }).catch(() => []),
    Promise.all(momRules.map((r) => (r.series && r.series !== "KXBTC15M"
      ? rpc<{ ticker: string; ts: string; side: string; price: number }[]>("paper15_rule_s", { p_series: r.series, p_since: r.since, p_lo: r.lo, p_hi: r.hi, p_smin: r.smin, p_smax: r.smax, p_mom_s: r.mom })
      : rpc<{ ticker: string; ts: string; side: string; price: number }[]>("paper15_rule", { p_since: r.since, p_lo: r.lo, p_hi: r.hi, p_smin: r.smin, p_smax: r.smax, p_mom_s: r.mom })).catch(() => []))),
    coinMarkets,
  ]);
  const researchPicks = await Promise.all(researchRules.map((r) =>
    rpc<{ ticker: string; ts: string; side: string; price: number }[]>("paper15_research", { p_rule: r.id, p_since: r.since }).catch(() => [])));
  // A paused promoted rule shows no liveSince (the app drops its PROMOTED card) and livePaused true.
  const promos = (await rpc<{ id: string; promoted_at: string; paused: boolean }[]>("list_rule_promotions", {}).catch(() => []) ?? []);
  const live = new Map(promos.filter((x) => !x.paused).map((x) => [x.id, new Date(x.promoted_at).toISOString()]));
  const livePaused = new Set(promos.filter((x) => x.paused).map((x) => x.id));
  const m15 = new Map([...(k15?.markets ?? []), ...coinK.flatMap((k) => k?.markets ?? [])].map((m) => [m.ticker, m]));
  // Hourly70: fill any missed :30 in the last 3 hours, then settle each saved pick on Kalshi's result.
  const have = new Set(saved.filter((s) => s.rule === "hourly70").map((s) => Date.parse(s.close_time)));
  const missing: Date[] = [];
  // Only the last 3 hours: an hour with no line at 65-74% saves no pick, so older gaps would be re-checked on every call.
  const from = Math.max(Date.parse(ruleSince("hourly70")), Math.ceil((Date.now() - 3 * 3600e3) / 3600e3) * 3600e3);
  for (let t = from; t - 1800e3 <= Date.now(); t += 3600e3) if (!have.has(t)) missing.push(new Date(t));
  // The paper money-maker: the same, at :45 (close - 15 min), for the last 3 hours from its start.
  // Hourly85 (80-89% at :45) the same way.
  const missingAt45 = (rule: "money_maker" | "hourly85") => {
    const haveR = new Set(saved.filter((s) => s.rule === rule).map((s) => Date.parse(s.close_time)));
    const out: Date[] = [];
    const fromR = Math.max(Date.parse(ruleSince(rule)) + 3600e3, Math.ceil((Date.now() - 3 * 3600e3) / 3600e3) * 3600e3);
    for (let t = fromR; t - 900e3 <= Date.now(); t += 3600e3) if (!haveR.has(t)) out.push(new Date(t));
    return out;
  };
  const missingMM = missingAt45("money_maker");
  const missing85 = missingAt45("hourly85");
  if (missing.length || missingMM.length || missing85.length) {
    await Promise.all([
      ...missing.slice(0, 4).map((t) => paperHourlyBackfill(t).catch(() => {})),
      ...missingMM.slice(0, 4).map((t) => paperHourlyBackfill(t, "money_maker").catch(() => {})),
      ...missing85.slice(0, 4).map((t) => paperHourlyBackfill(t, "hourly85").catch(() => {})),
    ]);
    const again = await fetch(`${SB_URL}/rest/v1/paper_bets?select=rule,ticker,side,price_cents,placed_at,close_time&rule=in.(hourly70,money_maker,hourly85)&order=close_time.asc&limit=2000`, { headers: sbHeaders(), signal: AbortSignal.timeout(10000) })
      .then((r) => r.ok ? r.json() : null).catch(() => null);
    if (again) { saved.splice(0, saved.length, ...saved.filter((s) => s.rule !== "hourly70" && s.rule !== "money_maker" && s.rule !== "hourly85"), ...again); }
  }
  const hourlyRes = new Map<string, string | undefined>();
  await Promise.all(saved.filter((s) => (s.rule === "hourly70" || s.rule === "money_maker" || s.rule === "hourly85") && Date.parse(s.close_time) <= Date.now()).map(async (s) => {
    hourlyRes.set(s.ticker, await marketResult(s.ticker));
  }));
  const raw: Record<string, { ticker: string; side: "yes" | "no"; label: string; priceCents: number; placedAt: string; closeTime: string; res?: string }[]> = { looser: [], fav72: [], strict: [], hourly70: [], money_maker: [], hourly85: [], band55: [], ...Object.fromEntries([...momRules, ...researchRules].map((r) => [r.id, []])) };
  const upDown = (s: "yes" | "no") => s === "yes" ? "Up" : "Down";
  for (const p of picks) {
    const m = m15.get(p.ticker);
    if (!m) continue;
    const res = m.result === "yes" || m.result === "no" ? m.result : undefined;
    if (p.loose_ts) {
      const side = p.loose_up_ask !== null && p.loose_up_ask >= 65 && p.loose_up_ask <= 72 ? "yes" : "no";
      const px = side === "yes" ? p.loose_up_ask! : p.loose_down_ask!;
      raw.looser.push({ ticker: p.ticker, side, label: `${upDown(side)} at ${Math.round(px)}%`, priceCents: px, placedAt: p.loose_ts, closeTime: m.close_time, res });
    }
    if (p.fav_ts) {
      const side = p.fav_up_ask !== null && p.fav_up_ask >= 72 && p.fav_up_ask < 80 ? "yes" : p.fav_down_ask !== null && p.fav_down_ask >= 72 && p.fav_down_ask < 80 ? "no" : null;
      if (side && Date.parse(m.close_time) >= Date.parse(ruleSince("fav72")) + 15 * 60e3) {
        const px = side === "yes" ? p.fav_up_ask! : p.fav_down_ask!;
        raw.fav72.push({ ticker: p.ticker, side, label: `${upDown(side)} at ${Math.round(px)}%`, priceCents: px, placedAt: p.fav_ts, closeTime: m.close_time, res });
      }
    }
    if (p.strict_ts && (p.strict_side === "yes" || p.strict_side === "no") && p.strict_price) {
      raw.strict.push({ ticker: p.ticker, side: p.strict_side, label: `${upDown(p.strict_side)} at ${Math.round(p.strict_price)}%`, priceCents: p.strict_price, placedAt: p.strict_ts, closeTime: m.close_time, res });
    }
  }
  for (const p of b55 ?? []) {
    const m = m15.get(p.ticker);
    if (!m) continue;
    const res = m.result === "yes" || m.result === "no" ? m.result : undefined;
    const side = p.up_ask !== null && p.up_ask >= 55 && p.up_ask <= 80 ? "yes" : "no";
    const px = side === "yes" ? p.up_ask! : p.down_ask!;
    raw.band55.push({ ticker: p.ticker, side, label: `${upDown(side)} at ${Math.round(px)}%`, priceCents: px, placedAt: p.ts, closeTime: m.close_time, res });
  }
  momRules.forEach((r, i) => {
    for (const p of (momPicks[i] ?? []) as { ticker: string; ts: string; side: string; price: number }[]) {
      const m = m15.get(p.ticker);
      if (!m || (p.side !== "yes" && p.side !== "no")) continue;
      const res = m.result === "yes" || m.result === "no" ? m.result : undefined;
      raw[r.id].push({ ticker: p.ticker, side: p.side, label: `${upDown(p.side)} at ${Math.round(p.price)}%`, priceCents: p.price, placedAt: p.ts, closeTime: m.close_time, res });
    }
  });
  researchRules.forEach((r, i) => {
    for (const p of (researchPicks[i] ?? []) as { ticker: string; ts: string; side: string; price: number }[]) {
      const m = m15.get(p.ticker);
      if (!m || (p.side !== "yes" && p.side !== "no")) continue;
      const res = m.result === "yes" || m.result === "no" ? m.result : undefined;
      const coin = p.ticker.slice(2, p.ticker.indexOf("15M-"));
      raw[r.id].push({ ticker: p.ticker, side: p.side, label: `${coin === "BTC" ? "Bitcoin" : coin} ${upDown(p.side)} at ${Math.round(p.price)}%`, priceCents: p.price, placedAt: p.ts, closeTime: m.close_time, res });
    }
  });
  for (const s of saved.filter((s) => s.rule === "hourly70" || s.rule === "money_maker" || s.rule === "hourly85")) {
    const strike = /-T([0-9.]+)$/.exec(s.ticker)?.[1];
    const line = strike ? `$${Math.round(Number(strike)).toLocaleString("en-US")}` : s.ticker;
    raw[s.rule as "hourly70" | "money_maker" | "hourly85"].push({ ticker: s.ticker, side: s.side, label: `${s.side === "yes" ? "Above" : "Below"} ${line} at ${Math.round(s.price_cents)}%`, priceCents: s.price_cents, placedAt: s.placed_at, closeTime: s.close_time, res: hourlyRes.get(s.ticker) });
  }
  return PAPER_RULES.map((r) => {
    let bal = PAPER_START_CENTS, wins = 0, losses = 0, bust = false, open: PaperRuleBet | null = null;
    const bets: PaperRuleBet[] = [];
    for (const b of raw[r.id].filter((b) => Date.parse(b.placedAt) >= Date.parse(r.since)).sort((a, z) => a.placedAt.localeCompare(z.placedAt))) {
      if (bal <= 5) { bust = true; break; }
      const stake = Math.min(100, bal);
      const settled = b.res === "yes" || b.res === "no";
      const won = settled && b.res === b.side;
      const profit = settled ? paperProfit(stake, b.priceCents, won) : null;
      const bet: PaperRuleBet = { ticker: b.ticker, side: b.side, label: b.label, priceCents: b.priceCents, stakeCents: stake, placedAt: b.placedAt, closeTime: b.closeTime, result: settled ? (won ? "won" : "lost") : null, profitCents: profit };
      if (settled) { bal = Math.round((bal + profit!) * 100) / 100; if (won) wins++; else losses++; } else open = open ?? bet;
      bets.push(bet);
    }
    return { id: r.id, name: r.name, what: r.what, startCents: PAPER_START_CENTS, startedAt: r.since, balanceCents: bal, wins, losses, bust: bust || bal <= 5, open, bets: bets.reverse().slice(0, 100), liveSince: live.get(r.id) ?? null, livePaused: livePaused.has(r.id), promotable: PROMOTABLE_IDS.has(r.id) };
  });
}

// Dec 18 1:25 PM PT (the owner: "Any that has 3 wins should automatically go live at $0.25 bets until enough data is in to
// lift it to $1"): every 5 minutes (cron), a paper account with 3+ wins that is ahead of its $3 start is recorded in
// monemetrics.rule_promotions (once; rule-promotions.sql), and the bot's timer passes it to the bot, which bets it for real
// (src/lib/loose15.ts PROMOTABLE). Not Band55, Late60, Fav80 or Hourly70 (live already) or Fav72 (inside live Band55).
// Dec 20 7:25 AM PT: Bitcoin Fav80 and Late60 are promoted rules too (src/lib/loose15.ts PROMOTABLE).
const PROMOTABLE_IDS = new Set(["fav80", "late60", "early50", "eth_early50", "eth_mid65", "eth_fav55", "eth_late55", "hype_mid50", "hype_late50", "hype_early55", "bnb_late65", "bnb_late50", "bnb_fav85", "doge_late60", "doge_mid50", "xrp_late60", "sol_early50", "sol_late60", "zec_mid50", "fav72"]);
// Dec 20 5:10 AM PT (the owner: "Yes"): the HYPE rules stay on paper only (src/lib/loose15.ts PAPER_ONLY).
// Dec 20 7:15 AM PT (the owner: "Yes"): XRP Late60, ZEC Mid50 and ETH Late55 too.
// Dec 20 7:25 AM PT (the owner: "Bitcoin, BNB, DOGE"): Fav72 and BNB Late65 too.
// Dec 20 8 AM PT (the owner: "Yes move BNB Late50 to paper and add the three paper rules"): BNB Late50 and the research rules.
const PAPER_ONLY_IDS = new Set(["hype_early55", "hype_mid50", "hype_late50", "xrp_late60", "zec_mid50", "eth_late55", "fav72", "bnb_late65", "bnb_late50", "lock95", "lock98", "run30", "hourfav"]);
// Dec 20 7:25 AM PT (the owner: "Bitcoin, BNB, DOGE"): live full-time (src/lib/loose15.ts ALWAYS_LIVE). A loss drops the bet
// to $5 in the bot; it never pauses these here.
const ALWAYS_LIVE_IDS = new Set(["fav80", "late60", "bnb_fav85", "doge_mid50"]);
// Dec 18 2:40 PM PT (the owner: "let's drop it from 3 wins to 2"): 2+ wins and ahead of $3.
const PROMOTE_WINS = 2;
// Dec 19 5:45 AM PT: the paper account must be this much ahead of its $3 start (see jobPromote).
const PROMOTE_AHEAD_CENTS = 100;
// Dec 18 5:35 PM PT (the owner: "Do both"): the promoted rule a live 15-minute round belongs to. First the rule whose paper
// copy bought the same round and side (the bot follows paper from now on); for older rounds, the rule of that coin whose
// time window fits the buy (and whose band is nearest the price). BTC rounds count only for Early50 (over 605 s left).
function liveRuleOf(t: Trade, byRule: Map<string, PaperRule>, promotedAt: Map<string, string>): string | null {
  const side = t.side === "up" || t.side === "yes" ? "yes" : "no";
  const ids = [...promotedAt.keys()].filter((id) => PROMOTABLE_IDS.has(id) && promotedAt.get(id)! <= t.openedAt);
  const same = ids.find((id) => byRule.get(id)?.bets.some((b) => b.ticker === t.ticker && b.side === side));
  if (same) return same;
  const close = Math.floor(Date.parse(t.closedAt) / 900e3) * 900e3;
  const left = (close - Date.parse(t.openedAt)) / 1000;
  const defs = PAPER_RULES as unknown as { id: string; series?: string; lo?: number; hi?: number; smin?: number; smax?: number }[];
  const fit = ids.map((id) => defs.find((d) => d.id === id)!).filter((d) => d && d.smin !== undefined
    && t.ticker.startsWith(`${d.series ?? "KXBTC15M"}-`) && left >= d.smin! - 20 && left <= d.smax! + 10 && (d.series || left > 605));
  const gap = (d: { lo?: number; hi?: number }) => Math.max(0, d.lo! - t.boughtAtCents, t.boughtAtCents - d.hi!);
  fit.sort((a, b) => gap(a) - gap(b));
  return fit[0]?.id ?? null;
}

async function jobPromote(): Promise<Response> {
  const [rules, act] = await Promise.all([paperRules(), json<{ history?: { trades?: Trade[] } }>(`${BOT}/api/kalshi/activity?historyDays=2`)]);
  if (!rules) return out({ ok: false, error: "no paper rules" });
  // Without the live trades a live loss could be missed, so nothing changes this run.
  if (!act?.history?.trades) return out({ ok: false, error: "bot activity unavailable" });
  // Dec 19 5:06 AM PT: a Kalshi markets call that failed (e.g. 429 too many requests) left a coin's rounds without results,
  // so its rule looked like it had no wins and was paused for 5 minutes. With any market data missing, change nothing this run.
  const kalshiDown = problems.filter((p) => p.startsWith("/trade-api/v2/markets"));
  // Dec 19 3:55 PM PT: Kalshi 429s blocked every run from 3:30 PM, so HYPE Late50 stayed paused after its 3:30 paper win.
  // With data missing, a rule still resumes, is promoted or is paused when every one of its rounds that has closed has a
  // result; a rule with a closed round still unpriced is left as it is.
  const incomplete = kalshiDown.length > 0;
  const nowMs = Date.now();
  const settledAll = (r: PaperRule) => r.bets.filter((b) => Date.parse(b.closeTime) + 60_000 < nowMs).every((b) => !!b.result);
  // Dec 18 2:30 PM PT (the owner, on Early50 at 3-2 and $2.99 on paper: "This is now one that should be paused until paper
  // trading says otherwise"): a promoted rule bets live only while its paper account still passes (PROMOTE_WINS+ wins, ahead of $3);
  // it pauses the moment paper falls to $3 or below and resumes when paper passes again.
  const promoted: string[] = [], paused: string[] = [], resumed: string[] = [];
  const list = (await rpc<{ id: string; promoted_at: string; paused: boolean }[]>("list_rule_promotions", {}).catch(() => []) ?? []);
  const known = new Map(list.map((x) => [x.id, x.paused]));
  // Dec 18 5:35 PM PT (the owner: "Do both"): a LIVE loss pauses a promoted rule too, until its paper copy has won 2 rounds
  // in a row that closed after that loss.
  const promotedAt = new Map(list.map((x) => [x.id, new Date(x.promoted_at).toISOString()]));
  const byRule = new Map(rules.map((r) => [r.id, r]));
  const lastLiveLoss = new Map<string, number>();
  for (const t of act.history.trades) {
    if (!/15M-/.test(t.ticker) || !t.closedAt || t.profitCents >= 0) continue;
    const id = liveRuleOf(t, byRule, promotedAt);
    if (id) lastLiveLoss.set(id, Math.max(lastLiveLoss.get(id) ?? 0, Date.parse(t.closedAt)));
  }
  for (const r of rules) {
    if (!PROMOTABLE_IDS.has(r.id)) continue;
    // Dec 20 5:10 AM PT (the owner: "Yes", HYPE back to paper): held paused, never promoted or resumed.
    if (PAPER_ONLY_IDS.has(r.id)) {
      if (known.has(r.id) && !known.get(r.id) && await rpc<boolean>("set_rule_paused", { p_id: r.id, p_paused: true, p_lost_at: r.bets.find((b) => b.result === "lost")?.closeTime ?? null })) paused.push(r.id);
      continue;
    }
    if (ALWAYS_LIVE_IDS.has(r.id)) {
      if (!known.has(r.id)) { if (await rpc<boolean>("promote_rule", { p_id: r.id, p_wins: r.wins, p_losses: r.losses, p_balance: r.balanceCents })) promoted.push(r.id); }
      else if (known.get(r.id) && await rpc<boolean>("set_rule_paused", { p_id: r.id, p_paused: false, p_lost_at: null })) resumed.push(r.id);
      continue;
    }
    // Dec 18 4:55 PM PT (the owner: "a single loss let's remove [it] ... back to paper trading until their trend improves on
    // paper", then "Let's just do it and see how it plays out"): a rule also needs its last 2 settled paper rounds to be wins.
    // One loss pauses it at the next run (every 5 min); 2 paper wins in a row bring it back. Paper rounds are the same
    // rounds the live copy bets, so a paper loss stands for the live loss.
    const last2 = r.bets.filter((b) => b.result).slice(0, 2); // newest first
    const lost = lastLiveLoss.get(r.id) ?? 0;
    // Dec 19 5:45 AM PT (the owner: "look into this and just try to be better at this"): replay of all 286 coin paper rounds
    // (Dec 18 12:30 PM - Dec 19 5:30 AM PT), split in two halves. Live only while the paper account is $1+ ahead of its $3
    // start, off after a loss, back after the NEXT paper win: +$7.81 / +$10.73 (107 rounds, 70% won, +17c a $1 bet), against
    // +$1.99 / +$4.38 (101 rounds, +6c) for "ahead of $3 + 2 wins in a row". The extra $1 keeps out rules that are only just
    // ahead; one win back (not two) stops good rules from sitting out their winning runs.
    const hot = last2.length >= 1 && last2[0]!.result === "won" && Date.parse(last2[0]!.closeTime) > lost;
    const passes = r.wins >= PROMOTE_WINS && r.balanceCents > r.startCents + PROMOTE_AHEAD_CENTS && hot;
    // Pauses too, when this rule's own closed rounds all have results (its loss is real, not missing data).
    if (incomplete && !settledAll(r)) continue;
    if (!known.has(r.id)) {
      if (passes && await rpc<boolean>("promote_rule", { p_id: r.id, p_wins: r.wins, p_losses: r.losses, p_balance: r.balanceCents })) promoted.push(r.id);
    } else if (known.get(r.id) === passes) {
      // A rule made live by hand (forced_at) stays live until its next paper loss; the database can't always see that
      // loss (its tick log may stop minutes before the close), so pass the newest settled paper loss's close time.
      const lostAt = passes ? null : r.bets.find((b) => b.result === "lost")?.closeTime ?? null;
      if (await rpc<boolean>("set_rule_paused", { p_id: r.id, p_paused: !passes, p_lost_at: lostAt })) (passes ? resumed : paused).push(r.id);
    }
  }
  return out({ ok: true, incomplete: incomplete ? kalshiDown.slice(0, 3) : undefined, promoted, paused, resumed, liveLosses: Object.fromEntries([...lastLiveLoss].map(([k, v]) => [k, new Date(v).toISOString()])) });
}

// :30 (cron): remember the hour's width as the :30 alert saw it (scaled to :45, see widthAtBuy), to compare with the type at :45.
async function jobForecast(): Promise<Response> {
  const h = (await hourNow()).next;
  if (!h) return out({ ok: false, error: "no hour" });
  await rpc("save_hour_forecast", { p_close: h.closeTime, p_width: h.widthPct });
  const paper = await paperHourlyNow().catch((e) => ({ error: String(e).slice(0, 120) }));
  return out({ ok: true, closeTime: h.closeTime, widthPct: h.widthPct, paper });
}

// :46 and :48 (cron): once per hour, push what went in at :45 and whether the type changed since :30 (good or bad).
async function jobResult(): Promise<Response> {
  if (!apnsReady()) return out({ ok: false, error: "APNS_KEY_P8, APNS_KEY_ID and APNS_TEAM_ID are not set" });
  const close = new Date();
  close.setUTCMinutes(0, 0, 0);
  close.setTime(close.getTime() + 3600e3);
  const since = new Date(close.getTime() - 16 * 60e3).toISOString();
  const res = await fetch(`${SB_URL}/rest/v1/hourly_log?select=width_pct,price_cents,verdict,first_seen&first_seen=gte.${since}&order=first_seen.desc&limit=5`,
    { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }, signal: AbortSignal.timeout(10000) });
  const rows = (await res.json()) as { width_pct: number | null; price_cents: number | null; verdict: string | null }[];
  const row = rows.find((r) => /hourly favourite/i.test(r.verdict ?? ""));
  if (!row) return out({ ok: false, error: "no bot verdict for this hour yet" });
  const first = await rpc<boolean>("mark_hour_pushed", { p_close: close.toISOString() });
  if (!first) return out({ ok: true, skipped: "already pushed" });
  const [health, act, widths] = await Promise.all([
    json<{ rules?: Record<string, any> }>(`${BOT}/api/health`),
    json<{ history?: { trades?: Trade[] } }>(`${BOT}/api/kalshi/activity?historyDays=${RATE_DAYS()}`),
    hourWidths(),
  ]);
  const hf = health?.rules?.hourlyFav ?? {};
  const u = hf.untilLoss ?? {};
  const calmMax = hf.calm?.maxWidthPct ?? 0.55;
  const v = row.verdict ?? "";
  const fw = await rpc<number | null>("get_hour_forecast", { p_close: close.toISOString() });
  const was = typeof fw === "number" ? kindOf(fw, u, calmMax) : null;
  const is = kindOf(row.width_pct, u, calmMax, /near-calm hour/i.test(v));
  const hour = close.toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" });
  const buy = /BUY (YES|NO) \((above|below) ([0-9.]+)\).* at ([0-9]+)%, ([0-9.]+) contracts/.exec(v);
  const live = kindRates(act?.history?.trades ?? [], widths, u, calmMax, hf.series ?? "KXBTCD").rows;
  const rate = (k: Kind) => { const r = live.find((x) => x.kind === k)!; return r.bets ? `${((r.wins / r.bets) * 100).toFixed(1)}% (${r.bets} bets since Dec 9)` : "no record yet"; };
  const changed = was !== null && was !== is;
  const title = changed
    ? `${KIND_ORDER.indexOf(is) < KIND_ORDER.indexOf(was!) ? "Better" : "Worse"} · ${KIND_NAME[was!]} → ${KIND_NAME[is]}`
    : `Held · ${KIND_NAME[is]} at :45`;
  let body: string;
  if (buy) {
    const cost = Math.round(Number(buy[5]) * Number(buy[4]));
    const raise = /calm raise \(owner tap\)/i.test(v) ? " · your Raise applied"
      : /calm raise:/i.test(v) ? " · auto raise"
      : /owner raise tap ignored/i.test(v) ? " · your Raise ignored (not Still)" : "";
    const dollars = cost >= 1000 ? Math.round(cost / 100).toString() : (cost / 100).toFixed(2);
    body = `$${dollars} on ${buy[2]} $${Math.round(Number(buy[3])).toLocaleString("en-US")} at ${buy[4]}%${raise}. ${KIND_NAME[is]}: ${rate(is)}${changed ? `; ${KIND_NAME[was!]}: ${rate(was!)}` : ""}. Result at ${hour}.`;
  } else {
    body = `No bet this hour (${v.replace(/^hourly favourite: /i, "").slice(0, 90)}).`;
  }
  const r = await pushAll(title, body);
  return out({ ok: true, title, body, ...r });
}

// Dec 11 (the owner: "Add an alert if the bot goes quiet for more than 10 minutes"): the backup path. The database's
// bot_watch (bot-watch.sql) calls this when the bot hasn't answered its 2-second timer for 2 minutes; this calls the bot's
// tick from Supabase's function network every 2 seconds for about 55 seconds, with the same body the timer would send.
async function jobKick(): Promise<Response> {
  const t0 = Date.now();
  let ok = 0, fail = 0, last = "";
  let args = await rpc<{ token: string | null; body: Record<string, unknown> }>("bot_kick_args", {});
  let minute = new Date().getUTCMinutes();
  while (Date.now() - t0 < 55000) {
    const m = new Date().getUTCMinutes();
    if (m !== minute) { minute = m; args = await rpc("bot_kick_args", {}).catch(() => args); }
    if (!args?.token) { last = "no runner token"; break; }
    const s = Date.now();
    try {
      const r = await fetch(`${BOT}/api/kalshi/tick`, { method: "POST", headers: { "Content-Type": "application/json", "x-edart-token": args.token, ...UA }, body: JSON.stringify(args.body), signal: AbortSignal.timeout(20000) });
      const t = await r.text();
      if (r.ok && t.includes('"state"')) ok++; else { fail++; last = `HTTP ${r.status} ${t.slice(0, 100)}`; }
    } catch (e) { fail++; last = String(e).slice(0, 150); }
    await new Promise((res) => setTimeout(res, Math.max(0, 2000 - (Date.now() - s))));
  }
  const note = `backup: ${ok} good, ${fail} failed${last ? `; last failure: ${last}` : ""}`;
  await rpc("bot_kick_done", { p_ok: ok, p_fail: fail, p_note: note }).catch(() => null);
  return out({ ok: true, good: ok, failed: fail, note });
}

async function registerPush(b: { pushToken?: string; sandbox?: boolean }): Promise<Response> {
  if (typeof b.pushToken !== "string" || !/^[0-9a-f]{64,200}$/i.test(b.pushToken)) return out({ error: "bad push token" }, 400);
  await rpc("register_push_device", { p_token: b.pushToken.toLowerCase(), p_sandbox: b.sandbox === true });
  return out({ ok: true, push: apnsReady() });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  problems.length = 0;
  const job = new URL(req.url).searchParams.get("job");
  if (job) {
    // The cron jobs send the vault secret monemetrics_job_token; the database checks it (no function secret to set by hand).
    const given = req.headers.get("x-job-token") ?? "";
    const ok = given.length >= 32 && await rpc<boolean>("check_job_token", { p_token: given }).catch(() => false);
    if (!ok) return out({ error: "forbidden" }, 403);
    try { return job === "forecast" ? await jobForecast() : job === "result" ? await jobResult() : job === "kick" ? await jobKick() : job === "promote" ? await jobPromote() : out({ error: "unknown job" }, 400); }
    catch (e) { return out({ error: String(e).slice(0, 200) }, 500); }
  }
  if (req.method === "POST") {
    try { return await setOverride(req); } catch (e) { return out({ error: String(e).slice(0, 200) }, 500); }
  }
  const [act, health, hours, widths, override, bot] = await Promise.all([
    json<{ balanceCents?: number; history?: { trades?: Trade[] }; positions?: unknown[]; fills?: unknown[] }>(`${BOT}/api/kalshi/activity?historyDays=${RATE_DAYS()}`),
    json<{ rules?: Record<string, any> }>(`${BOT}/api/health`),
    hourNow(),
    hourWidths(),
    overrideNow(),
    rpc<Record<string, unknown> | null>("bot_status", {}).catch(() => null),
  ]);
  if (!act) return out({ error: DIAG ? "bot activity unavailable" : "EDART_DIAG_TOKEN is not set on this function", bot, problems }, 502);
  const r = health?.rules ?? {};
  const hf = r.hourlyFav ?? {};
  const u = hf.untilLoss ?? {};
  const allTrades = act.history?.trades ?? [];
  const [hc, paper] = await Promise.all([hourChanges(widths), paperCached().catch(() => null)]);
  const held = await heldResults(allTrades.filter((t) => t.openedAt >= new Date(Date.now() - 8 * 86400e3).toISOString()), hf.series ?? "KXBTCD");
  // The app gets the last 8 days of trades as before; the longer history only feeds the win rates.
  const recent = new Date(Date.now() - 8 * 86400e3).toISOString();
  return out({
    generatedAt: new Date().toISOString(),
    // Dec 11 3:01 PM PT (the app read $98.62, +125% today, while the 2 PM bet settled): Kalshi's balance is cash only, so
    // a bet that is in play or waiting to settle dropped out of it. The balance now adds the money still in open positions.
    balanceCents: (act.balanceCents ?? 0) + openCents(act.positions ?? []),
    floorCents: r.balanceFloor?.cents ?? 500,
    openPositions: (act.positions ?? []).length,
    trades: allTrades.filter((t) => t.openedAt >= recent).map((t) => ({ ticker: t.ticker, side: t.side, contracts: t.contracts, boughtAtCents: t.boughtAtCents, costCents: t.costCents, profitCents: t.profitCents, openedAt: t.openedAt, closedAt: t.closedAt, how: t.how, widthPct: tradeWidth(widths.get(t.ticker.split("-T")[0]), u.nearCalm), oneTapCents: widths.get(t.ticker.split("-T")[0])?.oneTap ?? null, raiseCents: widths.get(t.ticker.split("-T")[0])?.raise ?? null, raiseBy: widths.get(t.ticker.split("-T")[0])?.raiseBy ?? null, momentumPct: widths.get(t.ticker.split("-T")[0])?.momentumPct ?? null, momentumExtraCents: widths.get(t.ticker.split("-T")[0])?.momentumExtraCents ?? null, signs: widths.get(t.ticker.split("-T")[0])?.signs ?? null, soldAtCents: t.how === "sold" ? t.soldAtCents ?? null : null, heldProfitCents: held.get(`${t.ticker}|${t.openedAt}`) ?? null })),
    rules: {
      series: hf.series ?? "KXBTCD",
      calmMaxWidthPct: hf.calm?.maxWidthPct ?? 0.55,
      fraction: u.fraction ?? 0.25,
      maxCents: u.maxCents ?? 5000,
      // Wild: wildTest.cents (Dec 10 7 AM PT: $100) until the first Wild loss since wildTest.since, then jumpyCents.
      jumpyCents: untilLossCents(u.jumpyCents ?? 100, u.wildTest, allTrades, widths, u.jumpyBand?.maxWidthPct ?? 1.2, Infinity, hf.series ?? "KXBTCD"),
      jumpyBaseCents: u.jumpyCents ?? 100,
      comeback: u.comeback ? { since: u.comeback.since, wins: u.comeback.wins, smallCents: u.comeback.smallCents } : null,
      jumpyTest: u.jumpyTest ? { since: u.jumpyTest.since, cents: u.jumpyTest.cents, minWidthPct: u.jumpyTest.minWidthPct ?? null } : null,
      calmBand: u.calmBand ? { minWidthPct: u.calmBand.minWidthPct, maxWidthPct: u.calmBand.maxWidthPct, maxCents: u.calmBand.maxCents } : null,
      safetyStopPct: r.drawdownStop?.pct ?? r.drawdownStop?.fraction ?? null,
      // Dec 19 3:40 PM PT (the owner: "$5 bets"): the :45 bet is at most HOURLY70.calmMaxCents ($5, src/lib/hourly70.ts),
      // so the app and widgets show that size instead of 20% of the cash.
      // Dec 20, 2026 7:25 AM PT (the owner: "Bitcoin, BNB, DOGE"): the hourly money-maker bets on paper only (src/routes/api/kalshi/tick.ts
      // MONEY_MAKER_LIVE); the app's lock-screen card says so instead of a size that never goes through.
      moneyMakerLive: false,
      calmFixedCents: Math.min(u.calmFixed && Date.parse(u.calmFixed.until) > Date.now() ? u.calmFixed.cents : 500, 500),
      jumpyBand: u.jumpyBand ? { minWidthPct: u.jumpyBand.minWidthPct, maxWidthPct: u.jumpyBand.maxWidthPct,
        cents: untilLossCents(u.jumpyBand.cents, u.jumpyBand.test, allTrades, widths, u.jumpyBand.low?.maxWidthPct ?? u.jumpyBand.minWidthPct, u.jumpyBand.maxWidthPct, hf.series ?? "KXBTCD"),
        // From wide.minWidthPct the band bets wide.cents while the test runs (Choppy $250 at 1.0-1.2%, $300 below).
        wide: u.jumpyBand.test?.wide && untilLossCents(0, u.jumpyBand.test, allTrades, widths, u.jumpyBand.low?.maxWidthPct ?? u.jumpyBand.minWidthPct, u.jumpyBand.maxWidthPct, hf.series ?? "KXBTCD") > 0 ? u.jumpyBand.test.wide : null,
        low: u.jumpyBand.low ?? null, high: u.jumpyBand.high ?? null } : null,
      nearCalm: u.nearCalm ? { minWidthPct: u.nearCalm.minWidthPct, maxWidthPct: u.nearCalm.maxWidthPct,
        cents: untilLossCents(u.nearCalm.cents, u.nearCalm.test, allTrades, widths, u.nearCalm.minWidthPct, u.nearCalm.maxWidthPct, hf.series ?? "KXBTCD") } : null,
      // Dec 12: Sweet spot hours bet sweetSpot.cents, comebackCents after a loss until 3 wins (src/lib/hourly.ts sweetSpotOf).
      balanceShare: null, // Dec 19: the old share and $100 boost sizing made the app show $52; the bot bets at most $5
      sweetSpot: u.sweetSpot ? { cents: u.sweetSpot.cents, comebackCents: u.sweetSpot.comebackCents } : null,
      calmRaise: null, // Dec 19: no raise above the flat $5 (was calmRaiseNow(u.calmRaise, ...))
      // Dec 14 (the owner: "for this week only raise it to where it was before"): src/lib/hourly.ts LIVE_TEST, while it runs.
      liveTest: Date.now() < Date.parse(LIVE_TEST_UNTIL) ? { until: LIVE_TEST_UNTIL, minCashCents: 40000 } : null,
    },
    kindRates: kindRates(allTrades, widths, u, hf.calm?.maxWidthPct ?? 0.55, hf.series ?? "KXBTCD"),
    hour: hours.next,
    liveHour: hours.live,
    hourChanges: hc.changes,
    skipped: hc.skipped,
    paperRules: paper,
    inPlay: await winChance(withOneTap(inPlay(act.positions ?? [], hf.series ?? "KXBTCD"), widths)),
    openBets: await openBets(act.positions ?? [], act.fills ?? []).catch(() => []),
    override,
    oneTapReady: pinNow().length >= 6,
    pushReady: apnsReady(),
    // Dec 11: when the bot last answered (the app warns at 10+ quiet minutes) and whether the backup path is running.
    bot,
    problems,
  });
});
