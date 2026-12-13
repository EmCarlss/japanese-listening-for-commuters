import { afterEach, describe, expect, test, vi } from "vitest";

// Preferences are read when the module loads. A fault there silently falls back to the defaults, and the next change
// would overwrite everything the learner chose, so loading is tested with stored values, as the app starts.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

function stubStorage(values: Record<string, string>) {
  const store = new Map(Object.entries(values));
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
  vi.stubGlobal("document", { documentElement: { dataset: {} }, querySelectorAll: () => [] });
  return store;
}

describe("stored preferences", () => {
  test("load with every stored choice, including news places, at module start", async () => {
    stubStorage({
      "jlc:prefs": JSON.stringify({
        listeningMode: "sentence",
        speed: "very-slow",
        news: { home: { country: "SE", region: "Uppsala län", locality: "Bålsta" }, places: [{ kind: "country", country: "JP" }, { kind: "planet", country: "XX" }], titleLanguage: "ja", hiddenCategories: ["sport", 3] },
      }),
    });
    const { getPrefs } = await import("../../src/app/prefs.ts");
    const prefs = getPrefs();
    expect(prefs.listeningMode).toBe("sentence");
    expect(prefs.speed).toBe("very-slow");
    expect(prefs.news.home).toEqual({ country: "SE", region: "Uppsala län", locality: "Bålsta" });
    expect(prefs.news.places).toEqual([{ kind: "country", country: "JP" }]);
    expect(prefs.news.titleLanguage).toBe("ja");
    expect(prefs.news.hiddenCategories).toEqual(["sport"]);
  });

  test("preferences from before the news catalogue get its defaults and keep everything else", async () => {
    stubStorage({ "jlc:prefs": JSON.stringify({ listeningMode: "sentence", level: "n3" }) });
    const { getPrefs } = await import("../../src/app/prefs.ts");
    expect(getPrefs()).toMatchObject({ listeningMode: "sentence", level: "n3", discoverTab: "news", news: { home: {}, places: [], titleLanguage: "support" } });
  });
});
