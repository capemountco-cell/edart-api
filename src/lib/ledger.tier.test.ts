import { describe, expect, it } from "vitest";
import { closeMsOf, tierOf } from "./ledger";

const T = "KXXRP15M-26NOV291515-15"; // closes 3:15 PM New York = 20:15 UTC (winter)
const at = (secondsLeft: number) => new Date(Date.parse("2026-11-29T20:15:00Z") - secondsLeft * 1000).toISOString();

describe("closeMsOf", () => {
  it("reads New York time in winter and summer", () => {
    expect(new Date(closeMsOf(T)!).toISOString()).toBe("2026-11-29T20:15:00.000Z");
    expect(new Date(closeMsOf("KXBTC15M-26JUL041200-00")!).toISOString()).toBe("2026-07-04T16:00:00.000Z");
    expect(new Date(closeMsOf("KXBTCD-26NOV2918-T59299.99")!).toISOString()).toBe("2026-11-29T23:00:00.000Z"); // hourly
    expect(closeMsOf("KXBTC15M-BAD")).toBeNull();
  });
});

describe("tierOf", () => {
  it("names the rule from when it was bought and its size", () => {
    expect(tierOf({ ticker: T, openedAt: at(533), costCents: 101 })).toBe("high"); // today's XRP Down, 8:53 left
    expect(tierOf({ ticker: T, openedAt: at(250), costCents: 40 })).toBe("addon");
    expect(tierOf({ ticker: T, openedAt: at(720), costCents: 40 })).toBe("medium");
    expect(tierOf({ ticker: T, openedAt: at(450), costCents: 12 })).toBe("low");
    expect(tierOf({ ticker: "BAD", openedAt: at(450), costCents: 50 })).toBeUndefined();
    expect(tierOf({ ticker: "KXBTCD-26NOV2918-T59299.99", openedAt: "2026-11-29T22:50:36Z", costCents: 49 })).toBe("high");
  });
});
