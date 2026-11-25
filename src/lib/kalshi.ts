// Kalshi's trading API, signed with the user's API key.
//
// Every request carries the key's id, a timestamp in milliseconds, and an
// RSA-PSS (SHA-256, 32-byte salt) signature of timestamp + method + path,
// where the path starts at /trade-api/v2 and has no query string. The
// private key comes from the KALSHI_PRIVATE_KEY secret, in PEM form; Kalshi
// hands out PKCS#1 ("BEGIN RSA PRIVATE KEY") keys, which Web Crypto can't
// import directly, so they are wrapped as PKCS#8 first.

export const KALSHI_BASE = "https://api.elections.kalshi.com";
const API_PREFIX = "/trade-api/v2";
/** Kalshi's series of 15-minute ZEC up/down markets. */
export const ZEC_15M_SERIES = "KXZEC15M";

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

/** The PKCS#8 DER bytes of a PEM private key, PKCS#1 or PKCS#8. */
export function privateKeyDer(pem: string): Uint8Array<ArrayBuffer> {
  // Secrets pasted into a form sometimes lose their line breaks or gain
  // literal "\n"s; only the base64 between the markers matters.
  const text = pem.replace(/\\n/g, "\n").trim();
  const m = /-----BEGIN ((?:RSA )?PRIVATE KEY)-----([\s\S]*?)-----END \1-----/.exec(text);
  if (!m) throw new Error("KALSHI_PRIVATE_KEY isn't a PEM private key (no BEGIN/END PRIVATE KEY lines)");
  const body = base64ToBytes(m[2]!.replace(/[^A-Za-z0-9+/=]/g, ""));
  return m[1] === "RSA PRIVATE KEY" ? pkcs1ToPkcs8(body) : body;
}

let cachedKey: { pem: string; key: CryptoKey } | null = null;

async function signingKey(pem: string): Promise<CryptoKey> {
  if (cachedKey?.pem === pem) return cachedKey.key;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    privateKeyDer(pem),
    { name: "RSA-PSS", hash: "SHA-256" },
    false,
    ["sign"],
  );
  cachedKey = { pem, key };
  return key;
}

/** The signature Kalshi expects for one request. */
export async function sign(pem: string, timestampMs: string, method: string, path: string): Promise<string> {
  const key = await signingKey(pem);
  const message = new TextEncoder().encode(timestampMs + method.toUpperCase() + path.split("?")[0]);
  const signature = await crypto.subtle.sign({ name: "RSA-PSS", saltLength: 32 }, key, message);
  return bytesToBase64(new Uint8Array(signature));
}

// --- Requests ---------------------------------------------------------------

export type KalshiCredentials = { keyId: string; privateKey: string };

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

/** One signed request. `path` starts after /trade-api/v2, e.g. "/portfolio/balance". */
export async function kalshi<T>(creds: KalshiCredentials, method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  const fullPath = API_PREFIX + path;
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
  const res = await fetch(KALSHI_BASE + fullPath, init);
  const text = await res.text();
  if (!res.ok) {
    let message = `Kalshi answered ${res.status}`;
    try {
      const e = JSON.parse(text) as { error?: { message?: string; code?: string } };
      if (e.error?.message) message += `: ${e.error.message}`;
      else if (e.error?.code) message += `: ${e.error.code}`;
    } catch {
      /* not JSON */
    }
    throw new KalshiError(message.slice(0, 200), res.status);
  }
  return JSON.parse(text) as T;
}

// --- What Edart needs -------------------------------------------------------

/** Cash balance in cents. */
export async function balanceCents(creds: KalshiCredentials): Promise<number> {
  const r = await kalshi<{ balance: number }>(creds, "GET", "/portfolio/balance");
  return r.balance;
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
};

type RawMarket = {
  ticker: string;
  close_time: string;
  floor_strike?: number;
  status: string;
  yes_bid_dollars?: string;
  yes_ask_dollars?: string;
  no_bid_dollars?: string;
  no_ask_dollars?: string;
};

const cents = (dollars: string | undefined): number | null => {
  if (dollars === undefined || dollars === null || dollars === "") return null;
  const v = Number(dollars);
  return Number.isFinite(v) && v > 0 ? Math.round(v * 10000) / 100 : null;
};

/** The ZEC 15-minute market that closes next (public data; no key needed). */
export async function currentZecMarket(now = Date.now()): Promise<ZecMarket | null> {
  const res = await fetch(`${KALSHI_BASE}${API_PREFIX}/markets?series_ticker=${ZEC_15M_SERIES}&status=open&limit=20`);
  if (!res.ok) throw new KalshiError(`Kalshi market data answered ${res.status}`, res.status);
  const data = (await res.json()) as { markets?: RawMarket[] };
  const open = (data.markets ?? [])
    .filter((m) => typeof m.floor_strike === "number" && Date.parse(m.close_time) > now)
    .sort((a, b) => Date.parse(a.close_time) - Date.parse(b.close_time));
  const m = open[0];
  if (!m) return null;
  return {
    ticker: m.ticker,
    target: m.floor_strike!,
    closeTime: m.close_time,
    secondsLeft: Math.max(0, Math.round((Date.parse(m.close_time) - now) / 1000)),
    upBid: cents(m.yes_bid_dollars),
    upAsk: cents(m.yes_ask_dollars),
    downBid: cents(m.no_bid_dollars),
    downAsk: cents(m.no_ask_dollars),
  };
}
