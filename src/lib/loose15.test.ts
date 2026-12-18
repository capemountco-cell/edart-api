import { describe, expect, it } from "vitest";
import { dayNetCents, LOOSE15, looseBetCents, looseCount, loosePick, pacificMidnightSec, runNet } from "./loose15";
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

describe("looser 15-minute test, live again Dec 17 2:15 PM PT", () => {
  const buy = (ticker: string, price: string) => ({ ticker, action: "buy", outcome_side: "yes", count_fp: "1", yes_price_dollars: price, fee_cost: "0" });
  it("ran live from 2:15 PM PT to 3:15 PM PT Dec 17, then back to paper", () => {
    expect(new Date(LOOSE15.since).toISOString()).toBe("2026-12-17T22:15:00.000Z");
    expect(new Date(LOOSE15.until).toISOString()).toBe("2026-12-17T23:15:00.000Z");
  });
  it("bets $1 until the test has been down $1, then $0.25 for good", () => {
    const fills = [buy("KXBTC15M-A", "0.70"), buy("KXBTC15M-B", "0.70"), buy("KXBTC15M-C", "0.70"), buy("KXBTC15M-D", "0.70")];
    // won +30, lost -70, lost -70 (running -110: dropped), won +30 (running -80: still dropped)
    const setts = [
      { ticker: "KXBTC15M-A", revenue: 100, settled_time: "2026-12-17T22:30:00Z" },
      { ticker: "KXBTC15M-B", revenue: 0, settled_time: "2026-12-17T22:45:00Z" },
      { ticker: "KXBTC15M-C", revenue: 0, settled_time: "2026-12-17T23:00:00Z" },
      { ticker: "KXBTC15M-D", revenue: 100, settled_time: "2026-12-17T23:15:00Z" },
    ];
    const r = runNet(fills, setts, 0);
    expect(r.total).toBeCloseTo(-80, 5);
    expect(r.dropped).toBe(true);
    expect(looseBetCents(r.dropped)).toBe(25);
    const early = runNet(fills, setts.slice(0, 2), 0);
    expect(early.total).toBeCloseTo(-40, 5);
    expect(early.dropped).toBe(false);
    expect(looseBetCents(early.dropped)).toBe(100);
  });
  it("counts only today's rounds for the $3 day stop, and ignores other series", () => {
    const fills = [buy("KXBTC15M-A", "0.70"), buy("KXBTC15M-B", "0.70"), buy("KXBTCD-X", "0.90")];
    const setts = [
      { ticker: "KXBTC15M-A", revenue: 0, settled_time: "2026-12-17T23:00:00Z" },
      { ticker: "KXBTC15M-B", revenue: 0, settled_time: "2026-12-18T09:00:00Z" },
      { ticker: "KXBTCD-X", revenue: 0, settled_time: "2026-12-18T09:00:00Z" },
    ];
    const r = runNet(fills, setts, Date.parse("2026-12-18T08:00:00Z") / 1000);
    expect(r.day).toBeCloseTo(-70, 5);
    expect(r.total).toBeCloseTo(-140, 5);
  });
});

import { BAND55, band55BetCents } from "./loose15";
describe("Band55 live test (Dec 18)", () => {
  it("buys Up at 55-80c, else Down at 55-80c, with 5-10 min left", () => {
    expect(loosePick({ secondsLeft: 450, upAsk: 57, downAsk: 45 }, BAND55)).toEqual({ outcome: "yes", priceCents: 57 });
    expect(loosePick({ secondsLeft: 450, upAsk: 22, downAsk: 79 }, BAND55)).toEqual({ outcome: "no", priceCents: 79 });
    expect(loosePick({ secondsLeft: 450, upAsk: 85, downAsk: 16 }, BAND55)).toBeNull();
    expect(loosePick({ secondsLeft: 200, upAsk: 60, downAsk: 41 }, BAND55)).toBeNull();
  });
  it("$0.25 for the first hour, then $1 while ahead, $0.25 when not", () => {
    expect(band55BetCents(BAND55.since + 30 * 60e3, 500)).toBe(25);
    expect(band55BetCents(BAND55.since + 61 * 60e3, 5)).toBe(25); // ahead, but not yet up $1
    expect(band55BetCents(BAND55.since + 61 * 60e3, 99)).toBe(25);
    expect(band55BetCents(BAND55.since + 61 * 60e3, 100)).toBe(50); // up $1: $0.50 a round
    expect(band55BetCents(BAND55.since + 30 * 60e3, 150)).toBe(25); // never in its first hour
    expect(band55BetCents(BAND55.since + 61 * 60e3, 0)).toBe(25);
    expect(band55BetCents(BAND55.since + 61 * 60e3, -40)).toBe(25);
  });
  it("is a live tag, not paper", () => {
    expect(paperOnly({ action: "buy" }, "band55", { paperResearch: true } as never)).toBe(false);
  });
});
