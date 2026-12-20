import { describe, expect, it } from "vitest";
import { tradesFrom } from "./ledger";

// Dec 20, 2026 4:04 / 4:07 AM PT: HYPE Early55 bought Up for $5 (8.92 at 56c) and HYPE Mid50 Up for $15 (26.31 at 57c) in
// the 4:15 AM round; it settled No. History showed one "HYPE Early55, bet $21" row.
describe("a round two rules bought is one trade per rule", () => {
  const T = "KXHYPE15M-26DEC200715-15";
  const fills = [
    { ticker: T, order_id: "a", book_side: "bid" as const, outcome_side: "yes" as const, count_fp: "8.92", yes_price_dollars: "0.56", fee_cost: "0", created_time: "2026-12-20T12:04:08Z" },
    { ticker: T, order_id: "b", book_side: "bid" as const, outcome_side: "yes" as const, count_fp: "26.31", yes_price_dollars: "0.57", fee_cost: "0", created_time: "2026-12-20T12:07:45Z" },
  ];
  const setts = [{ ticker: T, market_result: "no", revenue: 0, settled_time: "2026-12-20T12:15:30Z" }];
  it("splits by rule with each rule's own cost and loss", () => {
    const t = tradesFrom(fills, setts).sort((a, b) => a.openedAt.localeCompare(b.openedAt));
    expect(t).toHaveLength(2);
    expect(t[0]!.openedAt).toBe("2026-12-20T12:04:08Z");
    expect(Math.round(t[0]!.costCents)).toBe(500);
    expect(Math.round(t[0]!.profitCents)).toBe(-500);
    expect(Math.round(t[1]!.costCents)).toBe(1500);
    expect(Math.round(t[1]!.profitCents)).toBe(-1500);
  });
  it("splits a win's payout by contracts", () => {
    const t = tradesFrom(fills, [{ ...setts[0]!, market_result: "yes", revenue: 3523 }]).sort((a, b) => a.openedAt.localeCompare(b.openedAt));
    expect(t).toHaveLength(2);
    expect(Math.round(t[0]!.proceedsCents)).toBe(892);
    expect(Math.round(t[1]!.proceedsCents)).toBe(2631);
  });
  it("keeps one rule's split fills as one trade", () => {
    const one = [fills[0]!, { ...fills[0]!, order_id: "c", count_fp: "1", created_time: "2026-12-20T12:04:10Z" }];
    expect(tradesFrom(one, setts)).toHaveLength(1);
  });
});
