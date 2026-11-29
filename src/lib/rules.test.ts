import { describe, expect, it } from "vitest";
import { decide, KELLY_FRACTION, HARD_MAX_STAKE_CENTS, type Position } from "./apitrade";
import type { ZecMarket } from "./kalshi";
import {
  MAX_ENTRY_CENTS,
  MIN_ENTRY_CENTS,
  MIN_ENTRY_SECONDS,
  MIN_RETURN,
  SAFETY_POINTS,
} from "./quant";
import { DEFAULT_RULES, minutesText, parseRules, RULES, type Rules } from "./rules";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const limits = { stakeCents: 1000, maxTradesPerDay: 100, maxSpentCentsPerDay: 10000 };
const fresh = { buys: 0, spentCents: 0 };
const flat: Position = { side: "none", contracts: 0, entryCents: 0 };
const sigma = 0.0007 / Math.sqrt(60);
const market = (over: Partial<ZecMarket> = {}): ZecMarket => ({
  ticker: "KXETH15M-TEST",
  target: 730,
  closeTime: "2026-11-25T04:00:00Z",
  secondsLeft: 600,
  upBid: 28,
  upAsk: 30,
  downBid: 70,
  downAsk: 72,
  ...over,
});

describe("the rules file", () => {
  it("defaults are the values the pricing model always used", () => {
    expect(DEFAULT_RULES).toMatchObject({
      minEntryCents: MIN_ENTRY_CENTS,
      maxEntryCents: MAX_ENTRY_CENTS,
      minReturn: MIN_RETURN,
      safetyPoints: SAFETY_POINTS,
      minEntrySeconds: MIN_ENTRY_SECONDS,
      kellyFraction: KELLY_FRACTION,
      maxBetCents: HARD_MAX_STAKE_CENTS,
    });
  });

  it("tests run under the default rules, whatever the live file says", () => {
    expect(RULES).toEqual(DEFAULT_RULES);
  });

  it("the live file on disk parses cleanly (nothing falls back)", () => {
    const real = JSON.parse(readFileSync(join(__dirname, "rules.json"), "utf8")) as Partial<Rules>;
    expect(parseRules(real)).toEqual({ ...DEFAULT_RULES, ...real });
  });

  it("falls back to the default for anything missing, mistyped or out of range", () => {
    const r = parseRules({
      minEntryCents: -5,
      minReturn: "high",
      kellyFraction: 3,
      maxBetCents: 99999,
      safetyPoints: 4,
    });
    expect(r.minEntryCents).toBe(DEFAULT_RULES.minEntryCents);
    expect(r.minReturn).toBe(DEFAULT_RULES.minReturn);
    expect(r.kellyFraction).toBe(DEFAULT_RULES.kellyFraction);
    expect(r.maxBetCents).toBe(DEFAULT_RULES.maxBetCents);
    expect(r.safetyPoints).toBe(4);
    expect(parseRules(null)).toEqual(DEFAULT_RULES);
    expect(parseRules({ minEntryCents: 50, maxEntryCents: 50 })).toMatchObject({
      minEntryCents: 10,
      maxEntryCents: 75,
    });
  });

  it("accepts a stop-loss only when both numbers are sensible", () => {
    expect(
      parseRules({ stopLoss: { belowFractionOfEntry: 0.5, minSecondsLeft: 120 } }).stopLoss,
    ).toEqual({ belowFractionOfEntry: 0.5, minSecondsLeft: 120 });
    expect(
      parseRules({ stopLoss: { belowFractionOfEntry: 2, minSecondsLeft: 120 } }).stopLoss,
    ).toBe(DEFAULT_RULES.stopLoss);
    expect(parseRules({ stopLoss: null }).stopLoss).toBeNull();
  });

  it("says the time rule in minutes", () => {
    expect(minutesText(300)).toBe("5 minutes");
    expect(minutesText(270)).toBe("4.5 minutes");
    expect(minutesText(60)).toBe("1 minute");
  });
});

describe("decisions under the rules", () => {
  const off: Rules = { ...DEFAULT_RULES, stopLoss: null };

  it("the defaults reproduce the same decisions as before", () => {
    for (const m of [
      market(),
      market({ upAsk: 51, upBid: 49, downAsk: 51, downBid: 49 }),
      market({ secondsLeft: 200 }),
    ]) {
      const a = decide(m, 729.88, sigma, flat, 1500, fresh, limits, "ZEC", off);
      const b = decide(m, 729.88, sigma, flat, 1500, fresh, limits, "ZEC", DEFAULT_RULES);
      expect(a.order).toEqual(b.order);
      expect(a.quant.verdict).toBe(b.quant.verdict);
    }
  });

  it("a higher lowest price leaves a cheap side alone", () => {
    const d = decide(
      market({ upAsk: 12, upBid: 10, downAsk: 90, downBid: 88 }),
      729.6,
      sigma,
      flat,
      1500,
      fresh,
      limits,
      "ZEC",
      {
        ...off,
        minEntryCents: 20,
      },
    );
    expect(d.order?.action === "buy" && d.order.priceCents < 20).toBe(false);
  });

  it("cuts a loss early: DOWN bought at 22c, bid 10c with 4 minutes left", () => {
    // The Ethereum trade of Nov 25: DOWN at 22c, then 16c, 3c, 0.
    const held: Position = { side: "down", contracts: 12.25, entryCents: 22 };
    const m = market({ secondsLeft: 240, upBid: 89, upAsk: 90, downBid: 10, downAsk: 11 });
    const stop: Rules = { ...off, stopLoss: { belowFractionOfEntry: 0.5, minSecondsLeft: 120 } };
    const d = decide(m, 730.3, sigma, held, 1500, fresh, limits, "ETH", stop);
    expect(d.quant.verdict).toMatch(/^SELL NOW: cut the loss, bid 10¢ under 50% of the 22¢ paid/);
    expect(d.order).toMatchObject({ outcome: "no", action: "sell", count: 12.25, priceCents: 7 });
    // Without the rule it holds.
    expect(decide(m, 730.3, sigma, held, 1500, fresh, limits, "ETH", off).order?.action).not.toBe(
      "sell",
    );
  });

  it("doesn't cut above the line, or with too little time left", () => {
    const held: Position = { side: "down", contracts: 12.25, entryCents: 22 };
    const stop: Rules = { ...off, stopLoss: { belowFractionOfEntry: 0.5, minSecondsLeft: 120 } };
    const above = decide(
      market({ secondsLeft: 240, upBid: 84, upAsk: 85, downBid: 15, downAsk: 16 }),
      731,
      sigma,
      held,
      1500,
      fresh,
      limits,
      "ETH",
      stop,
    );
    expect(above.quant.verdict).not.toMatch(/cut the loss/);
    const late = decide(
      market({ secondsLeft: 100, upBid: 89, upAsk: 90, downBid: 10, downAsk: 11 }),
      731.5,
      sigma,
      held,
      1500,
      fresh,
      limits,
      "ETH",
      stop,
    );
    expect(late.quant.verdict).not.toMatch(/cut the loss/);
  });

  it("never bets above the rules' most per buy", () => {
    const d = decide(
      market(),
      729.88,
      sigma,
      flat,
      100000,
      fresh,
      { ...limits, maxSpentCentsPerDay: 1e6 },
      "ZEC",
      { ...off, maxBetCents: 200 },
    );
    if (d.order) expect(d.order.count * d.order.priceCents).toBeLessThanOrEqual(200);
  });
});

describe("exits that lean on the market's price", () => {
  it("sells a losing position sooner when the market prices it lower than the model", () => {
    // Held DOWN at 22c; the price is above the target, so the market prices DOWN at ~15c,
    // while the model still says more. Model only: hold. Leaning on the market: sell.
    const held: Position = { side: "down", contracts: 12, entryCents: 22 };
    const m = market({ secondsLeft: 300, upBid: 84, upAsk: 85, downBid: 15, downAsk: 16 });
    const modelOnly = decide(m, 730.6, sigma, held, 1500, fresh, limits, "ETH", DEFAULT_RULES);
    const leaning = decide(m, 730.6, sigma, held, 1500, fresh, limits, "ETH", { ...DEFAULT_RULES, exitMarketWeight: 0.75 });
    expect(leaning.quant.sellAt!).toBeLessThan(modelOnly.quant.sellAt!);
    expect(leaning.quant.sellAt!).toBeGreaterThanOrEqual(15);
  });

  it("is off by default and kept within 0..1", () => {
    expect(DEFAULT_RULES.exitMarketWeight).toBe(0);
    expect(parseRules({ exitMarketWeight: 2 }).exitMarketWeight).toBe(0);
    expect(parseRules({ exitMarketWeight: 0.5 }).exitMarketWeight).toBe(0.5);
  });
});

describe("the risk guards on new buys", () => {
  it("blocks mornings, a day past its loss limit, and buys against the move", async () => {
    const { buyGuard } = await import("./rules");
    const r = { ...DEFAULT_RULES, onlyWithTrend: true, noBuyHoursET: [6, 12] as [number, number], dailyLossLimitCents: 300 };
    const nineAmET = Date.parse("2026-11-25T14:00:00Z");
    const threePmET = Date.parse("2026-11-25T20:00:00Z");
    expect(buyGuard(r, "up", 1e-6, nineAmET, 0)).toMatch(/no new buys between 6:00 and 12:00/);
    expect(buyGuard(r, "up", 1e-6, threePmET, -300)).toMatch(/daily limit/);
    expect(buyGuard(r, "down", 1e-6, threePmET, 0)).toMatch(/only buying with the move/);
    expect(buyGuard(r, "up", 1e-6, threePmET, -100)).toBeNull();
    expect(buyGuard(DEFAULT_RULES, "down", 1e-6, nineAmET, -10_000)).toBeNull();
  });

  it("reads the guards from the rules file and ignores bad values", () => {
    expect(parseRules({ onlyWithTrend: true, noBuyHoursET: [6, 12], dailyLossLimitCents: 300 })).toMatchObject({
      onlyWithTrend: true,
      noBuyHoursET: [6, 12],
      dailyLossLimitCents: 300,
    });
    expect(parseRules({ onlyWithTrend: "yes", noBuyHoursET: [12, 6], dailyLossLimitCents: 5 })).toMatchObject({
      onlyWithTrend: false,
      noBuyHoursET: null,
      dailyLossLimitCents: null,
    });
  });
});

describe("balanceFloor", () => {
  it("reads the floor from rules.json and rejects nonsense", async () => {
    const { parseRules } = await import("./rules");
    const real = JSON.parse(readFileSync(join(__dirname, "rules.json"), "utf8")) as Record<string, unknown>;
    expect(parseRules(real).balanceFloor).toEqual({ cents: 2600 });
    expect(parseRules({ balanceFloor: { cents: 2500 } }).balanceFloor).toEqual({ cents: 2500 });
    expect(parseRules({ balanceFloor: { cents: -5 } }).balanceFloor).toBeNull();
    expect(parseRules({}).balanceFloor).toBeNull();
  });
});
