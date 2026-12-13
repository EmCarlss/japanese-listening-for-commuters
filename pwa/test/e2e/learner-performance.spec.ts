import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { signIn } from "./helpers.ts";

// Storage size and speed of the learner model at a long-term scale, in Chromium and WebKit with mock providers:
// 3,000 words with senses (the difficult-word side), 100,000 evidence events, 30,000 encountered words and 5,000
// stored review outcomes, all synthetic. Run with npm run perf. Development-Mac measurements, not iPhone latencies.

const scale = { lexemes: 3_000, evidence: 100_000, exposures: 30_000, examples: 5_000 };

test("the learner model at long-term scale: storage, opening Review, preparing a review, training", async ({ page }, info) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, uiLanguage: "en", autoplay: false }));
  });
  await signIn(page);
  // Let the first load settle (the service worker may take control and reload once).
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Listening", exact: true })).toBeVisible();
  // The same navigation with an empty learner model, for comparison.
  let emptyStarted = Date.now();
  await page.goto("/review");
  await expect(page.locator(".review-home-message")).toBeVisible({ timeout: 60_000 });
  const openReviewEmptyMs = Date.now() - emptyStarted;
  emptyStarted = 0;
  const before = await page.evaluate(async () => (await navigator.storage?.estimate?.())?.usage ?? null);
  const writeMs = await page.evaluate(async counts => {
    const started = performance.now();
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("japanese-listening");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const day = 86_400_000;
    const base = Date.UTC(2026, 0, 1);
    const iso = (offset: number) => new Date(base + offset).toISOString();
    const put = (store: string, records: [string, unknown][]) => new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(store, "readwrite");
      for (const [key, value] of records) transaction.objectStore(store).put(value, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    const lexemeId = (index: number) => `lemma:語${index}|ご${index}`;
    const lexemes: [string, unknown][] = [];
    for (let index = 0; index < counts.lexemes; index++) {
      const id = lexemeId(index);
      const occurrence = { lessonId: `L${index % 200}`, lessonTitle: "Synthetic", lessonKind: "news", sentenceId: "s1", wordId: `w${index}`, surface: `語${index}`, offset: 0, reading: `ご${index}`, translation: `word ${index}`, language: "en", sentence: `これは語${index}です。`, sentenceTranslation: `This is word ${index}.`, at: iso(index * 3_600_000) };
      const card = { due: iso((index % 400) * day), stability: 3, difficulty: 5, elapsedDays: 2, scheduledDays: 3, learningSteps: 0, reps: 2, lapses: index % 3, state: 2, lastReview: iso(((index % 400) - 3) * day), lastRating: index % 4 === 0 ? "again" : "good", lastAssisted: false };
      lexemes.push([id, { id, version: 2, basis: "lemma", lemma: `語${index}`, lemmaReading: `ご${index}`, pos: "noun", firstSeenAt: occurrence.at, lastSeenAt: occurrence.at, senses: [{ id: `${id}#s`, gloss: `word ${index}`, language: "en", status: "single", createdAt: occurrence.at, occurrences: [occurrence, { ...occurrence, wordId: `v${index}` }], encounters: 2, marked: index % 5 === 0, markedAt: null, reviews: index % 2 === 0 ? { connected: card } : {} }] }]);
    }
    await put("lexemes", lexemes);
    for (let chunk = 0; chunk < counts.evidence; chunk += 20_000) {
      const records: [string, unknown][] = [];
      for (let index = chunk; index < Math.min(counts.evidence, chunk + 20_000); index++) {
        const id = `e${index}`;
        const lexeme = lexemeId(index % counts.lexemes);
        records.push([id, { id, at: iso(index * 60_000), subject: "sense", lexemeId: lexeme, senseId: `${lexeme}#s`, kind: index % 7 === 0 ? "review" : "listen-word-help", stage: index % 7 === 0 ? "review" : "listen", source: index % 7 === 0 ? "self-assessed" : "observed", ...(index % 7 === 0 ? { dimension: "connected", rating: index % 3 === 0 ? "again" : "good", assisted: false, activity: "connected" } : {}), lessonId: `L${index % 200}`, wordId: `w${index % 5000}` }]);
      }
      await put("evidence", records);
    }
    const counts0 = { n: 0, contexts: 0, first: null, last: null, recent: [] };
    const exposures: [string, unknown][] = [];
    for (let index = 0; index < counts.exposures; index++) {
      const id = `lemma:既${index}|き${index}`;
      exposures.push([id, { id, lemma: `既${index}`, lemmaReading: `き${index}`, pos: "noun", gloss: `known ${index}`, language: "en", heard: { n: 1 + (index % 9), contexts: 1 + (index % 5), first: iso(0), last: iso(index * 60_000), recent: Array.from({ length: 1 + (index % 9) }, (_, k) => `a${k}:b${k}`) }, read: counts0 }]);
    }
    await put("exposures", exposures);
    const examples: [string, unknown][] = [];
    for (let index = 0; index < counts.examples; index++) {
      examples.push([`x${index}`, { id: `x${index}`, at: iso(index * 600_000), lexemeId: lexemeId(index % counts.lexemes), senseId: `${lexemeId(index % counts.lexemes)}#s`, activity: "connected", rating: index % 3 === 0 ? "again" : "good", assisted: false, y: index % 3 === 0 ? 0 : 1, snapshot: { modality: "auditory", level: "n3", band: (index % 48) + 1, morae: 3, kanji: 2, exposures: index % 9, contexts: index % 5, daysSinceExposure: index % 30, help: index % 4, successes: index % 6, partial: 0, failures: index % 3, daysSinceSuccess: index % 6 ? index % 40 : null, daysSinceAttempt: index % 20, lastFailed: index % 3 === 0, fsrs: index % 2 ? 0.8 : null }, predictions: { baseline: 0.6, model: null, used: "baseline" } }]);
    }
    await put("examples", examples);
    db.close();
    return performance.now() - started;
  }, scale);
  const after = await page.evaluate(async () => (await navigator.storage?.estimate?.())?.usage ?? null);

  // Opening Review: the learner snapshot (every word and every evidence event) and the summary.
  let started = Date.now();
  await page.goto("/review");
  await expect(page.locator(".review-home-count strong")).toBeVisible({ timeout: 120_000 });
  const openReviewMs = Date.now() - started;

  // Opening Review again within the session, through the app: the model is read from memory, not from storage.
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("heading", { name: "Listening", exact: true })).toBeVisible();
  started = Date.now();
  await page.locator(".review-entry").click();
  await expect(page.locator(".review-home-count strong")).toBeVisible();
  const openReviewAgainMs = Date.now() - started;

  // Start review: preparing the review on the device until the lesson request is sent.
  const requested = page.waitForRequest(request => request.url().endsWith("/api/lessons") && request.method() === "POST", { timeout: 120_000 });
  started = Date.now();
  await page.getByRole("button", { name: "Start review" }).click();
  const request = await requested;
  const prepareReviewMs = Date.now() - started;
  const sent = request.postDataJSON() as { settings: { practice: { targets: unknown[]; profile?: { familiar: unknown[] } } } };

  // Training in the page on synthetic outcomes (the lab's button), and the trained-model page work.
  await page.goto("/lab");
  await page.getByRole("button", { name: "Run on synthetic data" }).click();
  const summary = (await page.locator(".lab-learner details summary").last().textContent()) as string;
  const trainMs = Number(/trained in (\d+) ms/u.exec(summary)?.[1]);

  const result = {
    engine: info.project.name,
    scale,
    storage: { beforeBytes: before, afterBytes: after, addedMB: before !== null && after !== null ? Math.round(((after - before) / 1_048_576) * 10) / 10 : null },
    writeSyntheticDataMs: Math.round(writeMs),
    openReviewEmptyMs,
    openReviewMs,
    openReviewAgainMs,
    prepareReviewMs,
    reviewWordsSent: sent.settings.practice.targets.length,
    trainSynthetic1500OutcomesMs: trainMs,
  };
  console.log(JSON.stringify(result));
  mkdirSync("../docs/standalone-pwa/measurements", { recursive: true });
  writeFileSync(`../docs/standalone-pwa/measurements/learner-scale-${info.project.name}.json`, `${JSON.stringify(result, null, 2)}\n`);
  expect(openReviewMs).toBeLessThan(60_000);
});
