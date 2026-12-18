import { describe, expect, it } from "vitest";
import { HALF_CASH_CAP, allInCents, halfCashCapCents } from "./hourly";

describe("half-the-cash cap (owner, Dec 18 1 AM PT)", () => {
  it("is 50%", () => expect(HALF_CASH_CAP.share).toBe(0.5));
  it("caps the under-$25 all-in bet at half the cash", () => {
    const all = allInCents(691, false)!;
    expect(all).toBe(691);
    expect(halfCashCapCents(all, 691)).toBe(345);
  });
  it("caps big bets at any balance", () => {
    expect(halfCashCapCents(40_000, 100_000)).toBeNull();
    expect(halfCashCapCents(60_000, 100_000)).toBe(50_000);
    expect(halfCashCapCents(60_000, 80_000)).toBe(40_000);
  });
  it("leaves bets already within half the cash alone", () => {
    expect(halfCashCapCents(25, 691)).toBeNull();
    expect(halfCashCapCents(345, 691)).toBeNull();
  });
});
