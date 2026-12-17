import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { liveResearchCents, paperOnly, parseRules } from "./rules";

describe("liveResearch", () => {
  const rules = { paperResearch: true, liveResearch: { coins: ["BTC"], until: "2026-12-21T04:00:00Z", maxBetCents: 25 } };
  it("covers only its coins and only until its end", () => {
    const t = Date.parse("2026-12-17T04:00:00Z");
    expect(liveResearchCents("btc", t, rules)).toBe(25);
    expect(liveResearchCents("ETH", t, rules)).toBeNull();
    expect(liveResearchCents("BTC", Date.parse("2026-12-21T04:00:00Z"), rules)).toBeNull();
  });
  it("lets the live-test tag through paper mode, and nothing else new", () => {
    expect(paperOnly({ action: "buy" }, "live15", rules)).toBe(false);
    expect(paperOnly({ action: "buy" }, undefined, rules)).toBe(true);
    expect(paperOnly({ action: "buy" }, "hfav", rules)).toBe(false);
  });
  it("reads waiting-order mode only when it is switched on", () => {
    const base = { coins: ["BTC"], until: "2026-12-21T04:00:00Z", maxBetCents: 25 };
    expect(parseRules({ liveResearch: base }).liveResearch?.maker).toBeUndefined();
    expect(parseRules({ liveResearch: { ...base, maker: true } }).liveResearch?.maker).toBe(true);
  });
  it("is parsed from rules.json, with high trades held to the close", () => {
    const real = parseRules(JSON.parse(readFileSync(join(__dirname, "rules.json"), "utf8")));
    expect(real.liveResearch?.coins).toEqual(["BTC"]);
    expect(real.liveResearch?.maxBetCents).toBe(25);
    expect(real.bounce?.confidence?.highHoldToSettle).toBe(true);
  });
});
