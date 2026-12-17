import { describe, expect, it } from "vitest";
import { dayNetCents, looseCount, loosePick, pacificMidnightSec } from "./loose15";
import { paperOnly } from "./rules";

describe("looser 15-minute test", () => {
  it("buys the side priced 65-72c with 5-10 min left, and nothing else", () => {
    expect(loosePick({ secondsLeft: 450, upAsk: 68, downAsk: 33 })).toEqual({ outcome: "yes", priceCents: 68 });
    expect(loosePick({ secondsLeft: 450, upAsk: 30, downAsk: 71.2 })).toEqual({ outcome: "no", priceCents: 72 });
  });
  it("respects the band edges and the time window", () => {
    expect(loosePick({ secondsLeft: 450, upAsk: 64, downAsk: 37 })).toBeNull();
    expect(loosePick({ secondsLeft: 450, upAsk: 73, downAsk: 28 })).toBeNull();
    expect(loosePick({ secondsLeft: 299, upAsk: 68, downAsk: 33 })).toBeNull();
    expect(loosePick({ secondsLeft: 601, upAsk: 68, downAsk: 33 })).toBeNull();
    expect(loosePick({ secondsLeft: 300, upAsk: 32, downAsk: 65 })).toEqual({ outcome: "no", priceCents: 65 });
  });
  it("sizes the bet to the cap", () => {
    expect(looseCount(68, 25)).toBe(0.36);
    expect(looseCount(68, 100)).toBe(1.47);
  });
  it("adds up today's settled 15-minute Bitcoin rounds", () => {
    const fills = [
      { ticker: "KXBTC15M-A", action: "buy", outcome_side: "yes", count_fp: "0.36", yes_price_dollars: "0.68", fee_cost: "0.01" },
      { ticker: "KXBTC15M-B", action: "buy", outcome_side: "no", count_fp: "0.36", yes_price_dollars: "0.32", no_price_dollars: "0.68", fee_cost: "0.01" },
      { ticker: "KXBTCD-X", action: "buy", outcome_side: "no", count_fp: "8", no_price_dollars: "0.95" },
    ];
    const setts = [{ ticker: "KXBTC15M-A", revenue: 36 }, { ticker: "KXBTC15M-B", revenue: 0 }, { ticker: "KXBTCD-X", revenue: 800 }];
    expect(dayNetCents(fills, setts)).toBeCloseTo(36 - 25.48 - 25.48, 2);
  });
  it("finds midnight in Las Vegas", () => {
    expect(pacificMidnightSec(Date.parse("2026-12-17T11:00:00Z"))).toBe(Date.parse("2026-12-17T08:00:00Z") / 1000);
    expect(pacificMidnightSec(Date.parse("2026-12-17T07:59:00Z"))).toBe(Date.parse("2026-12-16T08:00:00Z") / 1000);
  });
  it("is let through paper mode", () => {
    expect(paperOnly({ action: "buy" }, "loose15", { paperResearch: true })).toBe(false);
  });
});
