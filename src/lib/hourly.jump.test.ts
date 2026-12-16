import { describe, expect, it } from "vitest";
import { jumpAgainstCapCents } from "./hourly";

describe("jumpAgainstCapCents (Dec 16)", () => {
  it("caps at $25 when Bitcoin jumped 0.25%+ toward the line in 5 minutes", () => {
    // Dec 16 10:45 AM PT: NO bet, Bitcoin up 0.46% in 5 minutes.
    expect(jumpAgainstCapCents("no", 0.0046, 10_000, 50_000)).toBe(2500);
    expect(jumpAgainstCapCents("yes", -0.003, 30_000, 50_000)).toBe(2500);
  });
  it("leaves the bet when the move is small, in our favour or unknown", () => {
    expect(jumpAgainstCapCents("no", 0.002, 10_000, 50_000)).toBeNull();
    expect(jumpAgainstCapCents("no", -0.006, 10_000, 50_000)).toBeNull();
    expect(jumpAgainstCapCents("yes", 0.006, 10_000, 50_000)).toBeNull();
    expect(jumpAgainstCapCents("no", null, 10_000, 50_000)).toBeNull();
  });
  it("under $100 cash caps at 4% of the balance (Dec 16)", () => {
    expect(jumpAgainstCapCents("no", 0.0046, 2_500, 2_776)).toBe(111);
    expect(jumpAgainstCapCents("no", 0.0046, 2_500, 9_999)).toBe(399);
    expect(jumpAgainstCapCents("no", 0.0046, 10_000, 10_000)).toBe(2500);
  });
  it("never raises a smaller bet and never bets above the balance", () => {
    expect(jumpAgainstCapCents("no", 0.005, 1_000, 50_000)).toBeNull();
    expect(jumpAgainstCapCents("no", 0.005, 2_500, 2_500)).toBe(100);
  });
});

import { liveTestCents } from "./hourly";
describe("share of the cash from $100 (Dec 16)", () => {
  it("under $100 keeps the sizes, capped at the cash", () => {
    expect(liveTestCents("Choppy", 0.9, false, 2_776, 0, 93)).toBe(2_776);
    expect(liveTestCents("Choppy", 0.75, false, 9_000, 0, 93)).toBe(2_500);
  });
  it("from $100: strong half the cash (to $500) until $1,500, then 20%; weak 5%", () => {
    expect(liveTestCents("Choppy", 0.9, false, 10_000, 0, 93)).toBe(5_000);
    expect(liveTestCents("Choppy", 0.75, false, 10_000, 0, 93)).toBe(500);
    expect(liveTestCents("Choppy", 0.9, false, 50_000, 0, 93)).toBe(25_000);
    // $1,000: $500 strong until $1,500 cash, then 20% (owner, Dec 16).
    expect(liveTestCents("Choppy", 0.9, false, 100_000, 0, 93)).toBe(50_000);
    expect(liveTestCents("Choppy", 0.9, false, 149_999, 0, 93)).toBe(50_000);
    expect(liveTestCents("Choppy", 0.9, false, 150_000, 0, 93)).toBe(30_000);
    expect(liveTestCents("Choppy", 0.75, false, 100_000, 0, 93)).toBe(5_000);
    expect(liveTestCents("Choppy", 0.75, false, 50_000, 0, 93)).toBe(2_500);
  });
});
