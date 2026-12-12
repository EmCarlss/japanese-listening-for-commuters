import { expect, type Page, test } from "@playwright/test";
import { createAndOpenLesson, signIn } from "./helpers.ts";

// Active recall and personalized material in a real browser with mock providers: the review session (silent recall,
// self-rating, assistance recorded), postponing, the brief review offered between sentences, and practice material
// built from the learner's own review words, labelled as fiction, with its coverage reported.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, uiLanguage: "en" }));
  });
});

const words = (page: Page) => page.locator(".japanese .word");

async function lexemes(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("japanese-listening");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const read = (name: string) => new Promise<Record<string, unknown>[]>(resolve => {
      const request = db.transaction(name).objectStore(name).getAll();
      request.onsuccess = () => resolve(request.result as Record<string, unknown>[]);
    });
    const result = { lexemes: await read("lexemes"), evidence: await read("evidence") };
    db.close();
    return result;
  });
}

/** Reveals the meaning of hidden words while listening: a possible difficulty in meaning and in connected speech. */
async function struggleWith(page: Page, indexes: number[]) {
  await page.locator(".mode-row").getByRole("button", { name: "Sentence", exact: true }).click();
  for (const index of indexes) {
    await words(page).nth(index).click();
    await page.locator(".listen-panel").getByRole("button", { name: "English", exact: true }).click();
  }
  await expect.poll(async () => (await lexemes(page)).evidence.filter(item => item.kind === "translation").length).toBe(indexes.length);
}

test("a review session: silent recall, the answer, a self-rating stored per dimension", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await struggleWith(page, [3]);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByText(/2 to review/u)).toBeVisible();
  await page.getByText(/2 to review/u).click();
  await expect(page.locator(".review-card")).toBeVisible();
  await expect(page.locator(".topbar-title p")).toHaveText("1 of 2");
  // Nothing of the answer before the attempt.
  await expect(page.locator(".review-answer")).toHaveCount(0);
  await page.getByRole("button", { name: "Show the answer" }).click();
  await expect(page.locator(".review-answer-meaning")).toBeVisible();
  await page.getByRole("button", { name: /^Good/u }).click();
  await expect(page.locator(".topbar-title p")).toHaveText("2 of 2");
  // Help before the answer: a good rating counts as Hard.
  const help = page.getByRole("button", { name: /Show the sentence|Show it in its sentence/u });
  await help.first().click();
  await page.getByRole("button", { name: "Show the answer" }).click();
  await expect(page.getByText("Help was used before the answer")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Good/u })).toContainText("Counts as Hard");
  await page.getByRole("button", { name: /^Good/u }).click();
  await expect(page.getByRole("status")).toContainText("Done: 2 reviewed, 0 to practise again.");
  const data = await lexemes(page);
  const sense = (data.lexemes[0].senses as { reviews: Record<string, { lastRating: string; lastAssisted: boolean }> }[])[0];
  expect(Object.keys(sense.reviews).sort()).toEqual(["connected", "meaning"]);
  expect(Object.values(sense.reviews).map(card => card.lastAssisted).sort()).toEqual([false, true]);
  const reviews = data.evidence.filter(item => item.kind === "review");
  expect(reviews).toHaveLength(2);
  expect(reviews.every(item => item.source === "self-assessed" && item.stage === "review")).toBe(true);
});

test("postponing moves an item to tomorrow without recording a retrieval", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await struggleWith(page, [3]);
  await page.goto("/review");
  await page.getByRole("button", { name: "Tomorrow" }).click();
  await expect(page.locator(".topbar-title p")).toHaveText("2 of 2");
  const data = await lexemes(page);
  expect(data.evidence.filter(item => item.kind === "review")).toHaveLength(0);
  const cards = Object.values((data.lexemes[0].senses as { reviews: Record<string, { due: string; reps: number }> }[])[0].reviews);
  expect(cards).toHaveLength(1);
  expect(Date.parse(cards[0].due)).toBeGreaterThan(Date.now() + 20 * 3_600_000);
  expect(cards[0].reps).toBe(0);
});

test("a brief review is offered between sentences and can be declined", async ({ page }) => {
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, autoplay: false }));
  });
  await signIn(page);
  await createAndOpenLesson(page);
  await struggleWith(page, [3, 5]);
  const next = page.locator(".transport-button", { hasText: "Next" });
  for (let index = 0; index < 4; index++) await next.dispatchEvent("pointerdown", { button: 0 });
  await expect(page.locator(".review-moment")).toHaveCount(0);
  await next.dispatchEvent("pointerdown", { button: 0 });
  await expect(page.locator(".review-moment")).toContainText("Quick review: 3 words");
  await page.locator(".review-moment").getByRole("button", { name: "Not now" }).click();
  await expect(page.locator(".review-moment")).toHaveCount(0);
  await next.dispatchEvent("pointerdown", { button: 0 });
  await expect(page.locator(".review-moment")).toHaveCount(0);
});

test("practice material is built from the learner's review words, labelled as fiction, with coverage reported", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await struggleWith(page, [3, 5]);
  let sent: { settings?: { source?: string; practice?: { kind: string; targets: { lemma: string; reasons: string[] }[] } } } = {};
  page.on("request", request => {
    if (request.url().endsWith("/api/lessons") && request.method() === "POST") sent = request.postDataJSON();
  });
  await page.goto("/new?practice");
  await expect(page.locator(".practice-targets li")).toHaveCount(2);
  await expect(page.locator(".practice-targets")).toContainText("possible difficulty");
  await page.getByRole("radio", { name: "Review sentences" }).click();
  await page.getByRole("button", { name: "Create practice" }).click();
  await expect(page.getByRole("button", { name: "Open lesson" })).toBeVisible({ timeout: 15_000 });
  expect(sent.settings?.source).toBe("practice");
  expect(sent.settings?.practice?.kind).toBe("sentences");
  expect(sent.settings?.practice?.targets).toHaveLength(2);
  const item = page.locator(".lesson-item").first();
  await expect(item).toContainText("Fiction · 2 of 2 review words");
  await page.getByRole("button", { name: "Open lesson" }).click();
  await expect(page.locator(".topbar-title p")).toContainText("Practice · Fiction");
});
