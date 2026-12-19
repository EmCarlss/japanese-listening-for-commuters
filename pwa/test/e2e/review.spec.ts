import { expect, type Page, test } from "@playwright/test";
import { createAndOpenLesson, setPlaybackMode, signIn } from "./helpers.ts";

// Review in a real browser with mock providers. The default path: one button prepares a personalized review lesson on
// the device and opens it in the ordinary player, where review words stay hidden while listening and are checked once,
// optionally, after the sentence has been heard. Word exercises remain for single words, with tasks that say what is
// asked, three answers, and help never counted as unaided recall.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, uiLanguage: "en", autoplay: false }));
  });
});

const word = (page: Page, text: string) => page.locator(".japanese .word", { hasText: text }).first();
const stageButton = (page: Page, name: "Listen" | "Read") => page.locator(".stage-cycle").getByRole("button", { name, exact: true });
const press = (page: Page, name: string) => page.locator(".transport").getByRole("button", { name, exact: true }).dispatchEvent("pointerdown", { button: 0 });

async function store(page: Page, name: string) {
  return page.evaluate(async storeName => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("japanese-listening");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = await new Promise<Record<string, unknown>[]>(resolve => {
      const request = db.transaction(storeName).objectStore(storeName).getAll();
      request.onsuccess = () => resolve(request.result as Record<string, unknown>[]);
    });
    db.close();
    return result;
  }, name);
}

/** Reveals the meaning of two content words while listening: possible difficulties in meaning and connected speech. */
async function struggle(page: Page) {
  await setPlaybackMode(page, "sentence");
  for (const text of ["金融緩和", "政策金利"]) {
    await word(page, text).click();
    await page.locator(".listen-panel").getByRole("button", { name: "English", exact: true }).click();
  }
  await expect.poll(async () => (await store(page, "evidence")).filter(item => item.kind === "translation").length).toBe(2);
}

/** Starts a review from the Review screen and returns the lesson request it sent. */
async function startReview(page: Page) {
  let sent: Record<string, unknown> | undefined;
  page.on("request", request => {
    if (request.url().endsWith("/api/lessons") && request.method() === "POST") sent = request.postDataJSON();
  });
  await page.goto("/review");
  await page.getByRole("button", { name: "Start review" }).click();
  await expect(page.locator(".player")).toBeVisible({ timeout: 15_000 });
  return sent as { settings: { source: string; sentenceCount: number; level: string; practice: { kind: string; focus: string; targets: { lemma: string; reasons: string[] }[]; profile?: unknown } } };
}

test("Review has one primary action, and it opens a personalized review lesson in the ordinary player", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await struggle(page);
  await page.goto("/review");
  await expect(page.locator(".review-home-count")).toContainText("2");
  await expect(page.locator(".review-home .button.primary")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Review options" })).toBeVisible();
  const sent = await startReview(page);
  expect(sent.settings.source).toBe("practice");
  expect(sent.settings.practice.targets.map(target => target.lemma).sort()).toEqual(["政策金利", "金融緩和"]);
  // Two review words need only a short lesson; the level is decided for the learner.
  expect(sent.settings.sentenceCount).toBeLessThanOrEqual(4);
  expect(sent.settings.level).toMatch(/^n[1-5]$/u);
  await page.getByRole("button", { name: "Display" }).click();
  await expect(page.getByRole("dialog")).toContainText("Practice · Fiction");
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator(".transport")).toBeVisible();
});

test("review words stay hidden while listening, are marked once readable, and are checked once, optionally", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await struggle(page);
  await startReview(page);
  // Listening: nothing identifies a review word.
  await expect(page.locator(".japanese .word[data-target]")).toHaveCount(0);
  await expect(page.locator(".lesson-check")).toHaveCount(0);
  await stageButton(page, "Read").click();
  await expect(page.locator(".japanese .word[data-target]")).toHaveCount(2);
  const check = page.locator(".lesson-check");
  await expect(check).toContainText("the first time?");
  const first = (await check.locator(".lesson-check-word").textContent()) as string;
  await check.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(check.locator(".lesson-check-word")).not.toHaveText(first);
  await expect.poll(async () => (await store(page, "evidence")).filter(item => item.activity === "lesson-check").length).toBe(1);
  const [review] = (await store(page, "evidence")).filter(item => item.activity === "lesson-check");
  expect(review).toMatchObject({ kind: "review", dimension: "connected", rating: "good", assisted: false, novelContext: true, selectedAs: "review", source: "self-assessed" });
  // Knew it also counted for the meaning card the word was chosen for.
  expect(review.implied).toEqual(["meaning"]);
  // The outcome was stored with the estimator's inputs from before it.
  const examples = await store(page, "examples");
  expect(examples).toHaveLength(1);
  expect(examples[0]).toMatchObject({ id: review.id, y: 1, activity: "lesson-check", snapshot: { modality: "auditory", successes: 0 } });
  // Answered checks are not asked again, after a reload either; the second is still optional.
  await page.reload();
  await stageButton(page, "Read").click();
  await expect(page.locator(".lesson-check")).toHaveCount(1);
  await expect(page.locator(".lesson-check .lesson-check-word")).not.toHaveText(first);
});

test("help with a review word while listening makes its check assisted, never unaided recall", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await struggle(page);
  await startReview(page);
  await word(page, "金融緩和").click();
  await page.locator(".listen-panel").getByRole("button", { name: "Close" }).click();
  await stageButton(page, "Read").click();
  const check = page.locator(".lesson-check");
  // Answer Yes for each review word until 金融緩和 has been answered.
  for (let index = 0; index < 2; index++) {
    await expect(check).toBeVisible();
    const text = await check.locator(".lesson-check-word").textContent();
    await check.getByRole("button", { name: "Yes", exact: true }).click();
    if (text === "金融緩和") break;
    await expect(check.locator(".lesson-check-word")).not.toHaveText(text as string);
  }
  await expect.poll(async () => (await store(page, "evidence")).some(item => item.activity === "lesson-check" && item.assisted === true)).toBe(true);
  const lexeme = (await store(page, "lexemes")).find(item => item.id === "lemma:金融緩和|きんゆうかんわ") as { senses: { reviews: Record<string, { lastAssisted: boolean; lastRating: string }> }[] };
  expect(lexeme.senses[0].reviews.connected).toMatchObject({ lastAssisted: true, lastRating: "good" });
  const example = (await store(page, "examples")).find(item => item.lexemeId === "lemma:金融緩和|きんゆうかんわ");
  expect(example).toMatchObject({ assisted: true });
});

test("a review ends with a short completion, and Done returns to Review", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await struggle(page);
  await startReview(page);
  const sentences = await page.locator(".progress span").count();
  for (let index = 1; index < sentences; index++) await press(page, "Next");
  await press(page, "Play");
  const complete = page.locator(".review-complete");
  await expect(complete).toContainText("Review complete", { timeout: 15_000 });
  await expect(complete.locator(".button.primary")).toHaveCount(1);
  await complete.getByRole("button", { name: "Done" }).click();
  await expect(page).toHaveURL(/\/review$/u);
  await expect(page.getByRole("button", { name: "Continue review" })).toHaveCount(0);
});

test("review options are remembered and shape the next review", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await struggle(page);
  await page.goto("/review");
  await page.getByRole("button", { name: "Review options" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("group", { name: "Focus" }).getByRole("button", { name: "Listening", exact: true }).click();
  await sheet.getByRole("group", { name: "Form" }).getByRole("button", { name: "Sentences", exact: true }).click();
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await page.reload();
  await page.getByRole("button", { name: "Review options" }).click();
  await expect(page.getByRole("dialog").getByRole("group", { name: "Focus" }).getByRole("button", { name: "Listening", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  const sent = await startReview(page);
  expect(sent.settings.practice).toMatchObject({ kind: "listening", focus: "listening", style: "sentences" });
});

test("word exercises: the marked word is named by position, three answers, and help counts as Unsure", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await struggle(page);
  await page.goto("/review/words");
  await expect(page.locator(".exercise-prompt")).toHaveText("Listen. What does the marked word mean?");
  // The sentence is hidden, one word outlined, and nothing of the answer is shown.
  await expect(page.locator(".exercise .word[data-marked]")).toHaveCount(1);
  await expect(page.locator(".exercise .word[data-visible='true']")).toHaveCount(0);
  await expect(page.locator(".exercise-answer")).toHaveCount(0);
  await page.getByRole("button", { name: "Show the answer" }).click();
  await expect(page.locator(".answer-button")).toHaveCount(3);
  await page.getByRole("button", { name: /^Knew it/u }).click();
  await expect(page.locator(".topbar-title p")).toHaveText(/^2 of/u);
  // The next exercise: a hint before the answer.
  const hint = page.locator(".exercise-actions .link-button").first();
  await hint.click();
  await page.getByRole("button", { name: "Show the answer" }).click();
  await expect(page.getByRole("button", { name: /^Knew it/u })).toContainText("Counts as Unsure");
  await page.getByRole("button", { name: /^Knew it/u }).click();
  await expect.poll(async () => (await store(page, "evidence")).filter(item => item.kind === "review").length).toBe(2);
  const reviews = (await store(page, "evidence")).filter(item => item.kind === "review");
  expect(reviews.map(item => item.assisted).sort()).toEqual([false, true]);
  expect((await store(page, "examples")).length).toBe(2);
});

test("skipping an exercise records nothing and keeps it for later in the session", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await struggle(page);
  await page.goto("/review/words");
  const total = Number(((await page.locator(".topbar-title p").textContent()) as string).split(" of ")[1]);
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page.locator(".topbar-title p")).toHaveText(`1 of ${total}`);
  expect((await store(page, "evidence")).filter(item => item.kind === "review")).toHaveLength(0);
});

test("offline: review lessons need a connection, and word exercises remain available", async ({ page, context }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await struggle(page);
  await page.goto("/review");
  await context.setOffline(true);
  await expect(page.locator(".review-home-message")).toHaveText("Review lessons need a connection.");
  await expect(page.getByRole("button", { name: "Word exercises" })).toBeVisible();
  await context.setOffline(false);
});

test("a brief review is offered between sentences and can be declined", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await struggle(page);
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
