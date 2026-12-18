import { describe, expect, it } from "vitest";
import { allInCents, signSizedCents } from "./hourly";

describe("warning signs at every balance (Dec 18)", () => {
  it("no signs: the bet is unchanged, logged as no warning signs", () => {
    expect(signSizedCents(691, 1382, [])).toEqual({ cents: 691, note: " (no warning signs)" });
  });
  it("1 sign caps an under-$25 all-in bet at 25% of the cash", () => {
    const all = allInCents(1500, false)!;
    expect(signSizedCents(all, 1500, ["weak hour"])).toEqual({ cents: 375, note: " (1 warning sign: weak hour; at most 25% of the cash)" });
  });
  it("1 sign leaves a bet already under 25% of the cash alone", () => {
    expect(signSizedCents(2000, 100000, ["line close for the width"])!.cents).toBe(2000);
  });
  it("2+ signs skip the hour, under $25 too", () => {
    expect(signSizedCents(1500, 1500, ["weak hour", "Bitcoin jumped toward the line"])).toBeNull();
  });
});
