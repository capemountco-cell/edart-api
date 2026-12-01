import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { canViewHistory } from "./viewtoken";

const APP = "a".repeat(40);
const VIEW = "v".repeat(40);

describe("read-only viewer token", () => {
  it("history accepts the app token and the viewer token", () => {
    expect(canViewHistory(APP, { appToken: APP, viewToken: VIEW })).toBe(true);
    expect(canViewHistory(VIEW, { appToken: APP, viewToken: VIEW })).toBe(true);
  });
  it("refuses wrong, empty, unset or short viewer tokens", () => {
    expect(canViewHistory("nope", { appToken: APP, viewToken: VIEW })).toBe(false);
    expect(canViewHistory("", { appToken: APP, viewToken: VIEW })).toBe(false);
    expect(canViewHistory("", { appToken: APP, viewToken: "" })).toBe(false);
    expect(canViewHistory("short", { appToken: APP, viewToken: "short" })).toBe(false);
    expect(canViewHistory(VIEW, { appToken: APP })).toBe(false);
  });
  it("only the history route reads EDART_VIEW_TOKEN (never a route that trades or changes anything)", () => {
    const roots = [join(__dirname, "..", "routes")];
    const readers: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) && readFileSync(p, "utf8").includes("EDART_VIEW_TOKEN")) readers.push(p.replace(/\\/g, "/"));
      }
    };
    roots.forEach(walk);
    expect(readers.map((p) => p.split("/routes/")[1])).toEqual(["api/kalshi/history.ts"]);
  });
});
