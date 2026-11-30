import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { hourlyFavConfig, isHourlyFavPosition, pickFavourite, type HourlyFav } from "./hourly";

const cfg: HourlyFav = { series: "KXBTCD", until: "2026-11-30T02:00:00Z", loCents: 90, hiCents: 95, minLeft: 880, maxLeft: 900, maxBetCents: 50, strikeBand: 0.02 };
const mk = (strike: number, yesBid: string, yesAsk = "0.99") => ({ ticker: `KXBTCD-26NOV2918-T${strike}`, close_time: "2026-11-30T02:00:00Z", open_time: "2026-11-30T01:00:00Z", strike_type: "greater", floor_strike: strike, yes_bid_dollars: yesBid, yes_ask_dollars: yesAsk });

describe("hourly favourite trial", () => {
  test("the live rules carry a valid config", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(hourlyFavConfig(raw.hourlyFav)).not.toBeNull();
  });
  test("bad configs are refused", () => {
    expect(hourlyFavConfig({ ...cfg, loCents: 96 })).toBeNull();
    expect(hourlyFavConfig({ ...cfg, series: "BTC" })).toBeNull();
    expect(hourlyFavConfig({ ...cfg, maxBetCents: 5000 })).toBeNull();
    expect(hourlyFavConfig(undefined)).toBeNull();
  });
  test("picks NO at 90-95% within 2% of spot, nearest the middle", () => {
    const spot = 90000;
    const ms = [mk(90500, "0.12"), mk(90800, "0.07"), mk(91000, "0.04"), mk(95000, "0.07")];
    // NO prices: 88 (out), 93 (in), 96 (out); 95000 is 5.5% away (out)
    expect(pickFavourite(cfg, ms, spot)?.m.floor_strike).toBe(90800);
    expect(pickFavourite(cfg, ms, spot)?.priceCents).toBe(93);
    expect(pickFavourite(cfg, ms, spot)?.side).toBe("no");
    expect(pickFavourite(cfg, [mk(90500, "0.12")], spot)).toBeNull();
  });
  test("picks YES when YES is the 90-95% favourite", () => {
    const p = pickFavourite(cfg, [mk(89000, "0.91", "0.92"), mk(90500, "0.12", "0.13")], 90000);
    expect(p?.side).toBe("yes");
    expect(p?.priceCents).toBe(92);
  });
  test("its positions are recognised so the main bot leaves them alone", () => {
    expect(isHourlyFavPosition(cfg, "KXBTCD-26NOV2918-T90800", { side: "down", entryCents: 93 })).toBe(true);
    expect(isHourlyFavPosition(cfg, "KXBTCD-26NOV2918-T90800", { side: "down", entryCents: 69 })).toBe(false); // hourly trial's own
    expect(isHourlyFavPosition(cfg, "KXBTC15M-26NOV292015-15", { side: "down", entryCents: 93 })).toBe(false);
    expect(isHourlyFavPosition(cfg, "KXBTCD-26NOV2918-T89000", { side: "up", entryCents: 92 })).toBe(true);
    expect(isHourlyFavPosition(cfg, "KXBTCD-26NOV2918-T89000", { side: "up", entryCents: 70 })).toBe(false);
    expect(isHourlyFavPosition(null, "KXBTCD-26NOV2918-T90800", { side: "down", entryCents: 93 })).toBe(false);
  });
});
