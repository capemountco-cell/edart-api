import "@testing-library/jest-dom/vitest";

Object.defineProperty(window, "scrollTo", {
  writable: true,
  value: () => {},
});

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});

// Tests decide under the default rules, not whatever the automatic rule check
// last wrote to rules.json (rules.test.ts checks the real file separately).
vi.mock("@/lib/rules.json", async () => {
  const { DEFAULT_RULES } = await vi.importActual<typeof import("@/lib/rules")>("@/lib/rules");
  return { default: DEFAULT_RULES };
});
