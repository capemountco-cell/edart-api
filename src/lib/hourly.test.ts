import { describe, expect, it } from "vitest";
import { HOURLY_TEST, hourlyTest } from "./hourly";

describe("hourlyTest", () => {
  it("does nothing outside its one-off window (no Kalshi calls)", async () => {
    const creds = { keyId: "x", privateKey: "y" };
    expect(await hourlyTest(creds, HOURLY_TEST.fromMs - 1)).toBeNull();
    expect(await hourlyTest(creds, HOURLY_TEST.toMs + 1)).toBeNull();
  });
  it("is one contract, 58-80c, 10-13 min before a top-of-hour close", () => {
    expect(HOURLY_TEST.contracts).toBe(1);
    expect(HOURLY_TEST.hiCents).toBeLessThanOrEqual(80);
    const close = Math.ceil(HOURLY_TEST.fromMs / 3_600_000) * 3_600_000;
    expect((close - HOURLY_TEST.fromMs) / 1000).toBeLessThanOrEqual(780);
    expect((close - HOURLY_TEST.toMs) / 1000).toBeGreaterThanOrEqual(570);
  });
});

describe("momentumExtraCents", () => {
  it("adds $1 only when Bitcoin moved more than 0.2% toward the side bought", async () => {
    const { momentumExtraCents } = await import("./hourly");
    expect(momentumExtraCents("yes", 0.0025, 10_000, 2_500)).toBe(100);
    expect(momentumExtraCents("yes", 0.0015, 10_000, 2_500)).toBe(0);
    expect(momentumExtraCents("yes", -0.003, 10_000, 2_500)).toBe(0); // away from the side
    expect(momentumExtraCents("no", -0.003, 10_000, 2_500)).toBe(100);
    expect(momentumExtraCents("no", 0.003, 10_000, 2_500)).toBe(0);
    expect(momentumExtraCents("yes", null, 10_000, 2_500)).toBe(0);
    expect(momentumExtraCents("yes", 0.003, 2_550, 2_500)).toBe(50); // never above the balance
  });
});
