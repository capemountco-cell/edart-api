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

describe("momentumBetCents", () => {
  it("bets $100 on a signal hour this week unless the chase cap or the pre-buy $1 wins", async () => {
    const { momentumBetCents } = await import("./hourly");
    const now = Date.parse("2026-12-15T13:00:00Z");
    expect(momentumBetCents("no", -0.0027, 30_000, 5_000, false, false, now)).toEqual({ betCents: 10_000, test: true });
    expect(momentumBetCents("yes", 0.0025, 30_000, 35_000, false, false, now)).toEqual({ betCents: 35_000, test: true }); // bigger kept
    expect(momentumBetCents("yes", 0.0025, 6_000, 5_000, false, false, now)).toEqual({ betCents: 6_000, test: true }); // balance
    expect(momentumBetCents("no", -0.0027, 30_000, 1_000, true, false, now)).toEqual({ betCents: 1_000, test: false }); // chased
    expect(momentumBetCents("no", -0.0027, 30_000, 100, false, true, now)).toEqual({ betCents: 100, test: false }); // pre-buy $1
    expect(momentumBetCents("yes", 0.0015, 30_000, 5_000, false, false, now)).toEqual({ betCents: 5_000, test: false });
    expect(momentumBetCents("yes", null, 30_000, 5_000, false, false, now)).toEqual({ betCents: 5_000, test: false });
    const after = Date.parse("2026-12-21T21:45:00Z");
    expect(momentumBetCents("yes", 0.0025, 30_000, 5_000, false, false, after)).toEqual({ betCents: 5_100, test: true });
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
  it("sells a $100 bet ($99+) whose bid is 70% or under, from :46, until the week ends", () => {
    expect(sellEarlyDue(at("2026-12-15T10:50:00Z"), 70, 9936)).toBe(true);
    expect(sellEarlyDue(at("2026-12-15T10:50:00Z"), 71, 9936)).toBe(false);
    expect(sellEarlyDue(at("2026-12-15T10:50:00Z"), 30, 2500)).toBe(false);
    expect(sellEarlyDue(at("2026-12-15T10:45:30Z"), 30, 9900)).toBe(false);
    expect(sellEarlyDue(at("2026-12-15T10:50:00Z"), 0, 9900)).toBe(false);
    expect(sellEarlyDue(at("2026-12-15T10:50:00Z"), null, 9900)).toBe(false);
    expect(sellEarlyDue(at("2026-12-21T22:50:00Z"), 30, 9900)).toBe(false);
    expect(sellEarlyDue(at("2026-12-16T02:50:00Z"), 30, 9900)).toBe(false); // ended Dec 15 6:05 PM PT (the owner)
  });
});

import { liveTestCents } from "./hourly";
describe("live test of the Dec 11 sizes (one week from Dec 14)", () => {
  const now = Date.parse("2026-12-15T10:45:00Z");
  it("bets the Dec 11 sizes once the cash is $400+", () => {
    expect(liveTestCents("Sweet spot", 0.45, false, 50000, now)).toBe(35000);
    expect(liveTestCents("Sweet spot after a loss", 0.45, true, 50000, now)).toBe(35000);
    expect(liveTestCents("Still", 0.3, true, 50000, now)).toBe(35000);
    expect(liveTestCents("Mild", 0.6, false, 50000, now)).toBe(25000);
    expect(liveTestCents("Choppy", 0.9, false, 50000, now)).toBe(35000);
    expect(liveTestCents("Wild", 1.5, false, 50000, now)).toBe(25000);
  });
  it("keeps the $1 hours and the comeback from $400, and stays off past the week or without a width", () => {
    expect(liveTestCents("Choppy", 0.75, false, 50000, now)).toBeNull();
    expect(liveTestCents("Choppy", 1.1, false, 50000, now)).toBeNull();
    expect(liveTestCents("Mild", 0.6, true, 50000, now)).toBeNull();
    expect(liveTestCents("Wild", 1.5, true, 50000, now)).toBeNull();
    expect(liveTestCents("Sweet spot", 0.45, false, 50000, Date.parse("2026-12-21T22:45:00Z"))).toBeNull();
    expect(liveTestCents("Wild", null, false, 50000, now)).toBeNull();
  });
  it("under $400 cash bets $100 only on the winning part of each hour type, $25 on the rest, $1 on most Wild hours", () => {
    expect(liveTestCents("Still", 0.3, false, 39999, now, 94)).toBe(10000);
    expect(liveTestCents("Sweet spot", 0.45, false, 39999, now, 92)).toBe(10000);
    expect(liveTestCents("Sweet spot after a loss", 0.45, true, 13178, now, 93)).toBe(2500);
    expect(liveTestCents("Mild", 0.6, true, 13178, now, 95)).toBe(10000);
    expect(liveTestCents("Mild", 0.66, false, 13178, now, 92)).toBe(2500);
    expect(liveTestCents("Choppy", 0.9, false, 13178, now, 93)).toBe(10000);
    expect(liveTestCents("Choppy", 1.1, true, 13178, now, 95)).toBe(10000);
    expect(liveTestCents("Choppy", 0.75, false, 13178, now, 94)).toBe(2500);
    expect(liveTestCents("Choppy", 0.9, false, 13178, now, 92)).toBe(2500);
    expect(liveTestCents("Choppy", 0.9, false, 13178, now)).toBe(2500);
    expect(liveTestCents("Wild", 1.6, false, 39999, now, 94)).toBe(2500);
    expect(liveTestCents("Wild", 1.3, false, 39999, now, 94)).toBe(100);
    expect(liveTestCents("Wild", null, true, 3000, now)).toBe(100);
    expect(liveTestCents("Choppy", 1.0, true, 2000, now, 92)).toBe(2000);
    expect(liveTestCents("Mild", 0.6, true, 13178, Date.parse("2026-12-21T22:45:00Z"))).toBeNull();
  });
});
