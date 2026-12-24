// Supabase Edge Function "monemetrics-wins": a push to the Monemetrics app for every real-money bet that wins.
// Dec 24, 2026 3:30 PM PT (the owner: "send me a text message when we win"): the app's push (APNs, the same key and devices
// as monemetrics-app's pushAll) stands in for a text. A database cron job calls this 3 minutes after each 15-minute round
// closes (:03, :18, :33, :48) with the vault's job token; it pushes each real trade that settled in the round just closed
// with a profit. Each round's close falls in exactly one window, so a win is pushed once. Losses are not pushed here
// (the hourly result push reports them).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const BOT = "https://edart-api.lovable.app";
const SB_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const TOPIC = "com.monemetrics.app";
// The bot's activity endpoint needs the diag token (the same function secret monemetrics-app sends).
const DIAG = Deno.env.get("EDART_DIAG_TOKEN") ?? "";
const out = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${name}`, { method: "POST", headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(args), signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return (await r.json()) as T;
}
function b64url(b: ArrayBuffer | string): string {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : new Uint8Array(b);
  let bin = "";
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
async function apnsJwt(): Promise<string> {
  const pem = (Deno.env.get("APNS_KEY_P8") ?? "").split("\n").filter((l) => !l.startsWith("-----")).join("").replace(/\s/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = b64url(JSON.stringify({ alg: "ES256", kid: Deno.env.get("APNS_KEY_ID") }));
  const claims = b64url(JSON.stringify({ iss: Deno.env.get("APNS_TEAM_ID"), iat: Math.floor(Date.now() / 1000) }));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(`${head}.${claims}`));
  return `${head}.${claims}.${b64url(sig)}`;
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
    failed.push(`${r.status} ${(await r.text()).slice(0, 80)}`);
  }
  return { sent, failed };
}

type Trade = { ticker: string; side?: string; costCents: number; profitCents: number; boughtAtCents?: number; closedAt: string };
const COIN: Record<string, string> = { KXBTC15M: "Bitcoin", KXETH15M: "ETH", KXHYPE15M: "HYPE", KXBNB15M: "BNB", KXSOL15M: "SOL", KXXRP15M: "XRP", KXDOGE15M: "DOGE", KXZEC15M: "ZEC" };
const money = (c: number) => `${c < 0 ? "-" : "+"}$${(Math.abs(c) / 100).toFixed(2)}`;
const vegas = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" });
function vegasMidnight(now: number): number {
  const d = new Date(new Date(now).toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
  return now - (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) * 1000 - d.getMilliseconds();
}

Deno.serve(async (req) => {
  const given = req.headers.get("x-job-token") ?? "";
  const ok = given.length >= 32 && await rpc<boolean>("check_job_token", { p_token: given }).catch(() => false);
  if (!ok) return out({ error: "forbidden" }, 403);
  const now = Date.now();
  // The 15-minute round that closed most recently (at least 1 minute ago), and the window (prev close, that close].
  const close = Math.floor((now - 60_000) / 900_000) * 900_000;
  const r = await fetch(`${BOT}/api/kalshi/activity?historyDays=1`, { headers: { Accept: "application/json", ...(DIAG ? { "x-edart-diag-token": DIAG } : {}) }, signal: AbortSignal.timeout(25000) }).catch(() => null);
  if (!r?.ok) return out({ error: `activity: ${r?.status ?? "no answer"}` }, 502);
  const trades = ((await r.json()) as { history?: { trades?: Trade[] } }).history?.trades ?? [];
  const inRound = trades.filter((t) => { const c = Date.parse(t.closedAt); return c > close - 900_000 && c <= close; });
  const wins = inRound.filter((t) => t.profitCents > 0);
  if (!wins.length) return out({ ok: true, close: new Date(close).toISOString(), settled: inRound.length, wins: 0 });
  const today = trades.filter((t) => Date.parse(t.closedAt) >= vegasMidnight(now)).reduce((s, t) => s + t.profitCents, 0);
  const won = wins.reduce((s, t) => s + t.profitCents, 0);
  const lines = wins.map((t) => {
    const coin = COIN[t.ticker.split("-")[0]!] ?? t.ticker.split("-")[0];
    const side = t.side === "no" || t.side === "down" ? "Down" : t.side === "yes" || t.side === "up" ? "Up" : "";
    const at = t.boughtAtCents ? ` at ${Math.round(t.boughtAtCents)}%` : "";
    return `${coin} ${side}${at}, $${(t.costCents / 100).toFixed(2)} bet ${money(t.profitCents)}`.replace(/\s+/g, " ");
  });
  const title = `Win ${money(won)} · ${vegas(close)} round`;
  const body = `${lines.join("; ")} · today ${money(today)}`;
  const p = await pushAll(title, body);
  return out({ ok: true, title, body, ...p });
});
