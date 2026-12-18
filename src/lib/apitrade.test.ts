import { describe, expect, it } from "vitest";
import { trialCoinsStillOn, isTrialCoin, isTrialTicker, inBusyHours, clearHighBuys, isHighPosition, markHighBuy, spotHistoryDense, ownPriceAt, backfillSpotHistory, spotHistoryCovers, calmReading, clearSpotHistory, isHighConfidence, recordSpot, choose, decide, outcomeAverage, fillIsBuy, kellyCents, orderBody, sigmaFromCloses, type Candidate, type Day, type Limits, type Position } from "./apitrade";
import { COINS } from "./kalshi";
import type { ZecMarket } from "./kalshi";
import type { Rules } from "./rules";

const limits: Limits = { stakeCents: 100, maxTradesPerDay: 30, maxSpentCentsPerDay: 1500 };
const flat: Position = { side: "none", contracts: 0, entryCents: 0 };
const fresh: Day = { buys: 0, spentCents: 0 };
const market = (over: Partial<ZecMarket> = {}): ZecMarket => ({
  ticker: "KXZEC15M-TEST",
  target: 730,
  closeTime: "2026-11-25T04:00:00Z",
  secondsLeft: 600,
  upBid: 28,
  upAsk: 30,
  downBid: 70,
  downAsk: 72,
  ...over,
});
// About 0.07% per minute: a typical ZEC hour.
const sigma = 0.0007 / Math.sqrt(60);

describe("API trading decisions", () => {
  it("buys the cheap side when the price is just below the target with a modest edge, inside every limit", () => {
    const d = decide(market({ upAsk: 30, upBid: 28, downAsk: 72, downBid: 70 }), 729.88, sigma, flat, 1500, fresh, limits);
    expect(d.order?.action).toBe("buy");
    expect(d.order?.outcome).toBe("yes");
    expect(d.order!.count * d.order!.priceCents).toBeLessThanOrEqual(100);
    expect(d.signal).toMatch(/🟡 TRADE: BUY 🟢 UP/);
  });

  it("tops up a buy that filled only in part, while the same side is still a buy", () => {
    const m = market({ upAsk: 30, upBid: 28, downAsk: 72, downBid: 70 });
    const part: Position = { side: "up", contracts: 0.6, entryCents: 30 };
    const d = decide(m, 729.88, sigma, part, 1500, fresh, limits);
    expect(d.order?.action).toBe("buy");
    expect(d.order?.outcome).toBe("yes");
    expect(d.order!.count * d.order!.priceCents).toBeLessThanOrEqual(100 - 18 + 0.01);
    // Already at the bet's size, or holding the other side: no more buying.
    expect(decide(m, 729.88, sigma, { side: "up", contracts: 3.3, entryCents: 30 }, 1500, fresh, limits).order?.action).not.toBe("buy");
    expect(decide(m, 729.88, sigma, { side: "down", contracts: 0.6, entryCents: 72 }, 1500, fresh, limits).order?.action).not.toBe("buy");
  });

  it("in manual mode buys nothing and sells only at 50% profit", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const manual = { ...DEFAULT_RULES, manualMode: true, takeProfit: 0.5 };
    const cheap = market({ upAsk: 30, upBid: 28, downAsk: 72, downBid: 70 });
    expect(decide(cheap, 729.88, sigma, flat, 1500, fresh, limits, "ZEC", manual).order).toBeNull();
    const held: Position = { side: "up", contracts: 10, entryCents: 30 };
    // Up 33%, last minute, or a loss: keep holding; the standing sell waits at 45c.
    const up33 = decide(market({ upBid: 40, upAsk: 42, downBid: 58, downAsk: 60 }), 731, sigma, held, 1500, fresh, limits, "ZEC", manual);
    expect(up33.order).toBeNull();
    expect(up33.quant.sellAt).toBe(45);
    expect(decide(market({ upBid: 20, upAsk: 22, downBid: 78, downAsk: 80, secondsLeft: 30 }), 729, sigma, held, 1500, fresh, limits, "ZEC", manual).order).toBeNull();
    // At +50%: sell everything, never under 45c.
    const there = decide(market({ upBid: 47, upAsk: 49, downBid: 51, downAsk: 53 }), 731, sigma, held, 1500, fresh, limits, "ZEC", manual);
    expect(there.order).toMatchObject({ action: "sell", outcome: "yes", count: 10 });
    expect(there.order!.priceCents).toBeGreaterThanOrEqual(45);
  });

  it("in the bounce test buys $1 of a side at 30-35c once per market and sells only at +50%", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const test = { ...DEFAULT_RULES, takeProfit: 0.5, bounce: { fromCents: 30, toCents: 35, betCents: 100, minSecondsLeft: 300 } };
    const m = market({ upAsk: 68, upBid: 66, downAsk: 33, downBid: 31, secondsLeft: 600 });
    const d = decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", test);
    expect(d.order).toMatchObject({ action: "buy", outcome: "no" });
    expect(d.order!.count * d.order!.priceCents).toBeLessThanOrEqual(100);
    expect(d.order!.priceCents).toBeLessThanOrEqual(35);
    // Not again in the same market, not with under 5 minutes left, not outside the band.
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", test, 0, { tradedHere: true }).order).toBeNull();
    // Sized by confidence: $0.25 when the model sees the side as about fair or dear.
    const sized = { ...test, bounce: { ...test.bounce, minBetCents: 25, fullEdgeCents: 10 } };
    const small = decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", sized);
    if (small.order) expect(small.order.count * small.order.priceCents).toBeLessThanOrEqual(100);
    const fairDown = small.quant.fairUp === null ? null : 100 - 100 * small.quant.fairUp;
    if (small.order && fairDown !== null && fairDown <= 33) expect(small.order.count * small.order.priceCents).toBeLessThanOrEqual(26);
    // With the move: Up at 68c while the coin rises; nothing while it falls (Up is the only side in 55-80c).
    const withMove = { ...test, trendMinutes: 15, bounce: { ...test.bounce, fromCents: 55, toCents: 80, withMove: true } };
    const rising = 1 / 100 / (15 * 60);
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", withMove, rising).order).toMatchObject({ action: "buy", outcome: "yes" });
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", withMove, -rising).order).toBeNull();
    // The daily loss limit grows with the balance: 35% of $19 = $6.65; down $7 stops buys, down $6 doesn't.
    const grows = { ...test, dailyLossFraction: 0.35 };
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", grows, 0, { dayProfitCents: -700 }).order).toBeNull();
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", grows, 0, { dayProfitCents: -600 }).order?.action).toBe("buy");
    // The ceiling rises with the balance in steps: 6% of $300 = $18, capped at $10 below $165 and $25 from $165.
    const stepped = (balance: number) => {
      const r = { ...test, bounce: { ...test.bounce, betCents: 100, betFraction: 0.06, ceilingSteps: [[0, 1000], [16500, 2500], [40000, 6000]] as [number, number][] } };
      const o = decide(m, 729, sigma, flat, balance, fresh, { ...limits, maxSpentCentsPerDay: 1e9 }, "ZEC", r).order!;
      return o.count * o.priceCents;
    };
    expect(stepped(10000)).toBeLessThanOrEqual(600);
    expect(stepped(16000)).toBeLessThanOrEqual(1000);
    expect(stepped(30000)).toBeGreaterThan(1000);
    expect(stepped(30000)).toBeLessThanOrEqual(1800);
    expect(stepped(200000)).toBeLessThanOrEqual(6000);
    const again = { ...test, bounce: { ...test.bounce, reenter: true } };
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", again, 0, { tradedHere: true }).order?.action).toBe("buy");
    // Not in the first minutes of a window when maxSecondsLeft is set (780 = wait 2 minutes).
    const wait2 = { ...test, bounce: { ...test.bounce, maxSecondsLeft: 780 } };
    expect(decide(market({ ...m, secondsLeft: 840 }), 729, sigma, flat, 1900, fresh, limits, "ZEC", wait2).order).toBeNull();
    expect(decide(market({ ...m, secondsLeft: 840 }), 729, sigma, flat, 1900, fresh, limits, "ZEC", wait2).quant.verdict).toContain("window just opened");
    expect(decide(market({ ...m, secondsLeft: 770 }), 729, sigma, flat, 1900, fresh, limits, "ZEC", wait2).order?.action).toBe("buy");
    // Follow the leader: refused with a reason for that side, allowed without one.
    const lead = { ...test, bounce: { ...test.bounce, followLeader: { waitSeconds: 120 } } };
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", lead, 0, { follow: { up: null, down: "waiting to see BTC Down hold" } }).order).toBeNull();
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", lead, 0, { follow: { up: null, down: null } }).order?.action).toBe("buy");
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", lead, 0, { follow: { up: "x", down: null } }).order?.action).toBe("buy");
    // Signal A: the coin must have moved +0.05% toward the side in 5 minutes (m buys Down, so a fall).
    const sigA = { ...test, bounce: { ...test.bounce, minMove5: 0.0005 } };
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", sigA, 0, { move5: -0.001 }).order?.action).toBe("buy");
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", sigA, 0, { move5: -0.0002 }).order).toBeNull();
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", sigA, 0, { move5: null }).order).toBeNull();
    // Signal B in shadow mode only notes; switched on, it refuses.
    const sigB = { ...test, bounce: { ...test.bounce, skipAfterTrend: { efficiency: 0.52, shadow: true } } };
    const shadow = decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", sigB, 0, { prevEfficiency: 0.7 });
    expect(shadow.order?.action).toBe("buy");
    expect(shadow.quant.verdict).toContain("signal B would skip");
    const onB = { ...test, bounce: { ...test.bounce, skipAfterTrend: { efficiency: 0.52, shadow: false } } };
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", onB, 0, { prevEfficiency: 0.7 }).order).toBeNull();
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", onB, 0, { prevEfficiency: 0.3 }).order?.action).toBe("buy");
    // Signal B live only 4 PM-midnight PT: blocks at 6 PM, only notes at 3 AM.
    const eveB = { ...test, bounce: { ...test.bounce, skipAfterTrend: { efficiency: 0.52, shadow: true, liveFromMinutePT: 960, liveToMinutePT: 1440 } } };
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", eveB, 0, { prevEfficiency: 0.7, nowMs: Date.parse("2026-11-29T02:00:00Z") }).order).toBeNull();
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", eveB, 0, { prevEfficiency: 0.7, nowMs: Date.parse("2026-11-28T11:00:00Z") }).order?.action).toBe("buy");
    // Coin cooldown: refused while the coin is cold, allowed otherwise.
    const cool = { ...test, bounce: { ...test.bounce, coinCooldown: { hours: 3, minTrades: 3 } } };
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", cool, 0, { coinCold: "ZEC is down 60¢ over its last 3 trades in 3 h; sitting out" }).order).toBeNull();
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", cool, 0, { coinCold: null }).order?.action).toBe("buy");
    // Strong signal: 1.5x the bet when the coin moved 0.08%+ our way (m buys Down: a fall).
    const strong = { ...test, bounce: { ...test.bounce, betCents: 50, strongMove: { min: 0.0008, scale: 1.5 } } };
    const normal = decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", strong, 0, { move5: -0.0005 }).order!;
    const big = decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", strong, 0, { move5: -0.0012 }).order!;
    expect(big.count * big.priceCents).toBeGreaterThan(normal.count * normal.priceCents * 1.3);
    expect(big.count * big.priceCents).toBeLessThanOrEqual(75);
    // Only the coins it is set to trade.
    const zecOnly = { ...test, bounce: { ...test.bounce, coins: ["ZEC"] } };
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", zecOnly).order?.action).toBe("buy");
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "DOGE", zecOnly).order).toBeNull();
    // Against a sharp move only: Down (m's cheap side) after the coin rose 1% in 15 minutes, not after a fall or a small rise.
    const dip = { ...test, trendMinutes: 15, bounce: { ...test.bounce, againstMove: 0.008 } };
    const per = (pct: number) => pct / 100 / (15 * 60);
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", dip, per(1)).order?.action).toBe("buy");
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", dip, per(-1)).order).toBeNull();
    expect(decide(m, 729, sigma, flat, 1900, fresh, limits, "ZEC", dip, per(0.3)).order).toBeNull();
    expect(decide({ ...m, secondsLeft: 200 }, 729, sigma, flat, 1900, fresh, limits, "ZEC", test).order).toBeNull();
    expect(decide(market({ upAsk: 50, upBid: 48, downAsk: 52, downBid: 50 }), 730, sigma, flat, 1900, fresh, limits, "ZEC", test).order).toBeNull();
    // Held at 33c: hold until the bid reaches 50c, then sell all of it.
    const held: Position = { side: "down", contracts: 3, entryCents: 33 };
    const wait = decide(market({ upAsk: 60, upBid: 58, downAsk: 42, downBid: 40 }), 729, sigma, held, 1900, fresh, limits, "ZEC", test);
    expect(wait.order).toBeNull();
    expect(wait.quant.sellAt).toBe(50);
    const sell = decide(market({ upAsk: 49, upBid: 47, downAsk: 53, downBid: 51 }), 729, sigma, held, 1900, fresh, limits, "ZEC", test);
    expect(sell.order).toMatchObject({ action: "sell", outcome: "no", count: 3 });
  });

  it("judges a held trade live: locks in a gain as it turns back, and sells a profit in the last minute", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const live = { ...DEFAULT_RULES, takeProfit: 0.3, lockGain: { armPct: 0.15, giveCents: 3 }, bounce: { fromCents: 25, toCents: 45, betCents: 100, minSecondsLeft: 300 } };
    const held: Position = { side: "down", contracts: 2.77, entryCents: 34 };
    const at = (downBid: number, secondsLeft = 400) => market({ upBid: 100 - downBid - 2, upAsk: 100 - downBid, downBid, downAsk: downBid + 2, secondsLeft });
    // Was up to 44c (+29%), now 40c: still a gain, falling back -> sell now, never under 35c.
    const turn = decide(at(40), 729, sigma, held, 1900, fresh, limits, "ZEC", live, 0, { peakBid: 44 });
    expect(turn.order).toMatchObject({ action: "sell", outcome: "no", count: 2.77 });
    expect(turn.order!.priceCents).toBeGreaterThanOrEqual(35);
    // Still climbing (best = now), or never up 15%: hold.
    expect(decide(at(42), 729, sigma, held, 1900, fresh, limits, "ZEC", live, 0, { peakBid: 42 }).order).toBeNull();
    expect(decide(at(36), 729, sigma, held, 1900, fresh, limits, "ZEC", live, 0, { peakBid: 38 }).order).toBeNull();
    // Gone under the price paid: no lock-in (it holds for the target or the end).
    expect(decide(at(30), 729, sigma, held, 1900, fresh, limits, "ZEC", live, 0, { peakBid: 44 }).order).toBeNull();
    // Swift: held 3 minutes at a loss -> sell at the bid anyway; held 1 minute -> keep.
    const swift = { ...live, maxHoldSeconds: 180 };
    expect(decide(at(30), 729, sigma, held, 1900, fresh, limits, "ZEC", swift, 0, { peakBid: 34, heldSeconds: 181 }).order).toMatchObject({ action: "sell", count: 2.77 });
    expect(decide(at(30), 729, sigma, held, 1900, fresh, limits, "ZEC", swift, 0, { peakBid: 34, heldSeconds: 60 }).order).toBeNull();
    // A tiny trade: a 1-2 cent rise sold at the market loses to the 1-cent fee, so no lock-in.
    const tiny: Position = { side: "down", contracts: 0.15, entryCents: 34 };
    // +6c on 0.15 contracts is 0.9c, under the 1c fee: hold. +10c (1.5c) clears it: sell.
    expect(decide(at(40), 729, sigma, tiny, 1900, fresh, limits, "ZEC", live, 0, { peakBid: 44 }).order).toBeNull();
    expect(decide(at(44), 729, sigma, tiny, 1900, fresh, limits, "ZEC", live, 0, { peakBid: 48 }).order).toMatchObject({ action: "sell" });
    // Cut the loss at -50%: paid 34c, bid 16c -> sell now; bid 18c -> keep.
    const cut = { ...live, cutLossPct: 0.5 };
    expect(decide(at(16), 729, sigma, held, 1900, fresh, limits, "ZEC", cut, 0, { peakBid: 34 }).order).toMatchObject({ action: "sell", count: 2.77 });
    expect(decide(at(18), 729, sigma, held, 1900, fresh, limits, "ZEC", cut, 0, { peakBid: 34 }).order).toBeNull();
    // Night hours (12-8 AM PT) use a looser cut: -70% at night keeps bid 16c, sells bid 10c; by day bid 16c sells.
    const night = { ...cut, nightHours: { fromMinutePT: 0, toMinutePT: 480, cutLossPct: 0.7 } };
    const threeAm = Date.parse("2026-11-28T11:00:00Z"), noon = Date.parse("2026-11-28T20:00:00Z");
    expect(decide(at(16), 729, sigma, held, 1900, fresh, limits, "ZEC", night, 0, { peakBid: 34, nowMs: threeAm }).order).toBeNull();
    expect(decide(at(10), 729, sigma, held, 1900, fresh, limits, "ZEC", night, 0, { peakBid: 34, nowMs: threeAm }).order).toMatchObject({ action: "sell" });
    expect(decide(at(16), 729, sigma, held, 1900, fresh, limits, "ZEC", night, 0, { peakBid: 34, nowMs: noon }).order).toMatchObject({ action: "sell" });
    // Grace period: at -50% wait 60s for a bounce; sell after 60s still down, or at once at -65%.
    const grace = { ...cut, cutGrace: { graceSeconds: 60, hardPct: 0.65 } };
    const t0 = Date.parse("2026-11-28T12:00:00Z");
    expect(decide(at(16), 729, sigma, held, 1900, fresh, limits, "ZEC", grace, 0, { peakBid: 34, nowMs: t0, positionKey: "g1" }).order).toBeNull();
    expect(decide(at(16), 729, sigma, held, 1900, fresh, limits, "ZEC", grace, 0, { peakBid: 34, nowMs: t0 + 30_000, positionKey: "g1" }).order).toBeNull();
    expect(decide(at(16), 729, sigma, held, 1900, fresh, limits, "ZEC", grace, 0, { peakBid: 34, nowMs: t0 + 61_000, positionKey: "g1" }).order).toMatchObject({ action: "sell" });
    expect(decide(at(11), 729, sigma, held, 1900, fresh, limits, "ZEC", grace, 0, { peakBid: 34, nowMs: t0, positionKey: "g2" }).order).toMatchObject({ action: "sell" });
    // A bounce back above the cut starts the wait over.
    expect(decide(at(16), 729, sigma, held, 1900, fresh, limits, "ZEC", grace, 0, { peakBid: 34, nowMs: t0, positionKey: "g3" }).order).toBeNull();
    decide(at(20), 729, sigma, held, 1900, fresh, limits, "ZEC", grace, 0, { peakBid: 34, nowMs: t0 + 40_000, positionKey: "g3" });
    expect(decide(at(16), 729, sigma, held, 1900, fresh, limits, "ZEC", grace, 0, { peakBid: 34, nowMs: t0 + 70_000, positionKey: "g3" }).order).toBeNull();
    // With resetPct 0.30 a small bounce (to -41%, above the -50% cut) doesn't restart the wait; a bounce past -30% does.
    const hyst = { ...cut, cutGrace: { graceSeconds: 60, hardPct: 0.65, resetPct: 0.3 } };
    expect(decide(at(16), 729, sigma, held, 1900, fresh, limits, "ZEC", hyst, 0, { peakBid: 34, nowMs: t0, positionKey: "h1" }).order).toBeNull();
    decide(at(20), 729, sigma, held, 1900, fresh, limits, "ZEC", hyst, 0, { peakBid: 34, nowMs: t0 + 40_000, positionKey: "h1" });
    expect(decide(at(16), 729, sigma, held, 1900, fresh, limits, "ZEC", hyst, 0, { peakBid: 34, nowMs: t0 + 61_000, positionKey: "h1" }).order).toMatchObject({ action: "sell" });
    expect(decide(at(16), 729, sigma, held, 1900, fresh, limits, "ZEC", hyst, 0, { peakBid: 34, nowMs: t0, positionKey: "h2" }).order).toBeNull();
    decide(at(25), 729, sigma, held, 1900, fresh, limits, "ZEC", hyst, 0, { peakBid: 34, nowMs: t0 + 40_000, positionKey: "h2" });
    expect(decide(at(16), 729, sigma, held, 1900, fresh, limits, "ZEC", hyst, 0, { peakBid: 34, nowMs: t0 + 70_000, positionKey: "h2" }).order).toBeNull();
    // In profit with under a minute left: sell.
    expect(decide(at(37, 60), 729, sigma, held, 1900, fresh, limits, "ZEC", live, 0, { peakBid: 37 }).order?.action).toBe("sell");
  });

  it("holds for the $1 only while the bid stays at the floor, and takes the profit once it turns back (XRP, Nov 29)", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, cutLossPct: 0.4, cutGrace: { graceSeconds: 60, hardPct: 0.5 }, holdToSettle: { bidCents: 85, secondsLeft: 540 }, bounce: { fromCents: 58, toCents: 80, betCents: 100, minSecondsLeft: 300 } };
    const pos: Position = { side: "down", contracts: 3.53, entryCents: 75 };
    const m = (downBid: number, secondsLeft: number) => market({ secondsLeft, downBid, downAsk: downBid + 1, upBid: 99 - downBid, upAsk: 100 - downBid });
    const t0 = Date.parse("2026-11-29T05:41:52Z");
    // 97c with 2 minutes left, over the 94c target: hold for the $1.
    const h = decide(m(97, 125), 0.9316, sigma, pos, 2600, fresh, limits, "XRP", r, 0, { nowMs: t0, positionKey: "xrp1" });
    expect(h.order).toBeNull();
    // Back under the 94c floor (91c): sell now, don't wait for the close.
    const s1 = decide(m(91, 114), 0.9318, sigma, pos, 2600, fresh, limits, "XRP", r, 0, { nowMs: t0 + 11_000, positionKey: "xrp1" });
    expect(s1.order).toMatchObject({ action: "sell" });
    // A trade never held for the $1 that sits at 91c (under its 94c target) just keeps waiting for the target.
    expect(decide(m(91, 114), 0.9318, sigma, pos, 2600, fresh, limits, "XRP", r, 0, { nowMs: t0, positionKey: "xrp2" }).order).toBeNull();
    // In the last 2 minutes, a trade in profit but under its target sells now (takeProfitLastSeconds 120).
    const last = { ...r, takeProfitLastSeconds: 120 };
    expect(decide(m(82, 100), 0.9316, sigma, pos, 2600, fresh, limits, "XRP", last, 0, { nowMs: t0, positionKey: "xrp4" }).order).toMatchObject({ action: "sell" });
    expect(decide(m(82, 200), 0.9316, sigma, pos, 2600, fresh, limits, "XRP", last, 0, { nowMs: t0, positionKey: "xrp5" }).order).toBeNull();
    // Still held for the $1 at 97c with 100 s left (above the floor).
    expect(decide(m(97, 100), 0.9316, sigma, pos, 2600, fresh, limits, "XRP", last, 0, { nowMs: t0, positionKey: "xrp6" }).order).toBeNull();
    // With more than 9 minutes left, reaching the target sells as before.
    expect(decide(m(95, 600), 0.9316, sigma, pos, 2600, fresh, limits, "XRP", r, 0, { nowMs: t0, positionKey: "xrp3" }).order).toMatchObject({ action: "sell" });
  });

  it("once a trade was up 15%, sells it when it falls back to about break-even (ETH/XRP, Nov 29)", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, cutLossPct: 0.25, cutGrace: { graceSeconds: 0, hardPct: 0.5 }, lockGain: { armPct: 0.15, giveCents: 30, floorPct: 0.02 }, bounce: { fromCents: 65, toCents: 80, betCents: 100, minSecondsLeft: 300 } };
    const pos: Position = { side: "down", contracts: 4.54, entryCents: 72 };
    const m = (downBid: number) => market({ secondsLeft: 300, downBid, downAsk: downBid + 1, upBid: 99 - downBid, upAsk: 100 - downBid });
    // Peaked at 88c (+22%), now 73c (+1.4%): sell.
    expect(decide(m(73), 1645, sigma, pos, 2600, fresh, limits, "ETH", r, 0, { peakBid: 88, positionKey: "f1" }).order).toMatchObject({ action: "sell" });
    // Peaked at 88c, now 80c (+11%): keep holding for the target.
    expect(decide(m(80), 1645, sigma, pos, 2600, fresh, limits, "ETH", r, 0, { peakBid: 88, positionKey: "f2" }).order).toBeNull();
    // Never up 15% (peak 78c), now 73c: no floor sale.
    expect(decide(m(73), 1645, sigma, pos, 2600, fresh, limits, "ETH", r, 0, { peakBid: 78, positionKey: "f3" }).order).toBeNull();
  });

  it("with medium and low off, a 15-min position bought with 10-14 min left (Early50, promoted rules) holds to the close on any server copy (Dec 18)", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    clearHighBuys();
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5, highHoldToSettle: true, skipMedium: true, skipLow: true };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, cutLossPct: 0.3, cutGrace: { graceSeconds: 0, hardPct: 0.5 }, maxHoldSeconds: 600, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, confidence: conf } };
    const pos: Position = { side: "up", contracts: 0.42, entryCents: 56 };
    const m = (secondsLeft: number, upBid: number) => market({ ticker: "KXETH15M-EARLY", secondsLeft, upBid, upAsk: upBid + 1, downBid: 99 - upBid, downAsk: 100 - upBid });
    // Bought with 857 s left, 400 s later (457 left), down 30%: no in-memory record, still held.
    const d = decide(m(457, 39), 2900, sigma, pos, 10000, fresh, limits, "ETH", r, 0, { heldSeconds: 400, positionKey: "e1" });
    expect(d.order).toBeNull();
    expect(d.quant.verdict).toContain("high confidence, held to the close");
    // With medium on, the old 610 s limit stands: the same position gets the normal exits.
    const r2 = { ...r, bounce: { ...r.bounce, confidence: { ...conf, skipMedium: false } } };
    expect(decide(m(457, 39), 2900, sigma, pos, 10000, fresh, limits, "ETH", r2, 0, { heldSeconds: 400, positionKey: "e2" }).quant.verdict).not.toContain("high confidence, held to the close");
  });

  it("holds high-confidence trades to the close: no cut, target, floor, time limit or last-minute sale (Nov 29 replay)", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    clearHighBuys();
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5, highHoldToSettle: true };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, cutLossPct: 0.3, cutGrace: { graceSeconds: 0, hardPct: 0.5 }, maxHoldSeconds: 600, takeProfitLastSeconds: 120, holdToSettle: { bidCents: 85, secondsLeft: 540 }, lockGain: { armPct: 0.15, giveCents: 30, floorPct: 0.02 }, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, confidence: conf } };
    const pos: Position = { side: "up", contracts: 3, entryCents: 68 };
    const m = (secondsLeft: number, upBid: number) => market({ ticker: "KXBTC15M-HOLD", secondsLeft, upBid, upAsk: upBid + 1, downBid: 99 - upBid, downAsk: 100 - upBid });
    // Bought with 450 s left (held 150 s, 300 left): high. Down 40%: holds, no sale, no standing sell.
    const down = decide(m(300, 40), 729, sigma, pos, 10000, fresh, limits, "BTC", r, 0, { heldSeconds: 150, positionKey: "h1" });
    expect(down.order).toBeNull();
    expect(down.quant.sellAt).toBeNull();
    expect(down.quant.verdict).toContain("high confidence, held to the close");
    // At the +25% target: still holds. Up 15% then back to break-even: holds. In profit in the last 2 min: holds.
    expect(decide(m(300, 86), 729, sigma, pos, 10000, fresh, limits, "BTC", r, 0, { heldSeconds: 150, positionKey: "h2" }).order).toBeNull();
    expect(decide(m(300, 69), 729, sigma, pos, 10000, fresh, limits, "BTC", r, 0, { heldSeconds: 150, peakBid: 80, positionKey: "h3" }).order).toBeNull();
    expect(decide(m(60, 80), 729, sigma, pos, 10000, fresh, limits, "BTC", r, 0, { heldSeconds: 390, positionKey: "h4" }).order).toBeNull();
    expect(decide(m(20, 80), 729, sigma, pos, 10000, fresh, limits, "BTC", r, 0, { heldSeconds: 430, positionKey: "h4b" }).order).toBeNull();
    // A medium buy (bought with 700 s left) keeps the normal exits: the cut sells.
    expect(decide(m(300, 40), 729, sigma, pos, 10000, fresh, limits, "BTC", r, 0, { heldSeconds: 400, positionKey: "h5" }).order).toMatchObject({ action: "sell" });
    // Bought with 595 s left and no record of the buy: could be a late-filling medium buy, so the normal exits apply.
    expect(decide(m(300, 40), 729, sigma, pos, 10000, fresh, limits, "BTC", r, 0, { heldSeconds: 295, positionKey: "h6" }).order).toMatchObject({ action: "sell" });
    // No fill time (Kalshi's fills unreadable) and no record: the normal exits apply.
    expect(decide(m(300, 40), 729, sigma, pos, 10000, fresh, limits, "BTC", r, 0, { heldSeconds: null, positionKey: "h7" }).order).toMatchObject({ action: "sell" });
    // This copy's own record of a high-confidence buy holds it even without a fill time.
    markHighBuy("KXBTC15M-HOLD", "up", Date.now());
    expect(decide(m(300, 40), 729, sigma, pos, 10000, fresh, limits, "BTC", r, 0, { heldSeconds: null, positionKey: "h8" }).order).toBeNull();
    expect(isHighPosition("KXBTC15M-HOLD", "down", 300, null, Date.now())).toBe(false);
    clearHighBuys();
    // Switched off in the rules: the cut sells again.
    const off = { ...r, bounce: { ...r.bounce, confidence: { ...conf, highHoldToSettle: false } } };
    expect(decide(m(300, 40), 729, sigma, pos, 10000, fresh, limits, "BTC", off, 0, { heldSeconds: 150, positionKey: "h9" }).order).toMatchObject({ action: "sell" });
  });

  it("lets a high-confidence setup re-buy a market whose last trade lost; medium/low stay blocked (Nov 29 replay)", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5, medium: { minSecondsLeft: 600, maxSecondsLeft: 780, maxMove5: 0.0005, scale: 0.5 } };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, noRebuyAfterLoss: true, rebuyHighAfterLoss: true, confidence: conf } };
    const rising = 1 / 100 / (15 * 60);
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    const m = (secondsLeft: number) => market({ ticker: "KXXRP15M-REBUY", secondsLeft, upAsk: 65, upBid: 63, downAsk: 37, downBid: 35 });
    // High setup (483 s left, calm) after a loss here: buys, labelled.
    const hi = decide(m(483), 729, sigma, flat, 10000, fresh, big, "XRP", r, rising, { move1: 0.0001, range1: 0.0001, openUpCents: 50, move5: null, lostHere: true });
    expect(hi.order).toMatchObject({ action: "buy", outcome: "yes" });
    expect(hi.quant.verdict).toContain("re-buy after a loss in this market");
    // Medium setup (700 s left) after a loss here: still blocked.
    const med = decide(m(700), 729, sigma, flat, 10000, fresh, big, "XRP", r, rising, { move1: 0.0001, range1: 0.0001, openUpCents: 50, move5: 0.0001, prevSide: "up", lostHere: true });
    expect(med.order).toBeNull();
    expect(med.quant.verdict).toContain("no re-buy here");
    // Switched off: the high setup is blocked too.
    const off = { ...r, bounce: { ...r.bounce, rebuyHighAfterLoss: false } };
    expect(decide(m(483), 729, sigma, flat, 10000, fresh, big, "XRP", off, rising, { move1: 0.0001, range1: 0.0001, openUpCents: 50, move5: null, lostHere: true }).order).toBeNull();
    clearHighBuys();
  });

  it("add-on live test: a calm minute with 3-5 min left at 65-72% buys at medium size inside its hours only", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, maxRange1: 0.0005, highScale: 1.5, lowScale: 0.5, medium: { minSecondsLeft: 600, maxSecondsLeft: 780, maxMove5: 0.0005, scale: 0.5, maxFraction: 0.015 }, addOn: { minSecondsLeft: 180, maxSecondsLeft: 290, fromMinutePT: 480, toMinutePT: 1200 } };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, betFraction: 0.03, confidence: conf } };
    const rising = 1 / 100 / (15 * 60);
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    const m = market({ ticker: "KXETH15M-ADDON", secondsLeft: 240, upAsk: 68, upBid: 66, downAsk: 34, downBid: 32 });
    const noonPT = Date.parse("2026-11-29T20:00:00Z"); // 12:00 PM PT
    const at = decide(m, 729, sigma, flat, 10000, fresh, big, "ETH", r, rising, { nowMs: noonPT, move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null });
    expect(at.order).toMatchObject({ action: "buy", outcome: "yes" });
    expect(at.quant.verdict).toContain("add-on test");
    expect(at.order!.count * at.order!.priceCents).toBeLessThanOrEqual(10000 * 0.015 + 70); // medium cap (1.5%)
    // Outside its hours (3 AM PT): no buy (under 10 minutes and not high).
    const night = decide(m, 729, sigma, flat, 10000, fresh, big, "ETH", r, rising, { nowMs: Date.parse("2026-11-29T11:00:00Z"), move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null });
    expect(night.order).toBeNull();
    // A swing in the last minute: no buy.
    expect(decide(m, 729, sigma, flat, 10000, fresh, big, "ETH", r, rising, { nowMs: noonPT, move1: 0.0001, range1: 0.0009, openUpCents: 50, move5: null }).order).toBeNull();
  });

  it("against-the-move trial: with 5-10 min left, buys the side against the move at 65-72% for a flat capped bet, until its end", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, maxRange1: 0.0005, highScale: 1.5, lowScale: 0.5, lowBetCents: 10, against: { minSecondsLeft: 300, maxSecondsLeft: 600, maxBetCents: 50, until: "2026-11-30T04:00:00Z" } };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, betFraction: 0.03, confidence: conf } };
    const rising = 1 / 100 / (15 * 60); // the coin moves up; Down is the against side
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    const now = Date.parse("2026-11-30T03:00:00Z");
    const m = (secondsLeft: number, ticker = "KXETH15M-AGAINST") => market({ ticker, secondsLeft, upAsk: 33, upBid: 31, downAsk: 68, downBid: 66 });
    const at = decide(m(450), 729, sigma, flat, 10000, fresh, big, "ETH", r, rising, { nowMs: now, move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null });
    expect(at.order).toMatchObject({ action: "buy", outcome: "no" });
    expect(at.quant.verdict).toContain("against-the-move test");
    expect(at.order!.count * at.order!.priceCents).toBeLessThanOrEqual(50);
    expect(at.order!.count * at.order!.priceCents).toBeGreaterThan(40); // the flat cap, not the 10c low token
    // It holds to the close like a high trade (the 7:05 PM cut): the buy is recorded as a held-to-close position.
    const { isHighPosition } = await import("./apitrade");
    expect(isHighPosition("KXETH15M-AGAINST", "down", 585, 10, now + 10_000)).toBe(true); // 595 s at entry: only the record makes it held
    // Held to the close (Nov 30 11:08 AM PT: the first live 1-cent trades were cut at -20%): a 40% drop doesn't cut it.
    const heldAg = { side: "down" as const, contracts: 0.73, entryCents: 68 };
    const hag = decide(market({ ticker: "KXETH15M-AGAINST", secondsLeft: 300, upAsk: 60, upBid: 58, downAsk: 42, downBid: 40 }), 729, sigma, heldAg, 10000, fresh, big, "ETH", r, rising, { nowMs: now + 150_000, move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null, heldSeconds: 150 });
    expect(hag.order).toBeNull();
    expect(hag.quant.verdict).toContain("against-the-move test, held to the close");
    // At 1 cent (the micro test, Nov 30): still buys, about 0.01 contracts, despite the 10-cent minimum.
    const r1 = { ...r, bounce: { ...r.bounce, confidence: { ...conf, against: { ...conf.against, maxBetCents: 1 } } } };
    const micro = decide(m(450, "KXETH15M-AGAINST1"), 729, sigma, flat, 10000, fresh, big, "ETH", r1, rising, { nowMs: now, move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null });
    expect(micro.order).toMatchObject({ action: "buy", outcome: "no", count: 0.01 });
    // A second step a few seconds later, before the fill shows in the positions, doesn't buy again.
    const again = decide(m(447, "KXETH15M-AGAINST1"), 729, sigma, flat, 10000, fresh, big, "ETH", r1, rising, { nowMs: now + 3000, move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null });
    expect(again.order).toBeNull();
    // Outside 5-10 min, after its end, or on an hourly market: no buy.
    expect(decide(m(700), 729, sigma, flat, 10000, fresh, big, "ETH", r, rising, { nowMs: now, move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null }).order).toBeNull();
    expect(decide(m(450), 729, sigma, flat, 10000, fresh, big, "ETH", r, rising, { nowMs: Date.parse("2026-11-30T04:00:01Z"), move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null }).order).toBeNull();
    expect(decide(m(450, "KXETHD-26NOV2922-T1700"), 729, sigma, flat, 10000, fresh, big, "ETH", r, rising, { nowMs: now, move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null }).order).toBeNull();
    // Without the setting: no buy (the old skip).
    const { against: _a, ...confOff } = conf;
    const off = { ...r, bounce: { ...r.bounce, confidence: confOff } };
    expect(decide(m(450), 729, sigma, flat, 10000, fresh, big, "ETH", off, rising, { nowMs: now, move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null }).order).toBeNull();
  });

  it("late trial: 1-5 min left, toward the move at 73-82%, calm: flat capped buy, held to the close, until its end", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, maxRange1: 0.0005, highScale: 1.5, lowScale: 0.5, lowBetCents: 10, skipLow: true, skipMedium: true, highExcludeCoins: ["SOL"], late: { fromCents: 73, toCents: 82, minSecondsLeft: 60, maxSecondsLeft: 300, maxBetCents: 100, until: "2026-11-30T15:00:00Z" } };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, cutLossPct: 0.2, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, betFraction: 0.03, confidence: conf } };
    const rising = 1 / 100 / (15 * 60);
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    const now = Date.parse("2026-11-30T14:00:00Z");
    const ctx = { nowMs: now, move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null };
    const m = (secondsLeft: number, upAsk = 78, ticker = "KXBTC15M-LATE") => market({ ticker, secondsLeft, upAsk, upBid: upAsk - 1, downAsk: 101 - upAsk, downBid: 99 - upAsk });
    const at = decide(m(200), 729, sigma, flat, 10000, fresh, big, "BTC", r, rising, ctx);
    expect(at.order).toMatchObject({ action: "buy", outcome: "yes" });
    expect(at.quant.verdict).toContain("late test");
    expect(at.order!.priceCents).toBeGreaterThanOrEqual(78); // the limit isn't capped at the 65-72 band's 74
    expect(at.order!.count * at.order!.priceCents).toBeLessThanOrEqual(100);
    expect(at.order!.count * at.order!.priceCents).toBeGreaterThan(80);
    // Held to the close: a 40% drop doesn't cut it.
    const held = { side: "up" as const, contracts: 1.28, entryCents: 78 };
    const h = decide(market({ ticker: "KXBTC15M-LATE", secondsLeft: 150, upAsk: 48, upBid: 46, downAsk: 54, downBid: 52 }), 729, sigma, held, 10000, fresh, big, "BTC", r, rising, { ...ctx, nowMs: now + 50_000, heldSeconds: 50 });
    expect(h.order).toBeNull();
    expect(h.quant.verdict).toContain("late test, held to the close");
    // With late.hold false the same drop is cut at -20% like any other trade.
    const rc = { ...r, bounce: { ...r.bounce, confidence: { ...conf, late: { ...conf.late, hold: false } } } };
    const hc = decide(market({ ticker: "KXBTC15M-LATE", secondsLeft: 150, upAsk: 48, upBid: 46, downAsk: 54, downBid: 52 }), 729, sigma, held, 10000, fresh, big, "BTC", rc, rising, { ...ctx, nowMs: now + 50_000, heldSeconds: 50 });
    expect(hc.quant.verdict).toContain("cut the loss");
    // No buy: too early, outside 73-82%, not calm, SOL, against the move, after the end.
    expect(decide(m(400), 729, sigma, flat, 10000, fresh, big, "BTC", r, rising, ctx).order).toBeNull();
    expect(decide(m(200, 85), 729, sigma, flat, 10000, fresh, big, "BTC", r, rising, ctx).order).toBeNull();
    expect(decide(m(200), 729, sigma, flat, 10000, fresh, big, "BTC", r, rising, { ...ctx, move1: 0.0005 }).order).toBeNull();
    expect(decide(m(200, 78, "KXSOL15M-LATE"), 729, sigma, flat, 10000, fresh, big, "SOL", r, rising, ctx).order).toBeNull();
    expect(decide(m(200), 729, sigma, flat, 10000, fresh, big, "BTC", r, -rising, ctx).order).toBeNull();
    expect(decide(m(200), 729, sigma, flat, 10000, fresh, big, "BTC", r, rising, { ...ctx, nowMs: Date.parse("2026-11-30T15:00:01Z") }).order).toBeNull();
  });

  it("medium hold + flatCents: a medium buy bets the flat cap and holds to the close (no cut)", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, maxRange1: 0.0005, highScale: 1.5, lowScale: 0.5, skipLow: true, medium: { minSecondsLeft: 600, maxSecondsLeft: 780, maxMove5: 0.0005, scale: 0.5, maxFraction: 0.015, hold: true, flatCents: 100 } };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, cutLossPct: 0.2, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, betFraction: 0.03, confidence: conf } };
    const rising = 1 / 100 / (15 * 60);
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    const now = Date.parse("2026-11-30T15:20:00Z");
    const m = market({ ticker: "KXETH15M-MED", secondsLeft: 700, upAsk: 68, upBid: 66, downAsk: 33, downBid: 31 });
    const b = decide(m, 729, sigma, flat, 10000, fresh, big, "ETH", r, rising, { nowMs: now, move1: 0.0001, range1: 0.0002, openUpCents: 60, move5: 0.0001, prevSide: "up" });
    expect(b.order).toMatchObject({ action: "buy", outcome: "yes" });
    expect(b.quant.verdict).toContain("medium confidence");
    expect(b.order!.count * b.order!.priceCents).toBeGreaterThan(80);
    expect(b.order!.count * b.order!.priceCents).toBeLessThanOrEqual(100);
    const held = { side: "up" as const, contracts: 1.4, entryCents: 68 };
    const h = decide(market({ ticker: "KXETH15M-MED", secondsLeft: 400, upAsk: 42, upBid: 40, downAsk: 60, downBid: 58 }), 729, sigma, held, 10000, fresh, big, "ETH", r, rising, { nowMs: now + 300_000, heldSeconds: 300 });
    expect(h.order).toBeNull();
    expect(h.quant.verdict).toContain("medium, held to the close");
  });

  it("highPausedUntil: a high setup doesn't buy while paused and says so; buys again after", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, maxRange1: 0.0005, highScale: 1.5, lowScale: 0.5, skipLow: true, skipMedium: true, highPausedUntil: "2026-11-30T15:00:00Z" };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, betFraction: 0.03, confidence: conf } };
    const rising = 1 / 100 / (15 * 60);
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    const m = market({ ticker: "KXETH15M-PAUSE", secondsLeft: 450, upAsk: 68, upBid: 66, downAsk: 33, downBid: 31 });
    const ctx = { move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null };
    const p = decide(m, 729, sigma, flat, 10000, fresh, big, "ETH", r, rising, { ...ctx, nowMs: Date.parse("2026-11-30T14:00:00Z") });
    expect(p.order).toBeNull();
    expect(p.quant.verdict).toContain("high confidence paused");
    const after = decide(m, 729, sigma, flat, 10000, fresh, big, "ETH", r, rising, { ...ctx, nowMs: Date.parse("2026-11-30T15:00:01Z") });
    expect(after.order).toMatchObject({ action: "buy", outcome: "yes" });
  });

  it("skipMedium: a medium setup doesn't buy and says what it would have bought; high still buys", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, maxRange1: 0.0005, highScale: 1.5, lowScale: 0.5, skipLow: true, skipMedium: true, medium: { minSecondsLeft: 600, maxSecondsLeft: 780, maxMove5: 0.0005, scale: 0.5, maxFraction: 0.015 } };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, betFraction: 0.03, confidence: conf } };
    const rising = 1 / 100 / (15 * 60);
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    const m = (secondsLeft: number) => market({ ticker: "KXETH15M-SKIPMED", secondsLeft, upAsk: 68, upBid: 66, downAsk: 34, downBid: 32 });
    const med = decide(m(700), 729, sigma, flat, 10000, fresh, big, "ETH", r, rising, { move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: 0.0001, prevSide: "up" });
    expect(med.order).toBeNull();
    expect(med.quant.verdict).toContain("medium confidence, skipped (would buy Up at 68");
    const hi = decide(m(480), 729, sigma, flat, 10000, fresh, big, "ETH", r, rising, { move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null });
    expect(hi.order).toMatchObject({ action: "buy", outcome: "yes" });
    clearHighBuys();
  });

  it("morning boost: high-confidence bets x highScale inside boostHours only", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, maxRange1: 0.0005, highScale: 1.5, lowScale: 0.5 };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, boostHours: { fromMinutePT: 180, toMinutePT: 540, highScale: 1.3 }, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, betFraction: 0.05, confidence: conf } };
    const rising = 1 / 100 / (15 * 60);
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    const m = market({ ticker: "KXETH15M-BOOST", secondsLeft: 480, upAsk: 68, upBid: 66, downAsk: 34, downBid: 32 });
    const at = (iso: string) => decide(m, 729, sigma, flat, 10000, fresh, big, "ETH", r, rising, { nowMs: Date.parse(iso), move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null });
    const morning = at("2026-11-30T13:00:00Z"); // 5 AM PT
    clearHighBuys();
    const afternoon = at("2026-11-30T22:00:00Z"); // 2 PM PT
    clearHighBuys();
    const cost = (d: ReturnType<typeof decide>) => d.order!.count * d.order!.priceCents;
    expect(cost(morning) / cost(afternoon)).toBeGreaterThan(1.25);
    expect(cost(morning) / cost(afternoon)).toBeLessThan(1.35);
  });

  it("morning climb: 26% + 2% per high win in the window up to 40%; a high loss in the window ends it", async () => {
    const { boostClimbFraction } = await import("./guards");
    const { DEFAULT_RULES } = await import("./rules");
    const r = { ...DEFAULT_RULES, boostHours: { fromMinutePT: 180, toMinutePT: 540, highScale: 1.3, climb: { base: 0.26, step: 0.02, max: 0.4 } }, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, confidence: { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5 } } };
    // High trades bought 8 min before their 15-minute close (ticker in ET).
    const hi = (closeIso: string, profitCents: number) => {
      const close = Date.parse(closeIso); const et = new Date(close - 5 * 3600_000);
      const tk = `KXBTC15M-26NOV${String(et.getUTCDate()).padStart(2, "0")}${String(et.getUTCHours()).padStart(2, "0")}${String(et.getUTCMinutes()).padStart(2, "0")}-${String(et.getUTCMinutes()).padStart(2, "0")}`;
      return { ticker: tk, openedAt: new Date(close - 480_000).toISOString(), closedAt: new Date(close + 5000).toISOString(), profitCents, costCents: 500 };
    };
    const now = Date.parse("2026-11-30T14:00:00Z"); // 6 AM PT
    expect(boostClimbFraction(r, [], now)).toBeCloseTo(0.26);
    expect(boostClimbFraction(r, [hi("2026-11-30T11:30:00Z", 200), hi("2026-11-30T12:00:00Z", 200)], now)).toBeCloseTo(0.30);
    expect(boostClimbFraction(r, Array.from({ length: 12 }, (_, i) => hi(new Date(Date.parse("2026-11-30T11:15:00Z") + i * 900_000).toISOString(), 200)), now)).toBeCloseTo(0.40);
    expect(boostClimbFraction(r, [hi("2026-11-30T11:30:00Z", 200), hi("2026-11-30T12:00:00Z", -500)], now)).toBeNull(); // a loss ends it
    expect(boostClimbFraction(r, [hi("2026-11-30T05:30:00Z", -500)], now)).toBeCloseTo(0.26); // last night's loss doesn't count
    expect(boostClimbFraction(r, [], Date.parse("2026-11-30T20:00:00Z"))).toBeNull(); // noon PT: outside the window
  });

  it("the morning climb and boost never bet over the hard per-bet cap", async () => {
    const { DEFAULT_RULES, HARD_MAX_BOUNCE_BET_CENTS } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5 };
    const base = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, betFraction: 0.03, confidence: conf } };
    const rising = 1 / 100 / (15 * 60);
    const big = { ...limits, maxSpentCentsPerDay: 1e9, maxBetCents: 1e9 };
    const m = market({ secondsLeft: 450, upAsk: 68, upBid: 66, downAsk: 34, downBid: 32 });
    const ctx = { move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null, nowMs: Date.parse("2026-11-30T14:00:00Z") }; // 6 AM PT
    for (const bo of [{ fromMinutePT: 180, toMinutePT: 540, highScale: 1.3, climb: { base: 0.26, step: 0.02, max: 0.4 }, climbFraction: 0.4 }, { fromMinutePT: 180, toMinutePT: 540, highScale: 1.3 }]) {
      const o = decide(m, 729, sigma, flat, 1_000_000, fresh, big, "BTC", { ...base, boostHours: bo }, rising, ctx).order;
      expect(o).toBeTruthy();
      expect(o!.count * o!.priceCents).toBeLessThanOrEqual(HARD_MAX_BOUNCE_BET_CENTS + 1);
    }
  });

  it("high filter: outside 3-9 AM a high setup needs a 15-min move under 10 bp and an ask of 68% or less", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5, highFilter: { maxMove15: 0.001, maxAskCents: 68, exceptFromMinutePT: 180, exceptToMinutePT: 540 } };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, betFraction: 0.03, confidence: conf } };
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    const ctx = { move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null };
    const small = 0.0005 / (15 * 60); // 5 bp in 15 min
    const large = 0.002 / (15 * 60); // 20 bp in 15 min
    const at = (askUp: number, drift: number, iso: string) => decide(market({ secondsLeft: 450, upAsk: askUp, upBid: askUp - 2, downAsk: 102 - askUp, downBid: 100 - askUp }), 729, sigma, flat, 10000, fresh, big, "BTC", r, drift, { ...ctx, nowMs: Date.parse(iso) });
    const afternoon = "2026-11-30T21:00:00Z"; // 1 PM PT
    const morning = "2026-11-30T13:00:00Z"; // 5 AM PT
    expect(at(67, small, afternoon).quant.verdict).toContain("high confidence, bigger bet");
    expect(at(67, small, afternoon).order!.priceCents).toBeLessThanOrEqual(68); // the order may not pay over the cap
    expect(at(68, small, afternoon).order!.priceCents).toBe(68);
    const moved = at(67, large, afternoon);
    expect(moved.order).toBeNull();
    expect(moved.quant.verdict).toContain("already moved 20.0 bp");
    const dear = at(70, small, afternoon);
    expect(dear.order).toBeNull();
    expect(dear.quant.verdict).toContain("ask 70¢ is over 68¢");
    // Mornings are left alone.
    expect(at(67, large, morning).quant.verdict).toContain("high confidence, bigger bet");
    expect(at(70, small, morning).quant.verdict).toContain("high confidence, bigger bet");
  });

  it("a buy refused after the verdict (daily loss limit) says NO BUY with the reason, not BUY", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5 };
    const r = { ...DEFAULT_RULES, dailyLossLimitCents: 525, takeProfit: 0.25, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, betFraction: 0.03, confidence: conf } };
    const m = market({ secondsLeft: 450, upAsk: 68, upBid: 66, downAsk: 34, downBid: 32 });
    const d = decide(m, 729, sigma, flat, 10000, fresh, { ...limits, maxSpentCentsPerDay: 1e9 }, "BTC", r, 1 / 100 / (15 * 60), { move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null, dayProfitCents: -654 });
    expect(d.order).toBeNull();
    expect(d.quant.verdict).toMatch(/^NO BUY: today is down \$6\.54, past the \$5\.25 daily limit/);
    expect(d.quant.verdict).toContain("would buy UP");
    expect(d.line).toContain("NO BUY: today is down");
  });

  it("with medium off, a high buy at 599 s left holds to the close on another server copy (no in-memory record)", async () => {
    const { isHighPosition, clearHighBuys, HIGH_ENTRY_MAX_LEFT } = await import("./apitrade");
    clearHighBuys();
    // 2:05 AM PT: bought with 599 s left, judged 33 s later (566 s left) on a copy without the record.
    expect(isHighPosition("KXBTC15M-OTHERCOPY", "up", 566, 33, Date.now())).toBe(false); // old cutoff: sold at +25%
    expect(isHighPosition("KXBTC15M-OTHERCOPY", "up", 566, 33, Date.now(), 610)).toBe(true); // medium off: held
    expect(isHighPosition("KXBTC15M-OTHERCOPY", "up", 566, 60, Date.now(), 610)).toBe(false); // 626 s at entry: not high
    expect(HIGH_ENTRY_MAX_LEFT).toBe(590);
  });

  it("a time window can run past midnight (8 PM-8 AM)", () => {
    const w = { fromMinutePT: 1200, toMinutePT: 480, weekdaysOnly: false };
    expect(inBusyHours(w, Date.parse("2026-11-30T05:00:00Z"))).toBe(true); // 9 PM PT
    expect(inBusyHours(w, Date.parse("2026-11-30T11:00:00Z"))).toBe(true); // 3 AM PT
    expect(inBusyHours(w, Date.parse("2026-11-30T17:00:00Z"))).toBe(false); // 9 AM PT
    expect(inBusyHours(w, Date.parse("2026-11-30T01:00:00Z"))).toBe(false); // 5 PM PT
    expect(inBusyHours({ fromMinutePT: 390, toMinutePT: 780, weekdaysOnly: false }, Date.parse("2026-11-30T17:00:00Z"))).toBe(true); // 9 AM PT, normal window
  });

  it("night hours shrink real-size bets by nightHours.betScale", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5 };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, nightHours: { fromMinutePT: 0, toMinutePT: 480, betScale: 0.5 }, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, betFraction: 0.03, confidence: conf } };
    const rising = 1 / 100 / (15 * 60);
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    const m = market({ secondsLeft: 450, upAsk: 68, upBid: 66, downAsk: 34, downBid: 32 });
    const ctx = { move1: 0.0001, range1: 0.0002, openUpCents: 50, move5: null };
    const day = decide(m, 729, sigma, flat, 10000, fresh, big, "ZEC", r, rising, { ...ctx, nowMs: Date.parse("2026-11-29T20:00:00Z") }).order!;
    const nite = decide(m, 729, sigma, flat, 10000, fresh, big, "ZEC", r, rising, { ...ctx, nowMs: Date.parse("2026-11-29T11:00:00Z") }).order!;
    expect(nite.count).toBeLessThan(day.count * 0.6);
  });

  it("a trial coin buys only during its trial, at most maxBetCents, and only it (not BTC) may skip the coin list", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5 };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 400, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, coins: ["BTC"], confidence: conf, trialCoins: { coins: ["NEAR"], until: "2026-11-29T22:55:00Z", maxBetCents: 50 } } };
    const rising = 1 / 100 / (15 * 60);
    const mk = market({ ticker: "KXNEAR15M-T", secondsLeft: 450, upAsk: 68, upBid: 66, downAsk: 34, downBid: 32 });
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    const ctx = { move1: 0.0001, range1: 0.0001, openUpCents: 50, move5: null };
    const during = decide(mk, 729, sigma, flat, 10000, fresh, big, "NEAR", r, rising, { ...ctx, nowMs: Date.parse("2026-11-29T22:00:00Z") });
    expect(during.order).toMatchObject({ action: "buy", outcome: "yes" });
    expect(during.order!.count * during.order!.priceCents).toBeLessThanOrEqual(50);
    const after = decide(mk, 729, sigma, flat, 10000, fresh, big, "NEAR", r, rising, { ...ctx, nowMs: Date.parse("2026-11-29T22:56:00Z") });
    expect(after.order).toBeNull();
    expect(after.quant.verdict).toContain("trades BTC only");
    // BTC itself is unaffected by the cap.
    const btc = decide({ ...mk, ticker: "KXBTC15M-T" }, 729, sigma, flat, 10000, fresh, big, "BTC", r, rising, { ...ctx, nowMs: Date.parse("2026-11-29T22:00:00Z") });
    expect(btc.order!.count * btc.order!.priceCents).toBeGreaterThan(50);
  });

  it("an hourly market (trial) buys only the high-confidence setup", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5 };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 400, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, coins: ["BTC"], confidence: conf, trialCoins: { coins: ["BTCH"], until: "2026-11-29T23:55:00Z", maxBetCents: 50 } } };
    const rising = 1 / 100 / (15 * 60);
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    const at = Date.parse("2026-11-29T22:52:00Z");
    const hourly = (secondsLeft: number) => market({ ticker: "KXBTCD-26NOV2918-T59249.99", secondsLeft, upAsk: 68, upBid: 66, downAsk: 34, downBid: 32 });
    const hi = decide(hourly(450), 729, sigma, flat, 10000, fresh, big, "BTCH", r, rising, { move1: 0.0001, range1: 0.0001, openUpCents: null, move5: null, nowMs: at });
    expect(hi.order).toMatchObject({ action: "buy", outcome: "yes" });
    expect(hi.order!.count * hi.order!.priceCents).toBeLessThanOrEqual(50);
    // 12 min left (a 15-minute market's medium/low minutes): no buy on an hourly market.
    const early = decide(hourly(720), 729, sigma, flat, 10000, fresh, big, "BTCH", r, rising, { move1: 0.0001, range1: 0.0001, openUpCents: 50, move5: 0.001, nowMs: at });
    expect(early.order).toBeNull();
    expect(early.quant.verdict).toContain("hourly market, high confidence only");
    // A jumpy last minute: no buy, and the verdict says why.
    const jumpy = decide(hourly(450), 729, sigma, flat, 10000, fresh, big, "BTCH", r, rising, { move1: 0.001, range1: 0.001, openUpCents: null, move5: null, nowMs: at });
    expect(jumpy.order).toBeNull();
    expect(jumpy.quant.verdict).toContain("moved 10.0 bp");
  });

  it("skipLow: low confidence doesn't buy; high still does", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5, skipLow: true };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, confidence: conf } };
    const rising = 1 / 100 / (15 * 60);
    const m = (secondsLeft: number) => market({ secondsLeft, upAsk: 68, upBid: 66, downAsk: 34, downBid: 32 });
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    // 700 s left with the filters passing: a low-confidence buy before, now skipped.
    const lo = decide(m(700), 729, sigma, flat, 10000, fresh, big, "ZEC", r, rising, { move1: 0.0001, openUpCents: 70, move5: 0.001 });
    expect(lo.order).toBeNull();
    expect(lo.quant.verdict).toContain("low confidence, skipped");
    // 450 s left, calm: high confidence buys as before.
    const hi = decide(m(450), 729, sigma, flat, 10000, fresh, big, "ZEC", r, rising, { move1: 0.0001, openUpCents: 50, move5: null });
    expect(hi.order).toMatchObject({ action: "buy" });
    // 450 s left but jumpy: no buy, and the verdict still names why it wasn't high.
    const jumpy = decide(m(450), 729, sigma, flat, 10000, fresh, big, "ZEC", r, rising, { move1: 0.001, openUpCents: 50, move5: 0.001 });
    expect(jumpy.quant.verdict).toContain("moved 10.0 bp in the last minute");
  });

  it("records a high-confidence buy so its position holds to the close", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    clearHighBuys();
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5, highHoldToSettle: true };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, confidence: conf } };
    const rising = 1 / 100 / (15 * 60);
    const mk = market({ ticker: "KXETH15M-REC", secondsLeft: 450, upAsk: 68, upBid: 66, downAsk: 34, downBid: 32 });
    const hi = decide(mk, 729, sigma, flat, 10000, fresh, { ...limits, maxSpentCentsPerDay: 1e9 }, "ETH", r, rising, { move1: 0.0001, range1: 0.0001, openUpCents: 50, move5: null });
    expect(hi.quant.verdict).toContain("high confidence");
    expect(isHighPosition("KXETH15M-REC", "up", 440, null, Date.now())).toBe(true);
    clearHighBuys();
  });

  it("sizes bounce buys by confidence: 5-10 min left with a calm last minute bets more and skips the timing/don't-chase/signal A filters", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5 };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, confidence: conf } };
    const rising = 1 / 100 / (15 * 60);
    const m = (secondsLeft: number) => market({ secondsLeft, upAsk: 68, upBid: 66, downAsk: 34, downBid: 32 });
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    // 450 s left, calm minute: buys Up even though Up rose since the open and signal A has no reading; bigger bet, labelled.
    const hi = decide(m(450), 729, sigma, flat, 10000, fresh, big, "ZEC", r, rising, { move1: 0.0001, openUpCents: 50, move5: null });
    expect(hi.order).toMatchObject({ action: "buy", outcome: "yes" });
    expect(hi.quant.verdict).toContain("high confidence");
    // 450 s left after a spike in the last minute: low confidence, so the usual 10-minute rule refuses.
    const spiked = decide(m(450), 729, sigma, flat, 10000, fresh, big, "ZEC", r, rising, { move1: 0.001, openUpCents: 50, move5: 0.001 });
    expect(spiked.order).toBeNull();
    // The verdict names the real blocker (not just "under 10 minutes"), so the checks can tell a quiet market from a bug.
    expect(spiked.quant.verdict).toContain("moved 10.0 bp in the last minute");
    expect(decide(m(450), 729, sigma, flat, 10000, fresh, big, "ZEC", r, rising, { move1: null, openUpCents: 50, move5: 0.001 }).quant.verdict).toContain("last-minute move unknown");
    expect(decide(m(450), 729, sigma, flat, 10000, fresh, big, "ZEC", r, -rising, { move1: 0.0001, openUpCents: 50, move5: -0.001 }).quant.verdict).toContain("side the coin moves toward");
    // 700 s left (early): low confidence, filters apply; when they pass, a smaller bet.
    const lo = decide(m(700), 729, sigma, flat, 10000, fresh, big, "ZEC", r, rising, { move1: 0.0001, openUpCents: 70, move5: 0.001 });
    expect(lo.order).toMatchObject({ action: "buy", outcome: "yes" });
    expect(lo.quant.verdict).toContain("low confidence");
    expect(lo.order!.count * lo.order!.priceCents).toBeLessThan(hi.order!.count * hi.order!.priceCents / 2);
  });

  it("calm check: a swing in the last minute (the bot's own prices) blocks high confidence, even when the candle move looks calm", async () => {
    // SOL Up, Nov 29 12:50 UTC: bought as high confidence at 67% after a 7 bp rise and 11 bp swing; cut at 38%.
    clearSpotHistory();
    const now = 1_800_000_000_000;
    const closes: [number, number][] = [[Math.floor(now / 1000) - 120, 70.51]]; // a half-built candle that reads calm
    // Dense: a price every 4 s (each holds until the next listed change).
    const sol = [[100, 70.475], [80, 70.46], [60, 70.475], [40, 70.535], [20, 70.53], [4, 70.52]] as const;
    for (let ago = 100; ago >= 4; ago -= 4) recordSpot("SOL-USD", now - ago * 1000, [...sol].reverse().find(([a]) => a >= ago)![1]);
    const r = calmReading("SOL-USD", 70.52, { closes }, now);
    expect(Math.abs(r.move1!)).toBeGreaterThan(0.00026); // own prices: +6.4 bp, larger than the candle's +1.4 bp
    expect(r.range1!).toBeGreaterThan(0.0005);
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, maxRange1: 0.0005, highScale: 1.5, lowScale: 0.5 };
    const b = { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, confidence: conf };
    expect(isHighConfidence(b, "up", 599, 0.0001, 0.0011)).toBe(false); // calm move, but an 11 bp swing
    expect(isHighConfidence(b, "up", 599, 0.0001, null)).toBe(false); // swing unknown: not high
    expect(isHighConfidence(b, "up", 599, 0.0001, 0.0003)).toBe(true);
    // Without its own last minute there is no candle fallback (BTC Up, Nov 29 15:51: the lagging candles read calm after a
    // 3.1 bp move): move and swing are unknown, so not high confidence.
    clearSpotHistory();
    const fb = calmReading("SOL-USD", 70.52, { closes, ranges: [[Math.floor(now / 1000) - 60, 70.46, 70.54]] }, now);
    expect(fb.move1).toBeNull();
    expect(fb.range1).toBeNull();
  });

  it("a fresh server copy fills its last-minute prices from recent exchange trades, so the swing is known at once", () => {
    // XRP, Nov 29 13:08 UTC: "swing unknown" twice right after a restart (no own history, candles lagging).
    clearSpotHistory();
    const now = 1_800_000_000_000;
    expect(spotHistoryCovers("XRP-USD", now)).toBe(false);
    const iso = (ago: number) => new Date(now - ago * 1000).toISOString();
    const px = (a: number) => (a <= 2 ? "0.9258" : a <= 20 ? "0.9257" : a <= 60 ? "0.9256" : a <= 70 ? "0.9255" : "0.9256");
    const trades = [{ time: iso(400), price: "0.9" }];
    for (let a = 100; a >= 2; a -= 3) trades.push({ time: iso(a), price: px(a) });
    backfillSpotHistory("XRP-USD", trades, now);
    expect(spotHistoryCovers("XRP-USD", now)).toBe(true);
    const r = calmReading("XRP-USD", 0.9258, { closes: [] }, now);
    expect(r.range1).not.toBeNull();
    expect(r.range1!).toBeCloseTo(Math.log(0.9258 / 0.9256), 6); // last 60 s only; the 400 s-old trade is ignored
  });

  it("a server copy with a sparse last minute can't call it calm (XRP Up, Nov 29 10:52 AM PT)", () => {
    // One copy logged "swung 5.8 bp"; 2 s later another copy, whose history missed the minute's high and low, bought.
    clearSpotHistory();
    const now = 1_800_000_000_000;
    // Sparse: prices 20 s apart, covering the minute but missing the extremes in between.
    for (const ago of [70, 50, 30, 10]) recordSpot("XRP-USD", now - ago * 1000, 0.9493);
    recordSpot("XRP-USD", now, 0.9493);
    expect(spotHistoryCovers("XRP-USD", now)).toBe(true);
    expect(spotHistoryDense("XRP-USD", now)).toBe(false);
    const sparse = calmReading("XRP-USD", 0.9493, { closes: [] }, now);
    expect(sparse.range1).toBeNull(); // unknown, so not high confidence
    // Backfilled from exchange trades that saw the high (0.9496) and low (0.94905): dense, and the real swing shows.
    const iso = (ago: number) => new Date(now - ago * 1000).toISOString();
    const trades: { time: string; price: string }[] = [];
    for (let a = 66; a >= 1; a -= 3) trades.push({ time: iso(a), price: a === 39 ? "0.9496" : a === 21 ? "0.94905" : "0.9493" });
    backfillSpotHistory("XRP-USD", trades, now);
    expect(spotHistoryDense("XRP-USD", now)).toBe(true);
    const r = calmReading("XRP-USD", 0.9493, { closes: [] }, now);
    expect(r.range1!).toBeGreaterThan(0.0005); // 5.8 bp: not calm
  });

  it("a quiet coin with 15-20 s between trades reads calm when Coinbase's trade record covers the whole minute", () => {
    // Nov 29: XRP/ETH often go 15-20 s without a trade, so a fresh copy's backfill had 8+ s gaps and read "unknown".
    clearSpotHistory();
    const now = 1_800_000_000_000;
    const iso = (ago: number) => new Date(now - ago * 1000).toISOString();
    const trades = [90, 70, 52, 34, 16, 1].map((a) => ({ time: iso(a), price: "0.9493" })); // 18 s gaps, oldest 90 s ago
    backfillSpotHistory("XRP-USD", trades, now);
    recordSpot("XRP-USD", now, 0.9493);
    expect(spotHistoryDense("XRP-USD", now)).toBe(true);
    expect(calmReading("XRP-USD", 0.9493, { closes: [] }, now).range1).toBe(0);
  });

  it("still says unknown when the trade record doesn't reach back a full minute, or the fetch failed", () => {
    clearSpotHistory();
    const now = 1_800_000_000_000;
    const iso = (ago: number) => new Date(now - ago * 1000).toISOString();
    // Own prices 20 s apart (sparse), and a trade fetch that only reaches back 40 s: not proof of quiet.
    for (const ago of [70, 50, 30, 10]) recordSpot("XRP-USD", now - ago * 1000, 0.9493);
    backfillSpotHistory("XRP-USD", [40, 20, 1].map((a) => ({ time: iso(a), price: "0.9493" })), now);
    recordSpot("XRP-USD", now, 0.9493);
    expect(spotHistoryDense("XRP-USD", now)).toBe(false);
    // A failed fetch (no trades) proves nothing either.
    clearSpotHistory();
    for (const ago of [70, 50, 30, 10]) recordSpot("XRP-USD", now - ago * 1000, 0.9493);
    backfillSpotHistory("XRP-USD", [], now);
    expect(spotHistoryDense("XRP-USD", now)).toBe(false);
  });

  it("a gap after the covered stretch (a copy that stopped getting steps) is unknown again", () => {
    clearSpotHistory();
    const t0 = 1_800_000_000_000;
    const iso = (ago: number) => new Date(t0 - ago * 1000).toISOString();
    backfillSpotHistory("XRP-USD", [90, 70, 52, 34, 16, 1].map((a) => ({ time: iso(a), price: "0.9493" })), t0);
    // 30 s later, no prices since the fetch: the last 30 s aren't covered.
    expect(spotHistoryDense("XRP-USD", t0 + 30_000)).toBe(false);
  });

  it("keeps 20 minutes of own prices so the 15-minute direction has a fallback when the candles can't be read", () => {
    // Nov 29: 93 of 127 "moving nowhere" skips in 24 h were coins that had moved; the 15-minute-ago candle was missing.
    clearSpotHistory();
    const now = 1_800_000_000_000;
    for (let ago = 1000; ago >= 0; ago -= 10) recordSpot("XRP-USD", now - ago * 1000, 0.94 - ago * 0.00001);
    expect(ownPriceAt("XRP-USD", now - 900_000)).toBeCloseTo(0.94 - 900 * 0.00001, 8);
    expect(ownPriceAt("XRP-USD", now - 2_000_000)).toBeNull(); // older than kept
  });

  it("says 'price unchanged' when the 15-minute direction is truly flat, and 'direction unknown' only when the price is missing", async () => {
    // XRP, Nov 29 15:17: price 0.9448 both now and 15 min ago (0.0001 steps) was logged as "direction unknown".
    const { DEFAULT_RULES } = await import("./rules");
    const r = { ...DEFAULT_RULES, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, withMove: true } };
    const m = market({ secondsLeft: 760, upAsk: 64, upBid: 63, downAsk: 38, downBid: 37 });
    expect(decide(m, 729, sigma, flat, 10000, fresh, limits, "XRP", r, 0, { driftKnown: true }).quant.verdict).toContain("price unchanged in 15 min");
    expect(decide(m, 729, sigma, flat, 10000, fresh, limits, "XRP", r, 0, { driftKnown: false }).quant.verdict).toContain("direction unknown");
  });

  it("a coin left out of high confidence (SOL) never gets the high-confidence bet, and the verdict says why", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5, highExcludeCoins: ["SOL"] };
    const r = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, withMove: true, maxRiseCents: 0, minMove5: 0.0004, confidence: conf } };
    const rising = 1 / 100 / (15 * 60);
    const m = market({ secondsLeft: 450, upAsk: 68, upBid: 66, downAsk: 34, downBid: 32 });
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    expect(decide(m, 729, sigma, flat, 10000, fresh, big, "BTC", r, rising, { move1: 0.0001, openUpCents: 50, move5: null }).quant.verdict).toContain("high confidence");
    const sol = decide(m, 729, sigma, flat, 10000, fresh, big, "SOL", r, rising, { move1: 0.0001, openUpCents: 50, move5: null });
    expect(sol.order).toBeNull();
    expect(sol.quant.verdict).toContain("SOL is left out of high confidence");
  });

  it("medium confidence: an early buy only when the previous window ended on that side and the coin hasn't already run", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5, medium: { minSecondsLeft: 600, maxSecondsLeft: 780, maxMove5: 0.0005, scale: 0.5 } };
    const r: Rules = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 200, minSecondsLeft: 600, maxSecondsLeft: 599, withMove: true, maxRiseCents: 0, minMove5: 0.0004, confidence: conf } };
    const rising = 1 / 100 / (15 * 60);
    const m = market({ secondsLeft: 700, upAsk: 68, upBid: 66, downAsk: 34, downBid: 32 });
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    // Previous window ended Up, coin up only 0.02% in 5 min: buys (skipping don't-chase and signal A), labelled medium.
    const ok = decide(m, 729, sigma, flat, 10000, fresh, big, "ZEC", r, rising, { prevSide: "up", move5: 0.0002, openUpCents: 50 });
    expect(ok.order).toMatchObject({ action: "buy", outcome: "yes" });
    expect(ok.quant.verdict).toContain("medium confidence");
    // Medium never climbs: with maxFraction 1.5%, a $100 balance at a 6% general level still bets at most $1.50.
    const pinned: Rules = { ...r, bounce: { ...r.bounce!, betFraction: 0.06, confidence: { ...conf, medium: { ...conf.medium, maxFraction: 0.015 } } } };
    const o = decide(m, 729, sigma, flat, 10000, fresh, big, "ZEC", pinned, rising, { prevSide: "up", move5: 0.0002, openUpCents: 50 }).order!;
    expect(o.count * o.priceCents).toBeLessThanOrEqual(150);
    // Previous window ended Down: no early buy.
    expect(decide(m, 729, sigma, flat, 10000, fresh, big, "ZEC", r, rising, { prevSide: "down", move5: 0.0002, openUpCents: 50 }).order).toBeNull();
    // Coin already ran 0.1% in 5 min (chasing): no early buy.
    expect(decide(m, 729, sigma, flat, 10000, fresh, big, "ZEC", r, rising, { prevSide: "up", move5: 0.001, openUpCents: 50 }).order).toBeNull();
  });

  it("bets less on the Down side and on SOL when sideScale/coinScale say so", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const base: Rules = { ...DEFAULT_RULES, takeProfit: 0.25, bounce: { fromCents: 65, toCents: 72, betCents: 200, minSecondsLeft: 300 } };
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    const down = market({ secondsLeft: 500, upAsk: 33, upBid: 31, downAsk: 68, downBid: 66 });
    const cost = (r: Rules, coin: string) => { const o = decide(down, 729, sigma, flat, 10000, fresh, big, coin, r).order!; return o.count * o.priceCents; };
    const full = cost(base, "ETH");
    expect(cost({ ...base, bounce: { ...base.bounce!, sideScale: { down: 0.5 } } }, "ETH")).toBeLessThanOrEqual(full / 2 + 1);
    expect(cost({ ...base, bounce: { ...base.bounce!, coinScale: { SOL: 0.5 } } }, "SOL")).toBeLessThanOrEqual(full / 2 + 1);
    expect(cost({ ...base, bounce: { ...base.bounce!, coinScale: { SOL: 0.5 } } }, "ETH")).toBe(full);
  });

  it("the 1-minute calm check compares with a price a full minute old, not the current candle's close (BTC, Nov 29)", async () => {
    const { moveSince, moveOver } = await import("./apitrade");
    const now = Date.parse("2026-11-29T12:07:27Z");
    const m = (iso: string) => Date.parse(iso) / 1000;
    // Newest first: the in-progress 12:07 candle, then 12:06 (closed after the spike, 59068), then 12:05 (59020).
    const closes: [number, number][] = [[m("2026-11-29T12:07:00Z"), 59078], [m("2026-11-29T12:06:00Z"), 59068], [m("2026-11-29T12:05:00Z"), 59020]];
    // The old measure saw almost no move (calm); the fixed one sees the ~+10 bp spike.
    expect(Math.abs(moveOver(59078, closes, 1, now)!)).toBeLessThan(0.00026);
    expect(moveSince(59078, closes, 1, now)!).toBeGreaterThan(0.00026);
  });

  it("high-confidence bet levels step up only on high-confidence results and never pass 8% of the balance", async () => {
    const { highLevelFraction } = await import("./guards");
    const { DEFAULT_RULES } = await import("./rules");
    const r: Rules = { ...DEFAULT_RULES, bounce: { fromCents: 65, toCents: 72, betCents: 75, minSecondsLeft: 600, confidence: { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5, highLevel: { ladder: [0.03, 0.045, 0.06, 0.08], minTrades: 10, fullTrades: 20, up: 0.03, maxFraction: 0.08 } } } };
    // A high-confidence trade: bought with 8 min left (market closes 12:15 UTC = 07:15 ET); a medium one with 12 min left.
    const hi = (i: number, profit: number) => ({ ticker: "KXBTC15M-26NOV290715-15", openedAt: "2026-11-29T12:07:00Z", closedAt: `2026-11-29T12:${String(10 + i).padStart(2, "0")}:00Z`, profitCents: profit, costCents: 100 });
    const med = (i: number, profit: number) => ({ ...hi(i, profit), openedAt: "2026-11-29T12:03:00Z" });
    expect(highLevelFraction(r, [hi(0, 25)])).toBe(0.03); // too few high-confidence trades: bottom
    expect(highLevelFraction(r, Array.from({ length: 10 }, (_, i) => hi(i, 10)))).toBe(0.06); // +10c per $1 over 10: third step
    expect(highLevelFraction(r, Array.from({ length: 20 }, (_, i) => hi(i, 10)))).toBe(0.08); // and over 20: Level 4
    // Level 5 (10%) only with a fifth rung and 40 winning high-confidence trades.
    const r5: Rules = { ...r, bounce: { ...r.bounce!, confidence: { ...r.bounce!.confidence!, highLevel: { ladder: [0.03, 0.045, 0.06, 0.08, 0.1], minTrades: 10, fullTrades: 20, topTrades: 40, up: 0.03, maxFraction: 0.1 } } } };
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ...hi(0, 10), closedAt: new Date(Date.parse("2026-11-29T12:10:00Z") + i * 60000).toISOString() }));
    expect(highLevelFraction(r5, many(20))).toBe(0.08);
    expect(highLevelFraction(r5, many(40))).toBe(0.1);
    expect(highLevelFraction(r, Array.from({ length: 10 }, (_, i) => hi(i, -10)))).toBe(0.03); // losing: bottom
    // Medium-confidence wins don't count toward the high-confidence level.
    expect(highLevelFraction(r, Array.from({ length: 20 }, (_, i) => med(i, 50)))).toBe(0.03);
    // A level set by hand for a limited time (the user, Nov 29: Level 3 for an hour) holds until `until`, then the ladder rules again.
    const ro: Rules = { ...r, bounce: { ...r.bounce!, confidence: { ...r.bounce!.confidence!, highLevel: { ...r.bounce!.confidence!.highLevel!, override: { fraction: 0.06, until: "2026-11-29T16:35:00Z" } } } } };
    expect(highLevelFraction(ro, [hi(0, -25)], Date.parse("2026-11-29T16:00:00Z"))).toBe(0.06);
    expect(highLevelFraction(ro, [hi(0, -25)], Date.parse("2026-11-29T16:36:00Z"))).toBe(0.03);
    // Hour by hour (the user): Level 3 while the last hour's high-confidence trades are net positive, else the ladder;
    // with none in the hour, the most recent high-confidence trade decides.
    const rb: Rules = { ...r, bounce: { ...r.bounce!, confidence: { ...r.bounce!.confidence!, highLevel: { ...r.bounce!.confidence!.highLevel!, hourBoost: { fraction: 0.06, lookbackMinutes: 60 } } } } };
    const at = (closed: string, profit: number) => ({ ...hi(0, profit), closedAt: closed });
    const now = Date.parse("2026-11-29T13:00:00Z");
    expect(highLevelFraction(rb, [at("2026-11-29T12:30:00Z", 14)], now)).toBe(0.06); // last hour +: on
    expect(highLevelFraction(rb, [at("2026-11-29T12:30:00Z", 14), at("2026-11-29T12:40:00Z", -79)], now)).toBe(0.03); // net -: off
    expect(highLevelFraction(rb, [at("2026-11-29T10:30:00Z", -64)], now)).toBe(0.03); // none this hour, last one lost: off
    expect(highLevelFraction(rb, [at("2026-11-29T10:30:00Z", 14)], now)).toBe(0.06); // none this hour, last one won: on
    expect(highLevelFraction(rb, [], now)).toBe(0.03); // no high-confidence trades at all: off
    // Levels 4-9 (the user: up to Level 9, top bet 20%): one more level per 20 high-confidence trades at +3c per $1.
    const ladder9 = [0.03, 0.045, 0.06, 0.0667, 0.08, 0.0933, 0.1067, 0.12, 0.1333];
    const r9: Rules = { ...r, bounce: { ...r.bounce!, confidence: { ...r.bounce!.confidence!, highLevel: { ladder: ladder9, minTrades: 10, fullTrades: 20, topTrades: 40, stepTrades: 20, up: 0.03, maxFraction: 0.2, hourBoost: { fraction: 0.06, lookbackMinutes: 60 } } } } };
    const wins = (n: number) => Array.from({ length: n }, (_, i) => ({ ...hi(0, 10), closedAt: new Date(Date.parse("2026-11-29T00:00:00Z") + i * 60000).toISOString() }));
    const later = Date.parse("2026-11-30T12:00:00Z"); // no trades in the last hour; the latest one won
    expect(highLevelFraction(r9, wins(10), later)).toBe(0.06); // 10 winners: Level 3
    expect(highLevelFraction(r9, wins(20), later)).toBe(0.0667); // Level 4 (10% after x1.5)
    expect(highLevelFraction(r9, wins(40), later)).toBe(0.08); // Level 5 (12%)
    expect(highLevelFraction(r9, wins(60), later)).toBe(0.0933); // Level 6 (14%)
    expect(highLevelFraction(r9, wins(119), later)).toBe(0.12); // Level 8 (18%)
    expect(highLevelFraction(r9, wins(120), later)).toBe(0.1333); // Level 9 (20%)
    // The hour-by-hour boost only raises the bet: with Level 6 earned and a winning last hour, it stays Level 6.
    expect(highLevelFraction(r9, wins(60), Date.parse("2026-11-29T01:00:00Z"))).toBe(0.0933);
    expect(Math.round(0.1333 * 1.5 * 1000) / 1000).toBe(0.2); // Level 9 bets 20% of the balance at highScale 1.5
  });

  it("low confidence with lowBetCents bets a flat 10 cents, whatever the balance or level", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5, lowBetCents: 10 };
    const r: Rules = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 200, betFraction: 0.06, minSecondsLeft: 600, maxSecondsLeft: 780, withMove: true, confidence: conf } };
    const rising = 1 / 100 / (15 * 60);
    const m = market({ secondsLeft: 700, upAsk: 68, upBid: 66, downAsk: 34, downBid: 32 });
    const d = decide(m, 729, sigma, flat, 50000, fresh, { ...limits, maxSpentCentsPerDay: 1e9 }, "ZEC", r, rising, { move1: 0.0001 });
    expect(d.quant.verdict + " | " + d.refused).toContain("low confidence");
    expect(d.order).toMatchObject({ action: "buy", outcome: "yes" });
    expect(d.order!.count * d.order!.priceCents).toBeLessThanOrEqual(12);
  });

  it("after 3 real-size losses in a row every tier, even high confidence, drops to the token bet until a win", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const conf = { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5, lowBetCents: 10 };
    const r: Rules = { ...DEFAULT_RULES, takeProfit: 0.25, trendMinutes: 15, bounce: { fromCents: 65, toCents: 72, betCents: 200, minSecondsLeft: 600, withMove: true, confidence: conf, lossStreak: { after2: 0.5, after3: 0.5, flatAfter: 3 } } };
    const rising = 1 / 100 / (15 * 60);
    const m = market({ secondsLeft: 450, upAsk: 68, upBid: 66, downAsk: 34, downBid: 32 });
    const big = { ...limits, maxSpentCentsPerDay: 1e9 };
    const cost = (streak: number) => { const o = decide(m, 729, sigma, flat, 10000, fresh, big, "ZEC", r, rising, { move1: 0.0001, lossStreak: streak }).order!; return o.count * o.priceCents; };
    expect(cost(0)).toBeGreaterThan(100); // high confidence, full size
    expect(cost(2)).toBeGreaterThan(50); // after 2: half size
    expect(cost(3)).toBeGreaterThan(50); // high confidence keeps its own size even after 3 losses (only halved by after3)
    // flatAfter 1 (the user: "a single loss should do this"): the token bet right after one loss, and while an open trade is 15%+ down.
    const r1: Rules = { ...r, bounce: { ...r.bounce!, lossStreak: { after2: 0.5, after3: 0.5, flatAfter: 1, flatWhileUnderwater: true } } };
    const cost1 = (ctx: { lossStreak?: number; openUnderwater?: boolean }) => { const o = decide(m, 729, sigma, flat, 10000, fresh, big, "ZEC", r1, rising, { move1: 0.0001, ...ctx }).order!; return o.count * o.priceCents; };
    expect(cost1({ lossStreak: 0 })).toBeGreaterThan(100);
    // High confidence (450 s left, calm) is not tokenized after a loss; a medium buy (700 s, trend carrying on) is.
    expect(cost1({ lossStreak: 1 })).toBeGreaterThan(40);
    const medR: Rules = { ...r1, bounce: { ...r1.bounce!, maxSecondsLeft: 780, confidence: { ...conf, medium: { minSecondsLeft: 600, maxSecondsLeft: 780, maxMove5: 0.0005, scale: 0.5 } } } };
    const medCost = (ctx: { lossStreak?: number; openUnderwater?: boolean }) => { const o = decide(market({ secondsLeft: 700, upAsk: 68, upBid: 66, downAsk: 34, downBid: 32 }), 729, sigma, flat, 10000, fresh, big, "ZEC", medR, rising, { move1: 0.0001, prevSide: "up", move5: 0.0002, openUpCents: 50, ...ctx }).order!; return o.count * o.priceCents; };
    expect(medCost({ lossStreak: 0 })).toBeGreaterThan(40);
    expect(medCost({ lossStreak: 1 })).toBeLessThanOrEqual(12);
    expect(medCost({ lossStreak: 0, openUnderwater: true })).toBeLessThanOrEqual(12);
  });

  it("refuses a buy past a daily limit or the balance, and says why", () => {
    const m = market();
    expect(decide(m, 729.88, sigma, flat, 1500, { buys: 30, spentCents: 0 }, limits).refused).toMatch(/30 buys/);
    expect(decide(m, 729.88, sigma, flat, 1500, { buys: 0, spentCents: 1450 }, limits).refused).toMatch(/spending limit/);
    const broke = decide(m, 729.88, sigma, flat, 50, fresh, limits);
    // A small balance still trades, sized within it.
    expect(broke.order!.count * broke.order!.priceCents).toBeLessThanOrEqual(50);
  });

  it("keeps buying when the balance is under the most per buy", () => {
    const d = decide(market(), 729.88, sigma, flat, 900, fresh, { ...limits, stakeCents: 1000 });
    expect(d.quant.verdict).not.toMatch(/balance .* is below/);
    expect(d.order?.action).toBe("buy");
    expect(d.order!.count * d.order!.priceCents).toBeLessThanOrEqual(900);
  });

  it("never stakes more than the hard cap, whatever it is asked", () => {
    const d = decide(market(), 729.88, sigma, flat, 100000, fresh, { ...limits, stakeCents: 100000, maxSpentCentsPerDay: 1e6 });
    if (d.order) expect(d.order.count * d.order.priceCents).toBeLessThanOrEqual(1000);
  });

  it("sells the whole position in the last minute, at up to 3 cents under the bid so it fills", () => {
    const held: Position = { side: "down", contracts: 1.37, entryCents: 60 };
    const d = decide(market({ secondsLeft: 45, downBid: 66, downAsk: 68, upBid: 32, upAsk: 34 }), 729, sigma, held, 1500, fresh, limits);
    expect(d.order).toEqual({ ticker: "KXZEC15M-TEST", outcome: "no", action: "sell", count: 1.37, priceCents: 63 });
  });

  it("sells into a bounce no lower than what holding is worth", () => {
    const held: Position = { side: "up", contracts: 2, entryCents: 25 };
    const d = decide(market({ secondsLeft: 500, upBid: 60, upAsk: 62, downBid: 38, downAsk: 40 }), 730, sigma, held, 1500, fresh, limits);
    expect(d.order?.action).toBe("sell");
    expect(d.order!.priceCents).toBeGreaterThanOrEqual(d.quant.sellAt!);
    expect(d.order!.priceCents).toBeGreaterThanOrEqual(57);
    expect(d.order!.priceCents).toBeLessThanOrEqual(60);
  });

  it("lets a buy pay a little past the ask, never past the most worth paying, and keeps the bet's size", () => {
    const d = decide(market({ upAsk: 30, upBid: 28, downAsk: 72, downBid: 70 }), 729.88, sigma, flat, 1500, fresh, limits);
    expect(d.order?.action).toBe("buy");
    expect(d.order!.priceCents).toBeGreaterThanOrEqual(30);
    expect(d.order!.priceCents).toBeLessThanOrEqual(33);
    expect(d.order!.count * d.order!.priceCents).toBeLessThanOrEqual(100);
  });

  it("leaves room for a one-cent move even when the ask is at the most worth paying", () => {
    const first = decide(market({ upAsk: 30, upBid: 28, downAsk: 72, downBid: 70 }), 729.88, sigma, flat, 1500, fresh, limits);
    const atMost = first.quant.buyUpMax!;
    const d = decide(market({ upAsk: atMost, upBid: atMost - 2, downAsk: 102 - atMost, downBid: 100 - atMost }), 729.88, sigma, flat, 1500, fresh, limits);
    expect(d.order?.action).toBe("buy");
    expect(d.order!.priceCents).toBeGreaterThan(atMost);
    expect(d.order!.priceCents).toBeLessThanOrEqual(atMost + 3);
  });

  it("ignores a sliver under a cent instead of trying to sell it over and over", () => {
    const dust: Position = { side: "down", contracts: 0.01, entryCents: 19 };
    const d = decide(market({ secondsLeft: 225, downBid: 14, downAsk: 16, upBid: 84, upAsk: 86 }), 729.8, sigma, dust, 1519, fresh, limits);
    expect(d.dust).toBe(true);
    expect(d.order?.action === "sell").toBe(false);
    expect(d.position.side).toBe("none");
  });

  it("sizes each bet by its edge (full Kelly), never above the cap", () => {
    // The live case: DOWN at 14c, model 22%: (0.22-0.14)/0.86 * $15.19 = $1.41.
    expect(kellyCents(22, 14, 1519)).toBe(141);
    // A strong edge on a mid-priced side wants more than $1: capped at $1 by decide().
    expect(kellyCents(62, 40, 1519)).toBeGreaterThan(100);
    // No edge, no bet.
    expect(kellyCents(30, 30, 1519)).toBe(0);
    const d = decide(market(), 729.88, sigma, flat, 1500, fresh, limits);
    if (d.order) expect(d.order.count * d.order.priceCents).toBeLessThanOrEqual(100);
  });

  it("does nothing on a fairly priced market", () => {
    const d = decide(market({ upAsk: 51, upBid: 49, downAsk: 51, downBid: 49 }), 730, sigma, flat, 1500, fresh, limits);
    expect(d.order).toBeNull();
  });
});

describe("choosing a coin", () => {
  const cand = (i: number, over: Partial<ZecMarket>, spot: number, held: Position = flat): Candidate => {
    const m = market({ ticker: `${COINS[i]!.series}-T`, ...over });
    return { coin: COINS[i]!, market: m, spot, sigma, decision: decide(m, spot, sigma, held, 1500, fresh, limits, COINS[i]!.coin) };
  };
  const fair = { upAsk: 51, upBid: 49, downAsk: 51, downBid: 49 };

  it("shows the first coin (ZEC) when nothing is worth buying", () => {
    const c = choose([cand(0, fair, 730), cand(1, fair, 730)]);
    expect(c?.coin.coin).toBe("ZEC");
    expect(c?.decision.line).toMatch(/^📊 ZEC /);
  });

  it("trades another coin when it has the only buy, and names it", () => {
    const c = choose([cand(0, fair, 730), cand(1, {}, 729.88)]);
    expect(c?.coin.coin).toBe("BTC");
    expect(c?.decision.order?.action).toBe("buy");
    expect(c?.decision.line).toMatch(/^📊 BTC /);
  });

  it("keeps managing a held position before looking at new buys", () => {
    const held: Position = { side: "up", contracts: 2, entryCents: 30 };
    const c = choose([cand(0, {}, 729.88), cand(2, fair, 730, held)]);
    expect(c?.coin.coin).toBe("ETH");
  });

  it("picks the buy with the best expected return", () => {
    const a = cand(0, {}, 729.88);
    const b = cand(1, { upAsk: 25, upBid: 23, downAsk: 77, downBid: 75 }, 729.88);
    const best = [a, b].filter((x) => x.decision.edge !== null).sort((x, y) => y.decision.edge! - x.decision.edge!)[0];
    expect(choose([a, b])).toBe(best);
  });
});

describe("Kalshi V2 order bodies (the book is the YES side only)", () => {
  const base = { ticker: "T", count: 3.33, priceCents: 30 };
  it("maps buy and sell of each outcome to the right YES-side order", () => {
    expect(orderBody({ ...base, outcome: "yes", action: "buy" }, "id")).toMatchObject({ side: "bid", price: "0.3000", count: "3.33" });
    expect(orderBody({ ...base, outcome: "no", action: "buy" }, "id")).toMatchObject({ side: "ask", price: "0.7000" });
    expect(orderBody({ ...base, outcome: "yes", action: "sell" }, "id")).toMatchObject({ side: "ask", price: "0.3000", reduce_only: true });
    expect(orderBody({ ...base, outcome: "no", action: "sell" }, "id")).toMatchObject({ side: "bid", price: "0.7000", reduce_only: true });
    expect(orderBody({ ...base, outcome: "yes", action: "buy" }, "id")).toMatchObject({
      time_in_force: "immediate_or_cancel",
      self_trade_prevention_type: "taker_at_cross",
    });
  });

  it("counts buys from fills, old and new field names", () => {
    expect(fillIsBuy({ action: "buy" })).toBe(true);
    expect(fillIsBuy({ outcome_side: "yes", book_side: "bid" })).toBe(true);
    expect(fillIsBuy({ outcome_side: "no", book_side: "ask" })).toBe(true);
    expect(fillIsBuy({ outcome_side: "yes", book_side: "ask" })).toBe(false);
  });
});

describe("volatility from one-minute closes", () => {
  it("measures per-second volatility and needs enough minutes", () => {
    const closes = Array.from({ length: 61 }, (_, i) => 730 * Math.exp(0.0007 * (i % 2 === 0 ? 1 : -1) * 0.5));
    const s = sigmaFromCloses(closes)!;
    expect(s * Math.sqrt(60)).toBeCloseTo(0.0007, 4);
    expect(sigmaFromCloses(closes.slice(0, 10))).toBeNull();
  });
});

describe("fill prices for the app", () => {
  it("turns Kalshi's YES-side average into the price of the outcome traded", () => {
    // The DOGE trade: DOWN bought at YES 70.5c (29.5c), sold at YES 52c (48c).
    expect(outcomeAverage({ outcome: "no" }, "0.7050")).toBe("0.2950");
    expect(outcomeAverage({ outcome: "no" }, "0.5200")).toBe("0.4800");
    expect(outcomeAverage({ outcome: "yes" }, "0.4100")).toBe("0.4100");
    expect(outcomeAverage({ outcome: "yes" }, null)).toBeNull();
  });
});

describe("bet ceilings that follow the money and the market", () => {
  it("never bets more than the rules' share of the balance", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const rules = { ...DEFAULT_RULES, kellyFraction: 1, maxBetFraction: 0.25 };
    const d = decide(market({ upAsk: 30, upBid: 28, downAsk: 72, downBid: 70 }), 729.88, sigma, flat, 1000, fresh, { ...limits, stakeCents: 1000 }, "ZEC", rules);
    expect(d.order?.action).toBe("buy");
    expect(d.order!.count * d.order!.priceCents).toBeLessThanOrEqual(250);
  });

  it("asks only for what the order book offers up to the limit, and says so", () => {
    const thin = market({ upAsk: 30, upBid: 28, downAsk: 72, downBid: 70, depth: { up: [{ ask: 30, contracts: 1.5 }, { ask: 40, contracts: 500 }], down: [] } });
    const d = decide(thin, 729.88, sigma, flat, 1500, fresh, limits);
    expect(d.order?.count).toBe(1.5);
    expect(d.depthNote).toMatch(/only 1.5 contracts are on offer/);
  });
});

describe("busy hours", () => {
  it("covers 6:30 AM to 1 PM Pacific on weekdays", async () => {
    const { inBusyHours } = await import("./apitrade");
    const b = { fromMinutePT: 390, toMinutePT: 780, weekdaysOnly: true };
    expect(inBusyHours(b, Date.parse("2026-11-27T16:45:00Z"))).toBe(true); // Fri 8:45 AM PT
    expect(inBusyHours(b, Date.parse("2026-11-27T14:29:00Z"))).toBe(false); // Fri 6:29 AM PT
    expect(inBusyHours(b, Date.parse("2026-11-27T21:00:00Z"))).toBe(false); // Fri 1:00 PM PT
    expect(inBusyHours(b, Date.parse("2026-11-28T16:45:00Z"))).toBe(false); // Sat
    expect(inBusyHours({ ...b, weekdaysOnly: false }, Date.parse("2026-11-28T16:45:00Z"))).toBe(true);
  });
});

describe("bounce.lossStreak", () => {
  it("shrinks the bet after 2 and 3 losses in a row", async () => {
    const { decide } = await import("./apitrade");
    const { DEFAULT_RULES } = await import("./rules");
    const rules = { ...DEFAULT_RULES, takeProfit: 0.25, bounce: { fromCents: 58, toCents: 80, betCents: 100, betFraction: 0.06, minSecondsLeft: 600, withMove: true, reenter: true, maxRiseCents: 0, lossStreak: { after2: 0.75, after3: 0.5 } } };
    const m: any = { ticker: "KXDOGE15M-26NOV281145-45", closeTime: "2026-11-28T16:45:00Z", secondsLeft: 630, target: 0.056263, upAsk: 39, upBid: 38, downAsk: 62, downBid: 61, depth: { up: [{ ask: 39, contracts: 500 }], down: [{ ask: 62, contracts: 500 }] } };
    const cost = (st: number) => {
      const d = decide(m, 0.05622, 0.0012, { side: "none", contracts: 0, entryCents: 0 }, 1000, { buys: 0, spentCents: 0 }, { stakeCents: 1000, maxTradesPerDay: 1e6, maxSpentCentsPerDay: 1e9 } as any, "DOGE", rules as any, -2e-6, { dayProfitCents: 0, openUpCents: 37, move5: -0.0005, nowMs: Date.parse("2026-11-28T16:34:30Z"), lossStreak: st });
      if (!d.order) throw new Error(String(d.refused ?? d.quant.verdict));
      return d.order.count * d.order.priceCents;
    };
    expect(cost(1)).toBeGreaterThan(90);
    expect(cost(2)).toBeLessThan(cost(1) * 0.8);
    expect(cost(3)).toBeLessThan(cost(1) * 0.55);
  });
});

describe("trial coins (bounce.trialCoins)", () => {
  const b = { trialCoins: { coins: ["NEAR", "HYPE", "BNB"], until: "2026-11-29T22:55:00Z", maxBetCents: 50 } };
  it("may buy only until the trial's end time", () => {
    expect(isTrialCoin(b, "near", Date.parse("2026-11-29T22:00:00Z"))).toBe(true);
    expect(isTrialCoin(b, "NEAR", Date.parse("2026-11-29T22:55:01Z"))).toBe(false);
    expect(isTrialCoin(b, "BTC", Date.parse("2026-11-29T22:00:00Z"))).toBe(false);
    expect(isTrialCoin({}, "NEAR", 0)).toBe(false);
  });
  it("knows a trial coin's tickers, so their trades stay out of the other coins' streaks and levels", () => {
    expect(isTrialTicker(b, "KXBNB15M-26NOV291700-00")).toBe(true);
    expect(isTrialTicker(b, "KXBTC15M-26NOV291700-00")).toBe(false);
  });
});

describe("hourly markets on trial", () => {
  it("picks the strike whose favourite side is nearest 68c, preferring 65-72c, in the soonest hour", async () => {
    const { pickHourlyStrike } = await import("./kalshi");
    const close = "2026-11-29T23:00:00Z", later = "2026-11-30T00:00:00Z";
    const mk = (ticker: string, yes: number, no: number, c = close) => ({ ticker, close_time: c, floor_strike: 1, status: "active", yes_ask_dollars: String(yes), no_ask_dollars: String(no) });
    const pick = pickHourlyStrike([mk("A", 0.9, 0.12), mk("B", 0.63, 0.39), mk("C", 0.33, 0.7), mk("D", 0.68, 0.34, later)], Date.parse("2026-11-29T22:50:00Z"));
    expect(pick?.ticker).toBe("C"); // No at 70c is in the band; B's 63c isn't; D closes later
  });
  it("knows hourly tickers as trial tickers", () => {
    expect(isTrialTicker({ trialCoins: { coins: ["BTCH"] } }, "KXBTCD-26NOV2917-T59249.99")).toBe(true);
    expect(isTrialTicker({ trialCoins: { coins: ["NEAR"] } }, "KXBTCD-26NOV2917-T59249.99")).toBe(false);
  });
});

describe("timed bet levels (highLevel.override / overrides)", () => {
  it("the active level ending soonest applies, then the longer one takes over", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const { highLevelFraction } = await import("./guards");
    const hl = { ladder: [0.03, 0.045, 0.06, 0.0667, 0.08, 0.0933, 0.1067, 0.12, 0.1333], minTrades: 10, fullTrades: 20, up: 0.03, maxFraction: 0.2, override: { fraction: 0.0667, until: "2026-12-02T08:00:00Z" }, overrides: [{ fraction: 0.1333, until: "2026-11-30T00:30:00Z" }] };
    const r = { ...DEFAULT_RULES, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, confidence: { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5, highLevel: hl } } };
    expect(highLevelFraction(r, [], Date.parse("2026-11-29T23:40:00Z"))).toBe(0.1333); // Level 9 this hour
    expect(highLevelFraction(r, [], Date.parse("2026-11-30T00:31:00Z"))).toBe(0.0667); // back to Level 4
    expect(highLevelFraction(r, [], Date.parse("2026-12-02T09:00:00Z"))).toBe(0.03); // both ended: earned level
  });
});

describe("a raised level that steps down on its first loss", () => {
  it("Level 9 until a high trade opened since `from` loses, then Level 3; a win keeps Level 9", async () => {
    const { DEFAULT_RULES } = await import("./rules");
    const { highLevelFraction } = await import("./guards");
    const hl = { ladder: [0.03, 0.045, 0.06, 0.0667, 0.08, 0.0933, 0.1067, 0.12, 0.1333], minTrades: 10, fullTrades: 20, up: 0.03, maxFraction: 0.2, override: { fraction: 0.0667, until: "2026-12-02T08:00:00Z" }, overrides: [{ fraction: 0.1333, until: "2026-11-30T00:30:00Z", from: "2026-11-29T23:25:00Z", onLossFraction: 0.06 }] };
    const r = { ...DEFAULT_RULES, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, confidence: { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5, highLevel: hl } } };
    const now = Date.parse("2026-11-29T23:50:00Z");
    // A high trade (bought 8 min before the 3:45 PM PT close) that won: still Level 9.
    const win = { ticker: "KXBTC15M-26NOV291845-45", openedAt: "2026-11-29T23:37:00Z", closedAt: "2026-11-29T23:45:05Z", profitCents: 60, costCents: 110 };
    expect(highLevelFraction(r, [win], now)).toBe(0.1333);
    // The same but lost: Level 3 for the rest of the hour.
    expect(highLevelFraction(r, [{ ...win, profitCents: -110 }], now)).toBe(0.06);
    // A loss from before the raise doesn't count.
    expect(highLevelFraction(r, [{ ...win, openedAt: "2026-11-29T23:07:00Z", ticker: "KXBTC15M-26NOV291815-15", profitCents: -110 }], now)).toBe(0.1333);
    // A medium loss (bought 12 min before the close) doesn't count either.
    expect(highLevelFraction(r, [{ ...win, openedAt: "2026-11-29T23:33:00Z", profitCents: -30 }], now)).toBe(0.1333);
    // After the hour: Level 4.
    expect(highLevelFraction(r, [{ ...win, profitCents: -110 }], Date.parse("2026-11-30T00:31:00Z"))).toBe(0.0667);
  });
});

describe("automatic brakes", () => {
  const hlBase = { ladder: [0.03, 0.045, 0.06, 0.0667, 0.08, 0.0933, 0.1067, 0.12, 0.1333], minTrades: 10, fullTrades: 20, up: 0.03, maxFraction: 0.2, override: { fraction: 0.0667, until: "2026-12-02T08:00:00Z" } };
  type HL = NonNullable<NonNullable<NonNullable<import("./rules").Rules["bounce"]>["confidence"]>["highLevel"]>;
  const rulesWith = async (hl: HL) => {
    const { DEFAULT_RULES } = await import("./rules");
    return { ...DEFAULT_RULES, bounce: { fromCents: 65, toCents: 72, betCents: 100, minSecondsLeft: 600, confidence: { minSecondsLeft: 300, maxSecondsLeft: 600, maxMove1: 0.00026, highScale: 1.5, lowScale: 0.5, highLevel: hl } } };
  };
  // High trades (bought 8 min before their 15-minute close).
  const hi = (closeHHMM: string, profitCents: number) => {
    const close = Date.parse(`2026-11-30T${closeHHMM}:00Z`);
    const et = new Date(close - 5 * 3600_000);
    const tk = `KXBTC15M-26NOV${String(et.getUTCDate()).padStart(2, "0")}${String(et.getUTCHours()).padStart(2, "0")}${String(et.getUTCMinutes()).padStart(2, "0")}-${String(et.getUTCMinutes()).padStart(2, "0")}`;
    return { ticker: tk, openedAt: new Date(close - 480_000).toISOString(), closedAt: new Date(close + 5000).toISOString(), profitCents, costCents: 100 };
  };
  const now = Date.parse("2026-11-30T03:00:00Z");
  it("streak brake: two high losses in a row -> Level 1 even at a hand-set level; a high win lifts it", async () => {
    const { highLevelFraction } = await import("./guards");
    const r = await rulesWith({ ...hlBase, streakBrake: { losses: 2 } });
    expect(highLevelFraction(r, [hi("01:15", -100), hi("01:30", -100)], now)).toBe(0.03);
    expect(highLevelFraction(r, [hi("01:15", -100), hi("01:30", -100), hi("01:45", 50)], now)).toBe(0.0667);
    expect(highLevelFraction(r, [hi("01:15", 50), hi("01:30", -100)], now)).toBe(0.0667); // one loss: no brake
  });
  it("against-the-move trial trades (flat cap, also 5-10 min) don't count as high trades for the brakes", async () => {
    const { highLevelFraction } = await import("./guards");
    const base = await rulesWith({ ...hlBase, streakBrake: { losses: 2 } });
    const r = { ...base, bounce: { ...base.bounce, confidence: { ...base.bounce.confidence, against: { minSecondsLeft: 300, maxSecondsLeft: 600, maxBetCents: 50, until: "2026-11-30T04:00:00Z" } } } };
    const ag = (closeHHMM: string, profitCents: number) => ({ ...hi(closeHHMM, profitCents), costCents: 50 });
    expect(highLevelFraction(r, [ag("01:15", -50), ag("01:30", -50)], now)).toBe(0.0667); // no brake
    expect(highLevelFraction(r, [hi("01:15", -100), hi("01:30", -100)], now)).toBe(0.03); // real high losses still brake
  });
  it("step-down on a raise: the latest high trade lost -> one level below the hand-set one; a win puts it back", async () => {
    const { highLevelFraction } = await import("./guards");
    const r = await rulesWith({ ...hlBase, raiseStepDown: true });
    expect(highLevelFraction(r, [hi("01:15", 50), hi("01:30", -100)], now)).toBe(0.06); // Level 4 -> Level 3
    expect(highLevelFraction(r, [hi("01:15", -100), hi("01:30", 50)], now)).toBe(0.0667);
  });
  it("trial auto-drop: a group losing money over minTrades trades since `since` stops; low token bets and older trades don't count", () => {
    const tc = { coins: ["NEAR", "BNB", "BTCH"], autoDrop: { minTrades: 3, since: "2026-11-29T22:20:00Z" } };
    const t = (ticker: string, openedAt: string, profitCents: number, tier = "medium") => ({ ticker, openedAt, profitCents, tier });
    // New coins: -18 +21 = +3 over 2 (and an older -12 that doesn't count): kept. Hourly: one -49: kept.
    const today = [t("KXBNB15M-26NOV291715-15", "2026-11-29T22:02:00Z", -12), t("KXBNB15M-26NOV291745-45", "2026-11-29T22:33:00Z", -18), t("KXBNB15M-26NOV291745-45", "2026-11-29T22:38:00Z", 21, "high"), t("KXBTCD-26NOV2918-T59299.99", "2026-11-29T22:50:00Z", -49, "high")];
    expect(trialCoinsStillOn(tc, today)).toEqual(["NEAR", "BNB", "BTCH"]);
    // A third new-coin trade losing 10: -7 over 3 -> NEAR and BNB stop; the hourly group is separate.
    expect(trialCoinsStillOn(tc, [...today, t("KXNEAR15M-26NOV291815-15", "2026-11-29T23:05:00Z", -10)])).toEqual(["BTCH"]);
    // A low token loss doesn't count toward it.
    expect(trialCoinsStillOn(tc, [...today, t("KXNEAR15M-26NOV291815-15", "2026-11-29T23:05:00Z", -10, "low")])).toEqual(["NEAR", "BNB", "BTCH"]);
  });
});
