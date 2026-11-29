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
