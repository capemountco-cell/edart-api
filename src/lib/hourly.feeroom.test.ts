import { describe, expect, it } from "vitest";
import { cashRoomCents } from "./hourly";

describe("cashRoomCents", () => {
  it("leaves room for Kalshi's fee so a whole-cash bet goes through", () => {
    const room = cashRoomCents(3002, 95);
    const contracts = room / 95;
    const fee = Math.ceil(0.07 * contracts * 95 * 5 / 100);
    expect(room + fee).toBeLessThanOrEqual(3002);
    expect(room).toBeGreaterThan(2980);
  });
  it("is never negative", () => {
    expect(cashRoomCents(1, 92)).toBe(0);
  });
});
