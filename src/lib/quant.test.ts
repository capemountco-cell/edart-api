import { describe, expect, it } from "vitest";
import { expectedReturn, MIN_RETURN, MIN_ENTRY_CENTS, MAX_ENTRY_CENTS, signalFor, analyse, fairUp, feePoints, fromHistory, impliedSigma, lookAfterMs, phi, phiInv, quantLine, readingsFrom, stakeFrom, type Readings } from "./quant";

const base: Readings = { zec_price: 0, target: 907.7, seconds_left: 0, up_cents: 32, down_cents: 70, held_side: "none", entry_cents: -1 };
const history = [
  [540, 905.9],
  [535, 906.1],
  [530, 906.0],
  [525, 906.3],
  [520, 906.2],
  [515, 906.5],
].map(([t, p]) => ({ role: "assistant", content: `reason\n📊 ZEC ${p} / target 907.7 · ${t}s · Up 30¢ Down 72¢ → x\nAction: Wait 3.0s` }));

describe("pricing", () => {
  it("has a correct normal distribution", () => {
    expect(phi(0)).toBeCloseTo(0.5, 6);
    expect(phi(1.96)).toBeCloseTo(0.975, 3);
    expect(phiInv(0.975)).toBeCloseTo(1.96, 2);
  });

  it("charges Kalshi's rounded-up fee, heavier on small stakes", () => {
    expect(feePoints(30, 0.1)).toBeCloseTo(3, 5);
    expect(feePoints(30, 100)).toBeLessThan(1.5);
  });

  it("recovers the market's own volatility from its price", () => {
    const sigma = impliedSigma(906.44, 907.7, 480, 32)!;
    expect(fairUp(906.44, 907.7, 480, sigma)).toBeCloseTo(0.32, 6);
  });

  it("never trades without its own price samples", () => {
    const now = { ...base, zec_price: 906.6, seconds_left: 510 };
    const q = analyse(now, [], 0.1);
    expect(q.buyUpMax).toBeNull();
    expect(q.verdict).toMatch(/collecting/);
  });

  it("does not buy a fairly priced market", () => {
    const { samples } = fromHistory(history);
    const now = { ...base, zec_price: 906.6, seconds_left: 510 };
    const q = analyse(now, samples, 0.1);
    const fair = Math.round(100 * q.fairUp!);
    const fairly = analyse({ ...now, up_cents: fair + 1, down_cents: 100 - fair + 1 }, samples, 0.1);
    expect(fairly.verdict).toMatch(/NO BUY/);
  });

  it("sells once the edge is used up, and in the last minute", () => {
    const { samples } = fromHistory(history);
    const held: Readings = { ...base, zec_price: 907.9, seconds_left: 510, up_cents: 62, down_cents: 40, held_side: "up", entry_cents: 32 };
    expect(analyse(held, samples, 0.1).verdict).toMatch(/^SELL NOW: bid/);
    expect(analyse({ ...held, seconds_left: 50 }, samples, 0.1).verdict).toMatch(/under a minute/);
  });

  it("reads its own lines and the stake back", () => {
    const { samples } = fromHistory(history);
    const held: Readings = { ...base, zec_price: 907.9, seconds_left: 510, up_cents: 62, down_cents: 40, held_side: "up", entry_cents: 32 };
    const line = quantLine(held, analyse(held, samples, 0.1));
    expect(fromHistory([{ role: "assistant", content: `r\n${line}` }]).lastHeld).toEqual({ side: "up", entry: 32 });
    expect(stakeFrom("- Every buy exactly $1.00: the order")).toBe(1);
    expect(stakeFrom(undefined)).toBe(0.1);
  });

  it("uses the live balance: shown, carried in the history, and never overspent", () => {
    const { samples } = fromHistory(history);
    const now: Readings = { ...base, zec_price: 906.6, seconds_left: 510, up_cents: 5, down_cents: 97, balance_dollars: 0.6 };
    const q = analyse(now, samples, 1);
    expect(q.verdict).toMatch(/NO BUY: balance \$0\.60/);
    const line = quantLine({ ...now, balance_dollars: 16.25 }, q);
    expect(line).toContain("bal $16.25");
    expect(fromHistory([{ role: "assistant", content: `r\n${line}` }]).lastBalance).toBe(16.25);
  });

  it("counts samples while collecting and looks again quickly", () => {
    const q = analyse({ ...base, zec_price: 738.2, target: 740.1, seconds_left: 727, up_cents: 30, down_cents: 70 }, [
      { price: 738.34, target: 740.1, secondsLeft: 740 },
      { price: 738.28, target: 740.1, secondsLeft: 734 },
    ], 1);
    expect(q.verdict).toBe("collecting price samples (2/3)");
    expect(q.lookMs).toBe(1000);
  });

  it("looks again sooner the closer the prices are to a limit", () => {
    expect(lookAfterMs(0.01, 0, 720)).toBeLessThan(lookAfterMs(0.05, 0, 720));
    expect(lookAfterMs(0.05, -0.5, 720)).toBeGreaterThan(9000);
    expect(lookAfterMs(0.001, 0, 720)).toBe(500);
    expect(lookAfterMs(1, 0, 720)).toBe(10000);
    const { samples } = fromHistory(history);
    const line = quantLine({ ...base, zec_price: 906.6, seconds_left: 510 }, analyse({ ...base, zec_price: 906.6, seconds_left: 510 }, samples, 0.1));
    expect(line).toMatch(/next look \d+\.\ds$/);
  });

  it("turns verdicts into signals for the user", () => {
    const { samples } = fromHistory(history);
    const held: Readings = { ...base, zec_price: 907.9, seconds_left: 510, up_cents: 62, down_cents: 40, held_side: "up", entry_cents: 32 };
    expect(signalFor(held, analyse(held, samples, 1), 1)).toMatch(/^🟡 TRADE: SELL your whole 🟢 UP position now/);
    const flat: Readings = { ...base, zec_price: 906.6, seconds_left: 510, up_cents: 3, down_cents: 97 };
    const q = analyse(flat, samples, 1);
    if (q.verdict.startsWith("BUY")) expect(signalFor(flat, q, 1)).toMatch(/^🟡 TRADE: BUY (🟢 UP|🔴 DOWN) \$1\.00 now\. Pay at most \d+¢/);
    const quiet = analyse({ ...flat, up_cents: 30, down_cents: 72 }, samples, 1);
    expect(quiet.verdict.startsWith("BUY") || quiet.verdict.startsWith("SELL") ? "x" : signalFor(flat, quiet, 1)).toBeNull();
  });

  it("tracks the run's real result from the balance, even off the market screen", () => {
    const offMarket: Readings = { ...base, zec_price: -1, target: -1, seconds_left: -1, up_cents: -1, down_cents: -1, balance_dollars: 15.23 };
    const first = quantLine(offMarket, analyse(offMarket, [], 1));
    expect(first).toContain("bal $15.23 · start $15.23 · run +$0.00");
    const past = fromHistory([{ role: "assistant", content: `r\n${first}` }]);
    expect(past.lastBalance).toBe(15.23);
    const later = quantLine({ ...offMarket, balance_dollars: 15.35 }, analyse(offMarket, [], 1), past.startBalance);
    expect(later).toContain("bal $15.35 · start $15.23 · run +$0.12");
    const down = quantLine({ ...offMarket, balance_dollars: 15.1 }, analyse(offMarket, [], 1), 15.23);
    expect(down).toContain("run -$0.13");
  });

  it("never trusts a fair value far from the market's", () => {
    // Prices that barely moved make measured volatility tiny; the floor at
    // the market's own volatility and the disagreement cap stop a false buy.
    const flatHistory = [540, 535, 530, 525, 520, 515].map((t) => ({ price: 736.23, target: 735.08, secondsLeft: t }));
    const now: Readings = { ...base, zec_price: 736.23, target: 735.08, seconds_left: 510, up_cents: 46, down_cents: 56 };
    const q = analyse(now, flatHistory, 1);
    expect(q.verdict).not.toMatch(/^BUY/);
    expect(signalFor(now, q, 1)).toBeNull();
  });

  it("never signals a buy whose upside is too small", () => {
    // The real case: Down at 90c with a fair value of 97%: about +6%.
    expect(expectedReturn(97.1, 90, 1)).toBeLessThan(MIN_RETURN);
    const { samples } = fromHistory(history);
    const pricey: Readings = { ...base, zec_price: 905, seconds_left: 510, up_cents: 10, down_cents: 90 };
    const q = analyse(pricey, samples, 1);
    expect(q.buyDownMax === null || q.buyDownMax < 90).toBe(true);
    expect(q.verdict.startsWith("BUY DOWN")).toBe(false);
    // A cheap side with a real edge still qualifies, and shows its return.
    expect(expectedReturn(40, 30, 1)).toBeGreaterThan(MIN_RETURN);
  });

  it("idles until the next market when nothing is held and buying is over", () => {
    const { samples } = fromHistory(history);
    const late: Readings = { ...base, zec_price: 906.6, seconds_left: 150, up_cents: 30, down_cents: 72 };
    const q = analyse(late, samples, 1);
    expect(q.verdict).toMatch(/idle until the next market/);
    expect(q.lookMs).toBe(30000);
    // Even before the samples are in (the 19 s case seen live).
    const q2 = analyse({ ...late, seconds_left: 19, up_cents: 99.9, down_cents: 0.1 }, [], 1);
    expect(q2.lookMs).toBe(22000);
    // Holding: keep watching closely to sell.
    const held = analyse({ ...late, held_side: "up", entry_cents: 30 }, samples, 1);
    expect(held.lookMs).toBeLessThanOrEqual(10000);
  });

  it("never signals a long shot, an expensive side, or one valued at many times its price", () => {
    // The real case: Up bought at about 2c; it ended near worthless.
    const { samples } = fromHistory(history);
    const longShot: Readings = { ...base, zec_price: 905.0, seconds_left: 300, up_cents: 2, down_cents: 99 };
    const q = analyse(longShot, samples, 1);
    expect(q.verdict.startsWith("BUY")).toBe(false);
    expect(signalFor(longShot, q, 1)).toBeNull();
    // Buy limits stay inside 10c..75c.
    const mid = analyse({ ...base, zec_price: 906.6, seconds_left: 510 }, samples, 1);
    for (const limit of [mid.buyUpMax, mid.buyDownMax]) {
      if (limit !== null) expect(limit >= MIN_ENTRY_CENTS && limit <= MAX_ENTRY_CENTS).toBe(true);
    }
  });

  it("checks the model's readings instead of trusting them", () => {
    expect(readingsFrom(undefined)).toBeNull();
    expect(readingsFrom({ zec_price: "740.6", target: 740.9, seconds_left: 114, up_cents: 21, down_cents: 79, held_side: "sideways" })).toEqual({
      zec_price: 740.6, target: 740.9, seconds_left: 114, up_cents: 21, down_cents: 79, held_side: "none", entry_cents: -1, balance_dollars: -1,
    });
    expect(readingsFrom({ zec_price: null, held_side: "up", entry_cents: 30 })?.zec_price).toBe(-1);
  });
});
