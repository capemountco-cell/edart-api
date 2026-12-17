import { describe, expect, it } from "vitest";
import { allInCents, ALL_IN, streakCutCents } from "./hourly";

describe("allInCents (Dec 17: under $25 the money-maker bets the whole balance)", () => {
  it("bets the whole cash under $25", () => {
    expect(allInCents(329, false)).toBe(329);
    expect(allInCents(2499, false)).toBe(2499);
  });
  it("leaves the usual sizes at $25 and over, for an owner one-off, and with no cash", () => {
    expect(ALL_IN.underCents).toBe(2500);
    expect(allInCents(2500, false)).toBeNull();
    expect(allInCents(329, true)).toBeNull();
    expect(allInCents(0, false)).toBeNull();
  });
});

describe("streakCutCents (Dec 17: after 18 wins in a row, at any balance)", () => {
  it("does nothing before 18 wins", () => {
    expect(streakCutCents(1000, 10000, 17)).toBeNull();
  });
  it("halves the bet, at most 25% of the cash", () => {
    expect(streakCutCents(2000, 20000, 18)?.cents).toBe(1000);
    expect(streakCutCents(329, 329, 18)?.cents).toBe(82);
    expect(streakCutCents(35000, 40000, 30)?.cents).toBe(10000);
  });
});
