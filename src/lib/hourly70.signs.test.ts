import { describe, expect, it } from "vitest";
import { hourly70Signs } from "./hourly70";

const base = { strike: 44_700, spot: 44_550, widthPct: 0.8 } as const;

describe("Hourly70 loss signs (Dec 18 replay)", () => {
  it("no sign: Bitcoin well clear of the line and not moving against the side", () => {
    // below 44,700 with Bitcoin at 44,550: cushion 0.34% of a 0.8% width (0.42)
    expect(hourly70Signs({ ...base, outcome: "no", move5: -0.0005 })).toEqual([]);
  });
  it("a 0.15%+ move against the side in 5 minutes is a sign", () => {
    expect(hourly70Signs({ ...base, outcome: "no", move5: 0.0016 })).toHaveLength(1);
    expect(hourly70Signs({ ...base, outcome: "yes", strike: 44_400, move5: -0.0016 })[0]).toMatch(/against the side/);
  });
  it("a line closer than a tenth of the width is a sign, and so is Bitcoin past the line", () => {
    expect(hourly70Signs({ ...base, outcome: "no", strike: 44_580, move5: 0 })[0]).toMatch(/line close/);
    expect(hourly70Signs({ ...base, outcome: "yes", move5: 0 })[0]).toMatch(/line close/);
  });
  it("missing data gives no sign", () => {
    expect(hourly70Signs({ outcome: "yes", strike: null, spot: null, move5: null, widthPct: null })).toEqual([]);
  });
});

import { hourly70BetCents, HOURLY70 } from "./hourly70";
describe("Hourly70 calm-hour size (Dec 18)", () => {
  it("$1 under 0.8% wide, $0.25 otherwise or when the width is unknown", () => {
    expect(hourly70BetCents(0.58)).toBe(100);
    expect(hourly70BetCents(0.8)).toBe(25);
    expect(hourly70BetCents(1.4)).toBe(25);
    expect(hourly70BetCents(null)).toBe(25);
    expect(HOURLY70.dayStopCents).toBe(100);
  });
});
