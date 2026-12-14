import { describe, expect, it } from "vitest";
import { HOURLY_TEST, hourlyTest, sideBidCents, sellEarlyDue } from "./hourly";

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

describe("sell-early test", () => {
  const at = (iso: string) => Date.parse(iso);
  it("reads our side's bid", () => {
    expect(sideBidCents({ yes_bid_dollars: "0.6800", yes_ask_dollars: "0.7000" }, "up")).toBe(68);
    expect(sideBidCents({ yes_bid_dollars: "0.2800", yes_ask_dollars: "0.3100" }, "down")).toBe(69);
    expect(sideBidCents({ yes_bid_dollars: "0.2800", yes_ask_dollars: "0" }, "down")).toBeNull();
    expect(sideBidCents(undefined, "up")).toBeNull();
  });
  it("sells only when confident it is losing: 50% or under, a $100 bet ($99+), from :46, until the week ends", () => {
    expect(sellEarlyDue(at("2026-12-15T10:50:00Z"), 50, 9936)).toBe(true);
    expect(sellEarlyDue(at("2026-12-15T10:50:00Z"), 51, 9936)).toBe(false);
    expect(sellEarlyDue(at("2026-12-15T10:50:00Z"), 30, 2500)).toBe(false);
    expect(sellEarlyDue(at("2026-12-15T10:50:00Z"), 70, 9900)).toBe(false);
    expect(sellEarlyDue(at("2026-12-15T10:50:00Z"), 30, 100)).toBe(false);
    expect(sellEarlyDue(at("2026-12-15T10:45:30Z"), 30, 9900)).toBe(false);
    expect(sellEarlyDue(at("2026-12-15T10:50:00Z"), 0, 9900)).toBe(false);
    expect(sellEarlyDue(at("2026-12-15T10:50:00Z"), null, 9900)).toBe(false);
    expect(sellEarlyDue(at("2026-12-21T22:50:00Z"), 30, 9900)).toBe(false);
  });
});
