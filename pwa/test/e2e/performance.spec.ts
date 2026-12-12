import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { createAndOpenLesson, setPlaybackMode, signIn } from "./helpers.ts";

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
      const target = [...document.querySelectorAll<HTMLButtonElement>(".stage-cycle button")].find(item => item.textContent?.trim() === (index % 2 === 0 ? "Read" : "Listen")) as HTMLButtonElement;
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
    stageSwitchToPaintMs: stats(visual.mode),
    cachedTapToAudioStartMs: cached.length > 0 ? stats(cached) : null,
    allTapToAudioStartMs: audio.length > 0 ? stats(audio.map(sample => sample.tapToStartMs)) : null,
    reportedOutputLatencyMs: audio.at(-1)?.outputLatencyMs ?? null,
    decodeSentenceWav: { kb: decode.wavKb, ms: stats(decode.times) },
  };
  writeFileSync(`../docs/standalone-pwa/measurements/${info.project.name}.json`, JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result, null, 2));
  expect(visual.next.length).toBeGreaterThan(15);
});

test("learning interactions", async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, uiLanguage: "en", autoplay: true }));
  });
  await signIn(page);
  await createAndOpenLesson(page);
  await setPlaybackMode(page, "sentence");

  // Highlighting: how late each highlighted word appears relative to the audio clock (not counting output latency).
  await page.evaluate(() => {
    const diagnostics = (window as Window & { jlcDiagnostics?: { clock: () => { position: number; tokens: { tokenId: string; start: number }[] } | null } }).jlcDiagnostics;
    const lags: number[] = [];
    (window as Window & { syncLags?: number[] }).syncLags = lags;
    const words = [...document.querySelectorAll<HTMLElement>(".japanese .word")];
    new MutationObserver(() => {
      const current = words.findIndex(word => word.dataset.spoken === "current");
      const clock = diagnostics?.clock();
      if (current === -1 || !clock) return;
      const token = clock.tokens.find((_, index) => index === current);
      if (token) lags.push((clock.position - token.start) * 1000);
    }).observe(document.querySelector(".japanese") as Node, { attributes: true, subtree: true, attributeFilter: ["data-spoken"] });
  });
  await page.locator(".transport-button.main").dispatchEvent("pointerdown", { button: 0 });
  await expect(page.locator(".transport-button.main")).toHaveAttribute("aria-label", "Stop");
  await expect(page.locator(".transport-button.main")).not.toHaveAttribute("aria-label", "Stop", { timeout: 20_000 });
  const syncLags = await page.evaluate(() => (window as Window & { syncLags?: number[] }).syncLags ?? []);

  const measured = await page.evaluate(async () => {
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
    const diagnostics = (window as Window & { jlcDiagnostics?: { status: () => string; latency: { tapToStartMs: number; engine: string; source: string }[]; vocabularyWrites: number[] } }).jlcDiagnostics;
    const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>(".stage-cycle button")].find(item => item.textContent?.trim() === name) as HTMLButtonElement;
    const word = (text: string) => [...document.querySelectorAll<HTMLElement>(".japanese .word")].find(item => item.textContent?.startsWith(text)) as HTMLElement;
    const until = async (check: () => boolean) => {
      for (let index = 0; index < 400 && !check(); index++) await new Promise(resolve => requestAnimationFrame(resolve));
    };

    // Listening ↔ reading.
    const stage: number[] = [];
    for (let index = 0; index < 10; index++) {
      const started = performance.now();
      button(index % 2 === 0 ? "Read" : "Listen").click();
      await frame();
      stage.push(performance.now() - started);
      await wait(60);
    }
    button("Read").click();
    await frame();

    // First tap (furigana and Japanese definition) and second tap (translation), on different words each round.
    const texts = ["日本銀行", "長く", "続いた", "金融緩和", "見直し", "政策金利", "段階的に", "引き上げる", "方針", "示しました"];
    const furigana: number[] = [];
    const definition: number[] = [];
    const translation: number[] = [];
    for (const text of texts) {
      const target = word(text);
      // Each measurement ends when the change is in the DOM and two frames have been painted.
      let started = performance.now();
      target.click();
      await until(() => !!document.querySelector(".word-panel-definition, .word-panel-note"));
      await frame();
      definition.push(performance.now() - started);
      if (target.querySelector(".annotation")) furigana.push(performance.now() - started);
      started = performance.now();
      target.click();
      await until(() => !!document.querySelector(".word-panel-meaning"));
      await frame();
      translation.push(performance.now() - started);
      await wait(80);
    }
    await wait(300);

    // Word articulation from cached audio: the second and later plays of one word.
    button("Listen").click();
    await frame();
    const hidden = document.querySelectorAll<HTMLElement>(".japanese .word")[7];
    for (let index = 0; index < 12; index++) {
      hidden.click();
      await until(() => diagnostics?.status() === "articulating");
      await wait(150);
    }
    const articulation = (diagnostics?.latency ?? []).filter(sample => sample.engine.endsWith(":articulation")).map(sample => sample.tapToStartMs);

    // Revealing the selected word in place, then closing its assistance.
    const peek: number[] = [];
    for (let index = 0; index < 10; index++) {
      const showing = index % 2 === 1;
      const started = performance.now();
      if (showing) hidden.click();
      else (document.querySelector(".listen-panel .icon-button[aria-label='Close']") as HTMLButtonElement).click();
      await until(() => !!document.querySelector('.japanese .word[data-peek="true"]') === showing);
      await frame();
      peek.push(performance.now() - started);
      await wait(60);
    }

    // Spelling from cached audio: the second and later spellings of one word.
    const spellButton = document.querySelectorAll<HTMLButtonElement>(".word-tools .transport-button")[1];
    const before = (diagnostics?.latency ?? []).length;
    for (let index = 0; index < 6; index++) {
      spellButton.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      await until(() => diagnostics?.status() === "articulating");
      await wait(150);
    }
    const spell = (diagnostics?.latency ?? []).slice(before).filter(sample => sample.engine.endsWith(":articulation")).map(sample => sample.tapToStartMs);
    return { stage, furigana, definition, translation, articulation: articulation.slice(1), peek, spell: spell.slice(1), vocabularyWrites: [...(diagnostics?.vocabularyWrites ?? [])] };
  });

  const result = {
    project: info.project.name,
    measuredAt: new Date().toISOString(),
    environment: "Headless Playwright browser on the development Mac, mock voice. Not an iPhone measurement.",
    listenReadSwitchToPaintMs: stats(measured.stage),
    firstTapToFuriganaPaintMs: stats(measured.furigana),
    firstTapToDefinitionMs: stats(measured.definition),
    secondTapToTranslationMs: stats(measured.translation),
    difficultWordWriteMs: stats(measured.vocabularyWrites),
    cachedSlowWordTapToAudioStartMs: stats(measured.articulation),
    cachedSpellTapToAudioStartMs: stats(measured.spell),
    listeningWordRevealOrCloseToPaintMs: stats(measured.peek),
    highlightLagBehindAudioClockMs: syncLags.length > 0 ? stats(syncLags) : null,
  };
  writeFileSync(`../docs/standalone-pwa/measurements/${info.project.name}-learning.json`, JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result, null, 2));
  expect(measured.translation.length).toBe(10);
});
