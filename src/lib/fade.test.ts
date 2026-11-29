import { describe, expect, it } from "vitest";
import { FADE_TEST, fadePick, fadeTest, isFadePosition } from "./fade";

describe("fade test", () => {
  const m = (secondsLeft: number, upAsk: number | null, downAsk: number | null) => ({ secondsLeft, upAsk, downAsk });
  it("buys the cheap side opposite a 20c+ jump that sits at 58-80c, with 10-13 min left", () => {
    expect(fadePick(m(700, 72, 30), 50)).toEqual({ outcome: "no", priceCents: 30 });
    expect(fadePick(m(700, 30, 72), 50)).toEqual({ outcome: "yes", priceCents: 30 });
  });
  it("skips small jumps, out-of-band prices, the wrong time, and no open price", () => {
    expect(fadePick(m(700, 65, 37), 50)).toBeNull(); // rose 15c
    expect(fadePick(m(700, 85, 17), 50)).toBeNull(); // above 80c
    expect(fadePick(m(500, 72, 30), 50)).toBeNull(); // under 10 min left
    expect(fadePick(m(700, 72, 30), null)).toBeNull();
  });
  it("only counts as a fade position inside its window, under 50c", () => {
    expect(isFadePosition(65, FADE_TEST.fromMs + 1)).toBe(false);
    expect(isFadePosition(30, FADE_TEST.fromMs - 1)).toBe(false);
  });
  it("does nothing outside its window (no Kalshi calls)", async () => {
    expect(await fadeTest({ keyId: "x", privateKey: "y" }, FADE_TEST.fromMs - 1, [], new Map(), true, new Set())).toBeNull();
    expect(await fadeTest({ keyId: "x", privateKey: "y" }, FADE_TEST.fromMs, [], new Map(), true, new Set())).toBeNull(); // cancelled: no window
  });
});
