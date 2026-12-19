import { expect, type Page, type Request, test } from "@playwright/test";
import { goTo, signIn } from "./helpers.ts";

// Mini-stories against the real server with the mock writer: proposals from specifications sampled on the device,
// written without any model or cost. Every request to the paid endpoints is recorded.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, uiLanguage: "en", autoplay: false, supportLanguage: "en" }));
  });
});

function paidRequests(page: Page) {
  const seen: { path: string; body: unknown }[] = [];
  page.on("request", (request: Request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && /^\/api\/(news\/refresh|news\/titles|stories\/proposals|stories\/titles|lessons)$/u.test(path)) seen.push({ path, body: request.postDataJSON() });
  });
  return seen;
}

const rows = (page: Page) => page.locator(".catalog-row");

async function openStories(page: Page) {
  await page.getByRole("tab", { name: "Mini-stories", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Mini-stories", exact: true })).toHaveAttribute("aria-selected", "true");
}

async function suggest(page: Page) {
  await page.getByRole("button", { name: "New suggestions", exact: true }).first().click();
  await expect(page.locator(".discover-note").filter({ hasText: /new suggestions/u })).toBeVisible({ timeout: 15_000 });
}

/** A value from the app's IndexedDB. */
async function stored(page: Page, store: string, key?: string) {
  return page.evaluate(async ([name, id]) => {
    const db = await new Promise<IDBDatabase>(resolve => {
      const request = indexedDB.open("japanese-listening");
      request.onsuccess = () => resolve(request.result);
    });
    const value = await new Promise<unknown>(resolve => {
      const objectStore = db.transaction(name as string).objectStore(name as string);
      const request = id ? objectStore.get(id) : objectStore.getAll();
      request.onsuccess = () => resolve(request.result);
    });
    db.close();
    return value;
  }, [store, key]);
}

test("the Mini-stories tab is remembered; nothing is written on launch, switching tabs, reloading or filtering", async ({ page }) => {
  const paid = paidRequests(page);
  await signIn(page);
  await openStories(page);
  await expect(page.getByText("Ask for suggestions to see short stories written for your level.")).toBeVisible();
  await expect(page.getByText("Fiction: invented stories, never news.", { exact: false })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("tab", { name: "Mini-stories", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "News", exact: true }).click();
  await openStories(page);
  for (const destination of ["Review", "Lessons", "Discover"] as const) await goTo(page, destination);
  expect(paid).toEqual([]);
});

test("new suggestions are varied, compact and spoiler-free; the genre filter is local; another batch adds different ones", async ({ page }) => {
  const paid = paidRequests(page);
  await signIn(page);
  await openStories(page);
  await suggest(page);
  await expect(page.locator(".discover-note").filter({ hasText: "16 new suggestions" })).toBeVisible();
  await expect(rows(page)).toHaveCount(12);
  // One compact line: genre, place, time (and the form when it is a dialogue, letter or diary). Never the premise or plan.
  await expect(page.locator(".catalog-meta").first()).toContainText(/ · /u);
  await expect(page.getByText(/Mock premise|Mock beat|Mock resolution/u)).toHaveCount(0);
  const request = paid[0].body as { specs: { id: string; genre: string; region: string; era: string }[]; level: string; sentences: number };
  expect(request.specs).toHaveLength(16);
  expect(new Set(request.specs.map(spec => spec.genre)).size).toBeGreaterThanOrEqual(8);
  expect(new Set(request.specs.map(spec => `${spec.genre}|${spec.region}|${spec.era}`)).size).toBe(16);
  await page.getByRole("button", { name: "Show more", exact: true }).click();
  await expect(rows(page)).toHaveCount(16);

  // Filtering is local: no request.
  const chips = page.locator(".scope-bar button[aria-pressed]");
  const genreChip = chips.nth(1);
  const genre = (await genreChip.textContent()) ?? "";
  await genreChip.click();
  await expect(genreChip).toHaveAttribute("aria-pressed", "true");
  const filtered = await rows(page).count();
  expect(filtered).toBeGreaterThan(0);
  expect(filtered).toBeLessThan(16);
  for (const meta of await page.locator(".catalog-meta").allTextContents()) expect(meta.startsWith(genre)).toBe(true);
  await chips.first().click();
  expect(paid).toHaveLength(1);

  // The next batch: new proposals, a preference for the chosen genre only when it is selected, different titles.
  await suggest(page);
  const second = paid[1].body as { specs: { genre: string; region: string; era: string }[]; recentTitles: string[] };
  expect(second.recentTitles.length).toBeGreaterThanOrEqual(16);
  const firstTriples = new Set(request.specs.map(spec => `${spec.genre}|${spec.region}|${spec.era}`));
  expect(second.specs.filter(spec => firstTriples.has(`${spec.genre}|${spec.region}|${spec.era}`)).length).toBeLessThanOrEqual(2);
  // The writer's proposals that fail validation (a near-repeated premise, a time outside the era) are left out.
  const added = Number((await page.locator(".discover-note").filter({ hasText: /new suggestions/u }).textContent())?.match(/\d+/u)?.[0]);
  expect(added).toBeGreaterThanOrEqual(12);
  const proposals = await stored(page, "stories") as { titles: { en: string } }[];
  expect(proposals).toHaveLength(16 + added);
  expect(new Set(proposals.map(item => item.titles.en)).size).toBe(16 + added);
  // Titles in Japanese through the shared title-language switch.
  await page.getByRole("button", { name: "Titles in Japanese" }).click();
  await expect(page.locator(".catalog-title").first()).toHaveAttribute("lang", "ja");
});

test("a story is written once for this learner, plays in the shared player, and returns to the same place", async ({ page }) => {
  const paid = paidRequests(page);
  await signIn(page);
  await openStories(page);
  await suggest(page);
  const row = rows(page).nth(2);
  const title = (await row.locator(".catalog-title").textContent()) ?? "";
  await row.locator("button").dblclick();
  await expect(row).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
  const lessons = paid.filter(item => item.path === "/api/lessons");
  expect(lessons).toHaveLength(1);
  const settings = (lessons[0].body as { settings: { source: string; story: { target: number; spec: object; title: string; premise: string; newWords: number; profile?: unknown } } }).settings;
  expect(settings.source).toBe("story");
  expect(settings.story.target).toBe(0.95);
  expect(settings.story.title).toBe(title);
  expect(settings.story.premise).toContain("Mock premise");
  // A new learner has no evidence: no profile is sent; the level decides.
  expect(settings.story.profile).toBeUndefined();

  const before = await row.evaluate(element => element.getBoundingClientRect().top);
  await row.locator("button").click();
  await expect(page.locator(".topbar-title p")).toHaveText(/^Sentence 1 of 10/u);
  await page.getByRole("button", { name: "Display" }).click();
  await expect(page.getByRole("dialog")).toContainText("Fiction");
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  const saved = (await stored(page, "lessons") as { source: string; origin: { kind: string }; story: { target: number; auditory: { expected: number; counted: number }; orthographic: object; diagnostics: { sentences: unknown[] }; revision: string } }[]).find(item => item.source === "story");
  expect(saved?.origin.kind).toBe("story");
  expect(saved?.story.target).toBe(0.95);
  expect(saved?.story.auditory.counted).toBeGreaterThan(50);
  expect(saved?.story.diagnostics.sentences).toHaveLength(10);
  expect(saved?.story.orthographic).toBeTruthy();
  // Heard to the end: Back to Mini-stories, the optional level question, and one challenge record.
  const next = page.locator(".transport").getByRole("button", { name: "Next", exact: true });
  for (let index = 0; index < 60 && await next.isEnabled(); index++) await next.dispatchEvent("pointerdown", { button: 0 });
  await page.locator(".transport-button.main").dispatchEvent("pointerdown", { button: 0 });
  await expect(page.getByRole("button", { name: "Back to Mini-stories" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "About right" }).click();
  await expect.poll(async () => ((await stored(page, "kv", "challenge-state")) as { history?: unknown[] } | undefined)?.history?.length ?? 0).toBe(1);
  // One story never moves the target.
  expect(((await stored(page, "kv", "challenge-state")) as { target: number }).target).toBe(0.95);
  await page.getByRole("button", { name: "Back to Mini-stories" }).click();
  await expect(page.getByRole("tab", { name: "Mini-stories", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(row).toHaveAttribute("data-state", "completed");
  expect(Math.abs(await row.evaluate(element => element.getBoundingClientRect().top) - before)).toBeLessThan(4);
  // Completing started no paid work, and the lesson is in Lessons as fiction.
  expect(paid.map(item => item.path)).toEqual(["/api/stories/proposals", "/api/lessons"]);
  await goTo(page, "Lessons");
  await expect(page.locator(".lesson-item", { hasText: title }).locator(".badge", { hasText: "Fiction" })).toBeVisible();
});

test("cached suggestions stay browsable offline; stories without a lesson say they are unavailable", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "Playwright supports offline service-worker control only in Chromium.");
  await signIn(page);
  await openStories(page);
  await suggest(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  await expect(rows(page)).toHaveCount(12);
  await expect(rows(page).first()).toHaveAttribute("data-state", "unavailable");
  await expect(page.getByRole("button", { name: "New suggestions", exact: true }).first()).toBeDisabled();
  await context.setOffline(false);
});
