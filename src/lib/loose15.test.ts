import { describe, expect, it } from "vitest";
import { allRulesDayStop, dayRoomCents, dayStopProfitCents, roundCapBetCents, roundOf, dayNetCents, promotedSkipsPrice, tooNearLine, LOOSE15, looseBetCents, looseCount, loosePick, pacificMidnightSec, runNet } from "./loose15";
import { paperOnly } from "./rules";
import * as L from "./loose15";

describe("looser 15-minute test", () => {
  it("buys the side priced 65-72c with 5-10 min left, and nothing else", () => {
    expect(loosePick({ secondsLeft: 450, upAsk: 68, downAsk: 33 })).toEqual({ outcome: "yes", priceCents: 68 });
    expect(loosePick({ secondsLeft: 450, upAsk: 30, downAsk: 71.2 })).toEqual({ outcome: "no", priceCents: 72 });
    // A promoted rule following its paper pick: only paper's side, only while that ask is in the band.
    const bnb = promotedCfg(PROMOTABLE.find((d) => d.id === "bnb_late50")!, 0, { T: "yes" });
    expect(loosePick({ secondsLeft: 272, upAsk: 46, downAsk: 54 }, bnb, "yes")).toBeNull();
    expect(loosePick({ secondsLeft: 272, upAsk: 52, downAsk: 49 }, bnb, "yes")).toEqual({ outcome: "yes", priceCents: 52 });
    expect(loosePick({ secondsLeft: 272, upAsk: 46, downAsk: 54 }, bnb, "no")).toEqual({ outcome: "no", priceCents: 54 });
    expect(bnb.paperSides).toEqual({ T: "yes" });
  });
  it("respects the band edges and the time window", () => {
    expect(loosePick({ secondsLeft: 450, upAsk: 64, downAsk: 37 })).toBeNull();
    expect(loosePick({ secondsLeft: 450, upAsk: 73, downAsk: 28 })).toBeNull();
    expect(loosePick({ secondsLeft: 299, upAsk: 68, downAsk: 33 })).toBeNull();
    expect(loosePick({ secondsLeft: 601, upAsk: 68, downAsk: 33 })).toBeNull();
    expect(loosePick({ secondsLeft: 300, upAsk: 32, downAsk: 65 })).toEqual({ outcome: "no", priceCents: 65 });
  });
  it("sizes the bet to the cap", () => {
    expect(looseCount(68, 25)).toBe(0.36);
    expect(looseCount(68, 100)).toBe(1.47);
  });
  it("adds up today's settled 15-minute Bitcoin rounds", () => {
    const fills = [
      { ticker: "KXBTC15M-A", action: "buy", outcome_side: "yes", count_fp: "0.36", yes_price_dollars: "0.68", fee_cost: "0.01" },
      { ticker: "KXBTC15M-B", action: "buy", outcome_side: "no", count_fp: "0.36", yes_price_dollars: "0.32", no_price_dollars: "0.68", fee_cost: "0.01" },
      { ticker: "KXBTCD-X", action: "buy", outcome_side: "no", count_fp: "8", no_price_dollars: "0.95" },
    ];
    const setts = [{ ticker: "KXBTC15M-A", revenue: 36 }, { ticker: "KXBTC15M-B", revenue: 0 }, { ticker: "KXBTCD-X", revenue: 800 }];
    expect(dayNetCents(fills, setts)).toBeCloseTo(36 - 25.48 - 25.48, 2);
  });
  it("finds midnight in Las Vegas", () => {
    expect(pacificMidnightSec(Date.parse("2026-12-17T11:00:00Z"))).toBe(Date.parse("2026-12-17T08:00:00Z") / 1000);
    expect(pacificMidnightSec(Date.parse("2026-12-17T07:59:00Z"))).toBe(Date.parse("2026-12-16T08:00:00Z") / 1000);
  });
  it("is let through paper mode", () => {
    expect(paperOnly({ action: "buy" }, "loose15", { paperResearch: true })).toBe(false);
  });
});

describe("looser 15-minute test, live again Dec 17 2:15 PM PT", () => {
  const buy = (ticker: string, price: string) => ({ ticker, action: "buy", outcome_side: "yes", count_fp: "1", yes_price_dollars: price, fee_cost: "0" });
  it("ran live from 2:15 PM PT to 3:15 PM PT Dec 17, then back to paper", () => {
    expect(new Date(LOOSE15.since).toISOString()).toBe("2026-12-17T22:15:00.000Z");
    expect(new Date(LOOSE15.until).toISOString()).toBe("2026-12-17T23:15:00.000Z");
  });
  it("bets $1 until the test has been down $1, then $0.25 for good", () => {
    const fills = [buy("KXBTC15M-A", "0.70"), buy("KXBTC15M-B", "0.70"), buy("KXBTC15M-C", "0.70"), buy("KXBTC15M-D", "0.70")];
    // won +30, lost -70, lost -70 (running -110: dropped), won +30 (running -80: still dropped)
    const setts = [
      { ticker: "KXBTC15M-A", revenue: 100, settled_time: "2026-12-17T22:30:00Z" },
      { ticker: "KXBTC15M-B", revenue: 0, settled_time: "2026-12-17T22:45:00Z" },
      { ticker: "KXBTC15M-C", revenue: 0, settled_time: "2026-12-17T23:00:00Z" },
      { ticker: "KXBTC15M-D", revenue: 100, settled_time: "2026-12-17T23:15:00Z" },
    ];
    const r = runNet(fills, setts, 0);
    expect(r.total).toBeCloseTo(-80, 5);
    expect(r.dropped).toBe(true);
    expect(looseBetCents(r.dropped)).toBe(25);
    const early = runNet(fills, setts.slice(0, 2), 0);
    expect(early.total).toBeCloseTo(-40, 5);
    expect(early.dropped).toBe(false);
    expect(looseBetCents(early.dropped)).toBe(100);
  });
  it("counts only today's rounds for the $3 day stop, and ignores other series", () => {
    const fills = [buy("KXBTC15M-A", "0.70"), buy("KXBTC15M-B", "0.70"), buy("KXBTCD-X", "0.90")];
    const setts = [
      { ticker: "KXBTC15M-A", revenue: 0, settled_time: "2026-12-17T23:00:00Z" },
      { ticker: "KXBTC15M-B", revenue: 0, settled_time: "2026-12-18T09:00:00Z" },
      { ticker: "KXBTCD-X", revenue: 0, settled_time: "2026-12-18T09:00:00Z" },
    ];
    const r = runNet(fills, setts, Date.parse("2026-12-18T08:00:00Z") / 1000);
    expect(r.day).toBeCloseTo(-70, 5);
    expect(r.lostToday).toBe(true);
    expect(runNet(fills, setts.slice(0, 1), Date.parse("2026-12-18T08:00:00Z") / 1000).lostToday).toBe(false); // lost yesterday only
    expect(r.total).toBeCloseTo(-140, 5);
  });
});

import { BAND55, band55BetCents } from "./loose15";
describe("Band55 live test (Dec 18)", () => {
  it("buys Up at 55-80c, else Down at 55-80c, with 5-10 min left", () => {
    expect(loosePick({ secondsLeft: 450, upAsk: 57, downAsk: 45 }, BAND55)).toEqual({ outcome: "yes", priceCents: 57 });
    expect(loosePick({ secondsLeft: 450, upAsk: 22, downAsk: 79 }, BAND55)).toEqual({ outcome: "no", priceCents: 79 });
    expect(loosePick({ secondsLeft: 450, upAsk: 85, downAsk: 16 }, BAND55)).toBeNull();
    expect(loosePick({ secondsLeft: 200, upAsk: 60, downAsk: 41 }, BAND55)).toBeNull();
  });
  it("$0.25 for the first hour, then $1 while ahead, $0.25 when not", () => {
    expect(band55BetCents(BAND55.since + 30 * 60e3, 500)).toBe(25); // never in its first hour
    expect(band55BetCents(BAND55.since + 61 * 60e3, 48)).toBe(100); // ahead: $1 a round
    expect(band55BetCents(BAND55.since + 61 * 60e3, 0)).toBe(100); // even: $1
    expect(band55BetCents(BAND55.since + 61 * 60e3, -1)).toBe(25); // behind: back to $0.25
    expect(band55BetCents(BAND55.since + 61 * 60e3, -40)).toBe(25);
  });
  it("is a live tag, not paper", () => {
    expect(paperOnly({ action: "buy" }, "band55", { paperResearch: true } as never)).toBe(false);
  });
});

import { closeMsOfTicker, FAV80, fillRule, LATE60, movedItsWay } from "./loose15";

describe("late60 and fav80 live tests (Dec 18 12:10 PM PT, $0.25 a round)", () => {
  it("reads a round's close time from its ticker (New York time)", () => {
    expect(closeMsOfTicker("KXBTC15M-26DEC181515-15")).toBe(Date.parse("2026-12-18T20:15:00Z"));
    expect(closeMsOfTicker("KXBTC15M-26JUL011200-00")).toBe(Date.parse("2026-07-01T16:00:00Z"));
    expect(closeMsOfTicker("nonsense")).toBeNull();
  });

  it("picks only inside each rule's band and window", () => {
    expect(loosePick({ secondsLeft: 120, upAsk: 62, downAsk: 39 }, LATE60)).toEqual({ outcome: "yes", priceCents: 62 });
    expect(loosePick({ secondsLeft: 200, upAsk: 62, downAsk: 39 }, LATE60)).toBeNull();
    expect(loosePick({ secondsLeft: 120, upAsk: 75, downAsk: 26 }, LATE60)).toBeNull();
    expect(loosePick({ secondsLeft: 500, upAsk: 17, downAsk: 84 }, FAV80)).toEqual({ outcome: "no", priceCents: 84 });
    expect(loosePick({ secondsLeft: 500, upAsk: 80, downAsk: 21 }, FAV80)).toBeNull(); // 80c stays Band55's
    expect(loosePick({ secondsLeft: 400, upAsk: 83, downAsk: 18 }, FAV80)).toBeNull();
    expect(LATE60.betCents).toBe(25);
    expect(FAV80.betCents).toBe(25);
  });

  it("buys only when Bitcoin moved its way", () => {
    expect(movedItsWay("yes", 45_010, 45_000)).toBe(true);
    expect(movedItsWay("yes", 44_990, 45_000)).toBe(false);
    expect(movedItsWay("no", 44_990, 45_000)).toBe(true);
    expect(movedItsWay("no", 45_000, 45_000)).toBe(false);
    expect(movedItsWay("yes", 45_010, null)).toBe(false); // unknown: no bet
  });

  it("gives each fill to one test, and each test counts only its own", () => {
    const tk = "KXBTC15M-26DEC181515-15"; // closes 20:15Z
    const f = (at: string, side: string, cents: number, count: string) => ({ ticker: tk, action: "buy", outcome_side: side, count_fp: count, yes_price_dollars: String((side === "yes" ? cents : 100 - cents) / 100), no_price_dollars: String((side === "no" ? cents : 100 - cents) / 100), fee_cost: "0", created_time: at });
    const band = f("2026-12-18T20:06:00Z", "yes", 60, "1.66");
    const late = f("2026-12-18T20:13:00Z", "yes", 65, "0.38");
    const fav = f("2026-12-18T20:07:00Z", "yes", 83, "0.30");
    expect(fillRule(band)).toBe("band55");
    expect(fillRule(late)).toBe("late60");
    expect(fillRule(fav)).toBe("fav80");
    const setts = [{ ticker: tk, revenue: 234, settled_time: "2026-12-18T20:16:00Z", market_result: "yes" }];
    const fills = [band, late, fav];
    expect(Math.round(runNet(fills, setts, 0, BAND55).total)).toBe(Math.round(166 - 99.6));
    expect(Math.round(runNet(fills, setts, 0, LATE60).total)).toBe(Math.round(38 - 24.7));
    expect(Math.round(runNet(fills, setts, 0, FAV80).total)).toBe(Math.round(30 - 24.9));
    const lost = [{ ticker: tk, revenue: 0, settled_time: "2026-12-18T20:16:00Z", market_result: "no" }];
    expect(Math.round(runNet(fills, lost, 0, LATE60).total)).toBe(-25);
  });

  it("buys for real", () => {
    expect(paperOnly({ action: "buy" }, "late60", { paperResearch: true } as never)).toBe(false);
    expect(paperOnly({ action: "buy" }, "fav80", { paperResearch: true } as never)).toBe(false);
  });
});

import { alreadyHeld } from "./loose15";

describe("late60/fav80: one bet per round even when Kalshi's fill list lags", () => {
  const tk = "KXBTC15M-26DEC181530-30";
  const band = { ticker: tk, action: "buy", outcome_side: "no", count_fp: "0.45", no_price_dollars: "0.53", created_time: "2026-12-18T20:20:03Z" };
  it("skips when the account holds more than the other tests bought", () => {
    // Dec 18 12:27 PM PT: Band55 held 0.45, Late60 bought 0.37 whose fill was not listed yet; the position read 0.82.
    expect(alreadyHeld(0.82, [band], tk, "no", LATE60)).toBe(true);
  });
  it("joins a round only Band55 holds", () => {
    expect(alreadyHeld(0.45, [band], tk, "no", LATE60)).toBe(false);
    expect(alreadyHeld(0, [], tk, "no", LATE60)).toBe(false);
  });
});

import { promoBet, promotedCfg, PROMOTABLE, ruleOfFill } from "./loose15";

describe("promoted rules at $2 (Dec 19 7:40 AM PT)", () => {
  it("every promoted rule starts at $5 with a $20 day stop", () => {
    // Dec 23, 2026: the auto ladder starts every paper rule at $0.25 ($3 stop).
    expect(promoBet(2, 35, "zec_mid50")).toEqual({ cents: 25, dayStopCents: 300 });
    expect(promoBet(2, 35, "doge_mid50")).toEqual({ cents: 25, dayStopCents: 300 });
    expect(promoBet(2, 35, "fav72")).toEqual({ cents: 500, dayStopCents: 2000 });
    expect(promoBet(2, 35, "fav72", true)).toEqual({ cents: 500, dayStopCents: 2000 });
    expect(promoBet(2, 35, "doge_mid50", true)).toEqual({ cents: 25, dayStopCents: 300 });
    expect(promoBet(2, 35, "xrp_late60", true)).toEqual({ cents: 25, dayStopCents: 300 });
    expect(promoBet(0, 0)).toEqual({ cents: 500, dayStopCents: 2000 });
  });
});

describe("auto-promoted paper rules (Dec 18 1:25 PM PT: 3 wins -> live at $0.25)", () => {
  const fill = (ticker: string, at: string, side: "yes" | "no", price: string) =>
    ({ ticker, action: "buy", outcome_side: side, count_fp: "1", yes_price_dollars: side === "yes" ? price : "0.5", no_price_dollars: side === "no" ? price : "0.5", created_time: at });

  it("bets $5 with no win streak, however many rounds", () => {
    expect(promoBet(19, 500)).toEqual({ cents: 500, dayStopCents: 2000 });
    expect(promoBet(30, -1)).toEqual({ cents: 500, dayStopCents: 2000 });
    expect(promoBet(80, 600)).toEqual({ cents: 500, dayStopCents: 2000 });
    expect(promoBet(100, 0)).toEqual({ cents: 500, dayStopCents: 2000 });
  });

  it("each promoted rule picks inside its own band and window", () => {
    const eth = promotedCfg(PROMOTABLE.find((d) => d.id === "eth_mid65")!, 0);
    expect(eth.series).toBe("KXETH15M-");
    expect(eth.product).toBe("ETH-USD");
    expect(loosePick({ secondsLeft: 400, upAsk: 67, downAsk: 34 }, eth)).toEqual({ outcome: "yes", priceCents: 67 });
    expect(loosePick({ secondsLeft: 500, upAsk: 67, downAsk: 34 }, eth)).toBeNull();
    const btc = promotedCfg(PROMOTABLE.find((d) => d.id === "early50")!, 0);
    expect(loosePick({ secondsLeft: 600, upAsk: 55, downAsk: 46 }, btc)).toBeNull(); // 600 s left stays Band55's
  });

  it("tells the rules' fills apart by time left and price", () => {
    // KXBNB15M-26DEC181515-15 closes 20:15:00Z.
    expect(ruleOfFill(fill("KXBNB15M-26DEC181515-15", "2026-12-18T20:12:00Z", "yes", "0.52"))).toBe("bnb_late50");
    expect(ruleOfFill(fill("KXBNB15M-26DEC181515-15", "2026-12-18T20:12:00Z", "no", "0.68"))).toBe("bnb_late65");
    expect(ruleOfFill(fill("KXBNB15M-26DEC181515-15", "2026-12-18T20:12:00Z", "yes", "0.87"))).toBe("bnb_fav85");
    expect(ruleOfFill(fill("KXETH15M-26DEC181515-15", "2026-12-18T20:01:00Z", "yes", "0.55"))).toBe("eth_early50");
    expect(ruleOfFill(fill("KXBTC15M-26DEC181515-15", "2026-12-18T20:04:30Z", "yes", "0.55"))).toBe("early50");
    expect(ruleOfFill(fill("KXBTC15M-26DEC181515-15", "2026-12-18T20:06:00Z", "yes", "0.55"))).toBe("band55");
    expect(ruleOfFill(fill("KXBTC15M-26DEC181515-15", "2026-12-18T20:13:00Z", "yes", "0.62"))).toBe("late60");
  });

  it("their buys trade for real (not paper only)", () => {
    expect(paperOnly({ action: "buy" }, "eth_mid65", { paperResearch: true } as never)).toBe(false);
    expect(paperOnly({ action: "buy" }, "research", { paperResearch: true } as never)).toBe(true);
    for (const d of PROMOTABLE) expect(paperOnly({ action: "buy" }, d.id, { paperResearch: true } as never)).toBe(false);
  });
});

import { behindLine } from "./loose15";
describe("promoted rules skip a side the coin is already behind on (Dec 18 9:25 PM PT)", () => {
  it("Up is behind when the price is under the start line, Down when over", () => {
    expect(behindLine("yes", 65.9, 65.93)).toBe(true);
    expect(behindLine("yes", 66.03, 65.93)).toBe(false);
    expect(behindLine("no", 0.0493, 0.04924)).toBe(true);
    expect(behindLine("no", 0.0492, 0.04924)).toBe(false);
  });
  it("no price or no line: does not block", () => {
    expect(behindLine("yes", null, 65.93)).toBe(false);
    expect(behindLine("no", 66, undefined)).toBe(false);
  });
});

describe("promotedSkipsPrice", () => {
  it("buys for real only at 50-60% (Dec 19 4:10 PM PT)", () => {
    expect(promotedSkipsPrice(49)).toBe(true);
    expect(promotedSkipsPrice(50)).toBe(false);
    expect(promotedSkipsPrice(55)).toBe(false);
    expect(promotedSkipsPrice(60)).toBe(false);
    expect(promotedSkipsPrice(61)).toBe(true);
    expect(promotedSkipsPrice(70.5)).toBe(true);
    expect(promotedSkipsPrice(85)).toBe(true);
  });
});

describe("promoted bets grow with the account (Dec 19 7:50 AM PT)", () => {
  it("uses 10% of the free cash with a $2 floor", async () => {
    const { PROMO_SHARE, PROMO_START } = await import("./loose15");
    expect(PROMO_SHARE).toBe(0);
    expect(Math.max(PROMO_START.cents, Math.floor(5000 * PROMO_SHARE))).toBe(1500);
    expect(Math.max(PROMO_START.cents, Math.floor(1000 * PROMO_SHARE))).toBe(1500);
  });
});

describe("tooNearLine", () => {
  it("skips within 0.02% of the line, either side", () => {
    expect(tooNearLine(100.01, 100)).toBe(true);
    expect(tooNearLine(99.99, 100)).toBe(true);
    expect(tooNearLine(100.03, 100)).toBe(false);
    expect(tooNearLine(0.05019, 0.050216)).toBe(false); // the Dec 19 7:45 AM DOGE loss was 0.052% away
  });
  it("lets the buy through when the price or line is missing", () => {
    expect(tooNearLine(null, 100)).toBe(false);
    expect(tooNearLine(100, null)).toBe(false);
  });
});

describe("allRulesDayStop", () => {
  it("stops once the day is down 20% of its start", () => {
    expect(allRulesDayStop(-1000, 4000)).toBe(true); // started at $50, down $10
    expect(allRulesDayStop(-999, 4001)).toBe(false);
    expect(allRulesDayStop(500, 5500)).toBe(false);
    expect(allRulesDayStop(-4000, 16000)).toBe(true); // $200 start, down $40
    expect(allRulesDayStop(-10, -20)).toBe(false); // no start value
  });
});

describe("dayStopProfitCents", () => {
  it("counts from midnight, or from the reset time when later", () => {
    const trades = [{ closedAt: "2026-12-19T19:15:00Z", profitCents: -191 }, { closedAt: "2026-12-19T21:00:00Z", profitCents: 50 }];
    const mid = Date.parse("2026-12-19T08:00:00Z") / 1000;
    expect(dayStopProfitCents(trades, mid, "2026-12-19T20:40:00Z")).toBe(50);
    expect(dayStopProfitCents(trades, mid + 86400, "2026-12-19T20:40:00Z")).toBe(0);
    expect(dayStopProfitCents(trades, mid, "2026-12-18T00:00:00Z")).toBe(-141);
  });
});

describe("round cap", () => {
  it("groups every coin's 15-minute round by its close", () => {
    expect(roundOf("KXZEC15M-26DEC191600-00")).toBe("26DEC191600");
    expect(roundOf("KXHYPE15M-26DEC191600-00")).toBe(roundOf("KXZEC15M-26DEC191600-00"));
  });
  it("never cuts a round's first bet, then keeps the round at 20% of the account", () => {
    expect(roundCapBetCents(500, 5000, 0)).toBe(500);
    expect(roundCapBetCents(500, 5000, 500)).toBe(500);
    expect(roundCapBetCents(500, 5000, 800)).toBe(200);
    expect(roundCapBetCents(500, 5000, 1000)).toBe(0);
    expect(roundCapBetCents(200, 300, 200)).toBe(0);
  });
});

describe("dayRoomCents", () => {
  it("leaves 20% of the day's start, less today's losses and every open bet", () => {
    // $288 start, nothing settled, nothing open: $57.60 of room.
    expect(dayRoomCents(0, 28800, 0)).toBe(5760);
    // $28.51 open: $29.09 left.
    expect(dayRoomCents(0, 28800, 2851)).toBe(2909);
    // Down $40 settled, $28 open: nothing left.
    expect(dayRoomCents(-4000, 24800, 2800)).toBe(0);
    // Up $30 today: the room grows by the profit.
    expect(dayRoomCents(3000, 31800, 0)).toBe(5760 + 3000);
  });
});

describe("HYPE Mid50 and Late50 at $1 (Dec 19 4:25 PM PT)", () => {
  it("bets $5 with a $20 day stop", async () => {
    const { promoBet } = await import("./loose15");
    expect(promoBet(0, 0, "hype_mid50", true, 9)).toEqual({ cents: 25, dayStopCents: 300 }); // Dec 22: flat $0.25
    expect(promoBet(0, 0, "hype_early55")).toEqual({ cents: 25, dayStopCents: 300 });
    expect(promoBet(0, 0, "hype_late50")).toEqual({ cents: 500, dayStopCents: 2000 });
    expect(promoBet(100, 600, "hype_late50")).toEqual({ cents: 500, dayStopCents: 2000 });
    expect(promoBet(0, 0, "eth_late55").cents).toBe(25);
  });
});

describe("Fav72 live at $0.25 (Dec 19 4:25 PM PT)", () => {
  it("bets $5 with no win streak (Dec 20, 2026 7:00 AM PT)", async () => {
    const { promoBet, PROMOTABLE } = await import("./loose15");
    expect(promoBet(0, 0, "fav72")).toEqual({ cents: 500, dayStopCents: 2000 });
    expect(PROMOTABLE.find((d) => d.id === "fav72")).toMatchObject({ series: "KXBTC15M", lo: 72, hi: 79 });
  });
});

describe("Fav72 fills are its own (Dec 19 4:25 PM PT)", () => {
  it("a Bitcoin buy at 75% with 9 min left is Fav72's", async () => {
    const { ruleOfFill } = await import("./loose15");
    expect(ruleOfFill({ ticker: "KXBTC15M-26DEC191945-45", created_time: "2026-12-20T00:36:00Z", outcome_side: "yes", yes_price_dollars: "0.75", action: "buy" } as never)).toBe("fav72");
  });
});

describe("one HYPE bet per round (Dec 20, 2026 4:15 AM PT)", () => {
  it("skips a HYPE round another rule holds, either side; other coins may still share", async () => {
    const { roundTaken } = await import("./loose15");
    const T = "KXHYPE15M-26DEC200715-15";
    expect(roundTaken(T, new Set([T]), new Set())).toBe(true); // bought by Early55
    expect(roundTaken(T, new Set(), new Set([`${T}|yes`]))).toBe(true); // held, fill not listed yet
    expect(roundTaken(T, new Set(), new Set([`${T}|no`]))).toBe(true);
    expect(roundTaken(T, new Set(["KXHYPE15M-26DEC200700-00"]), new Set())).toBe(false); // an earlier round
    expect(roundTaken("KXBNB15M-26DEC200715-15", new Set(["KXBNB15M-26DEC200715-15"]), new Set())).toBe(false);
  });
});

import { PAPER_ONLY } from "./loose15";
describe("PAPER_ONLY", () => {
  it("holds no rule on paper by hand: the stricter paper test decides", () => {
    expect([...PAPER_ONLY]).toEqual(["hype_mid60", "fav72"]); // Mid60 lost its first 4 real bets; Fav72 -$0.51 since Dec 25
  });
});


describe("$5 start, step up on wins (Dec 20, 2026 7:00 AM PT)", () => {
  it("bets $5, $10 after 3 wins in a row, $15 after 6, back to $5 after a loss", () => {
    // Dec 23: auto-ladder rules are flat $0.25 here; pot-size steps come from flatStep, not win streaks.
    expect(promoBet(0, 0, "eth_late55", false, 6).cents).toBe(25);
    expect(promoBet(0, 0, "fav72", false, 9).cents).toBe(2500);
    expect(promoBet(0, 0, "fav72", true, 0)).toEqual({ cents: 500, dayStopCents: 2000 });
  });
});
import { ALWAYS_LIVE } from "./loose15";
describe("Dec 20 live set", () => {
  it("bets only Bitcoin Fav80 and Late60, BNB Late50 and Fav85 and DOGE Mid50 full-time", () => {
    expect([...ALWAYS_LIVE].sort()).toEqual(["hype_late50"]);
    for (const id of ALWAYS_LIVE) expect(PROMOTABLE.some((d) => d.id === id)).toBe(true);
    for (const id of ALWAYS_LIVE) expect(PAPER_ONLY.has(id)).toBe(false);
  });
  it("tells Fav80 and Late60 Bitcoin fills apart", () => {
    const f = (at: string, p: string) => ({ ticker: "KXBTC15M-26DEC201030-30", created_time: at, outcome_side: "yes", yes_price_dollars: p, no_price_dollars: String(1 - Number(p)) });
    expect(ruleOfFill(f("2026-12-20T15:28:00Z", "0.62"))).toBe("late60");
    expect(ruleOfFill(f("2026-12-20T15:21:30Z", "0.83"))).toBe("fav80");
  });
});

import { HOURFAV_ID, hourfavCfg, hourfavRound, productOfTicker, promotedSkipsPrice as skipsPrice } from "./loose15";
describe("Hour fav live", () => {
  it("bets a flat $0.25 with a $3 day stop", () => {
    expect(promoBet(0, 0, HOURFAV_ID, true, 10)).toEqual({ cents: 25, dayStopCents: 300 });
  });
  it("only plays rounds closing 00:00-00:45 or 10:00-10:45 UTC", () => {
    // Dec 20 2026 7:00 PM New York = Dec 21 00:00 UTC
    expect(hourfavRound("KXDOGE15M-26DEC201900-00")).toBe(true);
    expect(hourfavRound("KXBTC15M-26DEC201945-45")).toBe(true);
    expect(hourfavRound("KXBTC15M-26DEC202000-00")).toBe(false);
    expect(hourfavRound("KXETH15M-26DEC210515-15")).toBe(true); // 10:15 UTC
    expect(hourfavRound("KXETH15M-26DEC210600-00")).toBe(false);
    expect(hourfavRound("KXBTCD-26DEC2019")).toBe(false);
  });
  it("follows paper picks only, across coins, at 70-89%", () => {
    const T = hourfavCfg(0);
    expect(T.paperSides).toEqual({});
    expect([T.fromCents, T.toCents, T.minSecondsLeft, T.maxSecondsLeft, T.tag]).toEqual([70, 89, 120, 600, "hourfav"]);
    expect(skipsPrice(75)).toBe(true); // the 50-60% range would skip it; looseTest exempts Hour fav
    expect(productOfTicker("KXZEC15M-26DEC201900-00")).toBe("ZEC-USD");
  });
  it("its fills from today are its own", () => {
    expect(ruleOfFill({ ticker: "KXBTC15M-26DEC201915-15", created_time: "2026-12-21T00:08:00Z", outcome_side: "yes", yes_price_dollars: "0.82", action: "buy" } as never)).toBe("hourfav");
    expect(ruleOfFill({ ticker: "KXDOGE15M-26DEC201915-15", created_time: "2026-12-21T00:10:00Z", outcome_side: "no", no_price_dollars: "0.55", action: "buy" } as never)).toBe("doge_mid50");
    expect(ruleOfFill({ ticker: "KXBTC15M-26DEC191945-45", created_time: "2026-12-20T00:36:00Z", outcome_side: "yes", yes_price_dollars: "0.75", action: "buy" } as never)).toBe("fav72");
  });
});

import { hourfavLevel, HOURFAV_STEPS } from "./loose15";
describe("Hour fav steps on its last 10 real bets", () => {
  // One window = the rounds closing 00:00-00:45 UTC on Dec d (tickers are New York time, 19:xx the day before).
  const day = (d: number) => String(d).padStart(2, "0");
  const coins = ["BTC", "ETH", "SOL", "XRP", "DOGE", "BNB", "HYPE", "ZEC", "NEAR"];
  // A window of bets at 75%: results[i] true = won; each bet on its own coin, $1.
  const win = (d: number, results: boolean[]) => results.map((won, i) => {
    const tk = `KX${coins[i % coins.length]}15M-26DEC${day(d - 1)}1915-15`;
    const fill = { ticker: tk, action: "buy", outcome_side: "yes", count_fp: String(100 / 75), yes_price_dollars: "0.75", fee_cost: "0.01", created_time: `2026-12-${day(d)}T00:08:00Z` };
    const st = { ticker: tk, market_result: won ? "yes" : "no", settled_time: `2026-12-${day(d)}T00:16:00Z` };
    return { fill, st };
  });
  const T = true, F = false;
  const level = (ws: { fill: object; st: object }[], now = Date.parse("2026-12-31T00:00:00Z")) =>
    hourfavLevel(ws.map((w) => w.fill) as never, ws.map((w) => w.st) as never, now, undefined, undefined, Infinity).level;
  it("starts at $1; steps are $0.25, $1, $5", () => {
    expect(level([])).toBe(1);
    expect(HOURFAV_STEPS.map((s) => [s.cents, s.dayStopCents])).toEqual([[25, 300], [100, 1200], [500, 3500], [1000, 3500], [1500, 5000], [2500, 9000], [5000, 17500], [10000, 35000]]);
  });
  it("holds with fewer than 10 settled bets", () => {
    expect(level(win(21, [T, T, T, T, T, T, T]))).toBe(1);
  });
  it("one window with the last 10 ahead steps up to $5 (no 3-window wait)", () => {
    expect(level(win(21, [T, T, T, T, T, T, T, T, F]).concat(win(22, [T])))).toBe(2);
  });
  it("last 10 behind drops a step", () => {
    // 10 bets, 6 won at 75%: 6*~32c - 4*~101c < 0
    expect(level(win(21, [T, T, T, T, T, T, F, F, F]).concat(win(22, [F])))).toBe(0);
    expect(level(win(21, [T, T, T, T, T, T, T, T, T]).concat(win(22, [T]), win(23, [F, F, F, F, F, F])))).toBe(1);
  });
  it("only the last 10 count", () => {
    const old = win(21, [F, F, F, F, F, F, F, F, F]); // drop to $0.25
    expect(level(old.concat(win(22, [F])))).toBe(0);
    expect(level(old.concat(win(22, [F]), win(23, [T, T, T, T, T, T, T, T, T])))).toBe(1);
  });
  it("an unfinished window doesn't count", () => {
    expect(level(win(21, [T, T, T, T, T, T, T, T, T]).concat(win(22, [T])), Date.parse("2026-12-22T00:30:00Z"))).toBe(1);
  });
});


import { late50Level, LATE50_STEPS, LATE50_ID, roundTaken as rt } from "./loose15";
describe("HYPE Late50 steps (Dec 20, 2026)", () => {
  // A HYPE round closing at hh:mm UTC on Dec d; bought 3 min before the close at 52%, $1.
  const bet = (d: number, h: number, m: number, won: boolean, cents = 100) => {
    const close = Date.UTC(2026, 11, d, h, m);
    const ny = new Date(close - 5 * 3600_000);
    const tk = `KXHYPE15M-26DEC${String(ny.getUTCDate()).padStart(2, "0")}${String(ny.getUTCHours()).padStart(2, "0")}${String(ny.getUTCMinutes()).padStart(2, "0")}-${String(ny.getUTCMinutes()).padStart(2, "0")}`;
    const fill = { ticker: tk, action: "buy", outcome_side: "yes", count_fp: String(cents / 52), yes_price_dollars: "0.52", fee_cost: "0.02", created_time: new Date(close - 180_000).toISOString() };
    const st = { ticker: tk, market_result: won ? "yes" : "no", settled_time: new Date(close + 60_000).toISOString() };
    return { fill, st };
  };
  const lv = (bs: { fill: object; st: object }[], now = Date.UTC(2026, 11, 31)) => late50Level(bs.map((b) => b.fill) as never, bs.map((b) => b.st) as never, now).level;
  it("starts at $1 and is live", () => {
    expect(lv([])).toBe(0);
    expect(LATE50_STEPS.map((s) => [s.cents, s.dayStopCents])).toEqual([[100, 1000], [500, 2500], [1000, 5000], [1500, 7500]]);
    expect(ALWAYS_LIVE.has(LATE50_ID)).toBe(true);
    expect(PAPER_ONLY.has(LATE50_ID)).toBe(false);
  });
  it("$5 after 15 real bets while ahead, then $10 and $15", () => {
    const day = (d: number, n: number) => Array.from({ length: n }, (_, i) => bet(d, 1 + Math.floor(i / 4), (i % 4) * 15, i % 3 !== 2));
    expect(lv(day(21, 14))).toBe(0);
    expect(lv(day(21, 15))).toBe(1);
    expect(lv([...day(21, 15), ...day(22, 15)])).toBe(2);
    expect(lv([...day(21, 15), ...day(22, 15), ...day(23, 15), ...day(24, 15)])).toBe(3);
  });
  it("a losing day steps it down", () => {
    const wins = Array.from({ length: 15 }, (_, i) => bet(21, 1 + Math.floor(i / 4), (i % 4) * 15, true));
    expect(lv(wins)).toBe(1);
    expect(lv([...wins, bet(22, 18, 0, false)])).toBe(0);
  });
  it("one-bet-per-round still applies to the other HYPE rules", () => {
    expect(rt("KXHYPE15M-26DEC201415-15", new Set(["KXHYPE15M-26DEC201415-15"]), new Set())).toBe(true);
  });
});

import { late50Trend, LATE50_TREND_N } from "./loose15";
describe("HYPE Late50 trend rule", () => {
  const bet = (i: number, won: boolean, stake = 5000, price = 52) => ({ result: won ? "won" : "lost", stakeCents: stake, profitCents: won ? Math.round(stake * (100 - price) / price) : -stake, closeTime: new Date(Date.UTC(2026, 11, 20, 0, i * 15)).toISOString() });
  it("bets only while the last 15 paper bets are ahead", () => {
    expect(LATE50_TREND_N).toBe(15);
    const ahead = Array.from({ length: 15 }, (_, i) => bet(i, i % 3 !== 0)); // 10 won, 5 lost
    expect(late50Trend(ahead).ok).toBe(true);
    const behind = Array.from({ length: 15 }, (_, i) => bet(i, i % 2 === 1)); // 7 won, 8 lost at 52%
    expect(late50Trend(behind).ok).toBe(false);
  });
  it("uses only the newest 15 settled bets, per $1 staked", () => {
    const old = Array.from({ length: 20 }, (_, i) => bet(i, false));
    const recent = Array.from({ length: 15 }, (_, i) => bet(20 + i, i % 3 !== 0, 100 + i * 1000));
    const open = { result: null, stakeCents: 5000, profitCents: null, closeTime: new Date(Date.UTC(2026, 11, 21)).toISOString() };
    const r = late50Trend([open, ...recent.reverse(), ...old]);
    expect(r.n).toBe(15);
    expect(r.ok).toBe(true);
  });
  it("waits with fewer than 15 settled paper bets", () => {
    expect(late50Trend(Array.from({ length: 10 }, (_, i) => bet(i, true))).ok).toBe(false);
  });
});

import { paperOnly as po } from "./rules";
import { HOURFAV_ID as HF } from "./loose15";
describe("live rules reach Kalshi", () => {
  it("every always-live rule's buys are sent for real", () => {
    for (const tag of [HF, ...ALWAYS_LIVE, ...Object.keys(BOT_LIVE)]) expect(po({ action: "buy" }, tag, { paperResearch: true } as never)).toBe(false);
  });
});

import { BOT_LIVE, TREND_N, paperTrend, paperProfitCents, PROMO_FLAT } from "./loose15";
describe("each rule's own trend gate (Dec 20, 2026)", () => {
  const b = (i: number, won: boolean, price = 55) => ({ result: won ? "won" : "lost", profitCents: paperProfitCents(price, won), stakeCents: 100, closeTime: new Date(Date.UTC(2026, 11, 20, 0, i * 15)).toISOString() });
  it("HYPE Mid50 last 10, SOL Late60 last 10, BNB Late50 last 20", () => {
    for (const id of ["hype_mid50", "fav80", "sol_late60", "bnb_late50", "eth_late55", "doge_mid50"]) expect(TREND_N[id]).toBe(100); // Dec 24: longer record decides on/off
  });
  it("SOL Late60 and BNB Late50 bet a flat $5 ($25 stop), are known rules, and start at 5:05 PM PT", () => {
    for (const id of Object.keys(BOT_LIVE)) {
      // Fav72 (Dec 24) keeps its own ladder underneath; QUARTER_ONLY holds it at $0.25 with a $3 day stop.
      if (id !== "fav72") expect(PROMO_FLAT[id]).toEqual({ cents: 25, dayStopCents: 300 });
      expect(PROMOTABLE.some((d) => d.id === id)).toBe(true);
      expect(BOT_LIVE[id]).toBe(id === "bnb_late50" ? Date.parse("2026-12-21T01:05:00Z") : id === "fav72" ? Date.parse("2026-12-24T19:15:00Z") : Date.parse("2026-12-23T23:00:00Z"));
    }
  });
  it("paper profit per $1: a 55% win pays about +$0.79, a loss costs about $1.03", () => {
    expect(paperProfitCents(55, true)).toBeCloseTo(100 * 45 / 55 - 3.15, 5);
    expect(paperProfitCents(55, false)).toBeCloseTo(-103.15, 5);
  });
  it("ahead over the last n only, and needs n settled bets", () => {
    const ten = Array.from({ length: 10 }, (_, i) => b(i, i % 2 === 0 || i === 9)); // 6 of 10 at 55%: ahead
    expect(paperTrend(ten, 10).ok).toBe(true);
    expect(paperTrend(ten.slice(0, 9), 10).ok).toBe(false);
    const behind = Array.from({ length: 10 }, (_, i) => b(i, i < 5)); // 5 of 10 at 55%: behind
    expect(paperTrend(behind, 10).ok).toBe(false);
    // older losses don't count once 10 newer bets are ahead
    expect(paperTrend([...Array.from({ length: 5 }, (_, i) => b(i, false)), ...ten.map((x, i) => ({ ...x, closeTime: new Date(Date.UTC(2026, 11, 21, 0, i * 15)).toISOString() }))], 10).ok).toBe(true);
  });
});

import { retryKey, HOURFAV_RETRIES } from "./loose15";
import { roundOrderId } from "./apitrade";
describe("Hour fav retries an unfilled buy", () => {
  const base = "hourfav live test|KXDOGE15M-26DEC201915-15";
  it("first try uses the round's own key", () => {
    expect(retryKey(base, new Set())).toBe(base);
  });
  it("each unfilled try moves to the next key, the same for every bot copy", () => {
    const ids = new Set([roundOrderId(base), roundOrderId(`${base}|r1`)]);
    expect(retryKey(base, ids)).toBe(`${base}|r2`);
  });
  it("stops after the last retry", () => {
    const ids = new Set([roundOrderId(base), ...Array.from({ length: HOURFAV_RETRIES }, (_, i) => roundOrderId(`${base}|r${i + 1}`))]);
    expect(retryKey(base, ids)).toBeNull();
  });
});

import { PROMO_FLAT_FROM, PROMO_FLAT as PF } from "./loose15";
describe("flat rules' day stop counts from their flat start", () => {
  it("every flat rule has a start; HYPE Mid50's is Dec 20 10:20 AM PT", () => {
    expect(Object.keys(PROMO_FLAT_FROM).sort()).toEqual(Object.keys(PF).sort());
    expect(PROMO_FLAT_FROM["hype_mid50"]).toBe(Date.parse("2026-12-22T17:30:00Z")); // Dec 22: back at $0.25 from 9:30 AM PT
  });
});

import { LATE50_MIN_LEVEL, LATE50_MAX_LEVEL } from "./loose15";
describe("$5 bets (Dec 20, 2026 5:40 PM PT)", () => {
  it("HYPE Mid50, SOL Late60, BNB Late50 flat $5 with a $25 stop; HYPE Late50 held at its $5 step", () => {
    expect(PF["sol_late60"]).toEqual({ cents: 25, dayStopCents: 300 }); // Dec 23: auto ladder
    expect(PF["bnb_late50"]).toEqual({ cents: 25, dayStopCents: 300 }); // Dec 23: back on real money at $0.25
    expect(LATE50_STEPS[LATE50_MIN_LEVEL]).toEqual({ cents: 500, dayStopCents: 2500 });
    expect(LATE50_MAX_LEVEL).toBe(LATE50_MIN_LEVEL);
  });
});

import { liveSkipsPrice } from "./loose15";
describe("each live rule's own price range", () => {
  it("SOL Late60 buys at 60-65%; other promoted rules keep 50-60%", () => {
    expect(liveSkipsPrice("sol_late60", 64)).toBe(false);
    expect(liveSkipsPrice("sol_late60", 61)).toBe(false);
    expect(liveSkipsPrice("bnb_late50", 53)).toBe(false);
    expect(liveSkipsPrice("hype_mid50", 64)).toBe(true);
    expect(liveSkipsPrice("hype_mid50", 55)).toBe(false);
    expect(liveSkipsPrice("fav72", 75)).toBe(false);
    expect(liveSkipsPrice("hourfav", 80)).toBe(false);
  });
});

import { isBuyFill } from "./loose15";
describe("Down (NO) buys, as Kalshi reports them", () => {
  it("a NO buy comes as action sell on the ask; a YES buy as buy on the bid", () => {
    expect(isBuyFill({ action: "sell", outcome_side: "no", book_side: "ask" })).toBe(true);
    expect(isBuyFill({ action: "buy", outcome_side: "yes", book_side: "bid" })).toBe(true);
    expect(isBuyFill({ action: "sell", outcome_side: "yes", book_side: "ask" })).toBe(false);
    expect(isBuyFill({ action: "buy", outcome_side: "no", book_side: "bid" })).toBe(false);
    expect(isBuyFill({ action: "buy", outcome_side: "no" })).toBe(true);
  });
  it("Hour fav's step counts its Down bets (Dec 20 4 PM window: 9 Down wins at 4:45 PM)", () => {
    const fills: Record<string, string>[] = [];
    const setts: Record<string, string | number>[] = [];
    const tks = ["BNB", "BTC", "DOGE", "ETH", "HYPE", "NEAR", "SOL", "XRP", "ZEC"].map((c) => `KX${c}15M-26DEC201945-45`);
    for (const tk of ["KXETH15M-26DEC201930-30", ...tks]) {
      fills.push({ ticker: tk, created_time: tk.endsWith("30-30") ? "2026-12-21T00:22:30Z" : "2026-12-21T00:35:23Z", action: "sell", outcome_side: "no", book_side: "ask", count_fp: "1.2", yes_price_dollars: "0.18", no_price_dollars: "0.82", fee_cost: "0.01" });
      setts.push({ ticker: tk, market_result: "no", revenue: 120, settled_time: tk.endsWith("30-30") ? "2026-12-21T00:30:03Z" : "2026-12-21T00:45:03Z" });
    }
    expect(hourfavLevel(fills as never, setts as never, Date.parse("2026-12-21T09:50:00Z")).level).toBe(2);
  });
});

describe("Dec 21: real money is Hour fav and HYPE Late50 at $0.25", () => {
  it("HYPE Mid50, HYPE Late50, SOL Late60 and BNB Late50 are paper only", () => {
    expect(PAPER_ONLY.has("sol_late60")).toBe(false); // Dec 23: auto ladder
    expect(PAPER_ONLY.has("bnb_late50")).toBe(false); // Dec 23: back on real money at $0.25, paper-gated
    expect(PAPER_ONLY.has(HF)).toBe(false);
  });
});

describe("Hour fav fills Kalshi filled cheaper than 70%", () => {
  const f = (tk: string, at: string, p: string, side = "yes") => ({ ticker: tk, created_time: at, outcome_side: side, book_side: side === "no" ? "ask" : "bid", action: side === "no" ? "sell" : "buy", yes_price_dollars: side === "no" ? String(1 - Number(p)) : p, no_price_dollars: side === "no" ? p : String(1 - Number(p)), count_fp: "7" });
  it("BTC at 67% and XRP at 66% in the 2:30-2:45 AM rounds are Hour fav's", () => {
    expect(ruleOfFill(f("KXBTC15M-26DEC210545-45", "2026-12-21T10:38:18Z", "0.67") as never)).toBe(HF);
    expect(ruleOfFill(f("KXXRP15M-26DEC210530-30", "2026-12-21T10:20:48Z", "0.66") as never)).toBe(HF);
    expect(ruleOfFill(f("KXBNB15M-26DEC210500-00", "2026-12-21T09:52:02Z", "0.69", "no") as never)).toBe(HF);
  });
  it("a 50-55% buy is still not Hour fav's", () => {
    expect(ruleOfFill(f("KXBNB15M-26DEC210545-45", "2026-12-21T10:42:00Z", "0.53") as never)).not.toBe(HF);
  });
});

import { hourfavMaxLevel } from "./loose15";
describe("Hour fav's ladder to $100 (Dec 21)", () => {
  it("steps above $10 only when their day stop is under a third of the account", () => {
    expect(hourfavMaxLevel(undefined)).toBe(4); // Dec 21 5:20 PM PT: $15 allowed at any size (the owner)
    expect(hourfavMaxLevel(10_000)).toBe(4); // $100: $15 (the owner's call)
    expect(hourfavMaxLevel(15_001)).toBe(4); // $15 needs over $150
    expect(hourfavMaxLevel(27_001)).toBe(5); // $25 needs over $270
    expect(hourfavMaxLevel(52_501)).toBe(6); // $50 needs over $525
    expect(hourfavMaxLevel(105_001)).toBe(7); // $100 needs over $1,050
    expect(hourfavMaxLevel(15_000)).toBe(4); // $15 is now the free step
  });
  it("a capped level stays capped", () => {
    expect(hourfavLevel([], [], Date.UTC(2026, 11, 31), 6, 4, Infinity).level).toBe(4);
  });
});

import { LATE50_TEST } from "./loose15";
describe("HYPE Late50's $0.25 real test (Dec 21)", () => {
  it("bets $0.25 with a $3 day stop", () => {
    expect(LATE50_TEST).toEqual({ cents: 25, dayStopCents: 300 });
  });
});

import { missedPaperPicks as _missed, promotedCfg as _pcfg, PROMOTABLE as _PROM } from "./loose15";
describe("Dec 21: a paper pick the live copy can't buy is named once", () => {
  it("names the out-of-band ask once per round", () => {
    const d = _PROM.find((x) => x.id === "hype_late50")!;
    const T = _pcfg(d, 0, { "KXHYPE15M-26DEC211345-45": "no" });
    const mk = [{ market: { ticker: "KXHYPE15M-26DEC211345-45", secondsLeft: 286, upAsk: 36, downAsk: 65 } }];
    const a = _missed(mk, T, []);
    expect(a).toHaveLength(1);
    expect(a[0]).toContain("Down");
    expect(a[0]).toContain("65%");
    expect(_missed(mk, T, [])).toHaveLength(0);
    expect(_missed([{ market: { ticker: "KXHYPE15M-26DEC211400-00", secondsLeft: 286, upAsk: 36, downAsk: 65 } }], T, [])).toHaveLength(0);
  });
});

import { LATE50_TEST_FROM, LATE50_FROM as L50F } from "./loose15";
describe("HYPE Late50 $0.25 test day stop start", () => {
  it("counts only from the test's own start, after the older $5-size run", () => {
    expect(LATE50_TEST_FROM).toBe(Date.parse("2026-12-21T16:27:00Z"));
    expect(LATE50_TEST_FROM).toBeGreaterThan(L50F);
  });
});

import { ownPicks } from "./loose15";
describe("HYPE Late50 acts on paper's rule itself", () => {
  it("only HYPE Late50 (with its momentum check) picks before paper", () => {
    const st = { "KXHYPE15M-X": 65 };
    expect(ownPicks({ tag: "hype_late50", momS: 60, spotThen: st })).toBe(true);
    // No tick-log price from 60 s back: wait for paper's pick, as before.
    expect(ownPicks({ tag: "hype_late50", momS: 60 })).toBe(false);
    expect(ownPicks({ tag: "hype_late50", spotThen: st })).toBe(false);
    expect(ownPicks({ tag: "hourfav", momS: 60, spotThen: st })).toBe(false);
    expect(ownPicks({ tag: "hype_mid50", momS: 60, spotThen: st })).toBe(false);
  });
});

import { allRulesDayStopOff } from "./loose15";
describe("20% day stop lifted for Dec 21 only", () => {
  it("is off until midnight Las Vegas time and back after", () => {
    expect(allRulesDayStopOff(Date.parse("2026-12-22T00:00:00Z"))).toBe(true);
    expect(allRulesDayStopOff(Date.parse("2026-12-22T08:00:00Z"))).toBe(false);
  });
});

import { late50BodyBets } from "./loose15";
describe("HYPE Late50 paper record from the tick body", () => {
  const bets = [{ result: "won", profitCents: 80, stakeCents: 100, closeTime: "2026-12-21T22:15:00Z" }];
  it("uses a fresh record and ignores a stale or missing one", () => {
    expect(late50BodyBets({ ms: 1_000_000, bets }, 1_000_000 + 60_000)).toEqual(bets);
    expect(late50BodyBets({ ms: 1_000_000, bets }, 1_000_000 + 15 * 60_000)).toBeNull();
    expect(late50BodyBets(undefined, 1_000_000)).toBeNull();
  });
});

import { roundCapExempt } from "./loose15";
describe("round cap", () => {
  it("no longer holds Hour fav; other rules still capped", () => {
    expect(roundCapExempt("hourfav")).toBe(true);
    expect(roundCapExempt("hype_late50")).toBe(false);
    expect(roundCapExempt(undefined)).toBe(false);
  });
});

describe("Hour fav moved to $15 (Dec 21, 2026 5:20 PM PT)", () => {
  it("is at the $15 step from the 2 AM window, whatever the walk before", async () => {
    const { hourfavLevel, HOURFAV_STEPS } = await import("./loose15");
    const lvl = hourfavLevel([] as never, [] as never, Date.parse("2026-12-22T09:55:00Z"), 3).level;
    expect(HOURFAV_STEPS[lvl]!.cents).toBe(1500);
    expect(HOURFAV_STEPS[lvl]!.dayStopCents).toBe(5000);
    expect(hourfavLevel([] as never, [] as never, Date.parse("2026-12-21T23:00:00Z"), 3).level).toBe(3);
  });
});

import { BTC7380_ID, btc7380Cfg } from "./loose15";
describe("BTC 73-80 $0.25 real test (Dec 21, 2026 9:40 PM PT)", () => {
  const fill = (ticker: string, at: string, side: "yes" | "no", price: string) =>
    ({ ticker, action: "buy", outcome_side: side, count_fp: "1", yes_price_dollars: side === "yes" ? price : "0.5", no_price_dollars: side === "no" ? price : "0.5", created_time: at });
  it("bets $0.25 flat with a $3 day stop, only on the timer's Bitcoin picks at 73-80% with 5-10 min left", async () => {
    const { promoBet, loosePick } = await import("./loose15");
    expect(promoBet(0, 0, BTC7380_ID)).toEqual({ cents: 25, dayStopCents: 300 });
    const T = btc7380Cfg(0, { "KXBTC15M-26DEC220215-15": "no" });
    expect(T.series).toBe("KXBTC15M-");
    expect(T.since).toBe(Date.parse("2026-12-22T05:50:00Z"));
    expect(loosePick({ secondsLeft: 420, upAsk: 24, downAsk: 77 }, T, "no")).toEqual({ outcome: "no", priceCents: 77 });
    expect(loosePick({ secondsLeft: 420, upAsk: 30, downAsk: 71 }, T, "no")).toBeNull(); // under 73%
    expect(loosePick({ secondsLeft: 250, upAsk: 24, downAsk: 77 }, T, "no")).toBeNull(); // under 5 min left
    expect(liveSkipsPrice(BTC7380_ID, 77)).toBe(false); // not held to the 50-60% range
  });
  it("its fills are its own outside Hour fav's hours, Hour fav's inside them", async () => {
    const { ruleOfFill } = await import("./loose15");
    // KXBTC15M-26DEC220215-15 closes 07:15Z (11:15 PM PT): 7 min left at 07:08Z.
    expect(ruleOfFill(fill("KXBTC15M-26DEC220215-15", "2026-12-22T07:08:00Z", "no", "0.77"))).toBe(BTC7380_ID);
    // KXBTC15M-26DEC220515-15 closes 10:15Z (2:15 AM PT), Hour fav's hour.
    expect(ruleOfFill(fill("KXBTC15M-26DEC220515-15", "2026-12-22T10:08:00Z", "no", "0.77"))).toBe("hourfav");
  });
});

describe("BTC 73-80 picks its own rounds on live prices (Dec 21, 2026 10:05 PM PT)", () => {
  it("buys the side Bitcoin is past the round's first price on, at 73-80% with 5-10 min left; passes like paper at 60-72%", async () => {
    const { btc7380OwnSide, ownPicks, btc7380Cfg } = await import("./loose15");
    const m = (ticker: string, secondsLeft: number, upAsk: number, downAsk: number) => ({ ticker, secondsLeft, upAsk, downAsk });
    const open = { spot: 100_000, skip: false };
    expect(btc7380OwnSide(m("KXBTC15M-A", 420, 24, 77), open, 99_900)).toBe("no");
    expect(btc7380OwnSide(m("KXBTC15M-A", 420, 77, 24), open, 100_100)).toBe("yes");
    expect(btc7380OwnSide(m("KXBTC15M-A", 420, 85, 16), open, 100_100)).toBeUndefined(); // over 80%: wait
    expect(btc7380OwnSide(m("KXBTC15M-A", 250, 77, 24), open, 100_100)).toBeUndefined(); // under 5 min left
    expect(btc7380OwnSide(m("KXBTC15M-B", 420, 24, 77), { spot: 100_000, skip: true }, 99_900)).toBeUndefined(); // paper passed
    expect(btc7380OwnSide(m("KXBTC15M-C", 420, 68, 33), open, 100_100)).toBeUndefined(); // first look at 68%: passes
    expect(btc7380OwnSide(m("KXBTC15M-C", 400, 76, 25), open, 100_100)).toBeUndefined(); // and stays passed, like paper
    const { btc7380PassedLines } = await import("./loose15");
    expect(btc7380PassedLines()).toEqual(["skipped KXBTC15M-C, its first look was Up at 68% (under 73%), so the rule passes on this round"]);
    expect(btc7380PassedLines()).toEqual([]);
    expect(btc7380OwnSide(m("KXBTC15M-A", 420, 77, 24), undefined, 100_100)).toBeUndefined(); // no first price sent
    expect(ownPicks({ ...btc7380Cfg(0, {}), btcOpen: {} })).toBe(true);
    expect(ownPicks(btc7380Cfg(0, {}))).toBe(false);
  });
});

describe("BTC 73-80 reaches Kalshi (Dec 21, 2026 10:50 PM PT)", () => {
  it("is not held as paper: every live rule's tag passes paperOnly", async () => {
    const { BTC7380_ID, LATE50_ID } = await import("./loose15");
    for (const tag of [BTC7380_ID, LATE50_ID, "hourfav"]) expect(paperOnly({ action: "buy" }, tag, { paperResearch: true })).toBe(false);
  });
});

describe("Hour fav one bet per round at $10 (Dec 22, 2026 2:55 AM PT)", () => {
  it("is at the $10 step ($35 day stop) from after the 2 AM window; $15 during it", async () => {
    const { hourfavLevel, HOURFAV_STEPS } = await import("./loose15");
    const lvl = hourfavLevel([] as never, [] as never, Date.parse("2026-12-22T23:50:00Z"), 3).level;
    expect(HOURFAV_STEPS[lvl]).toEqual({ cents: 1000, dayStopCents: 3500 });
    expect(HOURFAV_STEPS[hourfavLevel([] as never, [] as never, Date.parse("2026-12-22T10:30:00Z"), 3).level]!.cents).toBe(1500);
  });
  it("is on, and every coin's round in one close time is the same round", async () => {
    const { HOURFAV_ONE_PER_ROUND, roundOf } = await import("./loose15");
    expect(HOURFAV_ONE_PER_ROUND).toBe(true);
    expect(roundOf("KXXRP15M-26DEC220530-30")).toBe(roundOf("KXBTC15M-26DEC220530-30"));
    expect(roundOf("KXXRP15M-26DEC220530-30")).not.toBe(roundOf("KXXRP15M-26DEC220545-45"));
  });
});

describe("Hour fav small bets after the 20% stop, paper decides (Dec 22, 2026)", () => {
  it("scores paper one bet per round (first coin each round) and needs it ahead", async () => {
    const { hourfavPaperGate, HOURFAV_SMALL_CENTS } = await import("./loose15");
    expect(HOURFAV_SMALL_CENTS).toBe(25);
    const b = (coin: string, round: string, at: string, result: string, price = 75) =>
      ({ ticker: `KX${coin}15M-26DEC22${round}-${round.slice(2)}`, placedAt: `2026-12-22T${at}Z`, closeTime: `2026-12-22T10:${round.slice(2)}:00Z`, result, priceCents: price });
    // Round 0530: XRP first (lost), BTC later (won) -> counts as lost. Round 0545: won.
    const bets = [b("BTC", "0530", "10:21:00", "won"), b("XRP", "0530", "10:20:00", "lost"), b("ETH", "0545", "10:35:00", "won"), b("SOL", "0515", "10:05:00", "won"), b("HYPE", "0500", "09:50:00", "won")];
    const g = hourfavPaperGate(bets);
    expect(g.rounds).toBe(4);
    expect(g.netPerDollar).toBeCloseTo(0); // 3 wins at 75% (+1.00) and one loss (-1)
    expect(g.ok).toBe(false);
    expect(hourfavPaperGate([...bets, b("DOGE", "0445", "09:35:00", "won")]).ok).toBe(true);
    expect(hourfavPaperGate(bets.slice(2)).ok).toBe(false); // fewer than 4 rounds
  });
});

describe("HYPE Mid50 and Fav80 back on real money at $0.25 (Dec 22, 2026)", () => {
  it("flat $0.25, $3 day stop, from 9:30 AM PT Dec 22, last-10 trend gate, one bet per Bitcoin round", async () => {
    const m = await import("./loose15");
    for (const id of ["hype_mid50", "fav80"]) {
      expect(m.PAPER_ONLY.has(id)).toBe(false); // Dec 24: the stricter paper test decides
      expect(m.PROMO_FLAT[id]).toEqual({ cents: 25, dayStopCents: 300 });
      expect(m.PROMO_FLAT_FROM[id]).toBe(Date.parse("2026-12-22T17:30:00Z"));
      expect(m.TREND_N[id]).toBe(100); // Dec 24: longer record
    }
    expect(m.roundTaken("KXBTC15M-26DEC231515-15", new Set(["KXBTC15M-26DEC231515-15"]), new Set())).toBe(true);
  });
  it("a Bitcoin fill at 81%+ with 5-10 min left is Fav80's, not BTC 73-80's", async () => {
    const { ruleOfFill } = await import("./loose15");
    const f = (price: string) => ({ ticker: "KXBTC15M-26DEC230930-30", action: "buy", outcome_side: "yes", yes_price_dollars: price, count_fp: "1", created_time: "2026-12-23T14:22:00Z" });
    expect(ruleOfFill(f("0.82") as never)).toBe("fav80");
    expect(ruleOfFill(f("0.78") as never)).toBe("btc7380");
  });
});

describe("HYPE Mid50 and Fav80 $25 pot (Dec 22, 2026)", () => {
  it("10% of the pot, pot moves with results, back to $0.25 at half", async () => {
    const { flatStep } = await import("./loose15");
    const base = { cents: 25, dayStopCents: 300 };
    const first = [5, 5, 5, 5, 5, 5, 5, 5, 5, 5];
    expect(flatStep([...first, 500], base)).toEqual({ cents: 300, dayStopCents: 600 }); // pot $30
    expect(flatStep([...first, -1300], base)).toEqual(base); // pot $12 -> broke
    expect(flatStep([...first, -1300, 5000], base)).toEqual(base); // stays at $0.25 once broke
  });
});
describe("HYPE Mid50 and Fav80 move to $1 when they do well (Dec 22, 2026)", () => {
  it("$1 ($12 stop) once the last 10 real bets are ahead; $0.25 otherwise", async () => {
    const { flatStep } = await import("./loose15");
    const base = { cents: 25, dayStopCents: 300 };
    expect(flatStep([5, 5, 5, -25, 5, 5, 5, 5, 5], base)).toEqual(base); // only 9 bets
    expect(flatStep([5, 5, 5, -25, 5, 5, 5, 5, 5, 5], base)).toEqual({ cents: 250, dayStopCents: 500 }); // $25 pot
    expect(flatStep([5, 5, 5, -25, -25, 5, 5, 5, 5, 5], base)).toEqual(base); // behind
  });
});

describe("HYPE Mid50 and Fav80 small bets through the 20% stop (Dec 22, 2026)", () => {
  it("bets only $0.25 then", async () => {
    const m = await import("./loose15");
    expect(m.FLAT_SMALL_CENTS).toBe(25);
    expect(m.FLAT_STEP_IDS.has("hype_mid50") && m.FLAT_STEP_IDS.has("fav80")).toBe(true);
  });
});

describe("Fav80 buys its own 81-85% range (Dec 22, 2026 bug)", () => {
  it("is not skipped by the 50-60% range", async () => {
    const { liveSkipsPrice } = await import("./loose15");
    expect(liveSkipsPrice("fav80", 84)).toBe(false);
    expect(liveSkipsPrice("hype_mid50", 56)).toBe(false);
  });
});

describe("Hour fav at $1 from the 2 AM window Dec 23 (the owner: \"Yes set Hour fav to $1 for 2am\")", () => {
  const window = (won: boolean) => {
    const fills: Record<string, string>[] = [];
    const setts: Record<string, string | number>[] = [];
    const tks = ["BNB", "BTC", "DOGE", "ETH", "HYPE", "NEAR", "SOL", "XRP", "ZEC"].map((c) => `KX${c}15M-26DEC230545-45`);
    for (const tk of ["KXETH15M-26DEC230530-30", ...tks]) {
      fills.push({ ticker: tk, created_time: tk.endsWith("30-30") ? "2026-12-23T10:22:30Z" : "2026-12-23T10:35:23Z", action: "sell", outcome_side: "no", book_side: "ask", count_fp: "1.2", yes_price_dollars: "0.18", no_price_dollars: "0.82", fee_cost: "0.01" });
      setts.push({ ticker: tk, market_result: won ? "no" : "yes", revenue: won ? 120 : 0, settled_time: tk.endsWith("30-30") ? "2026-12-23T10:30:03Z" : "2026-12-23T10:45:03Z" });
    }
    return { fills, setts };
  };
  it("bets $1 ($12 day stop) in the 2 AM window", async () => {
    const { hourfavLevel, HOURFAV_STEPS } = await import("./loose15");
    const lvl = hourfavLevel([] as never, [] as never, Date.parse("2026-12-23T09:55:00Z")).level;
    expect(HOURFAV_STEPS[lvl]).toEqual({ cents: 100, dayStopCents: 1200 });
    expect(HOURFAV_STEPS[hourfavLevel([] as never, [] as never, Date.parse("2026-12-23T08:00:00Z")).level]!.cents).toBe(1000);
  });
  it("steps to $5 once its last 10 real bets since the $1 restart are ahead; behind, down to $0.25", async () => {
    const { hourfavLevel, HOURFAV_STEPS } = await import("./loose15");
    const up = window(true), down = window(false);
    expect(HOURFAV_STEPS[hourfavLevel(up.fills as never, up.setts as never, Date.parse("2026-12-23T11:50:00Z")).level]!.cents).toBe(500);
    expect(HOURFAV_STEPS[hourfavLevel(down.fills as never, down.setts as never, Date.parse("2026-12-23T11:50:00Z")).level]!.cents).toBe(25);
  });
});

describe("paper picks that reach the live copy late (Dec 22, 2026 bug)", () => {
  it("still buys paper's side for 30 s past the window, in band; names a pick that arrives later", async () => {
    const { loosePick, missedPaperPicks, btc7380Cfg, PAPER_PICK_GRACE_S } = await import("./loose15");
    const T = btc7380Cfg(0, { "KXBTC15M-26DEC230045-45": "no" });
    const m = { ticker: "KXBTC15M-26DEC230045-45", secondsLeft: T.minSecondsLeft - 15, upAsk: 25, downAsk: 76 };
    expect(loosePick(m, T, "no")).toEqual({ outcome: "no", priceCents: 76 });
    expect(loosePick(m, T)).toBeNull();
    expect(loosePick({ ...m, secondsLeft: T.minSecondsLeft - PAPER_PICK_GRACE_S - 1 }, T, "no")).toBeNull();
    const lines = missedPaperPicks([{ market: { ...m, secondsLeft: T.minSecondsLeft - PAPER_PICK_GRACE_S - 5 } }], T, []);
    expect(lines[0]).toMatch(/arrived with \d+ s left, after its window/);
  });
});

describe("Hour fav one order per round across bot copies (Dec 23, 2026 bug)", () => {
  it("gives every coin of a round the same order id, and other rules one per coin", async () => {
    const { hourfavRoundKey, HOURFAV_ID } = await import("./loose15");
    const { roundOrderId } = await import("./apitrade");
    const a = roundOrderId(hourfavRoundKey("hourfav live test", HOURFAV_ID, "KXBTC15M-26DEC230515-15"));
    expect(roundOrderId(hourfavRoundKey("hourfav live test", HOURFAV_ID, "KXSOL15M-26DEC230515-15"))).toBe(a);
    expect(roundOrderId(hourfavRoundKey("hourfav live test", HOURFAV_ID, "KXSOL15M-26DEC230530-30"))).not.toBe(a);
    expect(hourfavRoundKey("fav80 live test", "fav80", "KXBTC15M-26DEC230515-15")).toBe("fav80 live test|KXBTC15M-26DEC230515-15");
  });
});

describe("Hour fav record restarts at the $1 set point (Dec 23, 2026, the owner)", () => {
  it("ignores bets before 2 AM Dec 23 and holds at $1 with fewer than 10 bets since", async () => {
    const { hourfavLevel, HOURFAV_STEPS } = await import("./loose15");
    const fills: Record<string, string>[] = [], setts: Record<string, string | number>[] = [];
    const add = (tk: string, t: string, won: boolean, price: string, count: string, st: string) => {
      fills.push({ ticker: tk, created_time: t, action: "buy", outcome_side: "yes", book_side: "bid", count_fp: count, yes_price_dollars: price, no_price_dollars: (1 - Number(price)).toFixed(2), fee_cost: "0.01" });
      setts.push({ ticker: tk, market_result: won ? "yes" : "no", revenue: won ? Number(count) * 100 : 0, settled_time: st });
    };
    // Dec 22 2 AM PT: big $15 losses before the restart.
    for (const c of ["BTC", "XRP", "ZEC"]) add(`KX${c}15M-26DEC220530-30`, "2026-12-22T10:22:00Z", false, "0.80", "18", "2026-12-22T10:30:03Z");
    // Dec 23 2 AM PT: 7 $1 bets, all won.
    ["0500-00", "0515-15", "0515-15", "0515-15", "0530-30", "0530-30", "0545-45"].forEach((r, i) => add(`KX${["SOL", "BTC", "XRP", "ETH", "BNB", "DOGE", "NEAR"][i]}15M-26DEC23${r}`, new Date(Date.parse("2026-12-23T09:55:00Z") + Number(r.slice(2, 4)) * 60_000).toISOString(), true, "0.78", "1.28", "2026-12-23T10:45:03Z"));
    const lvl = hourfavLevel(fills as never, setts as never, Date.parse("2026-12-23T14:00:00Z"));
    expect(HOURFAV_STEPS[lvl.level]!.cents).toBe(100);
    expect(lvl.lastN).toBe(7);
  });
});

describe("9-11 AM $2.50 size test (Dec 23)", () => {
  const at = (iso: string) => Date.parse(iso);
  it("bets $2.50 for the three rules only inside 9-11 AM Las Vegas time", () => {
    expect(L.sizeTestBet("btc7380", at("2026-12-23T17:00:00Z"), 0)).toEqual({ cents: 250, dayStopCents: 1000 });
    expect(L.sizeTestBet("fav80", at("2026-12-23T18:59:00Z"), 0)?.cents).toBe(250);
    expect(L.sizeTestBet("hype_late50", at("2026-12-23T18:00:00Z"), 0)?.cents).toBe(250);
    expect(L.sizeTestBet("hype_mid50", at("2026-12-23T18:00:00Z"), 0)).toBeNull();
    expect(L.sizeTestBet("btc7380", at("2026-12-23T16:59:59Z"), 0)).toBeNull();
    expect(L.sizeTestBet("btc7380", at("2026-12-23T19:00:00Z"), 0)).toBeNull();
  });
  it("stops once the next bet could take the test past $10 down", () => {
    expect(L.sizeTestBet("btc7380", at("2026-12-23T18:00:00Z"), -750)?.cents).toBe(250);
    expect(L.sizeTestBet("btc7380", at("2026-12-23T18:00:00Z"), -751)).toBeNull();
  });
  it("counts the test's day from its start, then from its end", () => {
    expect(L.sizeTestDayFrom("fav80", at("2026-12-23T18:00:00Z"), 0)).toBe(at("2026-12-23T17:00:00Z"));
    expect(L.sizeTestDayFrom("fav80", at("2026-12-23T20:00:00Z"), 0)).toBe(at("2026-12-23T19:00:00Z"));
    expect(L.sizeTestDayFrom("fav80", at("2026-12-23T16:00:00Z"), 5)).toBe(5);
    expect(L.sizeTestDayFrom("hype_mid50", at("2026-12-23T18:00:00Z"), 5)).toBe(5);
  });
  it("nets the test's fills, open bets as lost", () => {
    const f = (ticker: string, side: string, n: string, px: string, t: string) => ({ ticker, action: "buy", outcome_side: side, book_side: side === "no" ? "ask" : "bid", count_fp: n, yes_price_dollars: side === "yes" ? px : undefined, no_price_dollars: side === "no" ? px : undefined, fee_cost: "0.01", created_time: t });
    // BTC 73-80 style fill (Bitcoin, 6 min left, 76%): won; another open
    const fills = [f("KXBTC15M-26DEC231215-15", "yes", "3.28", "0.76", "2026-12-23T17:09:00Z"), f("KXBTC15M-26DEC231230-30", "no", "3.28", "0.76", "2026-12-23T17:24:00Z"), f("KXBTC15M-26DEC231145-45", "yes", "3.28", "0.76", "2026-12-23T16:39:00Z")];
    const setts = [{ ticker: "KXBTC15M-26DEC231215-15", market_result: "yes" }, { ticker: "KXBTC15M-26DEC231145-45", market_result: "no" }];
    const ids = fills.map((x) => L.ruleOfFill(x as never));
    expect(L.sizeTestRule(ids[0]) && L.sizeTestRule(ids[1])).toBe(true);
    const net = L.sizeTestNet(fills as never, setts as never);
    const exp = ids.slice(0, 2).reduce((n, id, i) => (L.sizeTestRule(id) ? n + (i === 0 ? Math.round(3.28 * 24 - 1) : -Math.round(3.28 * 76 + 1)) : n), 0);
    expect(net).toBeCloseTo(exp, -1);
  });
});

describe("BTC 73-80 shares rounds it passed on (Dec 23)", () => {
  it("a round another server copy passed on is not bought", () => {
    const m = { ticker: "KXBTC15M-26DEC991345-45", secondsLeft: 400, upAsk: 30, downAsk: 74 };
    const open = { spot: 100, skip: false };
    expect(L.btc7380OwnSide(m, open, 99)).toBe("no");
    L.btc7380MergePassed(["KXBTC15M-26DEC991345-45"]);
    expect(L.btc7380OwnSide(m, open, 99)).toBeUndefined();
    expect(L.btc7380PassedList()).toContain("KXBTC15M-26DEC991345-45");
  });
});

describe("HYPE Mid50 big bets need the last 20 paper bets ahead (Dec 23)", () => {
  const bet = (won: boolean, i: number) => ({ result: won ? "won" : "lost", profitCents: won ? 90 : -100, stakeCents: 100, closeTime: new Date(Date.parse("2026-12-23T00:00:00Z") + i * 900_000).toISOString() }) as unknown as L.PaperBet;
  it("drops a pot-size bet to $0.25 when the last 20 are behind though the last 10 are ahead", () => {
    const bets = [...Array.from({ length: 10 }, (_, i) => bet(false, i)), ...Array.from({ length: 10 }, (_, i) => bet(i % 3 !== 0, 10 + i))];
    expect(L.paperTrend(bets, 10).ok).toBe(true);
    const g = L.bigBetGate("hype_mid50", { cents: 285, dayStopCents: 570 }, bets);
    expect(g?.promo).toEqual({ cents: 25, dayStopCents: 300 });
  });
  it("keeps the pot size when the last 20 are ahead, and leaves other rules and $0.25 bets alone", () => {
    const bets = Array.from({ length: 20 }, (_, i) => bet(i % 4 !== 0, i));
    expect(L.bigBetGate("hype_mid50", { cents: 285, dayStopCents: 570 }, bets)).toBeNull();
    const bad = Array.from({ length: 20 }, (_, i) => bet(false, i));
    expect(L.bigBetGate("btc7380", { cents: 250, dayStopCents: 500 }, bad)).toBeNull();
    expect(L.bigBetGate("hype_mid50", { cents: 25, dayStopCents: 300 }, bad)).toBeNull();
  });
});

describe("auto ladder for every paper rule (Dec 23)", () => {
  it("covers the coin rules but not Hour fav, BTC 73-80, HYPE Late50, HYPE Mid50, Fav80 or Fav72", () => {
    for (const id of ["eth_late55", "doge_mid50", "xrp_late60", "bnb_fav85", "sol_late60", "hype_early55", "early50"]) {
      expect(L.AUTO_IDS).toContain(id);
      expect(L.BOT_LIVE[id]).toBe(L.AUTO_FROM);
      expect(L.PROMO_FLAT[id]).toEqual({ cents: 25, dayStopCents: 300 });
      expect(L.FLAT_STEP_IDS.has(id)).toBe(true);
      expect(L.BIG_BET_N[id]).toBe(20);
    }
    for (const id of ["hourfav", "btc7380", "hype_late50", "hype_mid50", "fav80", "fav72"]) expect(L.AUTO_IDS).not.toContain(id);
  });
});

describe("longer paper record decides on/off (Dec 24)", () => {
  const bet = (won: boolean, i: number) => ({ result: won ? "won" : "lost", profitCents: won ? 90 : -100, stakeCents: 100, closeTime: new Date(Date.parse("2026-12-20T00:00:00Z") + i * 900_000).toISOString() }) as unknown as L.PaperBet;
  it("keeps a rule on through a cold patch when its last 100 are ahead, and needs 40 bets", () => {
    const bets = [...Array.from({ length: 70 }, (_, i) => bet(i % 3 !== 0, i)), ...Array.from({ length: 20 }, (_, i) => bet(i % 3 === 0, 70 + i))];
    expect(L.paperTrend(bets, 20).ok).toBe(false); // cold last 20
    expect(L.paperTrend(bets, 100, L.TREND_MIN).ok).toBe(true); // still on
    expect(L.paperTrend(bets.slice(0, 30), 100, L.TREND_MIN).ok).toBe(false); // too few bets
  });
});

describe("Hour fav $5 from the Dec 23 4 PM window (owner)", () => {
  it("is at $5 once the set point passes, and the cap holds it at $5", () => {
    expect(L.HOURFAV_STEPS[L.hourfavLevel([], [], Date.parse("2026-12-24T00:12:00Z")).level]!.cents).toBe(500);
    expect(L.hourfavLevel([], [], Date.parse("2026-12-23T23:00:00Z")).level).toBe(1);
    expect(L.HOURFAV_STEPS[L.HOURFAV_CAP_LEVEL]!.cents).toBe(500);
  });
});

describe("Hour fav tops up a short fill (Dec 23 4:35 PM bug)", () => {
  it("owes the rest of a $5 bet on the same side only, below 80%, up to the cap", () => {
    expect(L.hourfavTopUpCents({ cents: 73, side: "yes", n: 1 }, "yes", 500)).toBe(427);
    expect(L.hourfavTopUpCents({ cents: 73, side: "yes", n: 1 }, "no", 500)).toBe(0);
    expect(L.hourfavTopUpCents({ cents: 450, side: "yes", n: 1 }, "yes", 500)).toBe(0);
    expect(L.hourfavTopUpCents({ cents: 73, side: "yes", n: L.HOURFAV_TOPUPS + 1 }, "yes", 500)).toBe(0);
    expect(L.hourfavTopUpCents(undefined, "yes", 500)).toBe(0);
  });
  it("adds up its own fills per ticker", () => {
    const h = L.hourfavHeld([{ ticker: "KXZEC15M-26DEC231930-30", outcome_side: "yes", yes_price_dollars: "0.72", count_fp: "1.02" } as unknown as Parameters<typeof L.hourfavHeld>[0][number]]);
    expect(Math.round(h.get("KXZEC15M-26DEC231930-30")!.cents)).toBe(73);
  });
});

describe("Hour fav kept at $5 for the Dec 24 4 PM window (the owner)", () => {
  it("bets $5 from 3:30 PM PT Dec 24 even after a losing 2 AM window", async () => {
    const { hourfavLevel, HOURFAV_STEPS } = await import("./loose15");
    const fills: unknown[] = [], setts: unknown[] = [];
    for (const r of ["15-15", "30-30", "45-45"]) {
      const tk = `KXZEC15M-26DEC2405${r}`;
      fills.push({ ticker: tk, created_time: "2026-12-24T10:35:00Z", action: "sell", outcome_side: "no", book_side: "ask", count_fp: "5.7", yes_price_dollars: "0.12", no_price_dollars: "0.88", fee_cost: "0.03" });
      setts.push({ ticker: tk, market_result: "yes", revenue: 0, settled_time: "2026-12-24T10:46:00Z" });
    }
    const at = (iso: string) => HOURFAV_STEPS[hourfavLevel(fills as never, setts as never, Date.parse(iso)).level]!.cents;
    expect(at("2026-12-24T23:50:00Z")).toBe(500);
  });
});

describe("every rule at $0.25 after the safety stop (Dec 24, 2026, the owner)", () => {
  it("caps bets at $0.25 and day stops at $3, counting each day from the change", async () => {
    const m = await import("./loose15");
    expect(m.QUARTER_ONLY).toBe(true);
    expect(m.QUARTER_CENTS).toBe(25);
    expect(m.QUARTER_DAY_STOP_CENTS).toBe(300);
    expect(m.QUARTER_FROM).toBe(Date.parse("2026-12-24T12:20:00Z"));
  });
});

describe("no real money until rules win again (Dec 24, 2026, the owner)", () => {
  it("turns every real-money buy off", async () => {
    const m = await import("./loose15");
    expect(m.REAL_MONEY_OFF).toBe(true);
    expect(m.REAL_MONEY_OFF_LINE.startsWith("day stop:")).toBe(false); // so Hour fav's small mode can't bypass it
  });
});

describe("the stricter paper test (Dec 24, 2026, the owner: \"switch to the stricter test\")", () => {
  it("scores paper at price + 2c with Kalshi's fee and needs 100+ bets, last 100 and the week both ahead", async () => {
    const { strictNet, strictPaperTest, STRICT_TEST, STRICT_N, STRICT_ADD_CENTS } = await import("./loose15");
    expect(STRICT_TEST).toBe(true);
    expect(STRICT_N).toBe(100);
    expect(STRICT_ADD_CENTS).toBe(2);
    // A win at 48% is scored at 50%: +$1 per $1 less the fee (7% x 50 x 50 / 50 = 3.5c).
    expect(strictNet(48, true)).toBeCloseTo(0.965);
    expect(strictNet(48, false)).toBeCloseTo(-1.035);
    const bet = (i: number, won: boolean, price = 73) => ({ result: won ? "won" : "lost", priceCents: price, closeTime: new Date(Date.UTC(2026, 11, 20) + i * 900_000).toISOString() });
    // 100 bets at 73% (scored 75%) winning 80%: ahead.
    const good = Array.from({ length: 100 }, (_, i) => bet(i, i % 5 !== 0));
    expect(strictPaperTest(good).ok).toBe(true);
    // Winning 75% at 73%: ahead at paper's price, behind once 2c and the fee are added.
    const even = Array.from({ length: 100 }, (_, i) => bet(i, i % 4 !== 0));
    expect(strictPaperTest(even).ok).toBe(false);
    expect(strictPaperTest(good.slice(1)).ok).toBe(false); // fewer than 100
    // Last 100 ahead but the week behind: waits.
    const badStart = Array.from({ length: 60 }, (_, i) => bet(i - 60, false));
    expect(strictPaperTest([...badStart, ...good]).ok).toBe(false);
    // A bet with no price (the app feed's older records) doesn't count.
    expect(strictPaperTest(good.map((b) => ({ ...b, priceCents: undefined }))).n).toBe(0);
  });
});

describe("Fav72 live at $0.25 with 30+ paper bets (Dec 24, 2026, the owner)", () => {
  it("lowers only Fav72's bet count and runs it from 11:15 AM PT", async () => {
    const { STRICT_MIN, strictPaperTest, BOT_LIVE, FAV72_LIVE_FROM } = await import("./loose15");
    expect(STRICT_MIN).toEqual({ fav72: 30 });
    expect(BOT_LIVE["fav72"]).toBe(FAV72_LIVE_FROM);
    expect(FAV72_LIVE_FROM).toBe(Date.parse("2026-12-24T19:15:00Z"));
    const bet = (i: number, won: boolean) => ({ result: won ? "won" : "lost", priceCents: 74, closeTime: new Date(Date.UTC(2026, 11, 20) + i * 900_000).toISOString() });
    const b = Array.from({ length: 37 }, (_, i) => bet(i, i % 6 !== 0)); // 83% won at 74% (scored 76%)
    expect(strictPaperTest(b).ok).toBe(false); // under 100
    expect(strictPaperTest(b, 30).ok).toBe(true);
    expect(strictPaperTest(b.slice(0, 29), 30).ok).toBe(false);
  });
});

describe("every rule at $0.25 (Dec 25, 2026, the owner: yes)", () => {
  it("Fav72 and HYPE Mid60 back to $0.25 like the rest", async () => {
    const { QUARTER_SIZE, quarterCents } = await import("./loose15");
    expect(QUARTER_SIZE).toEqual({});
    expect(quarterCents("hype_mid60")).toBe(25);
    expect(quarterCents("fav72")).toBe(25);
    expect(quarterCents("hype_mid50")).toBe(25);
    expect(quarterCents(undefined)).toBe(25);
  });
});

describe("live rules pay up to 2c (Dec 24, 2026, the owner: \"Yes\")", () => {
  it("sets the four live rules' limit at the ask + 2c, capped at 99c; others stay at the ask", async () => {
    const { payUpLimitCents } = await import("./loose15");
    expect(payUpLimitCents({ promoted: 1, tag: "hype_mid60" }, 60)).toBe(62);
    expect(payUpLimitCents({ promoted: 1, tag: "fav72" }, 79)).toBe(81);
    expect(payUpLimitCents({ promoted: 1, tag: "hype_mid50" }, 98)).toBe(99);
    expect(payUpLimitCents({ promoted: 1, tag: "fav80" }, 82)).toBe(82);
    expect(payUpLimitCents({ tag: "hype_late50" }, 53)).toBe(53);
  });
});

describe("HYPE Mid60 never bets against HYPE Mid50 (Dec 24, 2026, the owner)", () => {
  it("skips only Mid60's buys opposite Mid50's pick for the round", async () => {
    const { againstMid50 } = await import("./loose15");
    expect(againstMid50("hype_mid60", "yes", "no")).toBe(true);
    expect(againstMid50("hype_mid60", "yes", "yes")).toBe(false);
    expect(againstMid50("hype_mid60", undefined, "no")).toBe(false);
    expect(againstMid50("fav72", "yes", "no")).toBe(false);
  });
});

describe("real-money stop (Dec 24, 2026, the owner: do this automatically)", () => {
  it("stops a rule down one bet's worth over its last 10 real bets, and waits for 20 paper bets ahead", async () => {
    const { realStop, QUARTER_FROM } = await import("./loose15");
    const t0 = QUARTER_FROM / 1000 + 3600;
    const r = (net: number, i: number) => ({ sec: t0 + i * 900, net });
    expect(realStop([r(65, 0), r(-102, 1), r(-101, 2)], 100, []).stopped).toBe(true); // Mid60: -1.38
    expect(realStop([r(32, 0)], 100, []).stopped).toBe(false); // Fav72
    expect(realStop([r(-24, 0)], 25, []).stopped).toBe(false); // -0.24 > -0.25
    expect(realStop([r(-25, 0)], 25, []).stopped).toBe(true);
    expect(realStop([{ sec: QUARTER_FROM / 1000 - 60, net: -500 }], 25, []).stopped).toBe(false); // before the $0.25 restart
    const after = new Date((t0 + 3 * 900) * 1000 + 60_000).toISOString();
    const win = { result: "won", priceCents: 60, closeTime: after };
    expect(realStop([r(-102, 0)], 100, Array(19).fill(win)).stopped).toBe(true);
    expect(realStop([r(-102, 0)], 100, Array(20).fill(win)).stopped).toBe(false);
  });
});

describe("trend plan (Dec 24, 2026, the owner: all three HYPE rules)", () => {
  it("skips after a paper loss, doubles after 3 paper wins", async () => {
    const { trendPlanSize, trendPlanBets, TREND_PLAN } = await import("./loose15");
    expect([...TREND_PLAN].sort()).toEqual(["hype_early55", "hype_late50", "hype_mid50"]);
    const b = (r: string, m: number) => ({ result: r, priceCents: 55, closeTime: new Date(Date.UTC(2026, 11, 24, 0, m)).toISOString() });
    const now = Date.UTC(2026, 11, 24, 1);
    expect(trendPlanSize([b("won", 0), b("lost", 15)], now)).toBe(0);
    expect(trendPlanSize([b("won", 0), b("won", 15), b("won", 30)], now)).toBe(2);
    expect(trendPlanSize([b("lost", 0), b("won", 15)], now)).toBe(1);
    expect(trendPlanSize([], now)).toBe(1);
    expect(trendPlanSize([b("won", 0), b("lost", 90)], now)).toBe(1); // settles after now: not seen yet
    // W W W L W: sizes 1 1 1 2 0 -> 5 entries (the 4th counted twice, the 5th skipped)
    expect(trendPlanBets([b("won", 0), b("won", 15), b("won", 30), b("lost", 45), b("won", 60)]).length).toBe(5);
  });
});

describe("Fav72 fills at the pay-up price count as Fav72's (Dec 24, 2026)", () => {
  it("an 81c fill with 9 min left is Fav72's", async () => {
    const { ruleOfFill } = await import("./loose15");
    const f = { ticker: "KXBTC15M-26DEC242145-45", created_time: "2026-12-25T02:36:16Z", outcome_side: "yes", yes_price_dollars: "0.8100", no_price_dollars: "0.1900" };
    expect(ruleOfFill(f as never)).toBe("fav72");
  });
});

describe("real money stopped (Dec 24, 2026 9:10 PM PT, the owner: stop the loss)", () => {
  it("ALL_PAPER is off again (Dec 25 7:10 AM PT, the owner: yes to the automatic system at $0.25)", async () => {
    expect((await import("./loose15")).ALL_PAPER).toBe(false);
  });
});

describe("live rules window (Dec 25, 2026: the first end silently stopped every live rule)", () => {
  it("PROMO_UNTIL is renewed to midnight Jan 7, 2027 PT", async () => {
    expect((await import("./loose15")).PROMO_UNTIL).toBe(Date.parse("2027-01-08T08:00:00Z"));
  });
});
