import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { createAndOpenLesson, signIn } from "./helpers.ts";

// Measures responsiveness in the browser engine under test, with the mock voice. Results are written to
// docs/standalone-pwa/measurements/<project>.json. These are desktop browser engines running headless on the
// development machine: they show the cost of the app's own work, not the latency of an iPhone or its audio output.

type Stats = { n: number; median: number; p95: number; max: number };

function stats(values: number[]): Stats {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
  return { n: sorted.length, median: Math.round(at(0.5) * 10) / 10, p95: Math.round(at(0.95) * 10) / 10, max: Math.round(sorted.at(-1) as number * 10) / 10 };
}

test("responsiveness", async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, uiLanguage: "en", autoplay: true }));
    new MutationObserver((_, observer) => {
      if (document.querySelector(".large-title")) {
        (window as Window & { libraryShownAt?: number }).libraryShownAt = performance.now();
        observer.disconnect();
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await signIn(page);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Listening", exact: true })).toBeVisible();
  const load = await page.evaluate(() => {
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    const paint = performance.getEntriesByName("first-contentful-paint")[0];
    return {
      domContentLoadedMs: Math.round(navigation.domContentLoadedEventEnd),
      firstContentfulPaintMs: paint ? Math.round(paint.startTime) : null,
      libraryVisibleMs: Math.round((window as Window & { libraryShownAt?: number }).libraryShownAt ?? -1),
      transferredKb: Math.round(performance.getEntriesByType("resource").reduce((sum, entry) => sum + ((entry as PerformanceResourceTiming).transferSize ?? 0), 0) / 1024),
    };
  });

  const openStarted = Date.now();
  await createAndOpenLesson(page);
  const lessonCreateAndOpenMs = Date.now() - openStarted;

  // Play the first phrase once so its sentence is cached, then measure.
  await page.locator(".transport-button.main").dispatchEvent("pointerdown", { button: 0 });
  await expect(page.locator(".transport-button.main")).toHaveAttribute("aria-label", "Stop");
  await page.waitForTimeout(2500);

  const visual = await page.evaluate(async () => {
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(".transport-button")].find(item => item.getAttribute("aria-label") === label) as HTMLButtonElement;
    const subtitle = () => document.querySelector(".topbar-title p")?.textContent;
    const next: number[] = [];
    for (let index = 0; index < 20; index++) {
      const before = subtitle();
      const started = performance.now();
      button(index % 2 === 0 ? "Next" : "Previous").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      await frame();
      if (subtitle() !== before) next.push(performance.now() - started);
      await new Promise(resolve => setTimeout(resolve, 120));
    }
    const mode: number[] = [];
    for (let index = 0; index < 10; index++) {
      const target = [...document.querySelectorAll<HTMLButtonElement>(".utility-row .segmented button")][index % 2 === 0 ? 1 : 0];
      const started = performance.now();
      target.click();
      await frame();
      mode.push(performance.now() - started);
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    return { next, mode };
  });

  // Cached replays: the same phrase, many times.
  for (let index = 0; index < 25; index++) {
    await page.locator(".transport-button.main").dispatchEvent("pointerdown", { button: 0 });
    await page.waitForTimeout(140);
  }
  const audio = await page.evaluate(() => {
    const diagnostics = (window as Window & { jlcDiagnostics?: { latency: { tapToStartMs: number; source: string; engine: string; outputLatencyMs: number }[] } }).jlcDiagnostics;
    return diagnostics?.latency ?? [];
  });
  const cached = audio.filter(sample => sample.source === "memory" || sample.source === "device").map(sample => sample.tapToStartMs);

  const decode = await page.evaluate(async () => {
    const response = await fetch("/api/speech", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "日本銀行は、長く続いた金融緩和を見直し、政策金利を段階的に引き上げる方針を示しました。", language: "ja", voice: { provider: "mock", model: "mock-tones", voice: "tone-low" }, speed: "slow" }),
    });
    const meta = await response.json() as { key: string; bytes: number };
    const bytes = await (await fetch(`/api/speech/${meta.key}`)).arrayBuffer();
    const context = new AudioContext();
    const times: number[] = [];
    for (let index = 0; index < 5; index++) {
      const started = performance.now();
      await context.decodeAudioData(bytes.slice(0));
      times.push(performance.now() - started);
    }
    await context.close();
    return { wavKb: Math.round(meta.bytes / 1024), times };
  });

  const result = {
    project: info.project.name,
    measuredAt: new Date().toISOString(),
    environment: "Headless Playwright browser on the development Mac, mock voice. Not an iPhone measurement.",
    load,
    lessonCreateAndOpenMs,
    tapToPaintMs: stats(visual.next),
    modeSwitchToPaintMs: stats(visual.mode),
    cachedTapToAudioStartMs: cached.length > 0 ? stats(cached) : null,
    allTapToAudioStartMs: audio.length > 0 ? stats(audio.map(sample => sample.tapToStartMs)) : null,
    reportedOutputLatencyMs: audio.at(-1)?.outputLatencyMs ?? null,
    decodeSentenceWav: { kb: decode.wavKb, ms: stats(decode.times) },
  };
  writeFileSync(`../docs/standalone-pwa/measurements/${info.project.name}.json`, JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result, null, 2));
  expect(visual.next.length).toBeGreaterThan(15);
});
