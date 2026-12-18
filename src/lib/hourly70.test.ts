import { describe, expect, it } from "vitest";
import { boughtThisHour, dayNet70, isHourly70Fill, isHourly70Position, pick70 } from "./hourly70";

describe("Hourly70 live test (Dec 17, $0.25 at :30)", () => {
  it("picks the side nearest 70% in 65-74%", () => {
    const q = [
      { ticker: "KXBTCD-A", yb: 80, ya: 82 }, // yes 82, no 20: none
      { ticker: "KXBTCD-B", yb: 64, ya: 66 }, // yes 66, no 36
      { ticker: "KXBTCD-C", yb: 30, ya: 32 }, // no 70
    ];
    expect(pick70(q)).toEqual({ ticker: "KXBTCD-C", outcome: "no", priceCents: 70 });
    expect(pick70([{ ticker: "X", yb: 0, ya: 70 }])).toBeNull();
    expect(pick70([{ ticker: "X", yb: 90, ya: 92 }])).toBeNull();
  });
  it("tells its positions and fills from the money-maker's", () => {
    expect(isHourly70Position("KXBTCD-26DEC1715-T1", { side: "yes", entryCents: 70 })).toBe(true);
    expect(isHourly70Position("KXBTCD-26DEC1715-T1", { side: "yes", entryCents: 93 })).toBe(false);
    expect(isHourly70Fill({ ticker: "KXBTCD-X", outcome_side: "no", no_price_dollars: "0.7000" })).toBe(true);
    expect(isHourly70Fill({ ticker: "KXBTCD-X", outcome_side: "yes", yes_price_dollars: "0.9300" })).toBe(false);
  });
  it("adds up today's net", () => {
    const fills = [{ ticker: "KXBTCD-X", outcome_side: "yes", yes_price_dollars: "0.7000", count_fp: "0.35", fee_cost: "0.01" }];
    expect(dayNet70(fills, [{ ticker: "KXBTCD-X", revenue: 0 }])).toBeCloseTo(-25.5);
    expect(dayNet70(fills, [{ ticker: "KXBTCD-X", revenue: 35 }])).toBeCloseTo(9.5);
  });
  it("counts this hour's order by its time, whatever the fill price", () => {
    const close = Date.parse("2026-12-18T03:00:00Z") / 1000;
    const o = (t: string, f = "0.38", tk = "KXBTCD-26DEC1722-T1") => ({ ticker: tk, created_time: t, status: "executed", fill_count_fp: f });
    expect(boughtThisHour([o("2026-12-18T02:30:06Z")], close)).toBe(true);
    expect(boughtThisHour([o("2026-12-18T02:45:03Z")], close)).toBe(false); // the money-maker's
    expect(boughtThisHour([{ ...o("2026-12-18T02:30:06Z", "0"), status: "canceled" }], close)).toBe(false);
    expect(boughtThisHour([o("2026-12-18T02:30:06Z", "1", "KXBTC15M-X")], close)).toBe(false);
  });
});
