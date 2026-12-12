import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { growCents, growKind, growLive, untilLossLookbackDays } from "./hourly";
import { hourlyFavConfig } from "./rules";

// Dec 11 (the owner: "Make bets grow with the balance, carefully ... wait until each type has 20-30 bets before raising").
describe("bets grow with the balance once a type has 25 live bets", () => {
  const live = hourlyFavConfig(JSON.parse(readFileSync("src/lib/rules.json", "utf8")).hourlyFav)!;
  const make = (n: number, width: number, lose = 0) => {
    const trades: { ticker: string; profitCents: number; openedAt: string }[] = [];
    const widths: Record<string, number> = {};
    for (let i = 0; i < n; i++) {
      trades.push({ ticker: `KXBTCD-E${i}-T100`, profitCents: i < lose ? -30000 : 2500, openedAt: "2026-12-10T10:00:00Z" });
      widths[`KXBTCD-E${i}`] = width;
    }
    return { trades, widths };
  };

  test("the live rules carry grow", () => {
    expect(live.untilLoss?.grow).toEqual({ since: "2026-12-09T08:00:00Z", minBets: 25, z: 1.282, kellyPart: 0.5, maxFraction: 0.15, maxMultiple: 3 });
    expect(hourlyFavConfig({ ...live, untilLoss: { ...live.untilLoss, grow: { ...live.untilLoss!.grow, minBets: 5 } } })).toBeNull(); // no raising on a tiny sample
    expect(hourlyFavConfig({ ...live, untilLoss: { ...live.untilLoss, grow: { ...live.untilLoss!.grow, maxFraction: 0.5 } } })).toBeNull();
  });

  test("types by width: Mild, Choppy (not its $1 part), Wild; calm hours never grow here", () => {
    expect(growKind(live, 0.6)).toBe("mild");
    expect(growKind(live, 0.75)).toBeNull();
    expect(growKind(live, 0.9)).toBe("choppy");
    expect(growKind(live, 1.1)).toBe("choppy");
    expect(growKind(live, 1.5)).toBe("wild");
    expect(growKind(live, 0.45)).toBeNull();
  });

  test("under 25 bets of that type: the fixed amount, with the count in the reason", () => {
    const { trades, widths } = make(24, 0.9);
    expect(growCents(live, 0.9, 35000, 92, 500000, trades, widths)).toEqual({ cents: null, kind: "choppy", wins: 24, bets: 24, why: "24 of 25 bets needed" });
  });

  test("30 of 30 Choppy at 92%: half-Kelly on the trusted rate, capped at 15% of the balance", () => {
    const { trades, widths } = make(30, 0.9);
    const g = growCents(live, 0.9, 35000, 92, 500000, trades, widths)!;
    expect(g.cents).toBe(75000); // 15% of $5,000
    // A small balance: the share is under the fixed $350, so the fixed amount stands.
    expect(growCents(live, 0.9, 35000, 92, 150000, trades, widths)?.cents).toBeNull();
    // Never more than 3x the fixed amount: $350 tops out at $1,050 with a big balance (below the hard cap).
    expect(growCents(live, 0.9, 35000, 92, 5000000, trades, widths)?.cents).toBe(Math.min(105000, 100000));
    // Dec 12: wide Choppy (1.0-1.2%) is $1 and never grows.
    expect(growCents(live, 1.1, 100, 92, 5000000, trades, widths)).toBeNull();
  });

  test("one loss in 30 at 92% leaves no trusted edge: no growth", () => {
    const { trades, widths } = make(30, 0.9, 1);
    expect(growCents(live, 0.9, 35000, 92, 500000, trades, widths)?.cents).toBeNull();
  });

  test("only while the type bets its until-loss amount (no loss, comeback or cap changed it)", () => {
    const { trades, widths } = make(30, 0.9);
    expect(growCents(live, 0.9, 5000, 92, 500000, trades, widths)).toBeNull(); // after a Choppy loss: $50
    expect(growCents(live, 0.9, 100, 92, 500000, trades, widths)).toBeNull(); // comeback $1
  });

  test("each type counts its own record; hours with no logged width are left out", () => {
    const c = make(30, 0.9);
    expect(growLive(live, "wild", c.trades, c.widths)).toEqual({ wins: 0, bets: 0 });
    expect(growLive(live, "choppy", c.trades, {})).toEqual({ wins: 0, bets: 0 });
    const w = make(30, 1.6);
    expect(growCents(live, 1.6, 25000, 93, 500000, w.trades, w.widths)?.cents).toBeGreaterThan(25000);
  });

  test("the bot reads trades back to grow.since", () => {
    expect(untilLossLookbackDays(live, Date.parse("2026-12-20T16:00:00Z"))).toBe(13);
  });
});
