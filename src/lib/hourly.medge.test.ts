import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { normCdf, minuteVol, modelChanceAbove, pickModelEdge, isModelEdgePosition } from "./hourly";
import { modelEdgeConfig } from "./rules";

const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
const cfg = modelEdgeConfig(raw.modelEdge)!;

describe("model-edge (confidence) 1-cent test (Dec 2 9:50 AM PT)", () => {
  test("rules.json: 1 cent, never the money-maker's KXBTCD, its own 10-11 min window", () => {
    expect(cfg.betCents).toBe(1);
    expect(cfg.series).not.toContain("KXBTCD");
    expect(modelEdgeConfig({ ...raw.modelEdge, series: ["KXBTCD"] })).toBeNull();
    expect(modelEdgeConfig({ ...raw.modelEdge, betCents: 50 })).toBeNull();
    expect([cfg.minLeft, cfg.maxLeft]).toEqual([600, 660]);
  });
  test("normal CDF and the model chance", () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 6);
    expect(normCdf(1.6449)).toBeCloseTo(0.95, 3);
    expect(modelChanceAbove(100, 100, 0.001, 10)).toBeCloseTo(50, 3);
    expect(modelChanceAbove(101, 100, 0.001, 10)).toBeGreaterThan(99);
    expect(minuteVol([1, 1, 1])).toBeNull();
  });
  test("picks the side whose model chance beats its price by 5+ points", () => {
    // spot 100, strike 99.8, vol 0.1%/min, 10 min: chance above ~74%. YES ask 60 -> edge ~14; NO priced 100-58=42 -> negative.
    const m = { ticker: "KXETHD-X-T99.8", close_time: "", open_time: "", strike_type: "greater", floor_strike: 99.8, yes_bid_dollars: "0.58", yes_ask_dollars: "0.60" };
    const p = pickModelEdge(cfg, [m], 100, 0.001, 10)!;
    expect(p.side).toBe("yes");
    expect(p.edge).toBeGreaterThan(5);
    // Priced at the model: no pick.
    const fair = { ...m, yes_bid_dollars: "0.73", yes_ask_dollars: "0.74" };
    expect(pickModelEdge(cfg, [fair], 100, 0.001, 10)).toBeNull();
  });
  test("its 1-cent positions are set aside from the main bot; bigger ones are not", () => {
    expect(isModelEdgePosition(cfg, "KXETHD-26DEC0213-T3000", { contracts: 0.01, entryCents: 70 })).toBe(true);
    expect(isModelEdgePosition(cfg, "KXETHD-26DEC0213-T3000", { contracts: 3, entryCents: 70 })).toBe(false);
    expect(isModelEdgePosition(cfg, "KXBTCD-26DEC0213-T3000", { contracts: 0.01, entryCents: 70 })).toBe(false);
  });
});
