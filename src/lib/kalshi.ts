// Kalshi's trading API, signed with the user's API key.
//
// Every request carries the key's id, a timestamp in milliseconds, and an
// RSA-PSS (SHA-256, 32-byte salt) signature of timestamp + method + path,
// where the path starts at /trade-api/v2 and has no query string. The
// private key comes from the KALSHI_PRIVATE_KEY secret, in PEM form; Kalshi
// hands out PKCS#1 ("BEGIN RSA PRIVATE KEY") keys, which Web Crypto can't
// import directly, so they are wrapped as PKCS#8 first.

export const KALSHI_BASE = "https://api.elections.kalshi.com";

/**
 * Two callers can drive the bot at once (the Mac app and the server timer).
 * Orders that must not be doubled carry a client order id made from the
 * market and a short time window, so if both send the same order within it,
 * Kalshi takes only the first (its client order ids are unique).
 */
export function dedupeKey(ticker: string, windowMs: number, nowMs = Date.now()): string {
  let h = 2166136261;
  for (let i = 0; i < ticker.length; i++) h = Math.imul(h ^ ticker.charCodeAt(i), 16777619) >>> 0;
  return `${h.toString(16).padStart(8, "0")}-${Math.floor(nowMs / windowMs)}`;
}
const API_PREFIX = "/trade-api/v2";
/** Kalshi's series of 15-minute ZEC up/down markets. */
export const ZEC_15M_SERIES = "KXZEC15M";

/** A coin Edart trades: its Kalshi 15-minute series and its Coinbase product. */
export type Coin = { coin: string; series: string; coinbase: string; /** An hourly price series (many strikes) instead of a 15-minute one. */ hourly?: boolean };
/**
 * The coins traded, ZEC first (the one shown when nothing else is on). Each
 * was backtested on its settled markets with the same rules (Nov 24-25:
 * about 34 hours each) and came out ahead overall; days differ a lot, and
 * coins Coinbase doesn't list are left out.
 */
export const COINS: Coin[] = [
  { coin: "ZEC", series: ZEC_15M_SERIES, coinbase: "ZEC-USD" },
  { coin: "BTC", series: "KXBTC15M", coinbase: "BTC-USD" },
  { coin: "ETH", series: "KXETH15M", coinbase: "ETH-USD" },
  { coin: "SOL", series: "KXSOL15M", coinbase: "SOL-USD" },
  { coin: "XRP", series: "KXXRP15M", coinbase: "XRP-USD" },
  { coin: "DOGE", series: "KXDOGE15M", coinbase: "DOGE-USD" },
  // Live trial coins (bounce.trialCoins), last so the six above win when buy slots are short.
  { coin: "NEAR", series: "KXNEAR15M", coinbase: "NEAR-USD" },
  { coin: "HYPE", series: "KXHYPE15M", coinbase: "HYPE-USD" },
  { coin: "BNB", series: "KXBNB15M", coinbase: "BNB-USD" },
  // Hourly markets on a live trial (the user, Nov 29: "we should also go live with a bet tied to this too"): one strike
  // per hour, the one whose favourite side is priced nearest 68c (see pickHourlyStrike).
  { coin: "BTCH", series: "KXBTCD", coinbase: "BTC-USD", hourly: true },
  { coin: "ETHH", series: "KXETHD", coinbase: "ETH-USD", hourly: true },
  { coin: "SOLH", series: "KXSOLD", coinbase: "SOL-USD", hourly: true },
  { coin: "XRPH", series: "KXXRPD", coinbase: "XRP-USD", hourly: true },
];

// --- PEM and DER ------------------------------------------------------------

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** DER length bytes. */
function derLength(n: number): number[] {
  if (n < 0x80) return [n];
  const bytes: number[] = [];
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return [0x80 | bytes.length, ...bytes];
}

function der(tag: number, body: Uint8Array): Uint8Array<ArrayBuffer> {
  const len = derLength(body.length);
  const out = new Uint8Array(1 + len.length + body.length);
  out[0] = tag;
  out.set(len, 1);
  out.set(body, 1 + len.length);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** AlgorithmIdentifier for rsaEncryption (1.2.840.113549.1.1.1) with NULL parameters. */
const RSA_ALGORITHM = new Uint8Array([
  0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
]);

/** Wrap a PKCS#1 RSAPrivateKey as a PKCS#8 PrivateKeyInfo. */
export function pkcs1ToPkcs8(pkcs1: Uint8Array): Uint8Array<ArrayBuffer> {
  const version = new Uint8Array([0x02, 0x01, 0x00]);
  return der(0x30, concat(version, RSA_ALGORITHM, der(0x04, pkcs1)));
}

/**
 * Whether DER bytes are a PKCS#1 RSAPrivateKey rather than PKCS#8: both
 * start SEQUENCE, INTEGER 0; then PKCS#1 has the modulus (INTEGER, 0x02)
 * where PKCS#8 has the algorithm (SEQUENCE, 0x30).
 */
function isPkcs1(der: Uint8Array): boolean {
  if (der[0] !== 0x30) return false;
  let i = 2;
  if (der[1]! & 0x80) i += der[1]! & 0x7f;
  // version: 02 01 00
  if (der[i] !== 0x02 || der[i + 1] !== 0x01) return false;
  return der[i + 3] === 0x02;
}

/**
 * The PKCS#8 DER bytes of a private key, PKCS#1 or PKCS#8. Accepts a PEM
 * file as Kalshi gives it, and also the base64 alone: pasting into a form
 * often drops the BEGIN/END lines, line breaks, or turns them into "\n".
 */
export function privateKeyDer(pem: string): Uint8Array<ArrayBuffer> {
  const text = pem.replace(/\\n/g, "\n").trim();
  const marked = /-----BEGIN [A-Z ]*PRIVATE KEY-----([\s\S]*?)-----END [A-Z ]*PRIVATE KEY-----/i.exec(text);
  const b64 = (marked ? marked[1]! : text.replace(/-----[^-]*-----/g, "")).replace(/[^A-Za-z0-9+/=]/g, "");
  if (b64.length < 60) throw new Error("KALSHI_PRIVATE_KEY doesn't look like a private key (too short)");
  let body: Uint8Array<ArrayBuffer>;
  try {
    body = base64ToBytes(b64);
  } catch {
    throw new Error("KALSHI_PRIVATE_KEY isn't valid base64");
  }
  if (body[0] !== 0x30) throw new Error("KALSHI_PRIVATE_KEY isn't a private key");
  return isPkcs1(body) ? pkcs1ToPkcs8(body) : body;
}

/** The Ed25519 algorithm identifier (OID 1.3.101.112) as it appears in a PKCS#8 key. */
const ED25519_OID = [0x06, 0x03, 0x2b, 0x65, 0x70];

/**
 * Which kind of key PKCS#8 DER bytes hold. Kalshi issues Ed25519 keys by
 * default and RSA keys on request; the PEM header doesn't tell them apart,
 * the algorithm inside the key does.
 */
export function keyType(pkcs8: Uint8Array): "ed25519" | "rsa" {
  const head = Array.from(pkcs8.slice(0, 16));
  for (let i = 0; i + ED25519_OID.length <= head.length; i++) {
    if (ED25519_OID.every((b, j) => head[i + j] === b)) return "ed25519";
  }
  return "rsa";
}

type Signer = { type: "ed25519" | "rsa"; key: CryptoKey };
let cachedKey: { pem: string; signer: Signer } | null = null;

async function signer(pem: string): Promise<Signer> {
  if (cachedKey?.pem === pem) return cachedKey.signer;
  const der = privateKeyDer(pem);
  const type = keyType(der);
  const algorithm = type === "ed25519" ? { name: "Ed25519" } : { name: "RSA-PSS", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("pkcs8", der, algorithm, false, ["sign"]);
  const made = { type, key };
  cachedKey = { pem, signer: made };
  return made;
}

/**
 * The signature Kalshi expects for one request: over timestamp + method +
 * path (no query string), Ed25519 for an Ed25519 key, RSA-PSS (SHA-256,
 * salt 32) for an RSA key; base64.
 */
export async function sign(pem: string, timestampMs: string, method: string, path: string): Promise<string> {
  const { type, key } = await signer(pem);
  const message = new TextEncoder().encode(timestampMs + method.toUpperCase() + path.split("?")[0]);
  const algorithm = type === "ed25519" ? { name: "Ed25519" } : { name: "RSA-PSS", saltLength: 32 };
  const signature = await crypto.subtle.sign(algorithm, key, message);
  return bytesToBase64(new Uint8Array(signature));
}

// --- Requests ---------------------------------------------------------------

export type KalshiCredentials = { keyId: string; privateKey: string };

/**
 * The shape of the stored private key, for diagnosing a bad paste: counts
 * and markers only, nothing that could rebuild or use the key.
 */
export function keyShape(value: string | undefined) {
  if (!value) return { present: false };
  return {
    present: true,
    chars: value.length,
    lines: value.split(/\r?\n/).length,
    literalBackslashN: value.includes("\\n"),
    begin: /-----BEGIN [A-Z ]*PRIVATE KEY-----/i.test(value),
    end: /-----END [A-Z ]*PRIVATE KEY-----/i.test(value),
    base64Chars: value.replace(/-----[^-]*-----/g, "").replace(/[^A-Za-z0-9+/=]/g, "").length,
    keyIdChars: process.env["KALSHI_API_KEY_ID"]?.trim().length ?? 0,
    // Format, from fixed patterns only: hex digits, or the standard
    // header of an Ed25519 PKCS#8 key (identical for every such key).
    hexOnly: /^[0-9a-f]+$/i.test(value.trim()),
    ed25519Pkcs8: value.trim().startsWith("MC4CAQAwBQYDK2Vw"),
  };
}

export function credentialsFromEnv(): KalshiCredentials | null {
  const keyId = process.env["KALSHI_API_KEY_ID"]?.trim();
  const privateKey = process.env["KALSHI_PRIVATE_KEY"];
  return keyId && privateKey ? { keyId, privateKey } : null;
}

export class KalshiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * Kalshi answers 429 ("too many requests") to bursts, often because the
 * backend shares its outgoing address with other apps. A 429 means the
 * request wasn't processed, so it is sent again after a short wait.
 */
export const RETRY_WAITS_MS = [250, 600, 1200];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** `send` again while Kalshi answers 429, a few times. `send` must build a fresh request each time. */
export async function withRetry(send: () => Promise<Response>, waits = RETRY_WAITS_MS): Promise<Response> {
  let res = await send();
  for (const ms of waits) {
    if (res.status !== 429) break;
    await wait(ms + Math.random() * 100);
    res = await send();
  }
  return res;
}

/** Dec 18 (Kalshi 429s): signed requests sent by this server copy since the last reset, by kind, for the step's answer. */
export const kalshiCalls = new Map<string, number>();
function countCall(method: string, path: string): void {
  const k = `${method} ${(path.split("?")[0] ?? "").replace(/\/[A-Z0-9][A-Z0-9._-]*[0-9][A-Z0-9._-]*/g, "/:id")}`;
  kalshiCalls.set(k, (kalshiCalls.get(k) ?? 0) + 1);
}

/** A public (unsigned) Kalshi read, counted like the signed ones. */
function pfetch(url: string): Promise<Response> {
  countCall("PUB", url.replace(KALSHI_BASE + API_PREFIX, ""));
  return fetch(url);
}

/** One signed request. `path` starts after /trade-api/v2, e.g. "/portfolio/balance". */
export async function kalshi<T>(creds: KalshiCredentials, method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  const fullPath = API_PREFIX + path;
  // Signed afresh on every try: the signature covers the timestamp. Orders
  // carry a client order id, so a retried order can't be placed twice.
  const res = await withRetry(async () => {
    countCall(method, path);
    const timestamp = String(Date.now());
    const signature = await sign(creds.privateKey, timestamp, method, fullPath);
    const headers: Record<string, string> = {
      "KALSHI-ACCESS-KEY": creds.keyId,
      "KALSHI-ACCESS-TIMESTAMP": timestamp,
      "KALSHI-ACCESS-SIGNATURE": signature,
    };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    return fetch(KALSHI_BASE + fullPath, init);
  });
  const text = await res.text();
  if (!res.ok) {
    let message = `Kalshi answered ${res.status}`;
    try {
      const e = JSON.parse(text) as { error?: { message?: string; code?: string } };
      if (e.error?.message) message += `: ${e.error.message}`;
      else if (e.error?.code) message += `: ${e.error.code}`;
      else if (text) message += `: ${text.slice(0, 120)}`;
    } catch {
      if (text) message += `: ${text.slice(0, 120)}`;
    }
    if (res.status === 429) countCall(method, `${path.split("?")[0]} 429`);
    throw new KalshiError(message.slice(0, 200), res.status);
  }
  // Some answers (e.g. 201 from the API-level upgrade) have no body.
  return (text ? JSON.parse(text) : {}) as T;
}

// --- What Edart needs -------------------------------------------------------

/** Cash balance in cents. */
/**
 * Fewer requests to Kalshi: two callers (the Mac app and the server timer)
 * each ask about a dozen questions every few seconds, and Kalshi turns some
 * away ("too many requests"). Answers that barely change are reused briefly
 * (per server instance): the balance for 5 seconds, and which market is
 * current for each coin until it closes. Prices always come fresh.
 */
const BALANCE_TTL_MS = 5_000;
let balanceCache: { at: number; cents: number; breakdown: ShardBalance[] } | null = null;

/** Cash on one of Kalshi's exchange shards, as Kalshi sends it: dollars, as a string ("16.2600"). */
export type ShardBalance = { exchange_index: number; balance: string | number };

/** A shard's cash in cents (Kalshi's breakdown is in dollars). */
export function shardCents(b: ShardBalance): number {
  const dollars = Number(b.balance);
  return Number.isFinite(dollars) ? Math.floor(dollars * 100 + 1e-9) : 0;
}

/**
 * Kalshi keeps cash per exchange shard; the 15-minute crypto markets trade
 * on shard 2 ("Crypto & Commodities"), and an API order there is refused
 * ("insufficient balance") when the cash sits on another shard: Kalshi only
 * moves it automatically for orders placed in its app. The transfers that
 * bring every other shard's cash (at least minCents) to `shard`. Pure.
 */
export function shardTransfers(breakdown: ShardBalance[], shard: number, minCents = 50, reserveCents = 0): { from: number; to: number; cents: number }[] {
  // reserveCents (Dec 2 2:50 PM PT): every other shard keeps this much for the 1-cent tests on non-crypto markets
  // (gold, oil, FX, indices settle on other shards; with all cash swept to the crypto shard, their orders were refused
  // "insufficient balance"). Above the reserve the rest moves to `shard`; under half of it, `shard` tops it back up.
  const out: { from: number; to: number; cents: number }[] = [];
  const main = breakdown.find((b) => b.exchange_index === shard);
  let spare = main ? shardCents(main) : 0;
  for (const b of breakdown) {
    if (b.exchange_index === shard) continue;
    const c = shardCents(b);
    if (c - reserveCents >= minCents) out.push({ from: b.exchange_index, to: shard, cents: c - reserveCents });
    else if (reserveCents > 0 && c < reserveCents / 2 && spare >= reserveCents - c + 100) {
      out.push({ from: shard, to: b.exchange_index, cents: reserveCents - c });
      spare -= reserveCents - c;
    }
  }
  return out;
}

/**
 * Dec 16 (4:45 PM PT: a $33.62 money-maker order refused "insufficient balance", then a $8 bet on a retry): the cash an
 * order on `shard` can use once fundCryptoShard has run. Each other shard keeps `reserveCents` (or all of its cash when
 * too little is above the reserve to move), so the total balance overstates it by about a dollar per shard. Pure.
 */
export function spendableCents(breakdown: ShardBalance[], totalCents: number, shard: number, minCents = 50, reserveCents = 0): number {
  if (breakdown.length === 0) return totalCents;
  let held = 0;
  for (const b of breakdown) {
    if (b.exchange_index === shard) continue;
    const c = shardCents(b);
    held += c - reserveCents >= minCents ? reserveCents : Math.max(c, 0);
  }
  return Math.max(0, totalCents - held);
}

/** Cash kept on each non-crypto shard for the 1-cent tests there. */
export const SHARD_RESERVE_CENTS = 100;

/**
 * Dec 17 10:45 AM PT (the owner: "please trade the $3"): with $3.37 left, the three $1 reserves held $3 of it and the
 * money-maker could only use $0.37 (a $0.08 bet). Under $50 in all, no shard keeps a reserve: every dollar goes to the
 * crypto shard, and the 1-cent tests on other markets wait until the account is back over $50. Pure.
 */
export function shardReserveCents(totalCents: number): number {
  return totalCents < 5000 ? 0 : SHARD_RESERVE_CENTS;
}

/** The shard the crypto markets trade on. */
export const CRYPTO_SHARD = 2;
let lastFundAt = 0;

/**
 * Moves cash from other shards to the crypto shard (at most every 30 s per
 * server). Returns what it moved, in cents, or null when nothing was needed.
 */
export async function fundCryptoShard(creds: KalshiCredentials, nowMs = Date.now(), force = false): Promise<{ from: number; to: number; cents: number }[] | null> {
  // force: Kalshi keeps refusing orders (the breaker): read the balance afresh and try now.
  // Dec 24, 2026 1:05 AM PT (bug): from midnight every step forced a fresh balance read (the breaker's tryFix), each
  // retried 4 times on 429, so Kalshi kept refusing and every step failed for over an hour. A forced read now waits its
  // 30 s too.
  if (nowMs - lastFundAt < 30_000) return null;
  if (force) balanceCache = null;
  try {
    await balanceCents(creds, nowMs, true);
  } catch (e) {
    // Kalshi allows about one balance read a second; when it says "too many
    // requests", wait 30 s instead of asking again on the next step.
    if (e instanceof Error && e.message.includes("429")) {
      lastFundAt = nowMs;
      return null;
    }
    throw e;
  }
  const moves = shardTransfers(balanceCache?.breakdown ?? [], CRYPTO_SHARD, 50, shardReserveCents(balanceCache?.cents ?? 0));
  if (moves.length === 0) return null;
  lastFundAt = nowMs;
  for (const m of moves) {
    // Kalshi takes the amount in centicents (hundredths of a cent).
    await kalshi(creds, "POST", "/portfolio/intra_exchange_instance_transfer", {
      source: "event_contract",
      destination: "event_contract",
      source_exchange_shard: m.from,
      destination_exchange_shard: m.to,
      amount: Math.round(m.cents * 100),
    });
  }
  balanceCache = null;
  return moves;
}

/** The cash a crypto-shard order can use, from the last balance read (the total when Kalshi sent no breakdown). */
export function cryptoSpendableCents(totalCents: number): number {
  return spendableCents(balanceCache?.breakdown ?? [], totalCents, CRYPTO_SHARD, 50, shardReserveCents(totalCents));
}

// Dec 18 6:25 PM PT: every 429 the bot got was a balance read (about 6 a step, Kalshi allows about 1 a second): the
// 2-second steps run on many server copies with empty caches, and several parts read it at once. So the read is shared
// across copies for 3 s (the platform's cache), simultaneous reads share one request, and a "too many requests" answer
// falls back to a balance read in the last minute instead of failing the whole step.
type BalanceRead = { at: number; cents: number; breakdown: ShardBalance[] };
type CacheLike = { match(req: Request): Promise<Response | undefined>; put(req: Request, res: Response): Promise<void> };
const BALANCE_KEY = "https://edart-balance.internal/balance";
const SHARED_BALANCE_MS = 3_000;
let lastGoodBalance: BalanceRead | null = null;
let balanceInFlight: Promise<number> | null = null;
function sharedCache(): CacheLike | null {
  return (globalThis as { caches?: { default?: CacheLike } }).caches?.default ?? null;
}
async function sharedBalance(nowMs: number, maxAgeMs: number): Promise<BalanceRead | null> {
  try {
    const r = await sharedCache()?.match(new Request(BALANCE_KEY));
    if (!r) return null;
    const b = (await r.json()) as BalanceRead;
    return nowMs - b.at < maxAgeMs && nowMs >= b.at - 5_000 ? b : null;
  } catch {
    return null;
  }
}

/** fresh: skip the copy shared between server copies (moving cash between shards needs today's breakdown). */
/** Dec 24, 2026 (bug): after a 429 this copy asks Kalshi for the balance again only after BALANCE_BACKOFF_MS, and a
 * balance read up to BALANCE_STALE_MS old stands in meanwhile (it only sizes bets and checks the floor). */
export const BALANCE_BACKOFF_MS = 5_000;
export const BALANCE_STALE_MS = 30 * 60_000;
let balanceBackoffUntil = 0;
async function staleBalance(nowMs: number): Promise<BalanceRead | null> {
  return (lastGoodBalance && nowMs - lastGoodBalance.at < BALANCE_STALE_MS ? lastGoodBalance : null) ?? (await sharedBalance(nowMs, BALANCE_STALE_MS));
}
export async function balanceCents(creds: KalshiCredentials, nowMs = Date.now(), fresh = false): Promise<number> {
  if (balanceCache && nowMs - balanceCache.at < BALANCE_TTL_MS) return balanceCache.cents;
  if (balanceInFlight) return balanceInFlight;
  if (nowMs < balanceBackoffUntil) {
    const old = fresh ? null : await staleBalance(nowMs);
    if (old) return old.cents;
    throw new KalshiError("Kalshi answered 429: too many requests (balance read backing off)", 429);
  }
  balanceInFlight = (async () => {
    const shared = fresh ? null : await sharedBalance(nowMs, SHARED_BALANCE_MS);
    if (shared) {
      balanceCache = shared;
      return shared.cents;
    }
    try {
      const r = await kalshi<{ balance: number; balance_breakdown?: ShardBalance[] }>(creds, "GET", "/portfolio/balance");
      balanceCache = { at: nowMs, cents: r.balance, breakdown: r.balance_breakdown ?? [] };
      lastGoodBalance = balanceCache;
      try {
        await sharedCache()?.put(new Request(BALANCE_KEY), new Response(JSON.stringify(balanceCache), { headers: { "cache-control": "max-age=1800" } }));
      } catch {
        /* this copy's cache still works */
      }
      return r.balance;
    } catch (e) {
      if (e instanceof KalshiError && e.status === 429) balanceBackoffUntil = nowMs + BALANCE_BACKOFF_MS + Math.random() * 2_000;
      if (fresh || !(e instanceof KalshiError) || e.status !== 429) throw e;
      const recent = await staleBalance(nowMs);
      if (!recent) throw e;
      balanceCache = recent;
      return recent.cents;
    }
  })().finally(() => {
    balanceInFlight = null;
  });
  return balanceInFlight;
}

export type ZecMarket = {
  ticker: string;
  target: number;
  closeTime: string;
  secondsLeft: number;
  /** Prices in cents; null when there is no quote. */
  upBid: number | null;
  upAsk: number | null;
  downBid: number | null;
  downAsk: number | null;
  /** What can be bought on each side near the best price, when the live book was read. */
  depth?: Depth;
};

export type RawMarket = {
  ticker: string;
  close_time: string;
  floor_strike?: number;
  status: string;
  yes_bid_dollars?: string;
  yes_ask_dollars?: string;
  no_bid_dollars?: string;
  no_ask_dollars?: string;
};

/** The ZEC 15-minute market that closes next (public data; no key needed). */
export function currentZecMarket(now = Date.now()): Promise<ZecMarket | null> {
  return currentMarket(ZEC_15M_SERIES, now);
}

/**
 * Best prices from an order book, in cents. The book lists YES bids and NO
 * bids, each [price in dollars, size]; buying YES takes the best NO bid
 * (YES ask = 100 - best NO bid) and buying NO takes the best YES bid.
 */
/** One price level a buyer can take: the ask (cents) and how many contracts are on offer there. */
export type Level = { ask: number; contracts: number };
/** What can be bought on each side, cheapest first. */
export type Depth = { up: Level[]; down: Level[] };

/**
 * The asks on each side from an order book: buying UP takes NO bids (ask =
 * 100 - NO bid), buying DOWN takes YES bids.
 */
export function bookDepth(book: { yes_dollars?: [string, string][]; no_dollars?: [string, string][] } | undefined): Depth {
  const asks = (levels: [string, string][] | undefined) =>
    (levels ?? [])
      .map(([p, q]) => ({ ask: Math.round((100 - Number(p) * 100) * 100) / 100, contracts: Number(q) }))
      .filter((l) => Number.isFinite(l.ask) && l.contracts > 0)
      .sort((a, b) => a.ask - b.ask);
  return { up: asks(book?.no_dollars), down: asks(book?.yes_dollars) };
}

/** Contracts on offer at or under a limit price (cents). */
export function onOfferUpTo(levels: Level[], limitCents: number): number {
  return levels.filter((l) => l.ask <= limitCents + 1e-9).reduce((s, l) => s + l.contracts, 0);
}

export function bookPrices(book: { yes_dollars?: [string, string][]; no_dollars?: [string, string][] } | undefined) {
  const best = (levels: [string, string][] | undefined) => {
    const prices = (levels ?? []).filter(([, size]) => Number(size) > 0).map(([p]) => Number(p));
    const top = prices.length ? Math.max(...prices) : NaN;
    return Number.isFinite(top) && top > 0 ? Math.round(top * 10000) / 100 : null;
  };
  const yesBid = best(book?.yes_dollars);
  const noBid = best(book?.no_dollars);
  const flip = (c: number | null) => (c === null ? null : Math.round((100 - c) * 100) / 100);
  return { upBid: yesBid, upAsk: flip(noBid), downBid: noBid, downAsk: flip(yesBid) };
}

/**
 * The best bid a side has had since `fromSec` (cents), from Kalshi's public
 * one-minute candles (each minute's highest bid), so a held trade's peak
 * survives between trading steps. null when it can't be read.
 */
export async function bestBidSince(series: string, ticker: string, side: "up" | "down", fromSec: number, nowSec = Date.now() / 1000): Promise<number | null> {
  const url = `${KALSHI_BASE}${API_PREFIX}/series/${series}/markets/${encodeURIComponent(ticker)}/candlesticks?start_ts=${Math.floor(fromSec)}&end_ts=${Math.ceil(nowSec)}&period_interval=1`;
  const res = await withRetry(() => pfetch(url));
  if (!res.ok) return null;
  const data = (await res.json()) as { candlesticks?: { end_period_ts?: number; yes_bid?: { high_dollars?: string }; yes_ask?: { low_dollars?: string } }[] };
  let best: number | null = null;
  for (const c of data.candlesticks ?? []) {
    // Only minutes that began at or after fromSec: a minute that began before
    // it holds prices from before the buy, which aren't this trade's gain.
    if (typeof c.end_period_ts === "number" && c.end_period_ts - 60 < fromSec) continue;
    const v = side === "up" ? Number(c.yes_bid?.high_dollars) * 100 : 100 - Number(c.yes_ask?.low_dollars) * 100;
    if (Number.isFinite(v) && v > 0 && v < 100) best = best === null ? v : Math.max(best, v);
  }
  return best;
}

const OPEN_CACHE = new Map<string, { at: number; mid: number | null }>();

/**
 * Where a 15-minute market's YES price stood as its window opened (cents,
 * the mid of the first 1-minute candle's closing bid and ask), from Kalshi's
 * candles; null when it can't be read yet. Cached per market (a miss for 20 s).
 */
export async function windowOpenMid(series: string, ticker: string, closeTime: string, nowMs = Date.now()): Promise<number | null> {
  const hit = OPEN_CACHE.get(ticker);
  if (hit && (hit.mid !== null || nowMs - hit.at < 20_000)) return hit.mid;
  const close = Date.parse(closeTime) / 1000;
  const url = `${KALSHI_BASE}${API_PREFIX}/series/${series}/markets/${encodeURIComponent(ticker)}/candlesticks?start_ts=${Math.floor(close - 960)}&end_ts=${Math.ceil(close - 840)}&period_interval=1`;
  let mid: number | null = null;
  try {
    const res = await withRetry(() => pfetch(url));
    if (res.ok) {
      const data = (await res.json()) as { candlesticks?: { yes_bid?: { close_dollars?: string }; yes_ask?: { close_dollars?: string } }[] };
      for (const c of data.candlesticks ?? []) {
        const b = Number(c.yes_bid?.close_dollars) * 100;
        const a = Number(c.yes_ask?.close_dollars) * 100;
        if (Number.isFinite(b) && Number.isFinite(a) && b > 0 && a > 0 && a < 100) {
          mid = (a + b) / 2;
          break;
        }
      }
    }
  } catch {
    mid = null;
  }
  OPEN_CACHE.set(ticker, { at: nowMs, mid });
  if (OPEN_CACHE.size > 200) OPEN_CACHE.delete(OPEN_CACHE.keys().next().value!);
  return mid;
}

/** The ticker of the window before this one (same series), e.g. KXBTC15M-26NOV280415-15 -> ...0400-00. */
export function previousTicker(series: string, closeTime: string): string {
  const d = new Date(Date.parse(closeTime) - 900_000);
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "2-digit", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${series}-${p["year"]}${String(p["month"]).toUpperCase()}${p["day"]}${p["hour"]}${p["minute"]}-${p["minute"]}`;
}

const EFF_CACHE = new Map<string, number | null>();
/** The previous window's last 1-minute Kalshi mid (Up), cached with its efficiency; >50 means Up was ahead at the close. */
const PREV_MID = new Map<string, number>();
const EFF_MISS = new Map<string, number>();
/**
 * How hard the previous window moved one way: |net change| / total movement of
 * its 1-minute Kalshi mid prices (1 = straight line, 0 = all back and forth).
 * Cached per market; null when it can't be read.
 */
export async function previousEfficiency(series: string, closeTime: string): Promise<number | null> {
  const ticker = previousTicker(series, closeTime);
  if (EFF_CACHE.has(ticker)) return EFF_CACHE.get(ticker)!;
  // A failed read (often a 429) is not retried for 30 s, so it can't crowd out other reads.
  const missed = EFF_MISS.get(ticker);
  if (missed !== undefined && Date.now() - missed < 30_000) return null;
  const close = Date.parse(closeTime) / 1000 - 900;
  let eff: number | null = null;
  try {
    const res = await withRetry(() => pfetch(`${KALSHI_BASE}${API_PREFIX}/series/${series}/markets/${encodeURIComponent(ticker)}/candlesticks?start_ts=${Math.floor(close - 960)}&end_ts=${Math.ceil(close)}&period_interval=1`));
    if (res.ok) {
      const data = (await res.json()) as { candlesticks?: { yes_bid?: { close_dollars?: string }; yes_ask?: { close_dollars?: string } }[] };
      const mids = (data.candlesticks ?? [])
        .map((c) => (Number(c.yes_bid?.close_dollars) + Number(c.yes_ask?.close_dollars)) * 50)
        .filter((m) => Number.isFinite(m) && m > 0);
      if (mids.length >= 5) {
        let total = 0;
        for (let i = 1; i < mids.length; i++) total += Math.abs(mids[i]! - mids[i - 1]!);
        eff = total > 0 ? Math.abs(mids[mids.length - 1]! - mids[0]!) / total : 0;
        PREV_MID.set(ticker, mids[mids.length - 1]!);
      }
    }
  } catch {
    eff = null;
  }
  if (eff !== null) EFF_CACHE.set(ticker, eff);
  else EFF_MISS.set(ticker, Date.now());
  if (EFF_CACHE.size > 200) EFF_CACHE.delete(EFF_CACHE.keys().next().value!);
  return eff;
}

/** Which side the previous window ended on (from its last 1-minute mid, read by previousEfficiency); null when unknown or too close to call. */
export function previousWinner(series: string, closeTime: string): "up" | "down" | null {
  const mid = PREV_MID.get(previousTicker(series, closeTime));
  if (mid === undefined || Math.abs(mid - 50) < 20) return null;
  return mid > 50 ? "up" : "down";
}

/** A market's live best prices and depth from its order book; null when it can't be read. */
export async function liveQuote(ticker: string): Promise<(ReturnType<typeof bookPrices> & { depth: Depth }) | null> {
  const res = await withRetry(() => pfetch(`${KALSHI_BASE}${API_PREFIX}/markets/${encodeURIComponent(ticker)}/orderbook?depth=30`));
  if (!res.ok) return null;
  const data = (await res.json()) as { orderbook_fp?: Parameters<typeof bookPrices>[0] };
  return data.orderbook_fp ? { ...bookPrices(data.orderbook_fp), depth: bookDepth(data.orderbook_fp) } : null;
}

/**
 * The market of a 15-minute series that closes next (public data; no key
 * needed). Kalshi's market list serves prices that can be a minute old
 * (measured: stuck at 56c while the book moved between 60c and 65c), so the
 * list only names the market and the prices come from its live order book.
 */
/** Each coin's current market (its ticker, target and close), reused until it closes. */
const marketCache = new Map<string, RawMarket>();

/**
 * Of an hourly event's strikes (all closing at the same time), the one to trade: the strike whose favourite side (the
 * dearer of Yes and No) is priced nearest 68c, preferring one inside 65-72c. Pure.
 */
export function pickHourlyStrike(markets: RawMarket[], nowMs: number): RawMarket | null {
  const live = markets.filter((m) => typeof m.floor_strike === "number" && Date.parse(m.close_time) > nowMs);
  if (!live.length) return null;
  const soon = Math.min(...live.map((m) => Date.parse(m.close_time)));
  const fav = (m: RawMarket) => Math.max(Number(m.yes_ask_dollars ?? 0), Number(m.no_ask_dollars ?? 0)) * 100;
  const pool = live.filter((m) => Date.parse(m.close_time) === soon && fav(m) > 0 && fav(m) < 100);
  if (!pool.length) return null;
  return [...pool].sort((a, b) => {
    const ia = fav(a) >= 65 && fav(a) <= 72 ? 0 : 1;
    const ib = fav(b) >= 65 && fav(b) <= 72 ? 0 : 1;
    return ia - ib || Math.abs(fav(a) - 68) - Math.abs(fav(b) - 68);
  })[0]!;
}
const HOURLY_LIST = new Map<string, { at: number; markets: RawMarket[] }>();
const HOURLY_BY_TICKER = new Map<string, RawMarket>();

/**
 * The hourly market to look at for `series`: the strike already held (`heldTicker`, so a position is always managed on
 * its own market), else pickHourlyStrike over the open strikes (the list is read at most every 10 s).
 */
export async function currentHourlyMarket(series: string, heldTicker: string | null, now = Date.now()): Promise<ZecMarket | null> {
  let list = HOURLY_LIST.get(series);
  if (!list || now - list.at > 10_000) {
    const res = await withRetry(() => pfetch(`${KALSHI_BASE}${API_PREFIX}/markets?series_ticker=${series}&status=open&limit=200`));
    if (!res.ok) throw new KalshiError(`Kalshi market data answered ${res.status}`, res.status);
    const data = (await res.json()) as { markets?: RawMarket[] };
    list = { at: now, markets: data.markets ?? [] };
    HOURLY_LIST.set(series, list);
    for (const m of list.markets) HOURLY_BY_TICKER.set(m.ticker, m);
    if (HOURLY_BY_TICKER.size > 2000) HOURLY_BY_TICKER.clear();
  }
  let m: RawMarket | null | undefined = heldTicker ? (list.markets.find((x) => x.ticker === heldTicker) ?? HOURLY_BY_TICKER.get(heldTicker)) : null;
  if (heldTicker && !m) {
    // A held strike that left the open list (closing): read it directly.
    const res = await withRetry(() => pfetch(`${KALSHI_BASE}${API_PREFIX}/markets/${encodeURIComponent(heldTicker)}`)).catch(() => null);
    if (res?.ok) m = ((await res.json()) as { market?: RawMarket }).market ?? null;
  }
  if (!m) m = pickHourlyStrike(list.markets, now);
  if (!m || typeof m.floor_strike !== "number") return null;
  const live = await liveQuote(m.ticker).catch(() => null);
  return {
    ticker: m.ticker,
    target: m.floor_strike,
    closeTime: m.close_time,
    secondsLeft: Math.max(0, Math.round((Date.parse(m.close_time) - now) / 1000)),
    ...(live ?? { upBid: null, upAsk: null, downBid: null, downAsk: null }),
  };
}

export async function currentMarket(series: string, now = Date.now()): Promise<ZecMarket | null> {
  let m = marketCache.get(series);
  if (!m || Date.parse(m.close_time) <= now) {
    const res = await withRetry(() => pfetch(`${KALSHI_BASE}${API_PREFIX}/markets?series_ticker=${series}&status=open&limit=20`));
    if (!res.ok) throw new KalshiError(`Kalshi market data answered ${res.status}`, res.status);
    const data = (await res.json()) as { markets?: RawMarket[] };
    const open = (data.markets ?? [])
      .filter((x) => typeof x.floor_strike === "number" && Date.parse(x.close_time) > now)
      .sort((a, b) => Date.parse(a.close_time) - Date.parse(b.close_time));
    m = open[0];
    if (!m) {
      marketCache.delete(series);
      return null;
    }
    marketCache.set(series, m);
  }
  const live = await liveQuote(m.ticker).catch(() => null);
  // When the book can't be read (Kalshi answers "too many requests" at
  // times), the list's prices are not a stand-in: orders sent at a price a
  // minute old fill nothing. No prices means no trade until the next look.
  return {
    ticker: m.ticker,
    target: m.floor_strike!,
    closeTime: m.close_time,
    secondsLeft: Math.max(0, Math.round((Date.parse(m.close_time) - now) / 1000)),
    ...(live ?? { upBid: null, upAsk: null, downBid: null, downAsk: null }),
  };
}
