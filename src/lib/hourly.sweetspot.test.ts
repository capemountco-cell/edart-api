import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { comebackSmallCents, hourlyFavConfig, sweetSpotOf } from "./hourly";

const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
const cfg = hourlyFavConfig(raw.hourlyFav)!;
const t = (openedAt: string, profitCents: number) => ({ ticker: "KXBTCD-26DEC12-T1", profitCents, openedAt });

describe("Sweet spot: fixed $150, $50 until 3 wins after a loss (Dec 12, the owner)", () => {
  it("is in the live rules and validated", () => {
    expect(cfg.untilLoss?.sweetSpot).toEqual({ cents: 15000, comebackCents: 5000 });
    const bad = (ss: unknown) => hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, sweetSpot: ss } });
    expect(bad({ cents: 15000, comebackCents: 20000 })).toBeNull(); // comeback above the full bet
    expect(bad({ cents: 40000, comebackCents: 5000 })).toBeNull(); // over the $350 hard cap
    expect(bad({ cents: 15000 })).toBeNull();
  });

  it("applies only to calm hours in the 0.40-0.55% band", () => {
    expect(sweetSpotOf(cfg, false, 0.42)).toEqual({ cents: 15000, comebackCents: 5000 });
    expect(sweetSpotOf(cfg, false, 0.4)).not.toBeNull();
    expect(sweetSpotOf(cfg, false, 0.39)).toBeNull(); // Still
    expect(sweetSpotOf(cfg, false, 0.55)).toBeNull();
    expect(sweetSpotOf(cfg, true, 0.42)).toBeNull(); // jumpy
    expect(sweetSpotOf(cfg, false, null)).toBeNull();
  });

  it("today's loss puts the comeback on until 3 wins in a row", () => {
    const loss = t("2026-12-12T16:45:12Z", -34096);
    expect(comebackSmallCents(cfg, [loss])).not.toBeNull();
    expect(comebackSmallCents(cfg, [loss, t("2026-12-12T17:45:00Z", 300), t("2026-12-12T18:45:00Z", 300)])).not.toBeNull();
    expect(comebackSmallCents(cfg, [loss, t("2026-12-12T17:45:00Z", 300), t("2026-12-12T18:45:00Z", 300), t("2026-12-12T19:45:00Z", 300)])).toBeNull();
  });
});

import { jumpyCentsNow } from "./hourly";
describe("wide Choppy (1.0-1.2%) bets $1 (Dec 12, the owner)", () => {
  it("bets $1 from 1.0% width during the test and after it; 0.8-1.0% keeps its bet", () => {
    expect(jumpyCentsNow(cfg, [], 1.05)).toBe(100);
    expect(jumpyCentsNow(cfg, [], 1.0)).toBe(100);
    expect(jumpyCentsNow(cfg, [], 0.9)).toBe(35000);
    const lost = [{ ticker: "KXBTCD-26DEC12X-T1", profitCents: -5000, openedAt: "2026-12-12T20:45:00Z" }];
    expect(jumpyCentsNow(cfg, lost, 1.1)).toBe(100); // after the test ends too
    expect(jumpyCentsNow(cfg, lost, 0.9)).toBe(5000);
    const bad = hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, jumpyBand: { ...raw.hourlyFav.untilLoss.jumpyBand, high: { minWidthPct: 1.3, cents: 100 } } } });
    expect(bad).toBeNull();
  });
});
