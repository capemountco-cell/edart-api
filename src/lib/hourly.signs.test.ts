import { describe, expect, it } from "vitest";
import { allInCents, signSizedCents } from "./hourly";

describe("warning signs at every balance (Dec 18)", () => {
  it("no signs: the bet is unchanged, logged as no warning signs", () => {
    expect(signSizedCents(691, 1382, [])).toEqual({ cents: 691, note: " (no warning signs)" });
  });
  it("1 sign skips the hour (Clean hours only since Dec 18 11:55 AM PT)", () => {
    expect(signSizedCents(allInCents(1500, false)!, 1500, ["weak hour"])).toBeNull();
    expect(signSizedCents(2000, 100000, ["line close for the width"])).toBeNull();
  });
  it("2+ signs skip the hour, under $25 too", () => {
    expect(signSizedCents(1500, 1500, ["weak hour", "Bitcoin jumped toward the line"])).toBeNull();
  });
});
