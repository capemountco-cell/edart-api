import { describe, expect, it } from "vitest";
import { spendableCents } from "./kalshi";

describe("spendableCents", () => {
  it("leaves out the $1 each other shard keeps", () => {
    const b = [{ exchange_index: 1, balance: "1.0000" }, { exchange_index: 2, balance: "30.8100" }, { exchange_index: 3, balance: "2.0000" }];
    expect(spendableCents(b, 3381, 2, 50, 100)).toBe(3381 - 200);
  });
  it("counts cash above the reserve as movable", () => {
    const b = [{ exchange_index: 1, balance: "5.0000" }, { exchange_index: 2, balance: "20.0000" }];
    expect(spendableCents(b, 2500, 2, 50, 100)).toBe(2400);
  });
  it("is the total when Kalshi sends no breakdown", () => {
    expect(spendableCents([], 3381, 2, 50, 100)).toBe(3381);
  });
});
