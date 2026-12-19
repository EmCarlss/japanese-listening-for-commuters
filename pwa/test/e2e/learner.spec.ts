import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { createAndOpenLesson, setPlaybackMode, signIn } from "./helpers.ts";

// The learner model in a real browser: the IndexedDB upgrade from the version 1 collection, evidence recorded by
// kind and stage, the filtered word list, kanji analysis with its attribution, the meaning comparison (mock) and
// export. Mock providers only.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, uiLanguage: "en" }));
  });
});

const words = (page: Page) => page.locator(".japanese .word");
const word = (page: Page, text: string) => page.locator(".japanese .word", { hasText: text }).first();

async function store(page: Page, name: string) {
  return page.evaluate(async storeName => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("japanese-listening");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (!db.objectStoreNames.contains(storeName)) return null;
    const values = await new Promise<unknown[]>(resolve => {
      const request = db.transaction(storeName).objectStore(storeName).getAll();
      request.onsuccess = () => resolve(request.result);
    });
    db.close();
    return values;
  }, name) as Promise<Record<string, unknown>[] | null>;
}

test("the version 1 difficult-word collection is migrated into lexemes, inventing no events", async ({ page }) => {
  // A page of the same origin that does not start the app, so the old database can be created first.
  await page.goto("/api/health");
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("japanese-listening", 2);
      request.onupgradeneeded = () => {
        for (const name of ["lessons", "audio", "audioIndex", "kv", "vocabulary"]) request.result.createObjectStore(name);
      };
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction("vocabulary", "readwrite");
        const context = {
          lessonId: "old-lesson", lessonTitle: "An older lesson", sentenceId: "s1", wordId: "s1p1w1", surface: "方針", offset: 0, reading: "ほうしん",
          translation: "policy", language: "en", sentence: "方針を示した。", sentenceTranslation: "They showed the policy.", at: "2026-12-01T10:00:00.000Z",
        };
        transaction.objectStore("vocabulary").put({
          id: "lemma:方針|ほうしん", version: 1, basis: "lemma", lemma: "方針", lemmaReading: "ほうしん", difficult: true, markedAt: "2026-12-01T10:00:00.000Z",
          firstSeenAt: "2026-12-01T10:00:00.000Z", lastSeenAt: "2026-12-01T10:00:00.000Z", encounters: 1, counts: { pronunciation: 2, definition: 1, translation: 1 },
          contexts: [context], review: { scheduler: null, state: "new", due: null, stability: null, difficulty: null, reps: 0, lapses: 0, lastReview: null },
        }, "lemma:方針|ほうしん");
        transaction.oncomplete = () => {
          db.close();
          resolve();
        };
      };
      request.onerror = () => reject(request.error);
    });
  });
  await signIn(page);
  await page.goto("/words");
  await expect(page.locator(".word-item")).toHaveCount(1);
  await expect(page.locator(".word-item")).toContainText("方針");
  await page.locator(".word-item-main").click();
  await expect(page.locator(".evidence-summary")).toContainText("Before December 2026: heard slowly 2, explained 1, meaning 1 (no dates kept)");
  expect(await store(page, "vocabulary")).toBeNull();
  const lexemes = await store(page, "lexemes");
  expect(lexemes).toHaveLength(1);
  expect(lexemes?.[0]).toMatchObject({ id: "lemma:方針|ほうしん", version: 2, legacy: { encounters: 1 } });
  expect(await store(page, "evidence")).toEqual([]);
});

test("evidence is recorded by kind and stage, and the word list says what kind of difficulty it suggests", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await setPlaybackMode(page, "sentence");
  // Listening: the learner investigates word 4 and reveals its meaning, without reading the sentence.
  await words(page).nth(3).click();
  await page.locator(".listen-panel").getByRole("button", { name: "English", exact: true }).click();
  // Replaying the sentence is evidence about the sentence, not about any word.
  const main = page.locator(".transport-button.main");
  await expect(page.locator('.japanese .word[data-articulating="true"]')).toHaveCount(0, { timeout: 10_000 });
  for (let round = 0; round < 2; round++) {
    await main.dispatchEvent("pointerdown", { button: 0 });
    await expect(main).toHaveAttribute("aria-label", "Stop");
    await main.dispatchEvent("pointerdown", { button: 0 });
    await expect(main).not.toHaveAttribute("aria-label", "Stop");
  }
  await expect.poll(async () => (await store(page, "evidence"))?.filter(item => item.subject === "unit" && item.kind === "replay").length).toBeGreaterThan(0);
  const evidence = await store(page, "evidence") ?? [];
  const wordEvents = evidence.filter(item => item.subject === "sense");
  expect(wordEvents.map(item => [item.kind, item.stage])).toEqual(expect.arrayContaining([["listen-word-help", "listen"], ["translation", "listen"]]));
  expect(wordEvents.some(item => item.kind === "slow-word" || item.kind === "reveal-written" || item.kind === "definition")).toBe(false);
  expect(evidence.filter(item => item.subject === "unit").every(item => !("lexemeId" in item))).toBe(true);

  await page.goto("/words");
  const item = page.locator(".word-item");
  await expect(item).toHaveCount(1);
  await expect(item.locator(".state-badge", { hasText: "Meaning · possible difficulty" })).toBeVisible();
  await expect(item.locator(".state-badge", { hasText: "In speech · possible difficulty" })).toBeVisible();
  await page.getByRole("tab", { name: /^Listening/u }).click();
  await expect(page.locator(".word-item")).toHaveCount(1);
  await page.getByRole("tab", { name: /^Reading/u }).click();
  await expect(page.locator(".word-item")).toHaveCount(0);
  await expect(page.getByText("No words in this list.")).toBeVisible();
  await page.getByRole("tab", { name: /^Difficult/u }).click();
  await page.locator(".word-item-main").click();
  await expect(page.locator(".evidence-summary")).toContainText("Meaning: noticed in 1 sentence");
});

test("kanji analysis shows licensed data for the word's kanji, its contextual reading and the attribution", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await setPlaybackMode(page, "sentence");
  await page.locator(".stage-cycle").getByRole("button", { name: "Read", exact: true }).click();
  await word(page, "政策金利").click();
  await page.getByRole("button", { name: "Analyze kanji" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("tab")).toHaveCount(4);
  await expect(sheet.locator(".kanji-glyph")).toHaveText("政");
  await expect(sheet.locator(".kanji-meanings")).toContainText("politics");
  await expect(sheet.locator(".kanji-readings")).toContainText("Radical");
  await expect(sheet.locator(".kanji-attribution")).toContainText("KANJIDIC2 and KRADFILE, © EDRDG, CC BY-SA 4.0");
  await expect(sheet.getByText(/Semantic and phonetic components and historical etymology are not in the bundled data/u)).toBeVisible();
  await sheet.getByRole("tab", { name: "金" }).click();
  await expect(sheet.locator(".kanji-glyph")).toHaveText("金");
  await expect.poll(async () => (await store(page, "evidence"))?.filter(item => item.subject === "kanji").map(item => item.char)).toEqual(expect.arrayContaining(["政", "金"]));
});

test("meanings not yet compared can be compared on request; the mock says it is a mock", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("japanese-listening");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const occurrence = (lessonId: string, translation: string) => ({
      lessonId, lessonTitle: "Lesson", sentenceId: "s1", wordId: "w1", surface: "引き上げる", offset: 0, translation, language: "en",
      sentence: "金利を引き上げる。", sentenceTranslation: "Raise rates.", at: "2026-12-10T10:00:00.000Z",
    });
    const sense = (id: string, gloss: string, lessonId: string) => ({
      id: `lemma:引き上げる|ひきあげる#${id}`, gloss, language: "en", status: "provisional", createdAt: "2026-12-10T10:00:00.000Z",
      occurrences: [occurrence(lessonId, gloss)], encounters: 1, marked: true, markedAt: "2026-12-10T10:00:00.000Z", reviews: {},
    });
    await new Promise<void>(resolve => {
      const transaction = db.transaction("lexemes", "readwrite");
      transaction.objectStore("lexemes").put({
        id: "lemma:引き上げる|ひきあげる", version: 2, basis: "lemma", lemma: "引き上げる", lemmaReading: "ひきあげる", firstSeenAt: "2026-12-10T10:00:00.000Z",
        lastSeenAt: "2026-12-10T10:00:00.000Z", senses: [sense("a", "to raise", "l1"), sense("b", "to withdraw", "l2")],
      }, "lemma:引き上げる|ひきあげる");
      transaction.oncomplete = () => resolve();
    });
    db.close();
  });
  await page.goto("/words");
  await expect(page.locator(".word-item")).toHaveCount(2);
  await expect(page.locator(".word-item").first()).toContainText(/Meaning [12] of 2/u);
  await page.getByRole("button", { name: "Compare meanings" }).click();
  await expect(page.getByRole("status")).toContainText("Mock comparison");
  await expect(page.locator(".compare-card")).toHaveCount(0);
  const lexeme = (await store(page, "lexemes"))?.find(item => item.id === "lemma:引き上げる|ひきあげる") as { senses: { status: string; assessedBy: string }[] };
  expect(lexeme.senses.map(sense => [sense.status, sense.assessedBy])).toEqual([["assessed", "mock"], ["assessed", "mock"]]);
});

test("the export contains the lexemes, the evidence, the encounters and the lessons, in the documented format", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await setPlaybackMode(page, "sentence");
  await page.locator(".stage-cycle").getByRole("button", { name: "Read", exact: true }).click();
  await word(page, "方針").click();
  await page.locator(".meaning-button").click();
  await expect(page.locator(".word-panel-meaning")).toBeVisible();
  await expect.poll(async () => (await store(page, "evidence"))?.some(item => item.kind === "translation")).toBe(true);
  await page.goto("/words");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  const file = await (await download).path();
  const data = JSON.parse(readFileSync(file, "utf8"));
  expect(data).toMatchObject({ format: "japanese-listening-learner", version: 5 });
  // Version 5: mini-story proposals with lessons, the variation history and the challenge state (none yet here).
  expect(data.stories).toMatchObject({ proposals: [] });
  // Version 4: the saved lesson and its position travel with the learner data.
  expect(data.lessons).toHaveLength(1);
  expect(Object.values(data.positions)).toEqual([expect.objectContaining({ step: 0 })]);
  expect(data.news).toMatchObject({ entries: [] });
  expect(data.lexemes.map((item: { lemma: string }) => item.lemma)).toContain("方針");
  expect(data.evidence.some((item: { kind: string; stage: string }) => item.kind === "translation" && item.stage === "read")).toBe(true);
  // Words shown for reading are orthographic encounters; nothing was played, so nothing was heard.
  const encounter = data.exposures.find((item: { lemma: string }) => item.lemma === "方針");
  expect(encounter).toMatchObject({ read: { n: 1 }, heard: { n: 0 } });
  expect(Array.isArray(data.examples)).toBe(true);
});
