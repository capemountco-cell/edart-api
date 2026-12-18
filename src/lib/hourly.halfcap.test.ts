import { describe, expect, it } from "vitest";
import { HALF_CASH_CAP, allInCents, halfCashCapCents } from "./hourly";

describe("cash cap on every money-maker bet (owner: 50% Dec 18 1 AM PT, 35% 9:50 AM PT, 20% since 11:55 AM PT)", () => {
  it("is 20%", () => expect(HALF_CASH_CAP.share).toBe(0.2));
  it("caps the under-$25 all-in bet at 20% of the cash", () => {
    const all = allInCents(691, false)!;
    expect(all).toBe(691);
    expect(halfCashCapCents(all, 691)).toBe(138);
    expect(halfCashCapCents(allInCents(376, false)!, 376)).toBe(75);
  });
  it("caps big bets at any balance", () => {
    expect(halfCashCapCents(20_000, 100_000)).toBeNull();
    expect(halfCashCapCents(60_000, 100_000)).toBe(20_000);
    expect(halfCashCapCents(60_000, 80_000)).toBe(16_000);
  });
  it("leaves bets already within 20% of the cash alone", () => {
    expect(halfCashCapCents(25, 691)).toBeNull();
    expect(halfCashCapCents(138, 691)).toBeNull();
  });
});
