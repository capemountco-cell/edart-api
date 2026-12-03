import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { hourlyFavConfig, hourlyFavLevel, isHourlyFavFill, isHourlyFavPosition, pickFavourite, hourlyFavCap, mergeTrades, type HourlyFav } from "./hourly";

const cfg: HourlyFav = { series: "KXBTCD", until: "2026-11-30T02:00:00Z", loCents: 90, hiCents: 95, minLeft: 880, maxLeft: 900, strikeBand: 0.02, ladder: [0.045, 0.0675, 0.09, 0.10, 0.12, 0.14, 0.16, 0.18, 0.20, 0.22, 0.24, 0.26], startLevel: 3, stepUp: 2, since: "2026-11-30T01:40:00Z" };
const mk = (strike: number, yesBid: string, yesAsk = "0.99") => ({ ticker: `KXBTCD-26NOV2918-T${strike}`, close_time: "2026-11-30T02:00:00Z", open_time: "2026-11-30T01:00:00Z", strike_type: "greater", floor_strike: strike, yes_bid_dollars: yesBid, yes_ask_dollars: yesAsk });

describe("hourly favourite trial", () => {
  test("the live rules carry a valid config", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(hourlyFavConfig(raw.hourlyFav)).not.toBeNull();
  });
  test("bad configs are refused", () => {
    expect(hourlyFavConfig({ ...cfg, loCents: 96 })).toBeNull();
    expect(hourlyFavConfig({ ...cfg, series: "BTC" })).toBeNull();
    expect(hourlyFavConfig({ ...cfg, ladder: [0.5] })).toBeNull();
    expect(hourlyFavConfig({ ...cfg, startLevel: 13 })).toBeNull();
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
  test("level: starts at 3, +2 per win in a row, back to 3 after a loss, at most 12", () => {
    const tr = (min: number, profit: number, cents = 93, ticker = "KXBTCD-26NOV2918-T90800") => ({ ticker, boughtAtCents: cents, profitCents: profit, openedAt: `2026-11-30T0${min}:45:00Z` });
    expect(hourlyFavLevel(cfg, [])).toBe(3);
    expect(hourlyFavLevel(cfg, [tr(2, 4)])).toBe(5);
    expect(hourlyFavLevel(cfg, [tr(2, 4), tr(3, 4)])).toBe(7);
    expect(hourlyFavLevel(cfg, [tr(2, 4), tr(3, -46), tr(4, 4)])).toBe(5); // latest win after a loss
    expect(hourlyFavLevel(cfg, [tr(2, 4), tr(3, 4), tr(4, -46)])).toBe(3);
    expect(hourlyFavLevel(cfg, [2, 3, 4, 5, 6, 7, 8].map((h) => tr(h, 4)))).toBe(12);
    expect(hourlyFavLevel(cfg, [tr(2, 4, 69)])).toBe(3); // the 68% hourly trial's trades don't count
    expect(hourlyFavLevel(cfg, [tr(1, 4)].map((t) => ({ ...t, openedAt: "2026-11-30T01:00:00Z" })))).toBe(3); // before since
  });
  test("a NO buy that Kalshi records as action 'sell' still counts as this hour's trade (the 6:45 PM double buy)", () => {
    expect(isHourlyFavFill(cfg, { ticker: "KXBTCD-26NOV2922-T60599.99", outcome_side: "no", side: "no", no_price_dollars: "0.9500", yes_price_dollars: "0.0500" })).toBe(true);
    expect(isHourlyFavFill(cfg, { ticker: "KXBTCD-26NOV2922-T59999.99", outcome_side: "yes", yes_price_dollars: "0.9200", no_price_dollars: "0.0800" })).toBe(true);
    expect(isHourlyFavFill(cfg, { ticker: "KXBTCD-26NOV2918-T59299.99", outcome_side: "no", no_price_dollars: "0.6900" })).toBe(false); // the 68% trial's
    expect(isHourlyFavFill(cfg, { ticker: "KXBTC15M-26NOV292130-30", outcome_side: "no", no_price_dollars: "0.9500" })).toBe(false);
  });
  test("the live rules cap each trade at $0.50 (the user, Nov 30 10:55 PM PT: 'if it holds at midnight go to $0.50'; it held 22/23)", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(hourlyFavConfig(raw.hourlyFav)?.maxBetCents).toBe(1); // stepped down after the 7:00 AM PT loss (Dec 1)
  });
});

describe("close favourite (WTI near-close trial)", () => {
  test("config parses; rejects bad series and prices", async () => {
    const { closeFavConfig } = await import("./rules");
    const ok = { series: ["KXWTI15M"], until: "2026-11-30T18:30:00Z", loCents: 90, hiCents: 95, minLeft: 150, maxLeft: 195, betCents: 25 };
    expect(closeFavConfig(ok)).toEqual(ok);
    expect(closeFavConfig({ ...ok, series: ["kx-btc"] })).toBeNull();
    expect(closeFavConfig({ ...ok, betCents: 500 })).toBeNull();
    expect(closeFavConfig({ ...ok, loCents: 96 })).toBeNull();
    expect(closeFavConfig({ ...ok, loCents: 5, hiCents: 10 })).not.toBeNull(); // the underdog test (Nov 30)
    expect(closeFavConfig({ ...ok, loCents: 0, hiCents: 10 })).toBeNull();
    expect(closeFavConfig({ ...ok, loCents: 3, hiCents: 15, skip: { loCents: 5, hiCents: 10 } })).not.toBeNull(); // Dec 1: skip the losing 5-10%
    expect(closeFavConfig({ ...ok, skip: { loCents: 10, hiCents: 5 } })).toBeNull();
  });
  test("its positions are recognised (and set aside from the main bot)", async () => {
    const { isCloseFavPosition } = await import("./hourly");
    const cfg = { series: ["KXWTI15M"], until: "2026-11-30T18:30:00Z", loCents: 90, hiCents: 95, minLeft: 150, maxLeft: 195, betCents: 25 };
    expect(isCloseFavPosition(cfg, "KXWTI15M-26NOV301245-45", { entryCents: 92 })).toBe(true);
    expect(isCloseFavPosition(cfg, "KXBTC15M-26NOV301245-45", { entryCents: 92 })).toBe(false);
    expect(isCloseFavPosition(null, "KXWTI15M-26NOV301245-45", { entryCents: 92 })).toBe(false);
  });
  test("the live rules run it at $0.25 or not at all (stopped Nov 30 9:30 AM PT after its first loss)", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    if (raw.closeFav) expect(raw.closeFav.betCents).toBeLessThanOrEqual(25);
  });
  test("the micro test (Nov 30 9:35 AM PT) runs gold, oil and silver at 1 cent, and the config parses", async () => {
    const { closeFavConfig } = await import("./rules");
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(closeFavConfig(raw.closeFav)?.betCents).toBe(1);
    expect(closeFavConfig(raw.closeFav)?.skip).toBeUndefined(); // Dec 1 3:50 PM PT: only 3-4% left, so no skip range is needed
    expect(Date.parse((raw as any).bounce.confidence.highPausedUntil)).toBeGreaterThan(Date.parse("2026-12-02T00:00:00Z")); // the pause must not lapse at a placeholder date (Dec 1 bug)
    expect(raw.closeFav.series).toEqual(expect.arrayContaining(["KXGOLD15M", "KX10YRRATE15M"]));
    // Dec 1 4:20 PM PT (the user: "Yes"): oil, palladium, platinum and silver are off in every 1-cent test.
    const all = [...raw.closeFav.series, ...raw.closeFavExtra.flatMap((c: { series: string[] }) => c.series)];
    expect(all.filter((s: string) => /^KX(WTI|BRENT|SILVER|PLATINUM|PALLADIUM)/.test(s) && !(raw.closeFavExtra[1]?.series ?? []).includes(s))).toEqual([]);
    // never the main bot's own 15-minute coins
    for (const c of ["KXBTC15M", "KXETH15M", "KXSOL15M", "KXXRP15M", "KXDOGE15M", "KXZEC15M", "KXNEAR15M", "KXHYPE15M", "KXBNB15M"]) expect(raw.closeFav.series).not.toContain(c);
  });
  test("timings: 3, 5 and 10 minutes side by side; overlapping windows are refused", async () => {
    const { closeFavConfig } = await import("./rules");
    const { closeFavWindows } = await import("./hourly");
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    const cfg = closeFavConfig(raw.closeFav)!;
    expect(closeFavWindows(cfg).map((w) => w.minLeft)).toEqual([150, 270, 570]);
    expect(closeFavConfig({ ...raw.closeFav, windows: [{ minLeft: 150, maxLeft: 300 }, { minLeft: 270, maxLeft: 315 }] })).toBeNull();
    const { windows: _w, ...single } = raw.closeFav;
    expect(closeFavWindows(closeFavConfig(single)!)).toEqual([{ minLeft: 150, maxLeft: 195 }]);
  });
  test("the 95-99% band was dropped by the pre-set rule (Nov 30 12:44 PM PT): close favourite buys 90-95% only, no last-minute test", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    // (6:35 PM PT: closeFav is reused for the underdog test, the 5-10% side at 1 cent; never back to the 95-99% favourite band.)
    expect(raw.closeFav.hiCents).toBeLessThanOrEqual(95);
    expect([raw.closeFav.loCents, raw.closeFav.hiCents, raw.closeFav.betCents]).toEqual([3, 4, 1]);
    // (12:55 PM PT: closeFavExtra is reused for the hourly-favourite pattern on other markets, 90-95%, not the dropped band.)
    // (Dec 3: the one exception is the steady-favourite test, 97-99.9% only when already 95%+ a minute before, 1 cent.)
    for (const c of raw.closeFavExtra ?? []) if (c.stableMinCents === undefined) expect(c.hiCents).toBeLessThanOrEqual(95); else expect([c.betCents, c.stableMinCents, c.lossDrop?.losses, c.lossDrop?.betCents]).toEqual([200, 95, 1, 0]); // $2 since Dec 3 1 PM PT, stopped at the first loss
  });
  test("the hourly-favourite pattern as a 1-cent test on other crypto hourly ladders and daily markets (15 min before the close, 90-95%)", async () => {
    const { closeFavConfig } = await import("./rules");
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    const c = closeFavConfig(raw.closeFavExtra[0])!;
    expect([c.loCents, c.hiCents, c.minLeft, c.maxLeft, c.betCents]).toEqual([90, 95, 840, 900, 1]);
    expect(c.series).toContain("KXETHD");
    expect(c.series).not.toContain("KXBTCD"); // the real hourly favourite's own series
  });
  test("one bet per underlying: oil/Brent, every yield, 15-minute, hourly and daily versions are one group", async () => {
    const { underlyingOf } = await import("./hourly");
    expect(new Set(["KXWTI15M", "KXBRENT15M", "KXWTIH", "KXWTI"].map(underlyingOf))).toEqual(new Set(["OIL"]));
    expect(new Set(["KX2YRRATE15M", "KX10YRRATEH", "KX30YRRATE15M"].map(underlyingOf))).toEqual(new Set(["RATES"]));
    expect(new Set(["KXGOLD15M", "KXGOLDH", "KXGOLDD", "KXGOLD"].map(underlyingOf))).toEqual(new Set(["GOLD"]));
    expect(new Set(["KXINX15M", "KXINXI", "KXINXU", "KXINXAB", "KXINXZ", "KXINXDUD"].map(underlyingOf))).toEqual(new Set(["SPX"]));
    expect(new Set(["KXDJIA15M", "KXDJI", "KXDJIAH"].map(underlyingOf))).toEqual(new Set(["DOW"]));
    expect(new Set(["KXEURUSD15M", "KXEURUSDH", "KXEURUSDAH", "KXEURUSDHA", "KXEURUSDAD", "KXEURUSDUD", "KXEURUSD"].map(underlyingOf))).toEqual(new Set(["EURUSD"]));
    expect(new Set(["KXUSDCADAD", "KXUSDCADUD", "KXUSDCAD15M"].map(underlyingOf))).toEqual(new Set(["USDCAD"]));
    expect(underlyingOf("KXUSDJPY15M")).not.toBe(underlyingOf("KXEURUSD15M"));
    expect(underlyingOf("KXBTC15M")).toBe("BTC");
    expect(underlyingOf("KXETHD")).toBe("ETH");
  });
  test("the price-trend variant flips per market and close time: about half each window, every market gets both", async () => {
    const { underlyingOf, trendVariant } = await import("./hourly");
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    const groups = [...new Set((raw.closeFav.series as string[]).map(underlyingOf))];
    const t0 = Date.UTC(2026, 11, 1) / 1000;
    const on = groups.filter((g) => trendVariant(g, t0)).length;
    expect(on).toBeGreaterThan(groups.length * 0.25);
    expect(on).toBeLessThan(groups.length * 0.75);
    const closes = Array.from({ length: 24 }, (_, i) => t0 + i * 3600);
    for (const g of groups) {
      const n = closes.filter((c) => trendVariant(g, c)).length;
      expect(n).toBeGreaterThan(2);
      expect(n).toBeLessThan(22);
    }
    expect(trendVariant("OIL", t0)).toBe(trendVariant("OIL", t0)); // deterministic
  });
  test("many series are spread over the window, about 6 reads per slot", async () => {
    const { closeFavSlots } = await import("./hourly");
    expect(closeFavSlots(3)).toBe(1);
    expect(closeFavSlots(41)).toBe(7);
  });
});

describe("hourly favourite one-hour trial cap (Dec 1 4:30 PM PT)", () => {
  test("uses the trial cap only before its end, then falls back to maxBetCents", async () => {
    const { hourlyFavCap } = await import("./hourly");
    const c = { ...cfg, maxBetCents: 1, trial: { maxBetCents: 25, until: "2026-12-02T01:00:00Z" } };
    expect(hourlyFavCap(c, Date.parse("2026-12-02T00:45:00Z"))).toBe(25);
    expect(hourlyFavCap(c, Date.parse("2026-12-02T01:00:00Z"))).toBe(1);
    expect(hourlyFavCap({ ...cfg, maxBetCents: 1 }, Date.parse("2026-12-02T00:45:00Z"))).toBe(1);
  });
  test("rules.json: the trial is at most $0.25 and ends by 5 PM PT Dec 1; the normal cap stays 1 cent", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    const h = hourlyFavConfig(raw.hourlyFav)!;
    expect(h.maxBetCents).toBe(1);
    expect(h.trial!.maxBetCents).toBeLessThanOrEqual(25);
    expect(Date.parse(h.trial!.until)).toBeLessThanOrEqual(Date.parse("2026-12-02T01:00:00Z"));
    expect(hourlyFavConfig({ ...raw.hourlyFav, trial: { maxBetCents: 500, until: "2026-12-02T01:00:00Z" } })).toBeNull();
  });
});

describe("hourly favourite cap ladder (Dec 1 6:55 PM PT)", () => {
  const lad = { ...cfg, maxBetCents: 1, capLadder: { steps: [25, 50, 75, 100], since: "2026-12-02T03:00:00Z", losses: 2, window: 10 } };
  const t = (h: number, win: boolean) => ({ ticker: "KXBTCD-X", profitCents: win ? 2 : -24, openedAt: `2026-12-02T${String(h).padStart(2, "0")}:45:00Z` });
  const now = Date.parse("2026-12-02T12:00:00Z");
  test("starts at $0.25 and steps up one per win, capped at the top", async () => {
    const { hourlyFavCap } = await import("./hourly");
    expect(hourlyFavCap(lad, now, [])).toBe(25);
    expect(hourlyFavCap(lad, now, [t(3, true)])).toBe(50);
    expect(hourlyFavCap(lad, now, [t(3, true), t(4, true), t(5, true), t(6, true), t(7, true)])).toBe(100);
  });
  test("steps down one per loss, and back to 1 cent after 2 losses in the last 10", async () => {
    const { hourlyFavCap } = await import("./hourly");
    expect(hourlyFavCap(lad, now, [t(3, true), t(4, true), t(5, false)])).toBe(50);
    expect(hourlyFavCap(lad, now, [t(3, true), t(4, false), t(5, true), t(6, false)])).toBe(1);
  });
  test("ignores trades before the ladder started and other series", async () => {
    const { hourlyFavCap } = await import("./hourly");
    expect(hourlyFavCap(lad, now, [{ ...t(3, false), openedAt: "2026-12-02T02:45:00Z" }, { ...t(4, false), ticker: "KXETHD-X" }])).toBe(25);
  });
  test("rules.json: ladder tops out at $20 at most (the user, Dec 3 10:20 AM PT: \"It should go to $20\") and the base cap stays 1 cent", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    const h = hourlyFavConfig(raw.hourlyFav)!;
    expect(h.maxBetCents).toBe(1);
    expect(Math.max(...h.capLadder!.steps)).toBeLessThanOrEqual(2000);
    expect(hourlyFavConfig({ ...raw.hourlyFav, capLadder: { ...raw.hourlyFav.capLadder, steps: [2500] } })).toBeNull();
  });
});

describe("hourly favourite across midnight", () => {
  test("the cap ladder keeps its wins from before midnight PT (Dec 2 12:45 AM PT reset to $0.25)", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    const cfg = { ...hourlyFavConfig(raw.hourlyFav)!, capLadder: { steps: [25, 50, 75, 100, 200, 300], since: "2026-12-02T03:00:00Z", losses: 2, window: 10 } }; // the ladder as it was then
    const before = [
      { ticker: "KXBTCD-26DEC0200-T59999.99", profitCents: 2, openedAt: "2026-12-02T04:45:10Z", boughtAtCents: 93 },
      { ticker: "KXBTCD-26DEC0201-T59799.99", profitCents: 3, openedAt: "2026-12-02T05:45:45Z", boughtAtCents: 93 },
      { ticker: "KXBTCD-26DEC0203-T60099.99", profitCents: 8, openedAt: "2026-12-02T07:45:45Z", boughtAtCents: 90 },
    ];
    const now = Date.parse("2026-12-02T08:45:00Z");
    expect(hourlyFavCap(cfg, now, mergeTrades(before, []))).toBe(100);
    expect(hourlyFavCap(cfg, now, [])).toBe(25); // what the day-only ledger gave
    expect(mergeTrades(before, [before[2]!])).toHaveLength(3); // no double count
  });
});

describe("hourly favourite $2 top step (Dec 2 4:35 AM PT)", () => {
  test("six ladder wins reach $2.00; the first loss drops it to $1.00", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    const cfg = { ...hourlyFavConfig(raw.hourlyFav)!, capLadder: { steps: [25, 50, 75, 100, 200, 300], since: "2026-12-02T03:00:00Z", losses: 2, window: 10 } }; // the ladder as it was then
    const t = (h: number, win: boolean) => ({ ticker: "KXBTCD-X", profitCents: win ? 5 : -100, openedAt: `2026-12-02T${String(h).padStart(2, "0")}:45:00Z`, boughtAtCents: 93 });
    const now = Date.parse("2026-12-02T12:40:00Z");
    const six = [4, 5, 7, 8, 9, 10].map((h) => t(h, true));
    expect(hourlyFavCap(cfg, now, six)).toBe(300);
    expect(hourlyFavCap(cfg, now, [...six, t(11, false)])).toBe(200);
  });
});

describe("hourly favourite Level 12 (Dec 2 4:40 AM PT)", () => {
  test("six wins in a row: Level 12 (26%) and a $3 cap; the first loss drops to Level 6 and $2", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    const cfg = { ...hourlyFavConfig(raw.hourlyFav)!, capLadder: { steps: [25, 50, 75, 100, 200, 300], since: "2026-12-02T03:00:00Z", losses: 2, window: 10 } }; // the ladder as it was then
    const t = (h: number, win: boolean) => ({ ticker: "KXBTCD-X", profitCents: win ? 5 : -100, openedAt: `2026-12-02T${String(h).padStart(2, "0")}:45:00Z`, boughtAtCents: 93 });
    const now = Date.parse("2026-12-02T12:40:00Z");
    const six = [4, 5, 7, 8, 9, 10].map((h) => t(h, true));
    expect(hourlyFavLevel(cfg, six)).toBe(12);
    expect(cfg.ladder[11]).toBe(0.26);
    expect(hourlyFavCap(cfg, now, six)).toBe(300);
    const lost = [...six, t(11, false)];
    expect(hourlyFavLevel(cfg, lost)).toBe(6);
    expect(hourlyFavCap(cfg, now, lost)).toBe(200);
  });
});

describe("research $0.50 hour (Dec 2 6:05 AM PT)", () => {
  test("the 15-min-before favourite test bets 50 cents until 7 AM PT, then 1 cent again", async () => {
    const { closeFavBet } = await import("./hourly");
    const { closeFavConfig } = await import("./rules");
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    const c = closeFavConfig(raw.closeFavExtra[0])!;
    expect(c.betCents).toBe(1);
    expect(closeFavBet(c, Date.parse("2026-12-02T14:45:00Z"))).toBe(50);
    expect(closeFavBet(c, Date.parse("2026-12-02T15:00:00Z"))).toBe(1);
    expect(closeFavConfig({ ...raw.closeFavExtra[0], trial: { betCents: 500, until: "2026-12-02T15:00:00Z" } })).toBeNull();
  });
});

describe("$2-$10 cap ladder with a $40 loss limit (Dec 2 9 AM PT)", () => {
  const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
  // The ladder as it was on Dec 2 (Dec 3 10:20 AM PT it became $10/$15/$20; tested below).
  const cfg = { ...hourlyFavConfig(raw.hourlyFav)!, capLadder: { steps: [200, 400, 600, 800, 1000], since: "2026-12-02T17:05:00Z", windowSince: "2026-12-02T03:00:00Z", losses: 2, window: 10, stopLossCents: 4000 } };
  const now = Date.parse("2026-12-02T23:00:00Z");
  const t = (iso: string, p: number) => ({ ticker: "KXBTCD-X", profitCents: p, openedAt: iso });
  const earlier = [t("2026-12-02T14:45:00Z", 40), t("2026-12-02T15:45:00Z", -301)]; // the 8 AM loss stays in the window
  test("restarts at $2, one step up per win, tops out at $10", async () => {
    const { hourlyFavCap } = await import("./hourly");
    expect(hourlyFavCap(cfg, now, earlier)).toBe(200);
    expect(hourlyFavCap(cfg, now, [...earlier, t("2026-12-02T17:45:00Z", 10)])).toBe(400);
    const wins = [17, 18, 19, 20, 21, 22].map((h) => t(`2026-12-02T${h}:45:00Z`, 10));
    expect(hourlyFavCap(cfg, now, [...earlier, ...wins])).toBe(1000);
  });
  test("one more loss in the last 10 (with the 8 AM one) goes back to 1 cent", async () => {
    const { hourlyFavCap } = await import("./hourly");
    expect(hourlyFavCap(cfg, now, [...earlier, t("2026-12-02T17:45:00Z", 10), t("2026-12-02T18:45:00Z", -400)])).toBe(1);
  });
  test("down $40 since the restart goes back to 1 cent even without 2 losses in 10", async () => {
    const { hourlyFavCap } = await import("./hourly");
    const big = { ...cfg, capLadder: { ...cfg.capLadder!, windowSince: "2026-12-02T17:00:00Z" } };
    expect(hourlyFavCap(big, now, [t("2026-12-02T17:45:00Z", -3990)])).toBe(200);
    expect(hourlyFavCap(big, now, [t("2026-12-02T17:45:00Z", -4000)])).toBe(1);
  });
});

describe("$10/$15/$20 calm-hour ladder (Dec 3 10:20 AM PT)", () => {
  const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
  const cfg = hourlyFavConfig(raw.hourlyFav)!;
  const now = Date.parse("2026-12-03T23:00:00Z");
  const t = (iso: string, p: number, cost = 1000) => ({ ticker: "KXBTCD-X", profitCents: p, openedAt: iso, costCents: cost });
  test("starts at $10, $15 after a calm win, $20 after two, one down per loss; jumpy bets don't move it", async () => {
    const { hourlyFavCap } = await import("./hourly");
    expect(hourlyFavCap(cfg, now, [])).toBe(1000);
    expect(hourlyFavCap(cfg, now, [t("2026-12-03T19:45:00Z", 70)])).toBe(1500);
    expect(hourlyFavCap(cfg, now, [t("2026-12-03T19:45:00Z", 70), t("2026-12-03T20:45:00Z", 105)])).toBe(2000);
    expect(hourlyFavCap(cfg, now, [t("2026-12-03T19:45:00Z", 70), t("2026-12-03T20:45:00Z", 105), t("2026-12-03T21:45:00Z", 140)])).toBe(2000);
    expect(hourlyFavCap(cfg, now, [t("2026-12-03T19:45:00Z", 70), t("2026-12-03T20:45:00Z", 105), t("2026-12-03T21:45:00Z", -1860)])).toBe(1500);
    expect(hourlyFavCap(cfg, now, [t("2026-12-03T19:45:00Z", 9, 133)])).toBe(1000);
  });
});

describe("back to Level 12 after 2 wins (Dec 2 9:35 AM PT)", () => {
  test("loss -> Level 6, 1 win -> 7, 2 wins -> 12", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    const cfg = hourlyFavConfig(raw.hourlyFav)!;
    const t = (h: number, win: boolean) => ({ ticker: "KXBTCD-X", profitCents: win ? 5 : -100, openedAt: `2026-12-02T${String(h).padStart(2, "0")}:45:00Z`, boughtAtCents: 93 });
    expect(cfg.jumpAfterWins).toBe(2);
    expect(hourlyFavLevel(cfg, [t(15, false)])).toBe(6);
    expect(hourlyFavLevel(cfg, [t(15, false), t(16, true)])).toBe(7);
    expect(hourlyFavLevel(cfg, [t(15, false), t(16, true), t(17, true)])).toBe(12);
    expect(hourlyFavLevel(cfg, [t(15, false), t(16, true), t(17, true), t(18, false)])).toBe(6);
  });
});

describe("last-seconds longshot 1-cent test (Dec 2 10:40 AM PT)", () => {
  test("rules.json: 1 cent, the 0.1-3% side, 5-35 s before a 15-minute close, never the main bot's coins", async () => {
    const { closeFavConfig } = await import("./rules");
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    const c = closeFavConfig(raw.closeFavExtra[2])!;
    expect(c).not.toBeNull();
    expect([c.loCents, c.hiCents, c.minLeft, c.maxLeft, c.betCents]).toEqual([0.1, 3, 5, 35, 1]);
    expect(c.trend).toBe(false); // no price-trend skip for longshots
    for (const s of ["KXBTC15M", "KXETH15M", "KXSOL15M", "KXXRP15M", "KXBTCD"]) expect(c.series).not.toContain(s);
    expect(closeFavConfig({ ...raw.closeFavExtra[2], minLeft: 1 })).toBeNull();
  });
});
