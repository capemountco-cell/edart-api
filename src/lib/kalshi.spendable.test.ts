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
  it("keeps no shard reserve under $50 in all (Dec 17: $3 of $3.37 was held back)", async () => {
    const { shardReserveCents, shardTransfers } = await import("./kalshi");
    expect(shardReserveCents(337)).toBe(0);
    expect(shardReserveCents(5000)).toBe(100);
    const b = [{ exchange_index: 0, balance: "1.0000" }, { exchange_index: 1, balance: "1.0000" }, { exchange_index: 2, balance: "0.2887" }, { exchange_index: 3, balance: "1.0000" }];
    expect(spendableCents(b, 329, 2, 50, shardReserveCents(329))).toBe(329);
    expect(shardTransfers(b, 2, 50, shardReserveCents(329))).toEqual([{ from: 0, to: 2, cents: 100 }, { from: 1, to: 2, cents: 100 }, { from: 3, to: 2, cents: 100 }]);
  });
});
