import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { paperOnly, parseRules } from "./rules";

describe("research is paper only (Dec 6 2:10 PM PT, the owner)", () => {
  test("only the money-maker buys for real; sells still go out", () => {
    const on = { paperResearch: true };
    expect(paperOnly({ action: "buy" }, "hfav", on)).toBe(false);
    expect(paperOnly({ action: "buy" }, "cfav", on)).toBe(true);
    expect(paperOnly({ action: "buy" }, undefined, on)).toBe(true);
    expect(paperOnly({ action: "buy" }, "medge", on)).toBe(true);
    expect(paperOnly({ action: "sell" }, undefined, on)).toBe(false);
    expect(paperOnly({ action: "buy" }, "cfav", {})).toBe(false);
  });
  test("live rules turn it on", () => {
    const raw = JSON.parse(readFileSync("src/lib/rules.json", "utf8"));
    expect(parseRules(raw).paperResearch).toBe(true);
  });
});
