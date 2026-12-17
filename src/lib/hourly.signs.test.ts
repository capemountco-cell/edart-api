import { describe, expect, it } from "vitest";
import { skipForSigns, warningSigns } from "./hourly";

describe("warning signs (Dec 16)", () => {
  it("Dec 16 10:45 AM PT loss had one sign (the jump); a line 0.23% away would have made two", () => {
    // NO below 43,199.99, Bitcoin 42,990 (+0.46% in 5 min), width 1.05%: cushion 0.49% = 0.47x width -> only the jump.
    expect(warningSigns({ weak: false, side: "no", move5: 0.0046, spot: 42_990, strike: 43_199.99, widthPct: 1.05 })).toEqual(["Bitcoin jumped toward the line"]);
    // At 43,100 the line is 0.23% away, 0.22x the width: two signs, skip.
    expect(warningSigns({ weak: false, side: "no", move5: 0.0046, spot: 43_100, strike: 43_199.99, widthPct: 1.05 })).toEqual(["Bitcoin jumped toward the line", "line close for the width"]);
  });
  it("counts each sign once and none on a clean strong hour", () => {
    expect(warningSigns({ weak: false, side: "yes", move5: 0.001, spot: 43_500, strike: 43_000, widthPct: 0.9 })).toEqual([]);
    expect(warningSigns({ weak: true, side: "yes", move5: -0.003, spot: 43_100, strike: 43_000, widthPct: 0.9 })).toEqual(["weak hour", "Bitcoin jumped toward the line", "line close for the width"]);
  });
  it("skips the checks it cannot make", () => {
    expect(warningSigns({ weak: false, side: "no", move5: null, spot: null, strike: 43_000, widthPct: 0.9 })).toEqual([]);
  });
  it("skips on a jump alone or on any two signs (Dec 16 6 PM PT)", () => {
    expect(skipForSigns(["Bitcoin jumped toward the line"])).toBe(true);
    expect(skipForSigns(["weak hour"])).toBe(false);
    expect(skipForSigns(["line close for the width"])).toBe(false);
    expect(skipForSigns(["weak hour", "line close for the width"])).toBe(true);
    expect(skipForSigns([])).toBe(false);
  });
});
