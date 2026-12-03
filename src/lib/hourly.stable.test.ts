import { describe, expect, it } from "vitest";
import { priceMinuteAgo, type Candle } from "./hourly";
import { closeFavConfig } from "./rules";

const now = Date.parse("2026-12-03T15:29:50Z");
const c = (endIso: string, yb: string, ya: string): Candle => ({ end_period_ts: Date.parse(endIso) / 1000, yes_bid: { close_dollars: yb }, yes_ask: { close_dollars: ya } });

describe("steady-favourite filter", () => {
  it("reads the side's price from the last candle that ended 55+ s ago", () => {
    const cs = [c("2026-12-03T15:28:00Z", "0.0300", "0.0400"), c("2026-12-03T15:29:00Z", "0.1000", "0.1200"), c("2026-12-03T15:30:00Z", "0.0100", "0.0200")];
    // 15:29:00 ended 50 s ago (too recent); 15:28:00 ended 110 s ago.
    expect(priceMinuteAgo(cs, "no", now)).toBe(97);
    expect(priceMinuteAgo(cs, "yes", now)).toBe(4);
    expect(priceMinuteAgo([], "no", now)).toBeNull();
  });
  it("accepts stableMinCents and a 99.9% top, rejects bad values", () => {
    const base = { series: ["KXGOLD15M"], until: "2026-12-10T08:00:00Z", loCents: 97, hiCents: 99.9, minLeft: 5, maxLeft: 35, betCents: 1, trend: false };
    expect(closeFavConfig({ ...base, stableMinCents: 95 })?.stableMinCents).toBe(95);
    expect(closeFavConfig({ ...base, stableMinCents: 0 })).toBeNull();
    expect(closeFavConfig({ ...base, hiCents: 100 })).toBeNull();
  });
});
