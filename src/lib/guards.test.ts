import { describe, expect, it } from "vitest";
import { breakerState, noteOrder, sellWithinHeld, withinSizeCap, BREAKER_PAUSE_MS, type Breaker } from "./guards";

const buy = { ticker: "T", outcome: "yes" as const, action: "buy" as const, count: 0.7, priceCents: 70 };
const sell = { ticker: "T", outcome: "yes" as const, action: "sell" as const, count: 1.5, priceCents: 77 };

describe("size cap", () => {
  it("lets a first buy through and refuses a second full one in the same market", () => {
    const flat = { side: "none" as const, contracts: 0, entryCents: 0 };
    const held = { side: "up" as const, contracts: 0.7, entryCents: 70 };
    expect(withinSizeCap(flat, buy, 50)).toBe(true); // 49c of a 50c bet
    expect(withinSizeCap(held, buy, 50)).toBe(false); // 98c: a double buy
    expect(withinSizeCap({ side: "up", contracts: 0.2, entryCents: 70 }, { ...buy, count: 0.5 }, 50)).toBe(true); // a top-up to one bet
    // A first buy bigger than the normal bet (morning climb 12%, $2.30 vs a ~$0.90 normal bet): allowed, nothing held.
    expect(withinSizeCap(flat, { ...buy, count: 3.38, priceCents: 68 }, 90)).toBe(true);
    // Held on the OTHER side counts as nothing held on this side.
    expect(withinSizeCap({ side: "down", contracts: 1, entryCents: 30 }, { ...buy, count: 3.38, priceCents: 68 }, 90)).toBe(true);
    // Stacking onto a held position is still capped.
    expect(withinSizeCap({ side: "up", contracts: 3, entryCents: 68 }, { ...buy, count: 3.38, priceCents: 68 }, 90)).toBe(false);
  });
});

describe("sales within what is held", () => {
  it("trims a sale to the contracts held and refuses one with nothing on that side", () => {
    expect(sellWithinHeld(sell, { side: "up", contracts: 1, entryCents: 70 })).toMatchObject({ count: 1 });
    expect(sellWithinHeld(sell, { side: "none", contracts: 0, entryCents: 0 })).toBeNull();
    expect(sellWithinHeld(sell, { side: "down", contracts: 1.5, entryCents: 30 })).toBeNull();
  });
});

describe("refusal breaker", () => {
  it("tries the fixes after 10 refusals, stops buying after 20, and tries again after the pause", () => {
    const b: Breaker = { refusals: 0, last: null, trippedAt: null };
    for (let i = 0; i < 10; i++) noteOrder(b, { placed: false, kalshiError: "Kalshi answered 400: insufficient balance" });
    expect(breakerState(b, 0)).toEqual({ tryFix: true, blocked: null });
    for (let i = 0; i < 10; i++) noteOrder(b, { placed: false, kalshiError: "Kalshi answered 400: insufficient balance" });
    expect(breakerState(b, 1000).blocked).toContain("refused 20 orders");
    expect(breakerState(b, 1000 + BREAKER_PAUSE_MS).blocked).toBeNull();
    noteOrder(b, { placed: true, kalshiError: null });
    expect(b.refusals).toBe(0);
  });
});

describe("autoLevelRules", () => {
  it("picks the level from the last trades' profit per $1", async () => {
    const { autoLevelRules } = await import("./guards");
    const { DEFAULT_RULES } = await import("./rules");
    const rules = { ...DEFAULT_RULES, bounce: { fromCents: 58, toCents: 80, betCents: 75, betFraction: 0.045, minSecondsLeft: 600, autoLevel: { levels: [[0.03, 50], [0.045, 75], [0.06, 100]] as [number, number][], lastTrades: 5, minTrades: 3, up: 0.02, down: -0.02 } } };
    const t = (p: number, i: number) => ({ closedAt: `2026-11-28T1${i}:00:00Z`, profitCents: p, costCents: 100 });
    expect(autoLevelRules(rules, [t(25, 1), t(25, 2), t(-40, 3), t(25, 4)]).level).toBe(3);
    expect(autoLevelRules(rules, [t(25, 1), t(-40, 2), t(-40, 3)]).level).toBe(1);
    expect(autoLevelRules(rules, [t(25, 1)]).level).toBe(2);
    expect(autoLevelRules(rules, [t(25, 1), t(25, 2), t(-40, 3), t(25, 4)]).rules.bounce!.betCents).toBe(100);
  });
});
