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
