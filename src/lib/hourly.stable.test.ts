import { describe, expect, it } from "vitest";
import { priceMinuteAgo, type Candle } from "./hourly";
import { closeFavConfig } from "./rules";

const now = Date.parse("2026-12-03T15:29:50Z");
const c = (endIso: string, yb: string, ya: string): Candle => ({ end_period_ts: Date.parse(endIso) / 1000, yes_bid: { close_dollars: yb }, yes_ask: { close_dollars: ya } });

describe("steady-favourite filter", () => {
  it("reads the side's price from the last candle that ended 55+ s ago", () => {
    const cs = [c("2026-12-03T15:28:00Z", "0.0300", "0.0400"), c("2026-12-03T15:29:00Z", "0.1000", "0.1200"), c("2026-12-03T15:30:00Z", "0.0100", "0.0200")];
    // 15:29:00 ended 50 s ago (too recent); 15:28:00 ended 110 s ago.
    expect(priceMinuteAgo(cs, "no", now)).toBe(97);
    expect(priceMinuteAgo(cs, "yes", now)).toBe(4);
    expect(priceMinuteAgo([], "no", now)).toBeNull();
  });
  it("accepts stableMinCents and a 99.9% top, rejects bad values", () => {
    const base = { series: ["KXGOLD15M"], until: "2026-12-10T08:00:00Z", loCents: 97, hiCents: 99.9, minLeft: 5, maxLeft: 35, betCents: 1, trend: false };
    expect(closeFavConfig({ ...base, stableMinCents: 95 })?.stableMinCents).toBe(95);
    expect(closeFavConfig({ ...base, stableMinCents: 0 })).toBeNull();
    expect(closeFavConfig({ ...base, hiCents: 100 })).toBeNull();
  });
});

describe("steady-favourite at $1, back to 1c after 3 losses in a row (Dec 3 10:40 AM PT)", () => {
  it("bets $1 until 3 losses in a row since lossDrop.since, then 1c; a win restarts", async () => {
    const { closeFavBet } = await import("./hourly");
    const cfg = closeFavConfig({ series: ["KXGOLD15M", "KXEURUSD15M"], until: "2026-12-10T08:00:00Z", loCents: 97, hiCents: 99.9, minLeft: 5, maxLeft: 35, betCents: 100, trend: false, stableMinCents: 95, lossDrop: { losses: 3, betCents: 1, since: "2026-12-03T18:45:00Z" } })!;
    const t = (min: number, p: number, tk = "KXGOLD15M-X", at = 99) => ({ ticker: tk, boughtAtCents: at, profitCents: p, openedAt: new Date(Date.parse("2026-12-03T19:00:00Z") + min * 60000).toISOString() });
    const now = Date.parse("2026-12-03T23:00:00Z");
    expect(closeFavBet(cfg, now, [])).toBe(100);
    expect(closeFavBet(cfg, now, [t(0, -100), t(15, -100)])).toBe(100);
    expect(closeFavBet(cfg, now, [t(0, -100), t(15, -100), t(30, -99, "KXEURUSD15M-Y")])).toBe(1);
    expect(closeFavBet(cfg, now, [t(0, -100), t(15, -100), t(30, -99), t(45, 1)])).toBe(100);
    expect(closeFavBet(cfg, now, [t(0, -100), t(15, -100), t(30, -1, "KXGOLD15M-Z", 2)])).toBe(100); // a 2% longshot isn't this test
  });
});

describe("steady-favourite size ladder", () => {
  it("tries each size in turn, and lossDrop still wins", async () => {
    const { closeFavBet } = await import("./hourly");
    const cfg = { series: ["KXGOLD15M"], until: "2026-12-10T08:00:00Z", loCents: 97, hiCents: 99.9, minLeft: 5, maxLeft: 35, betCents: 100, sizeLadder: [1, 10, 25, 50, 100], lossDrop: { losses: 3, betCents: 1, since: "2026-12-03T18:45:00Z" } };
    const now = Date.parse("2026-12-03T21:00:00Z");
    expect([0, 1, 2, 3, 4, 5].map((k) => closeFavBet(cfg, now, [], k))).toEqual([1, 10, 25, 50, 100, 1]);
    const lost = (m: number) => ({ ticker: "KXGOLD15M-X" + m, boughtAtCents: 99, profitCents: -50, openedAt: new Date(now - m * 60000).toISOString() });
    expect(closeFavBet(cfg, now, [lost(1), lost(2), lost(3)], 4)).toBe(1);
  });
  it("the parser checks a ladder; live config is $2 a bet, stopped (0) after the first loss", async () => {
    const { closeFavBet } = await import("./hourly");
    const raw = JSON.parse((await import("node:fs")).readFileSync("src/lib/rules.json", "utf8")) as { closeFavExtra: Record<string, unknown>[] };
    const live = closeFavConfig(raw.closeFavExtra[3])!;
    expect(closeFavConfig({ ...raw.closeFavExtra[3], sizeLadder: [1, 10, 25, 50, 100] })?.sizeLadder).toEqual([1, 10, 25, 50, 100]);
    const at = Date.parse("2026-12-03T22:00:00Z");
    expect(closeFavBet(live, at, [])).toBe(200);
    expect(closeFavBet(live, at, [{ ticker: "KXGOLD15M-A", boughtAtCents: 99, profitCents: 1, openedAt: "2026-12-03T21:30:00Z" }])).toBe(200);
    expect(closeFavBet(live, at, [{ ticker: "KXGOLD15M-A", boughtAtCents: 99, profitCents: -200, openedAt: "2026-12-03T21:30:00Z" }])).toBe(0);
    expect(closeFavConfig({ ...raw.closeFavExtra[3], betCents: 250 })).toBeNull();
    expect(closeFavConfig({ ...raw.closeFavExtra[3], sizeLadder: [1, 150] })).toBeNull();
    expect(closeFavConfig({ ...raw.closeFavExtra[3], sizeLadder: [] })).toBeNull();
  });
});
