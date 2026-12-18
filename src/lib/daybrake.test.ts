import { describe, expect, it } from "vitest";
import { dayBraked, yesterdayLV, yesterdayNetCents } from "./daybrake";

describe("day brake (owner, Dec 18)", () => {
  const now = Date.parse("2026-12-18T20:00:00Z"); // 12 PM Dec 18 Las Vegas
  it("yesterday is the Las Vegas day before", () => expect(yesterdayLV(now)).toBe("2026-12-17"));
  it("sums only yesterday's trades (Las Vegas time)", () => {
    const t = [
      { profitCents: -300, openedAt: "2026-12-17T10:00:00Z" }, // Dec 17 2 AM LV
      { profitCents: 100, openedAt: "2026-12-18T07:30:00Z" }, // Dec 17 11:30 PM LV
      { profitCents: -999, openedAt: "2026-12-18T09:00:00Z" }, // Dec 18 1 AM LV: today
      { profitCents: -999, openedAt: "2026-12-17T07:00:00Z" }, // Dec 16 11 PM LV
    ];
    expect(yesterdayNetCents(t, now)).toBe(-200);
  });
  it("halves the bet after a losing day, leaves it after a winning or flat one", () => {
    expect(dayBraked(100, -1)).toEqual({ cents: 50, note: " (day brake: yesterday lost 0.01; half size)" });
    expect(dayBraked(100, 0)).toEqual({ cents: 100, note: "" });
    expect(dayBraked(100, 50)).toEqual({ cents: 100, note: "" });
    expect(dayBraked(25, -500).cents).toBe(12);
  });
});
