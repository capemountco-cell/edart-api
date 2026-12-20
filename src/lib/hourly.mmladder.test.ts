import { describe, expect, it } from "vitest";
import { moneyMakerLadder } from "./hourly";

const now = Date.parse("2026-12-20T20:00:00Z"); // noon PT
const t = (h: number, p: number) => ({ ticker: `KXBTCD-26DEC20${String(h).padStart(2, "0")}-T88000`, profitCents: p, openedAt: `2026-12-20T${String(h).padStart(2, "0")}:45:10Z` });

describe("money-maker step-up ladder (Dec 20, 2026)", () => {
  it("starts at $5, $10 after 3 wins in a row today, $15 after 6, back to $5 after a loss", () => {
    expect(moneyMakerLadder([], "KXBTCD", now).cents).toBe(500);
    expect(moneyMakerLadder([t(9, 30), t(10, 30)], "KXBTCD", now).cents).toBe(500);
    expect(moneyMakerLadder([t(9, 30), t(10, 30), t(11, 30)], "KXBTCD", now).cents).toBe(1000);
    expect(moneyMakerLadder([9, 10, 11, 12, 13, 14].map((h) => t(h, 30)), "KXBTCD", now).cents).toBe(1500);
    expect(moneyMakerLadder([t(9, 30), t(10, 30), t(11, 30), t(12, -500)], "KXBTCD", now)).toEqual({ cents: 500, streak: 0, dayNetCents: -410 });
  });
  it("ignores yesterday and other series", () => {
    expect(moneyMakerLadder([{ ticker: "KXBTCD-26DEC1912-T1", profitCents: 30, openedAt: "2026-12-19T19:45:00Z" }, { ticker: "KXETHD-x-T1", profitCents: 30, openedAt: "2026-12-20T10:45:00Z" }], "KXBTCD", now).streak).toBe(0);
  });
});
