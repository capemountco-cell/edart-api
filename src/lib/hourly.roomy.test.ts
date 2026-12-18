import { describe, expect, it } from "vitest";
import { pickFavourite, roomyPick, warningSigns, WARNING_SIGNS, type HourlyFav } from "./hourly";

const cfg: HourlyFav = { series: "KXBTCD", until: "2026-12-31T00:00:00Z", loCents: 90, hiCents: 95, minLeft: 840, maxLeft: 900, strikeBand: 0.02, ladder: [0.1], startLevel: 1, stepUp: 1, since: "2026-12-01T00:00:00Z" };
const mk = (strike: number, yesBid: string, yesAsk: string) => ({ ticker: `KXBTCD-26DEC1810-T${strike}`, close_time: "2026-12-18T18:00:00Z", open_time: "2026-12-18T17:00:00Z", strike_type: "greater", floor_strike: strike, yes_bid_dollars: yesBid, yes_ask_dollars: yesAsk });
const spot = 45000;

describe("roomy-line rule (Dec 18)", () => {
  it("a line closer than 0.6 of the width is a warning sign", () => {
    expect(WARNING_SIGNS.closeRatio).toBe(0.6);
    // 0.57 of the width away: a sign now (it was Clean under the 0.5 bar).
    expect(warningSigns({ weak: false, side: "yes", move5: null, spot: 45000, strike: 45000 * (1 - 0.0057), widthPct: 1 })).toEqual(["line close for the width"]);
    expect(warningSigns({ weak: false, side: "yes", move5: null, spot: 45000, strike: 45000 * (1 - 0.0061), widthPct: 1 })).toEqual([]);
  });
  it("switches from a close line to a sign-free line still priced 90-95%", () => {
    // 44,800 YES at 92%: 0.44% away with a 1.0% width (a sign). 44,700 YES at 95%: 0.67% away (no sign).
    const ms = [mk(44800, "0.91", "0.92"), mk(44700, "0.94", "0.95")];
    const pick = pickFavourite(cfg, ms, spot)!;
    expect(pick.m.floor_strike).toBe(44800);
    const r = roomyPick(cfg, ms, spot, pick, 1, null, null)!;
    expect(r.m.floor_strike).toBe(44700);
    expect(r.side).toBe("yes");
    expect(r.priceCents).toBe(95);
    expect(r.why).toEqual(["line close for the width"]);
  });
  it("keeps the usual pick when it has no signs", () => {
    const ms = [mk(44700, "0.91", "0.92"), mk(44650, "0.94", "0.95")];
    const pick = pickFavourite(cfg, ms, spot)!;
    expect(roomyPick(cfg, ms, spot, pick, 1, null, null)).toBeNull();
  });
  it("keeps the usual pick (sized by its signs) when no line is sign-free", () => {
    const ms = [mk(44800, "0.91", "0.92"), mk(44780, "0.93", "0.94")];
    const pick = pickFavourite(cfg, ms, spot)!;
    expect(roomyPick(cfg, ms, spot, pick, 1, null, null)).toBeNull();
  });
  it("a jump toward the line is a sign for every line on that side, so no switch fixes it", () => {
    const ms = [mk(44800, "0.91", "0.92"), mk(44700, "0.94", "0.95")];
    const pick = pickFavourite(cfg, ms, spot)!;
    expect(roomyPick(cfg, ms, spot, pick, 1, -0.003, null)).toBeNull();
  });
});
