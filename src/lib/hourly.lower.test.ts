import { describe, expect, it } from "vitest";
import { LOWER_TAP, loweredCents, ownerLowerTapped, ownerRaiseTapped } from "./hourly";

describe("owner Lower tap", () => {
  it("is told apart from a Raise tap by the stored cents", () => {
    expect(ownerLowerTapped(3600, { closeSec: 3600, cents: LOWER_TAP.marker })).toBe(true);
    expect(ownerRaiseTapped(3600, { closeSec: 3600, cents: LOWER_TAP.marker })).toBe(false);
    expect(ownerLowerTapped(3600, { closeSec: 3600, cents: 100 })).toBe(false);
    expect(ownerRaiseTapped(3600, { closeSec: 3600, cents: 100 })).toBe(true);
    expect(ownerLowerTapped(7200, { closeSec: 3600, cents: LOWER_TAP.marker })).toBe(false);
    expect(ownerLowerTapped(3600, null)).toBe(false);
  });
  it("bets a quarter, at least $1, never more than the bet", () => {
    expect(loweredCents(2760)).toBe(690);
    expect(loweredCents(50000)).toBe(12500);
    expect(loweredCents(300)).toBe(100);
    expect(loweredCents(50)).toBe(50);
  });
});
