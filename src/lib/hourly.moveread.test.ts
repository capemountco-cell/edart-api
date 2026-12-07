import { describe, expect, test } from "vitest";
import { btcLastHourMovePct } from "./hourly";

// Dec 7 2:45 PM PT: one failed Coinbase read made the move "unknown" and capped a $25 band bet at $10.
const close = Date.parse("2026-12-07T23:00:00Z") / 1000;
const hourStart = close - 7200;
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const fail = () => new Response("busy", { status: 429 });
const cb = [[hourStart + 3600, 1, 1, 47669.11, 47926.5, 1], [hourStart, 1, 1, 47655.98, 47669.11, 1]];
const kr = { error: [], result: { XXBTZUSD: [[hourStart, "47600.0", "1", "1", "48076.0", "1", "1", 1]], last: hourStart } };

function fake(answers: (() => Response)[]) {
  const calls: string[] = [];
  const f = (async (url: string) => { calls.push(url); return (answers.shift() ?? fail)(); }) as unknown as typeof fetch;
  return { f, calls };
}

describe("last-hour move read (jumpy-chase cap)", () => {
  test("Coinbase first try", async () => {
    const { f, calls } = fake([() => ok(cb)]);
    expect(await btcLastHourMovePct(close, f)).toBeCloseTo(0.0276, 3);
    expect(calls).toHaveLength(1);
  });
  test("Coinbase fails once, second try works", async () => {
    const { f, calls } = fake([fail, () => ok(cb)]);
    expect(await btcLastHourMovePct(close, f)).toBeCloseTo(0.0276, 3);
    expect(calls).toHaveLength(2);
  });
  test("Coinbase fails twice, Kraken answers", async () => {
    const { f, calls } = fake([fail, fail, () => ok(kr)]);
    expect(await btcLastHourMovePct(close, f)).toBeCloseTo(1.0, 3);
    expect(calls[2]).toContain("kraken");
  });
  test("every source fails: unknown (the cap still applies)", async () => {
    const { f } = fake([fail, fail, fail]);
    expect(await btcLastHourMovePct(close, f)).toBeNull();
  });
  test("thrown errors fall through", async () => {
    let n = 0;
    const f = (async () => { n++; if (n < 3) throw new Error("network"); return ok(kr); }) as unknown as typeof fetch;
    expect(await btcLastHourMovePct(close, f)).toBeCloseTo(1.0, 3);
  });
});
