import { describe, expect, test, it } from "vitest";
import { readFileSync } from "node:fs";
import { dailyCapCents, comebackSmallCents, hourlyFavConfig, hourlyFavLevel, hourlyFavCap, ladderWidthPct, isCalmTestTrade, jumpyBet, oneBetCents, untilLossFraction, jumpyCentsNow, shareCapCents, jumpyChaseCap, jumpyWinStreak, winStreak, streakCapCents, type HourlyFav } from "./hourly";

const base: HourlyFav = { series: "KXBTCD", until: "2026-12-07T08:00:00Z", loCents: 90, hiCents: 95, minLeft: 840, maxLeft: 900, strikeBand: 0.02, ladder: [0.045, 0.0675, 0.09, 0.1, 0.12, 0.14, 0.16, 0.18, 0.2, 0.22, 0.24, 0.26], startLevel: 6, stepUp: 1, jumpAfterWins: 2, since: "2026-11-30T01:40:00Z", maxBetCents: 1,
  capLadder: { steps: [200, 400, 600, 800, 1000], since: "2026-12-02T17:05:00Z", windowSince: "2026-12-02T03:00:00Z", losses: 2, window: 10, stopLossCents: 4000 },
  calm: { maxWidthPct: 0.55, jumpyBetCents: 1, since: "2026-12-03T03:20:00Z" } };
// A ladder of YES mids around 60,000: `spread` dollars between the 90% and 10% strikes.
const ladder = (spread: number) => {
  const out = [];
  for (let k = 59000; k <= 61000; k += 50) {
    const z = (k - 60000) / (spread / 2.563); // 10%-90% = 2.563 sd
    const p = 100 / (1 + Math.exp(1.702 * z));
    const b = Math.max(0, p - 1) / 100, a = Math.min(100, p + 1) / 100;
    out.push({ ticker: `KXBTCD-26DEC0300-T${k - 0.01}`, close_time: "2026-12-03T05:00:00Z", open_time: "2026-12-03T04:00:00Z", strike_type: "greater", floor_strike: k - 0.01, yes_bid_dollars: b.toFixed(2), yes_ask_dollars: a.toFixed(2) });
  }
  return out;
};

describe("calm vs jumpy hour sizing (Dec 2 7:15 PM PT)", () => {
  test("the live rules carry the calm setting", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(hourlyFavConfig(raw.hourlyFav)?.calm).toEqual({ maxWidthPct: 0.55, jumpyBetCents: 10, since: "2026-12-03T03:20:00Z", jumpyWinCents: 100, jumpyMaxCents: 600, jumpySmallAfterWins: 10, jumpySince: "2026-12-04T05:05:00Z" });
  });
  test("bad calm settings are refused", () => {
    expect(hourlyFavConfig({ ...base, calm: { maxWidthPct: 0, jumpyBetCents: 1, since: base.calm!.since } })).toBeNull();
    expect(hourlyFavConfig({ ...base, calm: { maxWidthPct: 0.55, jumpyBetCents: 1, since: "x" } })).toBeNull();
  });
  test("ladder width: narrow vs wide", () => {
    const narrow = ladderWidthPct(ladder(240)); // 0.4% of 60,000
    const wide = ladderWidthPct(ladder(480)); // 0.8%
    expect(narrow).toBeGreaterThan(0.3); expect(narrow).toBeLessThan(0.5);
    expect(wide).toBeGreaterThan(0.7); expect(wide).toBeLessThan(0.9);
    expect(ladderWidthPct(ladder(240).slice(0, 3))).toBeNull();
  });
  test("1-cent jumpy bets stay out of the level and the cap ladder", () => {
    const big = (h: string, p: number) => ({ ticker: `KXBTCD-26DEC03${h}-T1`, boughtAtCents: 92, profitCents: p, openedAt: `2026-12-03T${h}:45:00Z`, costCents: 900 });
    const tiny = (h: string, p: number) => ({ ticker: `KXBTCD-26DEC03${h}-T1`, boughtAtCents: 92, profitCents: p, openedAt: `2026-12-03T${h}:45:00Z`, costCents: 0.93 });
    expect(isCalmTestTrade(base, tiny("04", -0.94))).toBe(true);
    expect(isCalmTestTrade(base, big("04", 80))).toBe(false);
    const trades = [big("01", 80), big("02", 80), tiny("04", -0.94), tiny("05", -0.94)];
    expect(hourlyFavLevel(base, trades)).toBe(12); // the two 1-cent losses don't break the streak
    expect(hourlyFavCap(base, Date.parse("2026-12-03T06:00:00Z"), trades)).toBe(600); // nor count as ladder losses
  });
});

describe("+1c retry after a miss (Dec 2 8:10 PM PT)", () => {
  test("live rules carry it; out-of-range refused", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(hourlyFavConfig(raw.hourlyFav)?.retryUpCents).toBe(1);
    expect(hourlyFavConfig({ ...base, retryUpCents: 5 })).toBeNull();
  });
});

describe("jumpy hours: win about 10c until 10 jumpy wins in a row, then 10c (Dec 3 8:15 AM PT)", () => {
  const cfg = { ...base, calm: { maxWidthPct: 0.55, jumpyBetCents: 10, since: "2026-12-03T03:20:00Z", jumpyWinCents: 10, jumpyMaxCents: 180, jumpySmallAfterWins: 10, jumpySince: "2026-12-03T16:20:00Z" } };
  it("sizes the bet to win about 10c, capped at $1.80, and drops to 10c after 10 wins", () => {
    expect(jumpyBet(cfg, 92, 0)).toBe(115);
    expect(jumpyBet(cfg, 95, 3)).toBe(180); // 190 capped
    expect(jumpyBet(cfg, 90, 9)).toBe(90);
    expect(jumpyBet(cfg, 92, 10)).toBe(10);
  });
  it("counts jumpy wins in a row since jumpySince; a loss restarts; calm-size bets don't count", () => {
    const t = (min: number, profit: number, cost: number) => ({ ticker: "KXBTCD-26DEC03-T1", boughtAtCents: 92, profitCents: profit, openedAt: new Date(Date.parse("2026-12-03T17:00:00Z") + min * 60000).toISOString(), costCents: cost });
    expect(jumpyWinStreak(cfg, [t(0, 10, 116), t(60, 9, 115), t(120, 1, 11)])).toBe(3);
    expect(jumpyWinStreak(cfg, [t(0, 10, 116), t(60, -115, 115), t(120, 9, 115)])).toBe(1);
    expect(jumpyWinStreak(cfg, [t(0, 10, 116), t(60, 70, 1000)])).toBe(1);
    expect(isCalmTestTrade(cfg, t(0, 10, 185))).toBe(true);
    expect(isCalmTestTrade(cfg, t(0, 10, 200))).toBe(false);
  });
});

describe("jumpy bet $6 ceiling (Dec 3 11:05 PM PT)", () => {
  it("live config bets up to $6 at 90-95% until 10 jumpy wins, then 10c", async () => {
    const { jumpyBet } = await import("./hourly");
    const raw = JSON.parse((await import("node:fs")).readFileSync("src/lib/rules.json", "utf8"));
    const c = hourlyFavConfig(raw.hourlyFav)!;
    expect(jumpyBet(c, 90, 0)).toBe(600); // 100c x 90/10 = 900, capped at 600
    for (const p of [92, 93, 95]) expect(jumpyBet(c, p, 0)).toBe(600);
    expect(jumpyBet(c, 93, 9)).toBe(600);
    expect(jumpyBet(c, 93, 10)).toBe(10);
  });
});

describe("one-off $6 bet (Dec 4 12:00 AM PT, the user: lift the cap for one bet)", () => {
  test("live rules: $6 for the hour closing 2:00 AM PT only", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    const cfg = hourlyFavConfig(raw.hourlyFav)!;
    // Dec 9 8:20 PM PT (the owner: "raise the next bid to $150"): $150 for the hour closing 9 PM PT only.
    expect(cfg.oneBet).toEqual({ close: "2026-12-10T05:00:00Z", cents: 15000 });
    expect(oneBetCents(cfg, Date.parse("2026-12-10T05:00:00Z") / 1000)).toBe(15000);
    expect(oneBetCents(cfg, Date.parse("2026-12-10T04:00:00Z") / 1000)).toBeNull();
    expect(oneBetCents(cfg, Date.parse("2026-12-10T06:00:00Z") / 1000)).toBeNull();
  });
  test("bad one-off settings are refused", () => {
    expect(hourlyFavConfig({ ...base, oneBet: { close: "2026-12-04T09:00:00Z", cents: 15001 } })).toBeNull();
    expect(hourlyFavConfig({ ...base, oneBet: { close: "x", cents: 600 } })).toBeNull();
    expect(hourlyFavConfig({ ...base, oneBet: { close: "2026-12-04T09:00:00Z", cents: 600 } })?.oneBet?.cents).toBe(600);
  });
});

describe("50% until a loss (Dec 4 6:50 AM PT, the user)", () => {
  const t = (openedAt: string, profitCents: number) => ({ ticker: "KXBTCD-26DEC0411-T51999.99", openedAt, profitCents });
  test("live rules: 25% (Dec 5, the user: \"So let's go to 25%\"), at most $15 a bet", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(hourlyFavConfig(raw.hourlyFav)?.untilLoss).toEqual({ fraction: 0.25, since: "2026-12-04T14:50:00Z", keepAfterLoss: true, maxCents: 5000, comeback: { since: "2026-12-06T09:00:00Z", wins: 3, smallCents: 100 }, jumpyCents: 5000, jumpyFixed: true, calmBand: { minWidthPct: 0.4, maxWidthPct: 0.55, maxCents: 10000 }, calmFixed: { cents: 35000, until: "2099-12-31T08:00:00Z" }, sweetSpot: { cents: 15000, comebackCents: 5000 }, balanceShare: { sweetSpot: 0.2, sweetSpotComeback: 0.07, still: 0.25, mild: 0.15, choppy: 0.15, wild: 0.1, boost: { until: "2099-12-31T08:00:00Z", sweetSpot: 0.5, wild: 0.5, still: 0.25, cents: 10000 } }, jumpyChase: { minMovePct: 0.5, maxCents: 1000 }, jumpyBand: { minWidthPct: 0.7, maxWidthPct: 1.2, cents: 5000, test: { since: "2026-12-10T09:20:00Z", cents: 35000, wide: { minWidthPct: 1, cents: 100 } }, low: { maxWidthPct: 0.8, cents: 100 }, high: { minWidthPct: 1, cents: 100 } }, wildTest: { since: "2026-12-10T15:00:00Z", cents: 25000 }, nearCalm: { minWidthPct: 0.55, maxWidthPct: 0.7, cents: 2500, test: { since: "2026-12-10T09:20:00Z", cents: 25000 } }, calmRaise: { minWidthPct: 0.4, maxWidthPct: 0.55, priorWins: 197, priorBets: 201, z: 1.282, maxFraction: 0.5, since: "2026-12-09T20:00:00Z" }, grow: { since: "2026-12-09T08:00:00Z", minBets: 25, z: 1.282, kellyPart: 0.5, maxFraction: 0.15, maxMultiple: 3 } }); // Dec 5: $50 a bet, $1 after 10 wins in a Pacific day (the user)
  });
  test("50% while every money-maker trade since then won, off after the first loss", () => {
    const cfg = { ...base, untilLoss: { fraction: 0.5, since: "2026-12-04T14:50:00Z" } };
    expect(untilLossFraction(cfg, [])).toBe(0.5);
    expect(untilLossFraction(cfg, [t("2026-12-04T14:45:30Z", -350), t("2026-12-04T15:45:10Z", 40)])).toBe(0.5); // loss before `since` ignored
    expect(untilLossFraction(cfg, [t("2026-12-04T15:45:10Z", 40), t("2026-12-04T16:45:10Z", -700)])).toBeNull();
    expect(untilLossFraction(base, [])).toBeNull();
    const keep = { ...base, untilLoss: { fraction: 0.5, since: "2026-12-04T14:50:00Z", keepAfterLoss: true } };
    expect(untilLossFraction(keep, [t("2026-12-04T16:45:10Z", -700)])).toBe(0.5); // 50% stays after a loss
  });
  test("bad settings refused (max 50%)", () => {
    expect(hourlyFavConfig({ ...base, untilLoss: { fraction: 0.6, since: "2026-12-04T14:50:00Z" } })).toBeNull();
    expect(hourlyFavConfig({ ...base, untilLoss: { fraction: 0.5, since: "x" } })).toBeNull();
    expect(hourlyFavConfig({ ...base, untilLoss: { fraction: 0.25, since: "2026-12-04T14:50:00Z", maxCents: 5100 } })).toBeNull(); // $50 at most
    expect(hourlyFavConfig({ ...base, untilLoss: { fraction: 0.25, since: "2026-12-04T14:50:00Z", maxCents: 5000 } })?.untilLoss?.maxCents).toBe(5000);
  });
});

describe("streak cap: small bet after 10 wins in a row (Dec 4 1:15 PM PT, the user)", () => {
  const t = (h: number, profitCents: number) => ({ ticker: `KXBTCD-26DEC04${String(h).padStart(2, "0")}-T1`, openedAt: `2026-12-04T${String(h).padStart(2, "0")}:45:10Z`, profitCents });
  const cfg = { ...base, untilLoss: { fraction: 0.5, since: "2026-12-04T00:00:00Z", keepAfterLoss: true, maxStreak: 10, afterStreakCents: 1 } };
  const wins = (n: number) => Array.from({ length: n }, (_, i) => t(i + 1, 30));
  test("counts wins since the last loss", () => {
    expect(winStreak(cfg, [t(0, -700), ...wins(3)])).toBe(3);
    expect(winStreak(cfg, [...wins(3), t(5, -700)])).toBe(0);
  });
  test("1 cent from the 11th bet; a loss brings the share back", () => {
    expect(streakCapCents(cfg, wins(9))).toBeNull();
    expect(streakCapCents(cfg, wins(10))).toBe(1);
    expect(streakCapCents(cfg, [...wins(12), t(13, -1)])).toBeNull();
    expect(streakCapCents(base, wins(20))).toBeNull();
  });
  test("bad settings refused", () => {
    expect(hourlyFavConfig({ ...base, untilLoss: { ...cfg.untilLoss, maxStreak: 0 } })).toBeNull();
  });
});

describe("daily win cap: $1 after 10 wins in a Pacific day (Dec 5, the user)", () => {
  const cfg = { ...base, untilLoss: { fraction: 0.25, since: "2026-12-04T00:00:00Z", keepAfterLoss: true, maxCents: 5000, dailyWins: 10, afterDailyCents: 100 } };
  // Dec 5 PT runs 08:00Z Dec 5 to 08:00Z Dec 6.
  const t = (iso: string, profitCents: number) => ({ ticker: "KXBTCD-26DEC05-T1", openedAt: iso, profitCents });
  const nine = Array.from({ length: 9 }, (_, i) => t(`2026-12-05T${String(9 + i).padStart(2, "0")}:45:10Z`, 70));
  test("full size until the 10th win today, then $1", () => {
    const now = Date.parse("2026-12-06T01:40:00Z"); // 5:40 PM PT Dec 5
    expect(dailyCapCents(cfg, nine, now)).toBeNull();
    expect(dailyCapCents(cfg, [...nine, t("2026-12-05T18:45:10Z", -5000)], now)).toBeNull(); // losses don't count
    expect(dailyCapCents(cfg, [...nine, t("2026-12-05T19:45:10Z", 70)], now)).toBe(100);
  });
  test("yesterday's wins don't count; resets at midnight PT", () => {
    const ten = [...nine, t("2026-12-05T19:45:10Z", 70)];
    expect(dailyCapCents(cfg, ten, Date.parse("2026-12-06T08:30:00Z"))).toBeNull(); // 12:30 AM PT Dec 6
    expect(dailyCapCents(cfg, [t("2026-12-05T07:45:10Z", 70), ...nine], Date.parse("2026-12-06T01:40:00Z"))).toBeNull(); // 11:45 PM PT Dec 4
  });
  test("off when not set", () => {
    expect(dailyCapCents(base, [], Date.now())).toBeNull();
  });
});

describe("comeback rule (Dec 6, the owner)", () => {
  const t = (iso: string, p: number) => ({ ticker: "KXBTCD-26DEC06-T1", openedAt: iso, profitCents: p });
  const cfg = { ...base, untilLoss: { fraction: 0.25, since: "2026-12-04T14:50:00Z", keepAfterLoss: true, maxCents: 5000, dailyWins: 10, afterDailyCents: 100, comeback: { since: "2026-12-06T09:00:00Z", wins: 3, smallCents: 100 } } };
  test("full until a loss, then $1 until 3 wins in a row", () => {
    expect(comebackSmallCents(cfg, [])).toBeNull();
    expect(comebackSmallCents(cfg, [t("2026-12-06T09:45:00Z", -1430)])).toBe(100);
    expect(comebackSmallCents(cfg, [t("2026-12-06T09:45:00Z", -1430), t("2026-12-06T10:45:00Z", 8), t("2026-12-06T11:45:00Z", 8)])).toBe(100);
    expect(comebackSmallCents(cfg, [t("2026-12-06T09:45:00Z", -1430), t("2026-12-06T10:45:00Z", 8), t("2026-12-06T11:45:00Z", -90), t("2026-12-06T12:45:00Z", 8), t("2026-12-06T13:45:00Z", 8)])).toBe(100);
    expect(comebackSmallCents(cfg, [t("2026-12-06T09:45:00Z", -1430), t("2026-12-06T10:45:00Z", 8), t("2026-12-06T11:45:00Z", 8), t("2026-12-06T12:45:00Z", 8)])).toBeNull();
    expect(comebackSmallCents(cfg, [t("2026-12-06T08:45:00Z", -1430)])).toBeNull(); // before since
  });
  test("10 full wins in a day: $1 until a loss and then 3 wins", () => {
    const ten = Array.from({ length: 10 }, (_, i) => t(`2026-12-06T${String(9 + i).padStart(2, "0")}:45:00Z`, 400));
    expect(comebackSmallCents(cfg, ten)).toBe(100);
    expect(comebackSmallCents(cfg, [...ten, t("2026-12-06T19:45:00Z", 8), t("2026-12-06T20:45:00Z", 8), t("2026-12-06T21:45:00Z", 8)])).toBe(100);
    expect(comebackSmallCents(cfg, [...ten, t("2026-12-06T19:45:00Z", -90), t("2026-12-06T20:45:00Z", 8), t("2026-12-06T21:45:00Z", 8), t("2026-12-06T22:45:00Z", 8)])).toBeNull();
  });
});

describe("jumpy-hour confidence check (Dec 6, the owner)", () => {
  test("live rules: $1 in jumpy hours; bad values refused", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(hourlyFavConfig(raw.hourlyFav)?.untilLoss?.jumpyCents).toBe(5000); // Dec 10: Wild $50 (owner)
    expect(hourlyFavConfig(raw.hourlyFav)?.untilLoss?.jumpyFixed).toBe(true);
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, jumpyCents: 12501 } })).toBeNull();
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, jumpyFixed: "yes" } })).toBeNull();
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, jumpyCents: 0 } })).toBeNull();
  });
});

describe("jumpy-hour $10 test (Dec 6 11:50 AM PT, the owner)", () => {
  const t = (iso: string, p: number) => ({ ticker: "KXBTCD-26DEC06-T1", openedAt: iso, profitCents: p });
  const cfg = { ...base, untilLoss: { fraction: 0.25, since: "2026-12-04T14:50:00Z", keepAfterLoss: true, jumpyCents: 100, jumpyTest: { since: "2026-12-06T19:55:00Z", cents: 1000 } } };
  test("$10 until a single money-maker loss, then $1", () => {
    expect(jumpyCentsNow(cfg, [])).toBe(1000);
    expect(jumpyCentsNow(cfg, [t("2026-12-06T09:45:00Z", -1430), t("2026-12-06T20:45:00Z", 80)])).toBe(1000); // loss before the test
    expect(jumpyCentsNow(cfg, [t("2026-12-06T20:45:00Z", 80), t("2026-12-06T21:45:00Z", -1000)])).toBe(100);
    expect(jumpyCentsNow({ ...cfg, untilLoss: { fraction: 0.25, since: "2026-12-04T14:50:00Z", jumpyCents: 100 } }, [])).toBe(100);
  });
  test("only at width 0.9% or more when minWidthPct is set", () => {
    const w = { ...cfg, untilLoss: { ...cfg.untilLoss, jumpyTest: { since: "2026-12-06T19:55:00Z", cents: 1000, minWidthPct: 0.9 } } };
    expect(jumpyCentsNow(w, [], 0.97)).toBe(1000);
    expect(jumpyCentsNow(w, [], 0.9)).toBe(1000);
    expect(jumpyCentsNow(w, [], 0.7)).toBe(100);
    expect(jumpyCentsNow(w, [], null)).toBe(100);
    expect(jumpyCentsNow(w, [t("2026-12-06T20:45:00Z", -1000)], 1.2)).toBe(100);
  });
  test("bad test values refused", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, jumpyTest: { since: "x", cents: 1000 } } })).toBeNull();
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, jumpyTest: { since: "2026-12-06T19:55:00Z", cents: 20000 } } })).toBeNull();
  });
});

describe("calm band $100 cap (Dec 6 12:40 PM PT, the owner)", () => {
  const cfg = { ...base, untilLoss: { fraction: 0.25, since: "2026-12-04T14:50:00Z", maxCents: 5000, calmBand: { minWidthPct: 0.4, maxWidthPct: 0.55, maxCents: 10000 } } };
  test("$100 cap only at width 0.4-0.55%, else $50", () => {
    expect(shareCapCents(cfg, 0.45)).toBe(10000);
    expect(shareCapCents(cfg, 0.4)).toBe(10000);
    expect(shareCapCents(cfg, 0.55)).toBe(5000);
    expect(shareCapCents(cfg, 0.3)).toBe(5000);
    expect(shareCapCents(cfg, null)).toBe(5000);
    expect(shareCapCents({ ...cfg, untilLoss: { ...cfg.untilLoss, calmBand: { minWidthPct: 0.4, maxWidthPct: 0.55, maxCents: 50000 } } }, 0.45)).toBe(10000);
  });
  test("bad band values refused", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, calmBand: { minWidthPct: 0.55, maxWidthPct: 0.4, maxCents: 10000 } } })).toBeNull();
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, calmBand: { minWidthPct: 0.4, maxWidthPct: 0.55, maxCents: 20000 } } })).toBeNull();
  });
});

describe("calm hours fixed $100 until Monday (Dec 6 4:05 PM PT, the owner)", () => {
  test("live rules carry it; bad values refused", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(hourlyFavConfig(raw.hourlyFav)?.untilLoss?.calmFixed).toEqual({ cents: 35000, until: "2099-12-31T08:00:00Z" }); // Dec 9 3:10 PM PT: $350 (owner)
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, calmFixed: { cents: 35001, until: "2026-12-07T08:00:00Z" } } })).toBeNull();
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, calmFixed: { cents: 10000, until: "x" } } })).toBeNull();
  });
});

describe("jumpy-chase cap (Dec 6 5:35 PM PT, the owner)", () => {
  const cfg = { ...base, untilLoss: { fraction: 0.25, since: "2026-12-04T14:50:00Z", jumpyChase: { minMovePct: 0.5, maxCents: 1000 } } };
  test("$10 cap in a jumpy hour after a 0.5%+ move toward our side", () => {
    expect(jumpyChaseCap(cfg, true, "yes", 1.36)).toBe(1000); // Dec 6 4:45 PM: +1.4% hour, bet above
    expect(jumpyChaseCap(cfg, true, "no", -0.6)).toBe(1000);
    expect(jumpyChaseCap(cfg, true, "yes", -0.8)).toBeNull(); // moved against our side
    expect(jumpyChaseCap(cfg, true, "yes", 0.3)).toBeNull();
    expect(jumpyChaseCap(cfg, true, "yes", null)).toBe(1000); // unreadable: capped
    expect(jumpyChaseCap(cfg, false, "yes", 2)).toBeNull(); // calm hour: no cap
  });
});

describe("band $25 test until the first loss (Dec 7 9:55 PM PT, the owner)", () => {
  const t = (iso: string, p: number) => ({ ticker: "KXBTCD-26DEC08-T1", openedAt: iso, profitCents: p });
  const cfg = { ...base, untilLoss: { fraction: 0.25, since: "2026-12-04T14:50:00Z", keepAfterLoss: true, jumpyCents: 100,
    jumpyBand: { minWidthPct: 0.7, maxWidthPct: 1.2, cents: 500, test: { since: "2026-12-08T06:00:00Z", cents: 2500 } } } };
  test("band hours bet $25 until a money-maker loss since the test began, then $5; other hours unchanged", () => {
    expect(jumpyCentsNow(cfg, [], 1.0)).toBe(2500);
    expect(jumpyCentsNow(cfg, [t("2026-12-08T05:45:00Z", -500)], 1.0)).toBe(2500); // loss before the test
    expect(jumpyCentsNow(cfg, [t("2026-12-08T06:45:00Z", 40)], 1.0)).toBe(2500);
    expect(jumpyCentsNow(cfg, [t("2026-12-08T06:45:00Z", 40), t("2026-12-08T07:45:00Z", -2500)], 1.0)).toBe(500);
    expect(jumpyCentsNow(cfg, [], 1.5)).toBe(100); // other jumpy
    expect(jumpyCentsNow(cfg, [], null)).toBe(100); // width unknown
  });
  test("a bad test is refused (the live band is a plain $25 since Dec 7 11:20 PM PT)", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(hourlyFavConfig(raw.hourlyFav)?.untilLoss?.jumpyBand).toEqual({ minWidthPct: 0.7, maxWidthPct: 1.2, cents: 5000, test: { since: "2026-12-10T09:20:00Z", cents: 35000, wide: { minWidthPct: 1, cents: 100 } }, low: { maxWidthPct: 0.8, cents: 100 }, high: { minWidthPct: 1, cents: 100 } });
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, jumpyBand: { ...raw.hourlyFav.untilLoss.jumpyBand, test: { since: "nope", cents: 2500 } } } })).toBeNull();
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, jumpyBand: { ...raw.hourlyFav.untilLoss.jumpyBand, test: { since: "2026-12-10T09:20:00Z", cents: 35001 } } } })).toBeNull();
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, jumpyBand: { ...raw.hourlyFav.untilLoss.jumpyBand, test: { since: "2026-12-10T09:20:00Z", cents: 30000, wide: { minWidthPct: 1.3, cents: 25000 } } } } })).toBeNull();
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, nearCalm: { ...raw.hourlyFav.untilLoss.nearCalm, test: { since: "nope", cents: 15000 } } } })).toBeNull();
  });
});

import { nearCalmCents } from "./hourly";
describe("near-calm $62.50 (Dec 8 8:10 AM PT, owner: 50% of calm)", () => {
  const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
  const live = hourlyFavConfig(raw.hourlyFav)!;
  test("0.55-0.7% bets $62.50, others not", () => {
    // Dec 10 1:30 AM PT (owner): Mild $150 until its first Mild loss since Dec 10 1:20 AM PT, then $25.
    expect(nearCalmCents(live, 0.55)).toBe(25000);
    expect(nearCalmCents(live, 0.69)).toBe(25000);
    const loss = [{ ticker: "KXBTCD-26DEC1003-T49000", profitCents: -15000, openedAt: "2026-12-10T10:45:00Z" }];
    const old = [{ ticker: "KXBTCD-26DEC0903-T49000", profitCents: -2500, openedAt: "2026-12-09T10:45:00Z" }];
    expect(nearCalmCents(live, 0.6, loss, { "KXBTCD-26DEC1003": 0.6 })).toBe(2500); // a Mild loss ends it
    expect(nearCalmCents(live, 0.6, loss)).toBe(2500); // no widths: any loss counts
    expect(nearCalmCents(live, 0.6, loss, { "KXBTCD-26DEC1003": 0.95 })).toBe(25000); // a Choppy loss doesn't
    expect(nearCalmCents(live, 0.6, old)).toBe(25000); // losses before the start don't count
    expect(nearCalmCents(live, 0.7)).toBeNull();
    expect(nearCalmCents(live, 0.54)).toBeNull();
    expect(nearCalmCents(live, null)).toBeNull();
  });
  test("bad near-calm refused", () => {
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, nearCalm: { minWidthPct: 0.7, maxWidthPct: 0.55, cents: 6250 } } })).toBeNull();
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, nearCalm: { minWidthPct: 0.55, maxWidthPct: 0.7, cents: 15001 } } })).toBeNull();
  });
});

import { calmRaiseLive, calmRaiseShare, kellyShare, ownerRaiseTapped, wilsonLow } from "./hourly";
describe("calm raise: Kelly on the trusted win rate (Dec 9 PM PT, owner)", () => {
  const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
  const live = hourlyFavConfig(raw.hourlyFav)!;
  test("live rules carry the raise band and the replay record", () => {
    expect(live.untilLoss?.calmRaise).toMatchObject({ minWidthPct: 0.4, maxWidthPct: 0.55, priorWins: 197, priorBets: 201 });
  });
  test("trusted win rate and Kelly share", () => {
    expect(wilsonLow(197, 201, 1.282)).toBeCloseTo(0.963, 3);
    expect(kellyShare(0.963, 93)).toBeCloseTo(0.471, 2);
    expect(kellyShare(0.92, 93)).toBe(0); // no edge: no raise
    expect(kellyShare(0.99, 100)).toBe(0);
  });
  test("share at 93%: about 47% of the balance; dearer prices raise less", () => {
    expect(calmRaiseShare(live, 93, [], null)!.share).toBeCloseTo(0.471, 2);
    expect(calmRaiseShare(live, 95, [], null)!.share).toBeLessThan(0.3);
    expect(calmRaiseShare(live, 90, [], null)!.share).toBe(live.untilLoss!.calmRaise!.maxFraction); // capped
  });
  test("live bets in the band since `since` move the record; one result per hour", () => {
    const since = live.untilLoss!.calmRaise!.since;
    const after = new Date(Date.parse(since) + 3600e3).toISOString();
    const trades = [
      { ticker: "KXBTCD-26DEC1001-T50000", profitCents: 900, openedAt: after },
      { ticker: "KXBTCD-26DEC1001-T50000", profitCents: 100, openedAt: after },
      { ticker: "KXBTCD-26DEC1002-T50000", profitCents: -20000, openedAt: after },
      { ticker: "KXBTCD-26DEC1003-T50000", profitCents: 500, openedAt: after }, // width 0.3%: not in the band
      { ticker: "KXBTCD-26DEC0101-T50000", profitCents: 500, openedAt: "2026-12-01T00:00:00Z" }, // before since
    ];
    const widths = { "KXBTCD-26DEC1001": 0.45, "KXBTCD-26DEC1002": 0.5, "KXBTCD-26DEC1003": 0.3, "KXBTCD-26DEC0101": 0.45 };
    expect(calmRaiseLive(live, trades, widths)).toEqual({ wins: 1, bets: 2 });
    expect(calmRaiseShare(live, 93, trades, widths)!.share).toBeLessThan(calmRaiseShare(live, 93, [], null)!.share); // a loss lowers it
    expect(calmRaiseLive(live, trades, null)).toEqual({ wins: 0, bets: 0 });
  });
  test("a tap counts for its own hour only", () => {
    expect(ownerRaiseTapped(1000, { closeSec: 1000, cents: 100 })).toBe(true);
    expect(ownerRaiseTapped(1000, { closeSec: 4600, cents: 100 })).toBe(false);
    expect(ownerRaiseTapped(1000, null)).toBe(false);
  });
  test("a bad raise rule is refused", () => {
    const cr = raw.hourlyFav.untilLoss.calmRaise;
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, calmRaise: { ...cr, maxFraction: 0.9 } } })).toBeNull();
    expect(hourlyFavConfig({ ...raw.hourlyFav, untilLoss: { ...raw.hourlyFav.untilLoss, calmRaise: { ...cr, priorWins: 300 } } })).toBeNull();
  });
});
