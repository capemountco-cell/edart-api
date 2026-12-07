import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { hourlyFavConfig, stickyPick, type HourlyFav } from "./hourly";

const cfg = { series: "KXBTCD", loCents: 90, hiCents: 95, retryUpCents: 1, stickyLine: true } as HourlyFav;
const mk = (k: number, yb: string, ya: string) => ({ ticker: `KXBTCD-26DEC0622-T${k}`, close_time: "2026-12-07T03:00:00Z", open_time: "2026-12-07T02:00:00Z", strike_type: "greater", floor_strike: k, yes_bid_dollars: yb, yes_ask_dollars: ya }) as never;

describe("sticky line after an unfilled try (Dec 6 8 PM PT)", () => {
  test("live rules carry stickyLine", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(hourlyFavConfig(raw.hourlyFav)?.stickyLine).toBe(true);
  });
  test("no miss or rule off: pick normally", () => {
    expect(stickyPick(cfg, [], [])).toBeUndefined();
    expect(stickyPick({ ...cfg, stickyLine: false }, [mk(47299.99, "0.05", "0.06")], [{ ticker: "KXBTCD-26DEC0622-T47299.99", outcome_side: "no" }])).toBeUndefined();
  });
  test("the first missed line, still in range, is kept (NO side priced from the YES bid)", () => {
    const ms = [mk(47299.99, "0.04", "0.05"), mk(47199.99, "0.07", "0.08")];
    const p = stickyPick(cfg, ms, [
      { ticker: "KXBTCD-26DEC0622-T47199.99", outcome_side: "no", created_time: "2026-12-07T02:45:33Z" },
      { ticker: "KXBTCD-26DEC0622-T47299.99", outcome_side: "no", created_time: "2026-12-07T02:45:16Z" },
    ]);
    expect(p?.m.floor_strike).toBe(47299.99);
    expect(p?.side).toBe("no");
    expect(p?.priceCents).toBe(96);
  });
  test("first line moved past hiCents + retry: no bet (null), never another line", () => {
    const ms = [mk(47299.99, "0.02", "0.03"), mk(47199.99, "0.07", "0.08")];
    expect(stickyPick(cfg, ms, [{ ticker: "KXBTCD-26DEC0622-T47299.99", outcome_side: "no" }])).toBeNull();
  });
  test("first line gone from the list: no bet", () => {
    expect(stickyPick(cfg, [mk(47199.99, "0.07", "0.08")], [{ ticker: "KXBTCD-26DEC0622-T47299.99", outcome_side: "no" }])).toBeNull();
  });
  test("bad stickyLine value is refused", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(hourlyFavConfig({ ...raw.hourlyFav, stickyLine: "yes" })).toBeNull();
  });
});
