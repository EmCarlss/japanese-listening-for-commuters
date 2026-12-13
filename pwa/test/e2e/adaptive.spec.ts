import { expect, type Page, test } from "@playwright/test";
import { createAndOpenLesson, setPlaybackMode, signIn } from "./helpers.ts";

// What counts as evidence of knowing a word, and the linguistic level of new lessons, in a real browser with mock
// providers: encounters only from audio actually played and text actually shown, nothing from lessons never opened,
// one observation for a repeated request, and a level that is remembered, sent with every lesson type and adjusted
// gradually when the learner chose Adaptive.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, uiLanguage: "en", autoplay: false }));
  });
});

const press = (page: Page, name: string) => page.locator(".transport").getByRole("button", { name, exact: true }).dispatchEvent("pointerdown", { button: 0 });
const word = (page: Page, text: string) => page.locator(".japanese .word", { hasText: text }).first();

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

const heard = async (page: Page) => (await store(page, "exposures")).filter(item => (item.heard as { n: number }).n > 0).length;

test("encounters: none from a lesson that is opened but not played, one per word once it is heard to the end", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page);
  await createAndOpenLesson(page);
  await setPlaybackMode(page, "sentence");
  await page.waitForTimeout(500);
  expect(await heard(page)).toBe(0);
  await press(page, "Play");
  await expect(page.locator(".transport").getByRole("button", { name: "Replay", exact: true })).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => heard(page)).toBeGreaterThan(5);
  await page.waitForTimeout(300);
  const counts = async () => Object.fromEntries((await store(page, "exposures")).map(item => [item.id as string, (item.heard as { n: number }).n]));
  const first = await counts();
  // を occurs three times in the sentence: each occurrence counts once.
  expect(first["lemma:を|を"]).toBe(3);
  // Replaying the same sentence adds no encounter.
  await press(page, "Replay");
  await expect(page.locator(".transport").getByRole("button", { name: "Replay", exact: true })).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(300);
  expect(await counts()).toEqual(first);
  // Nothing was shown for reading.
  expect((await store(page, "exposures")).every(item => (item.read as { n: number }).n === 0)).toBe(true);
});

test("a generated lesson that is never opened creates no evidence at all", async ({ page }) => {
  await signIn(page);
  await page.locator(".quick-tile", { hasText: "This week" }).click();
  await expect(page.getByRole("button", { name: "Open lesson" })).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(300);
  expect(await store(page, "exposures")).toHaveLength(0);
  expect(await store(page, "evidence")).toHaveLength(0);
});

test("asking for the same help with the same word again is one observation", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await setPlaybackMode(page, "sentence");
  await word(page, "金融緩和").click();
  await page.locator(".listen-panel").getByRole("button", { name: "Close" }).click();
  await word(page, "金融緩和").click();
  await expect.poll(async () => (await store(page, "evidence")).filter(item => item.kind === "listen-word-help").length).toBe(1);
  await page.waitForTimeout(300);
  expect((await store(page, "evidence")).filter(item => item.kind === "listen-word-help")).toHaveLength(1);
});

test("the level is one compact choice, remembered, and sent with the lesson; speed settings are untouched", async ({ page }) => {
  await signIn(page);
  const speed = await page.evaluate(() => JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}").speed ?? "slow");
  let sent: { settings: { level?: string; levelChoice?: string; register: string } } | undefined;
  page.on("request", request => {
    if (request.url().endsWith("/api/lessons") && request.method() === "POST") sent = request.postDataJSON();
  });
  await page.goto("/new");
  const level = page.getByRole("group", { name: "Level" });
  await expect(level.getByRole("button")).toHaveCount(6);
  await level.getByRole("button", { name: "N4", exact: true }).click();
  await expect(page.locator(".level-caption")).toHaveText("Elementary");
  // Length and languages are behind More options.
  await expect(page.getByRole("button", { name: "More options" })).toHaveAttribute("aria-expanded", "false");
  await page.locator(".source-option", { hasText: "Your topic" }).click();
  await page.getByLabel("Topic").fill("monetary policy");
  await page.getByRole("button", { name: "Create" }).click();
  await expect.poll(() => sent?.settings.level).toBe("n4");
  expect(sent?.settings).toMatchObject({ levelChoice: "manual", register: "gentler" });
  await page.goto("/new");
  await expect(page.getByRole("group", { name: "Level" }).getByRole("button", { name: "N4", exact: true })).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}").speed)).toBe(speed);
});

test("adaptive: quick lessons use the current level, and a level rating at the end moves it gradually", async ({ page }) => {
  await signIn(page);
  let sent: { settings: { level?: string; levelChoice?: string } } | undefined;
  page.on("request", request => {
    if (request.url().endsWith("/api/lessons") && request.method() === "POST") sent = request.postDataJSON();
  });
  await createAndOpenLesson(page);
  expect(sent?.settings.levelChoice).toBe("adaptive");
  const before = (await store(page, "kv")).find(item => (item as { initial?: number }).initial !== undefined) as { value: number } | undefined;
  expect(before?.value).toBeDefined();
  await setPlaybackMode(page, "sentence");
  const sentences = await page.locator(".progress span").count();
  for (let index = 1; index < sentences; index++) await press(page, "Next");
  await press(page, "Play");
  const feedback = page.locator(".level-feedback");
  await expect(feedback).toBeVisible({ timeout: 15_000 });
  await feedback.getByRole("button", { name: "Too hard", exact: true }).click();
  await expect(feedback).toHaveCount(0);
  await expect.poll(async () => ((await store(page, "kv")).find(item => (item as { initial?: number }).initial !== undefined) as { value: number }).value).toBe(Math.max(1, (before as { value: number }).value - 0.5));
});
