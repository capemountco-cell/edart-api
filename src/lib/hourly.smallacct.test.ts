import { describe, expect, it } from "vitest";
import { smallAccountCapCents } from "./hourly";

describe("smallAccountCapCents (Dec 17)", () => {
  it("bets $1 in very jumpy hours (width 1.0% or more)", () => {
    expect(smallAccountCapCents(10_035, 50_000, 1.05)?.cents).toBe(100);
    expect(smallAccountCapCents(3_347, 50_000, 1.0)?.cents).toBe(100);
  });
  it("caps at 25% of the cash under $100", () => {
    // Dec 17 6 AM PT: $33.47 bet on about $36.84 cash.
    expect(smallAccountCapCents(3_347, 3_684, 0.9)?.cents).toBe(921);
    expect(smallAccountCapCents(5_000, 9_999, null)?.cents).toBe(2_499);
  });
  it("applies both: the smaller wins", () => {
    expect(smallAccountCapCents(3_347, 300, 1.04)?.cents).toBe(75);
    expect(smallAccountCapCents(3_347, 3_684, 1.04)?.cents).toBe(100);
  });
  it("leaves the bet alone at $100+ cash in calmer hours, or when already small enough", () => {
    expect(smallAccountCapCents(10_000, 10_000, 0.99)).toBeNull();
    expect(smallAccountCapCents(800, 3_684, 0.6)).toBeNull();
    expect(smallAccountCapCents(90, 50_000, 2.0)).toBeNull();
    expect(smallAccountCapCents(5_000, 50_000, null)).toBeNull();
  });
});
