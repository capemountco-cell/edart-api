import { describe, expect, it } from "vitest";
import { decide, type Day, type Limits, type Position } from "./apitrade";
import { coinLine } from "./thinking";
import { COINS } from "./kalshi";

const limits: Limits = { stakeCents: 100, maxTradesPerDay: 30, maxSpentCentsPerDay: 1500 };
const fresh: Day = { buys: 0, spentCents: 0 };
const market = { ticker: "KXETH15M-LOG", target: 1650, closeTime: "2026-11-29T18:15:00Z", secondsLeft: 300, upBid: 20, upAsk: 21, downBid: 79, downAsk: 80 };

describe("coinLine", () => {
  it("carries each coin's held position and bids, so the log records every open position (Nov 29: two at once)", () => {
    const held: Position = { side: "down", contracts: 0.73, entryCents: 70 };
    const d = decide(market, 1648, 0.0001, held, 2000, fresh, limits, "ETH");
    const line = coinLine({ coin: COINS.find((c) => c.coin === "ETH")!, market, spot: 1648, sigma: 0.0001, decision: d } as never);
    expect(line.position).toEqual({ side: "down", contracts: 0.73, entryCents: 70 });
    expect(line.downBid).toBe(79);
    const flat = decide(market, 1648, 0.0001, { side: "none", contracts: 0, entryCents: 0 }, 2000, fresh, limits, "ETH");
    expect(coinLine({ coin: COINS.find((c) => c.coin === "ETH")!, market, spot: 1648, sigma: 0.0001, decision: flat } as never).position).toBeUndefined();
  });
});
