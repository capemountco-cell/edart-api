import { describe, expect, it } from "vitest";
import { btcLive, closeFiveMinAgo } from "./btcprice";
import { warningSigns } from "./hourly";

// Dec 18 7:45 AM PT: Coinbase's newest candle was 2-3 minutes old.
const T = Date.parse("2026-12-18T15:45:02Z") / 1000;
const m = (hhmm: string) => Date.parse(`2026-12-18T${hhmm}:00Z`) / 1000;
const rows = [ // newest first, lagging: nothing after 15:42
  [m("15:42"), 0, 0, 44816.54, 44857.89],
  [m("15:41"), 0, 0, 44787.18, 44816.55],
  [m("15:40"), 0, 0, 44861.9, 44786.24],
  [m("15:39"), 0, 0, 44944.6, 44861.9],
  [m("15:38"), 0, 0, 44968.54, 44944.6],
  [m("15:37"), 0, 0, 44990, 44968.54],
];

describe("btcprice", () => {
  it("measures from the candle that closed 5 minutes ago, by timestamp", () => {
    expect(closeFiveMinAgo(rows, T)).toBe(44861.9); // the 15:39 candle closed at 15:40:00, 5 minutes before 15:45:02
  });
  it("ignores candles that are too old to call a 5-minute move", () => {
    expect(closeFiveMinAgo([[m("15:30"), 0, 0, 1, 44000]], T)).toBeNull();
  });
  it("uses the live ticker as now: the 7:45 hour gets its close-line sign and is skipped", async () => {
    const f = (async (url: string) => {
      if (String(url).includes("/ticker")) return new Response(JSON.stringify({ price: "44888.98" }));
      return new Response(JSON.stringify(rows));
    }) as unknown as typeof fetch;
    const r = await btcLive(T * 1000, f);
    expect(r.spot).toBe(44888.98);
    const live = warningSigns({ weak: true, side: "no", move5: r.move5, spot: r.spot, strike: 45099.99, widthPct: 0.97 });
    expect(live).toEqual(["weak hour", "line close for the width"]); // 2 signs: skip
    // With the stale candle (44857.89) the line was 0.56 of the width away: only 1 sign under the 0.5 bar of the time, so it
    // bought. Under the 0.6 bar (Dec 18 roomy-line rule) the stale price would also show it.
    expect(warningSigns({ weak: true, side: "no", move5: null, spot: 44857.89, strike: 45099.99, widthPct: 0.97 })).toEqual(["weak hour", "line close for the width"]);
  });
});
