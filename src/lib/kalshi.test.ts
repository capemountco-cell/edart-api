import { describe, expect, it } from "vitest";
import { constants, generateKeyPairSync, verify } from "node:crypto";
import { privateKeyDer, sign } from "./kalshi";

// A throwaway key, generated for the test, in the PKCS#1 PEM form Kalshi
// hands out.
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pkcs1Pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
const pkcs8Pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();

function verifies(signatureB64: string, message: string) {
  return verify(
    "sha256",
    Buffer.from(message),
    { key: publicPem, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 },
    Buffer.from(signatureB64, "base64"),
  );
}

describe("Kalshi request signing", () => {
  it("signs timestamp + method + path (no query) with RSA-PSS SHA-256, as Kalshi checks it", async () => {
    const ts = "1764039600000";
    const signature = await sign(pkcs1Pem, ts, "get", "/trade-api/v2/portfolio/balance?x=1");
    expect(verifies(signature, `${ts}GET/trade-api/v2/portfolio/balance`)).toBe(true);
    expect(verifies(signature, `${ts}GET/trade-api/v2/portfolio/orders`)).toBe(false);
  });

  it("accepts PKCS#8 keys and keys pasted with lost line breaks", async () => {
    const ts = "1764039600001";
    expect(verifies(await sign(pkcs8Pem, ts, "GET", "/trade-api/v2/markets"), `${ts}GET/trade-api/v2/markets`)).toBe(true);
    const squashed = pkcs1Pem.replace(/\n/g, "\\n");
    expect(verifies(await sign(squashed, ts, "GET", "/trade-api/v2/markets"), `${ts}GET/trade-api/v2/markets`)).toBe(true);
  });

  it("accepts the key without its BEGIN/END lines, in either format", async () => {
    const ts = "1764039600002";
    for (const pem of [pkcs1Pem, pkcs8Pem]) {
      const bare = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
      const sig = await sign(bare, ts, "GET", "/trade-api/v2/portfolio/balance");
      expect(verifies(sig, `${ts}GET/trade-api/v2/portfolio/balance`)).toBe(true);
    }
  });

  it("signs with an Ed25519 key, as Kalshi issues by default, with or without PEM lines", async () => {
    const ed = generateKeyPairSync("ed25519");
    const edPem = ed.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const edPublic = ed.publicKey.export({ type: "spki", format: "pem" }).toString();
    const bare = edPem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
    expect(bare.length).toBe(64);
    const ts = "1764039600003";
    for (const key of [edPem, bare]) {
      const sig = await sign(key, ts, "GET", "/trade-api/v2/portfolio/balance?limit=5");
      const ok = verify(null, Buffer.from(`${ts}GET/trade-api/v2/portfolio/balance`), edPublic, Buffer.from(sig, "base64"));
      expect(ok).toBe(true);
    }
  });

  it("explains a value that isn't a private key", () => {
    expect(() => privateKeyDer("A".repeat(400))).toThrow(/isn't a private key/);
    expect(() => privateKeyDer("abc")).toThrow(/too short/);
  });
});

describe("retrying when Kalshi says too many requests", () => {
  it("sends again after a 429 and stops at the first other answer", async () => {
    const { withRetry } = await import("./kalshi");
    const answers = [429, 429, 200];
    let sent = 0;
    const res = await withRetry(async () => new Response(null, { status: answers[sent++]! }), [1, 1, 1]);
    expect(res.status).toBe(200);
    expect(sent).toBe(3);
  });

  it("gives up after the last wait and never retries other errors", async () => {
    const { withRetry } = await import("./kalshi");
    let sent = 0;
    expect((await withRetry(async () => (sent++, new Response(null, { status: 429 })), [1, 1])).status).toBe(429);
    expect(sent).toBe(3);
    sent = 0;
    expect((await withRetry(async () => (sent++, new Response(null, { status: 500 })), [1, 1])).status).toBe(500);
    expect(sent).toBe(1);
  });
});

describe("live prices from the order book", () => {
  it("takes the best YES and NO bids and flips them into asks", async () => {
    const { bookPrices } = await import("./kalshi");
    const p = bookPrices({
      yes_dollars: [["0.6300", "152.03"], ["0.6400", "69.15"], ["0.6500", "515.25"]],
      no_dollars: [["0.3200", "9.00"], ["0.3300", "3.00"], ["0.3400", "1.08"]],
    });
    expect(p).toEqual({ upBid: 65, upAsk: 66, downBid: 34, downAsk: 35 });
  });

  it("ignores empty levels and says null for an empty side", async () => {
    const { bookPrices } = await import("./kalshi");
    expect(bookPrices({ yes_dollars: [["0.5000", "0.00"]], no_dollars: [] })).toEqual({ upBid: null, upAsk: null, downBid: null, downAsk: null });
  });
});

describe("dedupe keys for orders two callers might both send", () => {
  it("match within the window for the same market, and differ across markets or windows", async () => {
    const { dedupeKey } = await import("./kalshi");
    const t = 1_795_700_000_000;
    expect(dedupeKey("KXBTC15M-A", 15_000, t)).toBe(dedupeKey("KXBTC15M-A", 15_000, t + 4_000));
    expect(dedupeKey("KXBTC15M-A", 15_000, t)).not.toBe(dedupeKey("KXETH15M-A", 15_000, t));
    expect(dedupeKey("KXBTC15M-A", 15_000, t)).not.toBe(dedupeKey("KXBTC15M-A", 15_000, t + 16_000));
    expect(`edart-b-${dedupeKey("KXDOGE15M-26NOV270715-15", 15_000, t)}-q75`.length).toBeLessThan(40);
  });
});

describe("crypto shard funding", () => {
  it("moves every other shard's cash (50c or more) to the crypto shard", async () => {
    const { shardTransfers } = await import("./kalshi");
    // Kalshi's breakdown is in dollars, as strings (seen live on 2026-11-27).
    expect(shardTransfers([{ exchange_index: 0, balance: "16.2600" }, { exchange_index: 1, balance: "0.0000" }, { exchange_index: 2, balance: "0.3175" }], 2)).toEqual([{ from: 0, to: 2, cents: 1626 }]);
    expect(shardTransfers([{ exchange_index: 0, balance: "0.2000" }, { exchange_index: 2, balance: "16.00" }], 2)).toEqual([]);
    // A $1 reserve stays on other shards for the 1-cent tests there; an empty one is topped up from the crypto shard.
    expect(shardTransfers([{ exchange_index: 0, balance: "16.2600" }, { exchange_index: 2, balance: "5.00" }], 2, 50, 100)).toEqual([{ from: 0, to: 2, cents: 1526 }]);
    expect(shardTransfers([{ exchange_index: 0, balance: "0.0000" }, { exchange_index: 1, balance: "0.9000" }, { exchange_index: 2, balance: "50.00" }], 2, 50, 100)).toEqual([{ from: 2, to: 0, cents: 100 }]);
    expect(shardTransfers([{ exchange_index: 0, balance: "0.0000" }, { exchange_index: 2, balance: "1.50" }], 2, 50, 100)).toEqual([]);
    expect(shardTransfers([], 2)).toEqual([]);
  });
});

import { previousTicker } from "./kalshi";
describe("previousTicker", () => {
  it("names the window before, in Eastern time", () => {
    expect(previousTicker("KXBTC15M", "2026-11-28T04:30:00Z")).toBe("KXBTC15M-26NOV272315-15");
    expect(previousTicker("KXETH15M", "2026-11-28T05:15:00Z")).toBe("KXETH15M-26NOV280000-00");
  });
});

import { bestBidSince } from "./kalshi";
import { afterEach, vi } from "vitest";
describe("bestBidSince", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("ignores minutes that began before the buy", async () => {
    const candles = [
      { end_period_ts: 1060, yes_bid: { high_dollars: "0.80" }, yes_ask: { low_dollars: "0.20" } }, // began 1000, before the buy at 1030
      { end_period_ts: 1120, yes_bid: { high_dollars: "0.62" }, yes_ask: { low_dollars: "0.40" } }, // began 1060, after
    ];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ candlesticks: candles }), { status: 200 })));
    expect(await bestBidSince("KXZEC15M", "T", "up", 1030, 1130)).toBe(62);
    expect(await bestBidSince("KXZEC15M", "T", "down", 1030, 1130)).toBe(60);
  });
});

describe("buyOrderId", () => {
  it("is shared by two callers and moves on after each unfilled try", async () => {
    const { buyOrderId } = await import("./apitrade");
    const T = "KXBTCD-26DEC1412-T46499.99";
    const t = 1_797_266_747_000; // inside one 15-second slot
    expect(buyOrderId(T, 0, t)).toBe(buyOrderId(T, 0, t + 5_000)); // two callers, same try: Kalshi takes one
    expect(buyOrderId(T, 1, t)).toBe(buyOrderId(T, 1, t + 5_000));
    expect(buyOrderId(T, 1, t)).not.toBe(buyOrderId(T, 0, t)); // after an unfilled try: a fresh id in the same slot
    expect(buyOrderId(T, 2, t)).not.toBe(buyOrderId(T, 1, t));
    expect(buyOrderId(T, 0, t)).toMatch(/^edart-b-[0-9a-f]{8}-\d+$/);
    expect(buyOrderId(T, 12, t).length).toBeLessThan(40);
    const { roundOrderId } = await import("./apitrade");
    expect(roundOrderId(`band55|${T}`)).toBe(roundOrderId(`band55|${T}`)); // every copy, any second: one order per round
    expect(roundOrderId(`band55|${T}`)).not.toBe(roundOrderId(`late60|${T}`));
    expect(roundOrderId(`band55|${T}`).length).toBeLessThan(40);
  });
});

describe("balance read backs off after a 429 (Dec 24 1:05 AM bug)", () => {
  it("waits seconds, not steps, and lets a read up to 30 min old stand in", async () => {
    const k = await import("./kalshi");
    expect(k.BALANCE_BACKOFF_MS).toBeGreaterThanOrEqual(5_000);
    expect(k.BALANCE_STALE_MS).toBe(30 * 60_000);
  });
});
