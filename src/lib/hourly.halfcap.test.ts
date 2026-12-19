import { describe, expect, it } from "vitest";
import { HALF_CASH_CAP, allInCents, halfCashCapCents } from "./hourly";

describe("cash cap on every money-maker bet (owner: 50% Dec 18 1 AM PT, 35% 9:50 AM PT, 20% 11:55 AM PT, 10% since 2:50 PM PT)", () => {
  it("is 10%", () => expect(HALF_CASH_CAP.share).toBe(0.1));
  it("caps the under-$25 all-in bet at 10% of the cash", () => {
    const all = allInCents(691, false)!;
    expect(all).toBe(691);
    expect(halfCashCapCents(all, 691)).toBe(69);
    expect(halfCashCapCents(allInCents(376, false)!, 376)).toBe(37);
  });
  it("caps big bets at any balance", () => {
    // Dec 19: never more than $5 (HALF_CASH_CAP.maxCents).
    expect(halfCashCapCents(10_000, 100_000)).toBe(500);
    expect(halfCashCapCents(60_000, 100_000)).toBe(500);
    expect(halfCashCapCents(5_187, 25_934)).toBe(500);
    expect(halfCashCapCents(400, 25_934)).toBeNull();
  });
  it("leaves bets already within 10% of the cash alone", () => {
    expect(halfCashCapCents(25, 691)).toBeNull();
    expect(halfCashCapCents(69, 691)).toBeNull();
  });
});
