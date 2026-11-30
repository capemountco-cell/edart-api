import { describe, expect, it } from "vitest";
import { coinOf, todayFrom, tradesFrom, type RawFill } from "./ledger";
import { bookDepth, onOfferUpTo } from "./kalshi";
import { planResting, restingBody, restingFrom, RESTING_PREFIX } from "./resting";
import { gapText } from "./thinking";
import { soldText } from "../routes/api/kalshi/sell";

const T = "KXDOGE15M-26NOV251730-30";
// Today's first automatic trade, as Kalshi recorded it: DOWN bought at YES 70-71c
// (DOWN 29-30c), sold at YES 52c (DOWN 48c). Fees are illustrative.
const doge: RawFill[] = [
  { ticker: T, order_id: "a", book_side: "ask", count_fp: "1.24", yes_price_dollars: "0.7100", fee_cost: "0.0300", created_time: "2026-11-25T22:24:33.4Z" },
  { ticker: T, order_id: "a", book_side: "ask", count_fp: "4.00", yes_price_dollars: "0.7100", fee_cost: "0.0600", created_time: "2026-11-25T22:24:33.4Z" },
  { ticker: T, order_id: "a", book_side: "ask", count_fp: "1.00", yes_price_dollars: "0.7100", fee_cost: "0.0200", created_time: "2026-11-25T22:24:33.4Z" },
  { ticker: T, order_id: "a", book_side: "ask", count_fp: "0.74", yes_price_dollars: "0.7100", fee_cost: "0.0100", created_time: "2026-11-25T22:24:33.4Z" },
  { ticker: T, order_id: "a", book_side: "ask", count_fp: "6.52", yes_price_dollars: "0.7000", fee_cost: "0.1000", created_time: "2026-11-25T22:24:33.4Z" },
  { ticker: T, order_id: "b", book_side: "bid", count_fp: "8.00", yes_price_dollars: "0.5200", fee_cost: "0.1400", created_time: "2026-11-25T22:25:26.6Z" },
  { ticker: T, order_id: "b", book_side: "bid", count_fp: "5.50", yes_price_dollars: "0.5200", fee_cost: "0.0900", created_time: "2026-11-25T22:25:26.6Z" },
];

describe("today's trades from Kalshi's records", () => {
  it("rebuilds a DOWN trade bought cheap and sold on the bounce, fees included", () => {
    const [t] = tradesFrom(doge, []);
    expect(t).toMatchObject({ coin: "DOGE", side: "down", contracts: 13.5, how: "sold", soldAtCents: 48 });
    expect(t!.boughtAtCents).toBeCloseTo(29.48, 1);
    expect(t!.feesCents).toBeCloseTo(45, 5);
    // 13.5 x 48c - (6.98 x 29c + 6.52 x 30c) - 45c of fees = $2.05.
    expect(t!.profitCents).toBeCloseTo(204.98, 1);
    expect(t!.costCents).toBeCloseTo(398.02 + 22, 1);
  });

  it("settles a position held to the end, won or lost, and leaves open ones out", () => {
    const eth = "KXETH15M-26NOV251830-30";
    const fills: RawFill[] = [
      { ticker: eth, order_id: "c", book_side: "ask", count_fp: "12.25", yes_price_dollars: "0.7800", fee_cost: "0.1500", created_time: "2026-11-25T23:18:04Z" },
      { ticker: "KXXRP15M-26NOV251900-00", order_id: "d", book_side: "bid", count_fp: "5", yes_price_dollars: "0.4000", fee_cost: "0.0900", created_time: "2026-11-25T23:50:00Z" },
    ];
    const trades = tradesFrom(fills, [{ ticker: eth, market_result: "yes", revenue: 0, settled_time: "2026-11-25T23:30:04Z" }]);
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ coin: "ETH", side: "down", how: "settled-lost", soldAtCents: 0 });
    expect(trades[0]!.profitCents).toBeCloseTo(-(12.25 * 22) - 15, 5);
    const won = tradesFrom(fills.slice(0, 1), [{ ticker: eth, market_result: "no", revenue: 1225, settled_time: "2026-11-25T23:30:04Z" }]);
    expect(won[0]).toMatchObject({ how: "settled-won", soldAtCents: 100 });
    expect(won[0]!.profitCents).toBeCloseTo(1225 - 12.25 * 22 - 15, 5);
  });

  it("totals the day and counts buys by order for the daily limits", () => {
    const d = todayFrom(doge, []);
    expect(d.wins).toBe(1);
    expect(d.losses).toBe(0);
    expect(d.profitCents).toBeCloseTo(204.98, 1);
    expect(d.buys).toBe(1);
    expect(d.spentCents).toBeCloseTo(398.02, 1);
  });

  it("names the coin of a ticker", () => {
    expect(coinOf(T)).toBe("DOGE");
    expect(coinOf("KXZEC15M-26NOV251730-30")).toBe("ZEC");
  });
});

describe("order book depth", () => {
  it("lists what can be bought on each side and how much is on offer up to a price", () => {
    const d = bookDepth({ yes_dollars: [["0.6300", "152"], ["0.6500", "515"]], no_dollars: [["0.3200", "9"], ["0.3400", "1.08"]] });
    expect(d.up).toEqual([{ ask: 66, contracts: 1.08 }, { ask: 68, contracts: 9 }]);
    expect(d.down[0]).toEqual({ ask: 35, contracts: 515 });
    expect(onOfferUpTo(d.up, 66)).toBeCloseTo(1.08);
    expect(onOfferUpTo(d.up, 69)).toBeCloseTo(10.08);
  });
});

describe("standing sells", () => {
  const held = { ticker: T, position: { side: "down" as const, contracts: 11.38, entryCents: 40 }, sellAtCents: 66, secondsLeft: 500 };

  it("places one for a new position, and keeps it while the price is within 2c and the size is right", () => {
    const first = planResting(held, []);
    expect(first.cancel).toEqual([]);
    expect(first.place).toEqual({ ticker: T, outcome: "no", action: "sell", count: 11.38, priceCents: 66 });
    const resting = { orderId: "r", ticker: T, outcome: "no" as const, priceCents: 66, remaining: 11.38 };
    expect(planResting({ ...held, sellAtCents: 67 }, [resting])).toEqual({ cancel: [], place: null });
    const moved = planResting({ ...held, sellAtCents: 69 }, [resting]);
    expect(moved.cancel).toEqual([resting]);
    expect(moved.place?.priceCents).toBe(69);
  });

  it("cancels every standing sell when nothing is held, in the last minute, or on another market", () => {
    const stray = { orderId: "s", ticker: "KXETH15M-X", outcome: "yes" as const, priceCents: 50, remaining: 3 };
    expect(planResting(null, [stray])).toEqual({ cancel: [stray], place: null });
    const own = { orderId: "r", ticker: T, outcome: "no" as const, priceCents: 66, remaining: 11.38 };
    expect(planResting({ ...held, secondsLeft: 50 }, [own])).toEqual({ cancel: [own], place: null });
    expect(planResting(held, [stray, own]).cancel).toEqual([stray]);
  });

  it("writes a resting V2 order that sells the side held, expiring at the close, never reduce-only", () => {
    const b = restingBody({ ticker: T, outcome: "no", action: "sell", count: 11.38, priceCents: 66 }, `${RESTING_PREFIX}1`, 1795650300);
    expect(b).toMatchObject({ side: "bid", price: "0.3400", count: "11.38", time_in_force: "good_till_canceled", expiration_time: 1795650300 });
    expect("reduce_only" in b).toBe(false);
    const up = restingBody({ ticker: T, outcome: "yes", action: "sell", count: 2, priceCents: 60 }, `${RESTING_PREFIX}2`, 1795650300);
    expect(up).toMatchObject({ side: "ask", price: "0.6000" });
  });

  it("reads back only Edart's standing sells", () => {
    expect(restingFrom({ order_id: "x", client_order_id: "manual", ticker: T, book_side: "bid", yes_price_dollars: "0.34", status: "resting" })).toBeNull();
    expect(restingFrom({ order_id: "x", client_order_id: `${RESTING_PREFIX}9`, ticker: T, book_side: "bid", yes_price_dollars: "0.3400", remaining_count_fp: "11.38", status: "resting" })).toEqual({
      orderId: "x",
      ticker: T,
      outcome: "no",
      priceCents: 66,
      remaining: 11.38,
    });
  });
});

describe("plain words", () => {
  it("shows a coin's gap to its finish line with enough digits", () => {
    expect(gapText(60202.5, 60148.14)).toBe("$54.36");
    expect(gapText(0.0557, 0.055806)).toBe("$0.000106");
  });

  it("says what a sale did", () => {
    expect(soldText("DOGE", "down", 11.38, { orderId: "o", filled: 11.38, remaining: 0, averagePrice: "0.5800" })).toBe("Sold 11.38 DOWN on Dogecoin at 58¢ for $6.60.");
    expect(soldText("ETH", "up", 5, { orderId: "o", filled: 0, remaining: 0, averagePrice: null })).toMatch(/Couldn't sell UP on Ethereum/);
  });
});

describe("history over many days", () => {
  it("groups closed trades by day in the user's time zone, fees included, newest first", async () => {
    const { historyFrom, dateIn } = await import("./ledger");
    const T2 = "KXETH15M-26NOV260345-45";
    // An UP trade just after midnight Pacific on Nov 26 (08:30Z), lost: bought 40c, sold 30c.
    const eth: RawFill[] = [
      { ticker: T2, order_id: "c", book_side: "bid", count_fp: "5.00", yes_price_dollars: "0.4000", fee_cost: "0.0900", created_time: "2026-11-26T08:30:00Z" },
      { ticker: T2, order_id: "d", book_side: "ask", count_fp: "5.00", yes_price_dollars: "0.3000", fee_cost: "0.0800", created_time: "2026-11-26T08:31:00Z" },
    ];
    const h = historyFrom([...doge, ...eth], [], Date.parse("2026-11-25T00:00:00Z"), "America/Los_Angeles");
    expect(h.days.map((d) => d.date)).toEqual(["2026-11-26", "2026-11-25"]);
    expect(h.days[1]).toMatchObject({ trades: 1, wins: 1, losses: 0 });
    expect(h.days[1]!.profitCents).toBeCloseTo(204.98, 1);
    expect(h.days[0]).toMatchObject({ trades: 1, wins: 0, losses: 1 });
    // 5 x (30c - 40c) - 17c of fees = -$0.67.
    expect(h.days[0]!.profitCents).toBeCloseTo(-67, 1);
    expect(h.totals).toMatchObject({ trades: 2, wins: 1, losses: 1 });
    expect(h.totals.profitCents).toBeCloseTo(204.98 - 67, 1);
    expect(h.trades[0]!.ticker).toBe(T2);
    // In UTC both trades fall on different days too, but the ETH one is Nov 26 08:30.
    expect(dateIn("2026-11-26T07:59:00Z", "America/Los_Angeles")).toBe("2026-11-25");
    expect(dateIn("2026-11-26T08:00:00Z", "America/Los_Angeles")).toBe("2026-11-26");
  });

  it("leaves out trades that closed before the window, even when their fills are passed in", async () => {
    const { historyFrom } = await import("./ledger");
    const h = historyFrom(doge, [], Date.parse("2026-11-26T00:00:00Z"), "America/Los_Angeles");
    expect(h.trades).toEqual([]);
    expect(h.totals).toMatchObject({ trades: 0, profitCents: 0 });
  });

  it("keeps the asked period and time zone sane", async () => {
    const { daysOrDefault, zoneOrDefault } = await import("../routes/api/kalshi/history");
    expect(daysOrDefault(null)).toBe(30);
    expect(daysOrDefault("0")).toBe(1);
    expect(daysOrDefault("9999")).toBe(365);
    expect(daysOrDefault("abc")).toBe(30);
    expect(zoneOrDefault("America/New_York")).toBe("America/New_York");
    expect(zoneOrDefault("Not/AZone")).toBe("America/Los_Angeles");
  });
});

describe("only Monemetrics' own trading", () => {
  it("keeps markets where one of its orders filled, and drops the user's other trades", async () => {
    const { onlyOwn } = await import("./ledger");
    const fills = [
      { ticker: "KXDOGE15M-A", order_id: "o1", book_side: "ask" as const, count_fp: "5", yes_price_dollars: "0.70" },
      { ticker: "KXDOGE15M-A", order_id: "manual", book_side: "bid" as const, count_fp: "5", yes_price_dollars: "0.52" },
      { ticker: "KXZEC15M-OLD", order_id: "old", book_side: "bid" as const, count_fp: "3", yes_price_dollars: "0.40" },
    ];
    const settlements = [{ ticker: "KXZEC15M-OLD", market_result: "no" }, { ticker: "KXDOGE15M-A", market_result: "yes" }];
    const orders = [
      { order_id: "o1", client_order_id: "edart-1-2" },
      { order_id: "manual", client_order_id: "" },
      { order_id: "old", client_order_id: "" },
    ];
    const own = onlyOwn(fills, settlements, orders);
    expect(own.fills.map((f) => f.order_id)).toEqual(["o1", "manual"]);
    expect(own.settlements.map((x) => x.ticker)).toEqual(["KXDOGE15M-A"]);
  });
});

describe("slivers", () => {
  it("leaves out a leftover worth under a cent next to a real trade in the same market", () => {
    const fills: RawFill[] = [
      { ticker: "KXDOGE15M-X", order_id: "a", book_side: "bid", count_fp: "1.50", yes_price_dollars: "0.70", created_time: "2026-11-26T10:40:00Z" },
      { ticker: "KXDOGE15M-X", order_id: "b", book_side: "ask", count_fp: "1.50", yes_price_dollars: "0.80", created_time: "2026-11-26T10:42:00Z" },
      { ticker: "KXDOGE15M-X", order_id: "c", book_side: "bid", count_fp: "0.01", yes_price_dollars: "0.10", created_time: "2026-11-26T10:44:00Z" },
    ];
    const trades = tradesFrom(fills, [{ ticker: "KXDOGE15M-X", market_result: "no", settled_time: "2026-11-26T10:45:05Z" }]);
    expect(trades).toHaveLength(1);
    expect(trades[0]!.how).toBe("sold");
  });
  it("keeps the 1-cent test's real buys on other markets (gold No at 97%, Nov 30)", () => {
    const fills: RawFill[] = [{ ticker: "KXGOLD15M-26NOV301315-15", order_id: "g", book_side: "ask", count_fp: "0.01", yes_price_dollars: "0.0320", fee_cost: "0.000120", created_time: "2026-11-30T18:05:00Z" }];
    const trades = tradesFrom(fills, [{ ticker: "KXGOLD15M-26NOV301315-15", market_result: "no", revenue: 1, settled_time: "2026-11-30T18:15:25Z" }]);
    expect(trades).toHaveLength(1);
    expect(trades[0]!.how).toBe("settled-won");
    expect(trades[0]!.boughtAtCents).toBeCloseTo(96.8, 1);
  });
});

describe("last-minute test trades on the main coins", () => {
  it("keeps a 1-cent buy at 96% on BTC (the last-minute test), still drops a 10% sliver", () => {
    const fills: RawFill[] = [{ ticker: "KXBTC15M-26NOV301900-00", order_id: "b", book_side: "bid", count_fp: "0.01", yes_price_dollars: "0.96", created_time: "2026-11-30T18:59:30Z" }];
    const trades = tradesFrom(fills, [{ ticker: "KXBTC15M-26NOV301900-00", market_result: "yes", revenue: 1, settled_time: "2026-11-30T19:00:05Z" }]);
    expect(trades).toHaveLength(1);
  });
});

describe("safety stop", () => {
  it("measures the drop from the best point of trading, not the balance", async () => {
    const { drawdownFrom } = await import("./ledger");
    const t = (p: number, at: string) => ({ profitCents: p, closedAt: `2026-11-27T${at}:00Z` });
    // Up $5, then down $8: $8 below the peak; with $12 left, that's 8/20 = 40%.
    expect(drawdownFrom([t(500, "01:00"), t(-800, "02:00")], 1200)).toEqual({ dropCents: 800, share: 0.4 });
    // A new high afterwards clears it.
    expect(drawdownFrom([t(-300, "01:00"), t(400, "02:00")], 2000).dropCents).toBe(0);
    expect(drawdownFrom([], 1600)).toEqual({ dropCents: 0, share: 0 });
  });
});
