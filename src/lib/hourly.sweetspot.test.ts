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

import { balanceShareOf } from "./hourly";
describe("bets as a share of the balance (Dec 12, the owner)", () => {
  const loss = [{ ticker: "KXBTCD-26DEC1212-T47999.99", profitCents: -34096, openedAt: "2026-12-12T16:45:12Z" }];
  const win = (h: number) => ({ ticker: "KXBTCD-26DEC12-T2", profitCents: 300, openedAt: `2026-12-12T${h}:45:00Z` });
  it("by hour type", () => {
    expect(balanceShareOf(cfg, false, 0.45, [])).toEqual({ share: 0.2, kind: "Sweet spot" });
    expect(balanceShareOf(cfg, false, 0.45, loss)).toEqual({ share: 0.07, kind: "Sweet spot after a loss" });
    expect(balanceShareOf(cfg, false, 0.45, [...loss, win(17), win(18), win(19)])?.share).toBe(0.2);
    expect(balanceShareOf(cfg, false, 0.3, loss)?.kind).toBe("Still");
    expect(balanceShareOf(cfg, true, 0.6, [])?.kind).toBe("Mild");
    expect(balanceShareOf(cfg, true, 0.9, [])?.kind).toBe("Choppy");
    expect(balanceShareOf(cfg, true, 1.5, [])?.kind).toBe("Wild");
    expect(balanceShareOf(cfg, true, null, [])?.kind).toBe("Wild");
  });
  it("is validated", () => {
    const bad = (b: unknown) => hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, balanceShare: b } });
    expect(bad({ sweetSpot: 0.9, sweetSpotComeback: 0.07, still: 0.1, mild: 0.1, choppy: 0.1, wild: 0.1 })).toBeNull();
    expect(bad({ sweetSpot: 0.2 })).toBeNull();
  });
  it("the safety stop starts fresh after this morning's loss", () => {
    expect(raw.drawdownStop.since).toBe("2026-12-24T12:20:00Z"); // owner: "Yes" to $0.25 only and the stop starting fresh, Dec 24 4:20 AM PT
  });
});

import { boostFlatCents, boostShareOf } from "./hourly";
describe("2-day 50% boost, Sweet spot and Wild (Dec 12, the owner)", () => {
  const now = Date.parse("2026-12-13T12:00:00Z");
  const loss = [{ ticker: "KXBTCD-26DEC1212-T47999.99", profitCents: -34096, openedAt: "2026-12-12T16:45:12Z" }];
  const wins = [17, 18, 19].map((h) => ({ ticker: "KXBTCD-26DEC12-T2", profitCents: 150, openedAt: `2026-12-12T${h}:45:00Z` }));
  it("50% in Sweet spot and Wild hours only", () => {
    expect(boostShareOf(cfg, false, 0.45, [], now)).toEqual({ share: 0.5, kind: "Sweet spot" });
    expect(boostShareOf(cfg, true, 1.5, [], now)).toEqual({ share: 0.5, kind: "Wild" });
    expect(boostShareOf(cfg, false, 0.3, [], now)).toEqual({ share: 0.25, kind: "Still" }); // Dec 14: Still gets the flat $100 too
    expect(boostShareOf(cfg, true, 0.6, [], now)).toBeNull(); // Mild
    expect(boostShareOf(cfg, true, 0.9, [], now)).toBeNull(); // Choppy
    expect(boostShareOf(cfg, true, null, [], now)).toBeNull(); // unreadable width
  });
  it("Sweet spot keeps 50% during the after-a-loss pause; Wild waits for 3 wins in a row", () => {
    expect(boostShareOf(cfg, false, 0.45, loss, now)).toEqual({ share: 0.5, kind: "Sweet spot after a loss" });
    expect(boostShareOf(cfg, true, 1.5, loss, now)).toBeNull();
    expect(boostShareOf(cfg, false, 0.3, loss, now)).toEqual({ share: 0.25, kind: "Still" }); // Still keeps it after a loss
    expect(boostShareOf(cfg, true, 1.5, [...loss, ...wins], now)?.share).toBe(0.5);
  });
  it("no longer ends on Dec 14 (Dec 13, the owner: always that rule); an earlier `until` still ends it", () => {
    expect(boostShareOf(cfg, false, 0.45, [], Date.parse("2026-12-14T21:45:00Z"))?.share).toBe(0.5);
    expect(boostShareOf(cfg, true, 1.5, [], Date.parse("2027-06-01T00:00:00Z"))?.share).toBe(0.5);
    const u = cfg.untilLoss!, ended = { ...cfg, untilLoss: { ...u, balanceShare: { ...u.balanceShare!, boost: { ...u.balanceShare!.boost!, until: "2026-12-14T21:45:00Z" } } } };
    expect(boostShareOf(ended, false, 0.45, [], Date.parse("2026-12-14T21:45:00Z"))).toBeNull();
  });
  it("flat $100 in a boosted hour while the cash covers it, else the 50% share (Dec 13, the owner)", () => {
    expect(cfg.untilLoss!.balanceShare!.boost!.cents).toBe(10000);
    expect(boostFlatCents(cfg, 19171)).toBe(10000);
    expect(boostFlatCents(cfg, 100000)).toBe(10000);
    expect(boostFlatCents(cfg, 10000)).toBe(10000);
    expect(boostFlatCents(cfg, 9999)).toBeNull();
    const bad = (cents: unknown) => hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, balanceShare: { ...raw.hourlyFav.untilLoss.balanceShare, boost: { ...raw.hourlyFav.untilLoss.balanceShare.boost, cents } } } });
    expect(bad(40000)).toBeNull();
    expect(bad(0)).toBeNull();
  });
  it("Still 25%, Mild and Choppy 15% of the balance (Mild lowered Dec 13 PM after a $52 loss, the owner)", () => {
    expect(balanceShareOf(cfg, false, 0.3, [])).toEqual({ share: 0.25, kind: "Still" });
    expect(balanceShareOf(cfg, true, 0.6, [])).toEqual({ share: 0.15, kind: "Mild" });
    expect(balanceShareOf(cfg, true, 0.9, [])).toEqual({ share: 0.15, kind: "Choppy" });
  });
});
