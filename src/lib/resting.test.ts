import { describe, expect, it } from "vitest";

describe("fee-free buys", () => {
  it("rest on the buying side, expire after the wait, and carry their own prefix", async () => {
    const { makerBuyBody, MAKER_BUY_PREFIX, RESTING_PREFIX, restingFrom } = await import("./resting");
    const up = makerBuyBody({ ticker: "T", outcome: "yes", action: "buy", count: 0.7, priceCents: 69 }, `${MAKER_BUY_PREFIX}1`, 1000);
    expect(up).toMatchObject({ side: "bid", price: "0.6900", count: "0.70", expiration_time: 1000 });
    const down = makerBuyBody({ ticker: "T", outcome: "no", action: "buy", count: 0.7, priceCents: 69 }, `${MAKER_BUY_PREFIX}2`, 1000);
    expect(down).toMatchObject({ side: "ask", price: "0.3100" });
    // The standing-sell code never treats a fee-free buy as a standing sell.
    expect(MAKER_BUY_PREFIX.startsWith(RESTING_PREFIX)).toBe(false);
    expect(restingFrom({ order_id: "o", ticker: "T", client_order_id: `${MAKER_BUY_PREFIX}3`, book_side: "bid", yes_price_dollars: "0.69", status: "resting" })).toBeNull();
  });
});
