import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { hourlyFavConfig, stickyPick, switchLate, type HourlyFav } from "./hourly";

const cfg = { series: "KXBTCD", loCents: 90, hiCents: 95, retryUpCents: 1, stickyLine: true } as HourlyFav;
const mk = (k: number, yb: string, ya: string) => ({ ticker: `KXBTCD-26DEC0622-T${k}`, close_time: "2026-12-07T03:00:00Z", open_time: "2026-12-07T02:00:00Z", strike_type: "greater", floor_strike: k, yes_bid_dollars: yb, yes_ask_dollars: ya }) as never;

describe("sticky line after an unfilled try (Dec 6 8 PM PT)", () => {
  test("live rules carry stickyLine", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(hourlyFavConfig(raw.hourlyFav)?.stickyLine).toBe(true);
  });
  test("no miss or rule off: pick normally", () => {
    expect(stickyPick(cfg, [], [])).toBeUndefined();
    expect(stickyPick({ ...cfg, stickyLine: false }, [mk(47299.99, "0.05", "0.06")], [{ ticker: "KXBTCD-26DEC0622-T47299.99", outcome_side: "no" }])).toBeUndefined();
  });
  test("the first missed line, still in range, is kept (NO side priced from the YES bid)", () => {
    const ms = [mk(47299.99, "0.05", "0.06"), mk(47199.99, "0.07", "0.08")];
    const p = stickyPick(cfg, ms, [
      { ticker: "KXBTCD-26DEC0622-T47199.99", outcome_side: "no", created_time: "2026-12-07T02:45:33Z" },
      { ticker: "KXBTCD-26DEC0622-T47299.99", outcome_side: "no", created_time: "2026-12-07T02:45:16Z" },
    ]);
    expect(p?.m.floor_strike).toBe(47299.99);
    expect(p?.side).toBe("no");
    expect(p?.priceCents).toBe(95);
  });
  test("first line at 96c: no bet, the retry never pays above hiCents (Dec 13 PM PT, the owner)", () => {
    const ms = [mk(47299.99, "0.04", "0.05"), mk(47199.99, "0.07", "0.08")];
    expect(stickyPick(cfg, ms, [{ ticker: "KXBTCD-26DEC0622-T47299.99", outcome_side: "no" }])).toBeNull();
  });
  test("first line moved past hiCents: no bet (null), never another line", () => {
    const ms = [mk(47299.99, "0.02", "0.03"), mk(47199.99, "0.07", "0.08")];
    expect(stickyPick(cfg, ms, [{ ticker: "KXBTCD-26DEC0622-T47299.99", outcome_side: "no" }])).toBeNull();
  });
  test("first line gone from the list: no bet", () => {
    expect(stickyPick(cfg, [mk(47199.99, "0.07", "0.08")], [{ ticker: "KXBTCD-26DEC0622-T47299.99", outcome_side: "no" }])).toBeNull();
  });
  test("line-switch test (Dec 15, the owner): first line ran UP past hiCents, buy another line of the same side in range", () => {
    const on = { ...cfg, strikeBand: 0.02, switchUp: { until: "2026-12-21T21:45:00Z" } } as HourlyFav;
    const now = Date.parse("2026-12-15T22:46:00Z");
    const miss = [{ ticker: "KXBTCD-26DEC0622-T47299.99", outcome_side: "no" }];
    const ms = [mk(47299.99, "0.02", "0.03"), mk(47199.99, "0.07", "0.08"), mk(47099.99, "0.20", "0.21")];
    const p = stickyPick(on, ms, miss, 47000, now);
    expect(p?.m.floor_strike).toBe(47199.99);
    expect(p?.side).toBe("no");
    expect(p?.priceCents).toBe(93);
    expect(p?.switched).toBe(true);
    // A YES side priced in range on another line is never taken: same side only.
    expect(stickyPick(on, [mk(47299.99, "0.02", "0.03"), mk(47199.99, "0.91", "0.92")], miss, 47000, now)).toBeNull();
    // Ran up but no other line in range: no bet.
    expect(stickyPick(on, [mk(47299.99, "0.02", "0.03"), mk(47199.99, "0.20", "0.21")], miss, 47000, now)).toBeNull();
    // NO side with no YES bid at all (priced 100) also counts as run up.
    expect(stickyPick(on, [mk(47299.99, "0", "0.01"), mk(47199.99, "0.07", "0.08")], miss, 47000, now)?.switched).toBe(true);
  });
  test("line-switch test never switches when the first line FELL below loCents, or after its end time", () => {
    const on = { ...cfg, strikeBand: 0.02, switchUp: { until: "2026-12-21T21:45:00Z" } } as HourlyFav;
    const miss = [{ ticker: "KXBTCD-26DEC0622-T47299.99", outcome_side: "no" }];
    const fell = [mk(47299.99, "0.12", "0.13"), mk(47399.99, "0.07", "0.08")];
    expect(stickyPick(on, fell, miss, 47000, Date.parse("2026-12-15T22:46:00Z"))).toBeNull();
    const up = [mk(47299.99, "0.02", "0.03"), mk(47199.99, "0.07", "0.08")];
    expect(stickyPick(on, up, miss, 47000, Date.parse("2026-12-21T21:45:00Z"))).toBeNull();
    expect(stickyPick(on, up, miss, null, Date.parse("2026-12-15T22:46:00Z"))).toBeNull();
  });
  test("ran up with no other line in range: buy the same line smaller (chase), up to maxCents only", () => {
    const on = { ...cfg, strikeBand: 0.02, switchUp: { until: "2026-12-21T21:45:00Z", chase: { maxCents: 98, cents: 5000 } } } as HourlyFav;
    const now = Date.parse("2026-12-15T22:46:00Z");
    const miss = [{ ticker: "KXBTCD-26DEC0622-T47299.99", outcome_side: "no" }];
    const p = stickyPick(on, [mk(47299.99, "0.03", "0.04"), mk(47199.99, "0.20", "0.21")], miss, 47000, now);
    expect(p?.chased).toBe(true);
    expect(p?.priceCents).toBe(97);
    expect(p?.m.floor_strike).toBe(47299.99);
    // Another line in range still wins over chasing.
    expect(stickyPick(on, [mk(47299.99, "0.03", "0.04"), mk(47199.99, "0.07", "0.08")], miss, 47000, now)?.switched).toBe(true);
    // Above maxCents (99%, or no YES bid): still no bet.
    expect(stickyPick(on, [mk(47299.99, "0.01", "0.02"), mk(47199.99, "0.20", "0.21")], miss, 47000, now)).toBeNull();
    // Fell below loCents: never chased.
    expect(stickyPick(on, [mk(47299.99, "0.12", "0.13"), mk(47399.99, "0.07", "0.08")], miss, 47000, now)).toBeNull();
  });
  test("switchLate: past the window only while switchUp.minLeft allows", () => {
    const on = { ...cfg, minLeft: 840, switchUp: { until: "2026-12-21T21:45:00Z", minLeft: 600 } } as HourlyFav;
    const now = Date.parse("2026-12-15T22:48:00Z");
    expect(switchLate(on, 720, now)).toBe(true);
    expect(switchLate(on, 599, now)).toBe(false);
    expect(switchLate(on, 850, now)).toBe(false);
    expect(switchLate({ ...on, switchUp: { until: "2026-12-21T21:45:00Z" } } as HourlyFav, 720, now)).toBe(false);
  });
  test("live rules carry the line-switch test until Dec 21; a bad value is refused", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(hourlyFavConfig(raw.hourlyFav)?.switchUp).toEqual({ until: "2026-12-21T21:45:00Z", minLeft: 600, chase: { maxCents: 98, cents: 5000 } });
    expect(hourlyFavConfig({ ...raw.hourlyFav, switchUp: { until: "2026-12-21T21:45:00Z", minLeft: 900 } })).toBeNull();
    expect(hourlyFavConfig({ ...raw.hourlyFav, switchUp: { until: "soon" } })).toBeNull();
  });
  test("bad stickyLine value is refused", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(hourlyFavConfig({ ...raw.hourlyFav, stickyLine: "yes" })).toBeNull();
  });
});

import { jumpyCentsNow } from "./hourly";
describe("jumpy band $5 at width 0.9-1.2% (Dec 7 4:05 AM PT)", () => {
  const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
  const live = hourlyFavConfig(raw.hourlyFav)!;
  // The second loss ends the Dec 7 9:55 PM band $25 test, so the band is back to its $5.
  const lossAfterTest = [{ ticker: "KXBTCD-26DEC0617-T46299.99", profitCents: -5025, openedAt: "2026-12-07T00:45:00Z" },
    { ticker: "KXBTCD-26DEC0802-T47000", profitCents: -2500, openedAt: "2026-12-08T06:45:00Z" }];
  test("live rules carry the band", () => {
    expect(live.untilLoss?.jumpyBand).toEqual({ minWidthPct: 0.7, maxWidthPct: 1.2, cents: 5000, test: { since: "2026-12-10T09:20:00Z", cents: 35000, wide: { minWidthPct: 1, cents: 100 } }, low: { maxWidthPct: 0.8, cents: 100 }, high: { minWidthPct: 1, cents: 100 } });
  });
  test("band $1 (Dec 9 PM: live band won 86%, -8.8c per $1), other jumpy $1 (owner)", () => {
    // Dec 10 PM PT (owner): Choppy $50, but $1 at 0.7-0.8% (every live Choppy loss since Dec 7); Wild $50.
    // Dec 10 1:40 AM PT (owner): Choppy $300 until its first Choppy loss since Dec 10 1:20 AM PT, then $50.
    expect(jumpyCentsNow(live, lossAfterTest, 0.9)).toBe(35000);
    expect(jumpyCentsNow(live, lossAfterTest, 0.8)).toBe(35000);
    expect(jumpyCentsNow(live, lossAfterTest, 0.99)).toBe(35000);
    expect(jumpyCentsNow(live, lossAfterTest, 1.0)).toBe(100); // Dec 12: wide Choppy $1 // 1.0-1.2%: $250 (less sure)
    expect(jumpyCentsNow(live, lossAfterTest, 1.14)).toBe(100);
    expect(jumpyCentsNow(live, lossAfterTest, 0.79)).toBe(100);
    expect(jumpyCentsNow(live, lossAfterTest, 0.7)).toBe(100); // band starts at 0.7%
    expect(jumpyCentsNow(live, lossAfterTest, 1.2)).toBe(25000); // Wild $250 (was $200) until its first Wild loss (Dec 10 7 AM PT)
    expect(jumpyCentsNow(live, lossAfterTest, 2.3)).toBe(25000);
    const wildLoss = [{ ticker: "KXBTCD-26DEC1009-T48000", profitCents: -10000, openedAt: "2026-12-10T15:45:00Z" }];
    expect(jumpyCentsNow(live, wildLoss, 1.5, { "KXBTCD-26DEC1009": 1.6 })).toBe(5000); // a Wild loss: back to $50
    expect(jumpyCentsNow(live, wildLoss, 1.5)).toBe(5000); // no logged widths: counts
    expect(jumpyCentsNow(live, wildLoss, 1.5, { "KXBTCD-26DEC1009": 0.9 })).toBe(25000); // a Choppy loss doesn't
    expect(jumpyCentsNow(live, wildLoss, 0.9, { "KXBTCD-26DEC1009": 1.6 })).toBe(35000); // nor does a Wild loss end Choppy's
    const wildOut = (wildTest: unknown) => hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, wildTest } });
    expect(wildOut({ since: "2026-12-10T15:00:00Z", cents: 25001 })).toBeNull();
    expect(wildOut({ since: "x", cents: 100 })).toBeNull();
    expect(jumpyCentsNow(live, lossAfterTest, 0.69)).toBe(5000); // under the band: jumpyCents (near-calm sizing replaces it)
    expect(jumpyCentsNow(live, lossAfterTest, null)).toBe(5000);
    const choppyLoss = [{ ticker: "KXBTCD-26DEC1003-T49000", profitCents: -30000, openedAt: "2026-12-10T10:45:00Z" }];
    const mildLoss = [{ ticker: "KXBTCD-26DEC1003-T49000", profitCents: -15000, openedAt: "2026-12-10T10:45:00Z" }];
    expect(jumpyCentsNow(live, choppyLoss, 0.9, { "KXBTCD-26DEC1003": 0.95 })).toBe(5000); // a Choppy loss ends the $300
    expect(jumpyCentsNow(live, choppyLoss, 0.9)).toBe(5000); // no logged widths: any loss ends it (safe side)
    expect(jumpyCentsNow(live, choppyLoss, 0.9, {})).toBe(5000); // the loss's width unknown: counts
    expect(jumpyCentsNow(live, mildLoss, 0.9, { "KXBTCD-26DEC1003": 0.6 })).toBe(35000); // a Mild loss doesn't
    expect(jumpyCentsNow(live, choppyLoss, 1.1, { "KXBTCD-26DEC1003": 1.1 })).toBe(100); // Dec 12: wide Choppy $1 after the test too
    expect(jumpyCentsNow(live, mildLoss, 0.9, { "KXBTCD-26DEC1003": 0.75 })).toBe(35000); // nor a $1 Choppy-low loss
    expect(jumpyCentsNow(live, choppyLoss, 0.75, { "KXBTCD-26DEC1003": 0.95 })).toBe(100); // under 0.80% stays $1
    expect(jumpyCentsNow(live, [], 0.75)).toBe(100);
    const lowOut = (low: unknown) => hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, jumpyBand: { ...raw.hourlyFav.untilLoss.jumpyBand, low } } });
    expect(lowOut({ maxWidthPct: 0.7, cents: 100 })).toBeNull();
    expect(lowOut({ maxWidthPct: 1.3, cents: 100 })).toBeNull();
    expect(lowOut({ maxWidthPct: 0.8, cents: 6000 })).toBeNull();
  });
  test("bad band refused", () => {
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, jumpyBand: { minWidthPct: 1.2, maxWidthPct: 0.9, cents: 500 } } })).toBeNull();
  });
});

import { untilLossLookbackDays } from "./hourly";
describe("until-loss rules see every loss since they began (Dec 10 audit)", () => {
  const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
  const live = hourlyFavConfig(raw.hourlyFav)!;
  test("at least the safety stop's 7 days, back to the earliest test, at most 45", () => {
    expect(untilLossLookbackDays(live, Date.parse("2026-12-10T16:00:00Z"))).toBe(7);
    expect(untilLossLookbackDays(live, Date.parse("2026-12-20T16:00:00Z"))).toBe(13); // back to grow.since (Dec 9 08:00Z)
    expect(untilLossLookbackDays(live, Date.parse("2027-03-01T00:00:00Z"))).toBe(45);
    const { untilLoss: _u, ...noUntil } = live;
    expect(untilLossLookbackDays(noUntil, Date.parse("2026-12-20T16:00:00Z"))).toBe(7);
  });
  test("the dead Dec 6 jumpy test is gone from the live rules", () => {
    expect(live.untilLoss?.jumpyTest).toBeUndefined();
  });
});
