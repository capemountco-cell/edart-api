import { describe, expect, it } from "vitest";
import { allInCents, ALL_IN } from "./hourly";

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
  it("drops to 25% of the cash after 18 wins in a row, until a loss", () => {
    expect(allInCents(329, false, 17)).toBe(329);
    expect(allInCents(329, false, 18)).toBe(82);
    expect(allInCents(2000, false, 30)).toBe(500);
  });
});
