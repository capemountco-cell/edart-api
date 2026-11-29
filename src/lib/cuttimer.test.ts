import { describe, expect, it } from "vitest";
import { cutDue, cutTimerGet } from "./apitrade";
import { loadCutTimers, saveCutTimers } from "./cuttimer";
import { DEFAULT_RULES } from "./rules";

describe("cut timer kept between server instances", () => {
  it("saves a running grace timer and restores it on a fresh instance", async () => {
    const box = new Map<string, string>();
    (globalThis as Record<string, unknown>)["caches"] = {
      default: {
        match: async (r: Request) => (box.has(r.url) ? new Response(box.get(r.url)!) : undefined),
        put: async (r: Request, res: Response) => void box.set(r.url, await res.text()),
        delete: async (r: Request) => box.delete(r.url),
      },
    };
    const rules = { ...DEFAULT_RULES, cutLossPct: 0.4, cutGrace: { graceSeconds: 60, hardPct: 0.5, resetPct: 0.3 } };
    const pos = { side: "down" as const, contracts: 1.5, entryCents: 64 };
    const key = "KXT-1|down|1.5|6400";
    const t0 = 1_000_000;
    expect(cutDue(rules, pos, 36, t0, key)).toBe(false); // timer starts
    await saveCutTimers([key]);
    expect(box.size).toBe(1);
    // A fresh instance has no timer in memory until it loads the saved one.
    const saved = Number([...box.values()][0]);
    expect(saved).toBe(t0);
    await loadCutTimers([key]);
    expect(cutTimerGet(key)).toBe(t0);
    expect(cutDue(rules, pos, 36, t0 + 61_000, key)).toBe(true); // grace ran out
    delete (globalThis as Record<string, unknown>)["caches"];
  });
  it("does nothing without a cache", async () => {
    await expect(loadCutTimers(["x"])).resolves.toBeUndefined();
    await expect(saveCutTimers(["x"])).resolves.toBeUndefined();
  });
});
