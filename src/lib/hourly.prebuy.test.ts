import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { hourlyFavConfig, preBuyCheck, sidePriceCents } from "./hourly";

const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
const watch = { mode: "watch" as const, maxDropCents: 2, minEdgeCents: 3, smallCents: 100 };
const act = { ...watch, mode: "act" as const };

describe("pre-buy checks: fair value and the live price (Dec 11, the owner: \"Yes\")", () => {
  it("is on in the live rules, acting since Dec 14; shrinks only at 8+ points under since Dec 15 (the owner)", () => {
    expect(hourlyFavConfig(raw.hourlyFav)?.preBuy).toEqual({ ...act, minEdgeCents: 8, smallCents: 2500 });
    expect(hourlyFavConfig({ ...raw.hourlyFav, preBuy: { ...watch, mode: "on" } })).toBeNull();
    expect(hourlyFavConfig({ ...raw.hourlyFav, preBuy: { ...watch, maxDropCents: 0 } })).toBeNull();
  });

  it("reads the live price of each side", () => {
    const m = { ticker: "T", close_time: "", open_time: "", yes_bid_dollars: "0.0700", yes_ask_dollars: "0.0900" };
    expect(sidePriceCents(m, "yes")).toBe(9);
    expect(sidePriceCents(m, "no")).toBe(93);
    expect(sidePriceCents({ ...m, yes_bid_dollars: "0" }, "no")).toBeNull();
    expect(sidePriceCents(undefined, "yes")).toBeNull();
  });

  it("watch mode only describes, never changes the bet", () => {
    const c = preBuyCheck(watch, 93, 88, 85);
    expect(c.skip).toBe(false);
    expect(c.small).toBe(false);
    expect(c.note).toBe(", fair value 85.0% vs price 93%, live price 88% (fell 5c) (watch only: would skip: price fell just before buying)");
    expect(preBuyCheck(watch, 92, 92, 96.4).note).toBe(", fair value 96.4% vs price 92%, live price 92%");
  });

  it("act mode skips a bet whose price fell 2c+, and makes it small when fair value is 3+ points under the price", () => {
    expect(preBuyCheck(act, 93, 91, 97)).toMatchObject({ skip: true, small: false });
    expect(preBuyCheck(act, 93, 92, 97)).toMatchObject({ skip: false, small: false });
    expect(preBuyCheck(act, 93, 93, 90)).toMatchObject({ skip: false, small: true });
    expect(preBuyCheck(act, 93, 93, 90.5).small).toBe(false);
  });

  it("a failed reading never blocks a bet", () => {
    expect(preBuyCheck(act, 93, null, null)).toMatchObject({ skip: false, small: false });
    expect(preBuyCheck(act, 93, null, null).note).toBe(", fair value unknown vs price 93%, live price unknown");
  });
});
