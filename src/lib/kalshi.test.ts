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

  it("explains a value that isn't a private key", () => {
    expect(() => privateKeyDer("not a key")).toThrow(/too short/);
    expect(() => privateKeyDer("A".repeat(400))).toThrow(/isn't a private key/);
  });
});
