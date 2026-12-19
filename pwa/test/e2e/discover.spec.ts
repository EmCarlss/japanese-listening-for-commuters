import { expect, type Page, type Request, test } from "@playwright/test";
import { testPassword } from "../../playwright.config.ts";
import { goTo, signIn } from "./helpers.ts";

// Discover and the news catalogue against the real server with the mock researcher: fictional events, no network,
// no cost. Every request to the news endpoints is recorded, so the tests can assert that nothing searches, generates
// or translates on its own.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, uiLanguage: prefs.uiLanguage ?? "en", autoplay: false, supportLanguage: "en" }));
  });
});

/** Records paid-work requests: news refreshes, title preparation and lesson creation. */
function paidRequests(page: Page) {
  const seen: { method: string; path: string }[] = [];
  page.on("request", (request: Request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && /^\/api\/(news\/refresh|news\/titles|stories\/proposals|stories\/titles|lessons)$/u.test(path)) seen.push({ method: request.method(), path });
  });
  return seen;
}

const rows = (page: Page) => page.locator(".catalog-row");
const row = (page: Page, text: string | RegExp) => page.locator(".catalog-row", { hasText: text });

async function refresh(page: Page, result: RegExp) {
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.locator(".discover-note").filter({ hasText: result })).toBeVisible({ timeout: 15_000 });
}

/** Sets the home location in Settings → News: country, region and town. */
async function setHome(page: Page) {
  await page.goto("/settings/news");
  await page.locator("label", { hasText: "Country" }).first().locator("select").selectOption("SE");
  for (const [label, value] of [["Region", "Uppsala län"], ["Municipality", "Håbo"], ["Town", "Bålsta"]]) {
    const field = page.locator(".group").first().locator("label", { hasText: label }).locator("input");
    await field.fill(value);
    await field.press("Enter");
  }
}

test("Discover is home; nothing is searched on launch, reload, area switching, reconnecting or with time", async ({ page, context }) => {
  const paid = paidRequests(page);
  await page.clock.install();
  await signIn(page);
  await expect(page.getByRole("tab", { name: "Mini-stories", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "News", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("No news for Global yet. Refresh to look for recent stories.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("tab", { name: "News", exact: true })).toBeVisible();
  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(page.getByText("Offline: saved news and lessons still work.")).toBeVisible();
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.clock.fastForward("30:00:00");
  for (const destination of ["Review", "Lessons", "Words", "Discover"] as const) await goTo(page, destination);
  await setHome(page);
  await page.goto("/");
  for (const name of ["Sweden", "Uppsala län", "Bålsta", "Global"]) await page.getByRole("tab", { name, exact: true }).click();
  await page.clock.fastForward("48:00:00");
  expect(paid).toEqual([]);
});

test("a refresh fills one view by category, newest first; the next finds a follow-up; then nothing new", async ({ page }) => {
  const paid = paidRequests(page);
  await signIn(page);
  await refresh(page, /^10 new$/u);
  await expect(page.locator(".refresh-status")).toHaveText(/^Updated Today · \d{1,2}:\d\d( [AP]M)?$/u);
  await expect(page.locator(".news-category")).toHaveText(["Economy", "Politics and society", "Science and technology", "Health and medicine", "Climate and environment", "Culture", "Sport"]);
  const economy = page.locator(".news-section", { hasText: "Economy" });
  await expect(economy.locator(".catalog-row")).toHaveCount(3);
  await expect(economy.locator(".catalog-title").first()).toHaveText("New policy rate decision from the Northland Central Bank (mock)");
  await expect(economy.locator(".catalog-meta").first()).toContainText(/Today · \d{1,2}:\d\d/u);
  await economy.getByRole("button", { name: "Show older news" }).click();
  await expect(economy.locator(".catalog-row")).toHaveCount(4);
  await expect(economy.getByRole("button", { name: "Show older news" })).toHaveCount(0);
  // No source headline, summary or category of the outcome is shown before listening.
  await expect(page.getByText(/lowered its policy rate|Mock report:/u)).toHaveCount(0);
  await expect(page.getByText("Mock news: fictional events; nothing was searched.")).toBeVisible();

  await refresh(page, /1 new, 1 updated/u);
  await expect(page.locator(".news-section", { hasText: "Science and technology" }).locator(".catalog-title").first()).toHaveText("New factory plans in Northland's chip industry (mock)");
  await refresh(page, /No new stories since the last refresh/u);
  expect(paid.map(item => item.path)).toEqual(["/api/news/refresh", "/api/news/refresh", "/api/news/refresh"]);
  // Japanese titles, remembered across a reload.
  await page.getByRole("button", { name: "Titles in Japanese" }).click();
  await expect(economy.locator(".catalog-title").first()).toHaveText("ノースランド中央銀行の新たな金利判断");
  await page.reload();
  await expect(page.locator(".news-section", { hasText: "Economy" }).locator(".catalog-title").first()).toHaveAttribute("lang", "ja");
});

test("places and categories are the learner's: home views, sparse local news, hidden and reordered categories", async ({ page }) => {
  const paid = paidRequests(page);
  await signIn(page);
  await setHome(page);
  // Japan as another country to follow.
  await page.getByRole("button", { name: "Add an area" }).click();
  const add = page.locator(".add-place");
  await add.getByRole("button", { name: "Country", exact: true }).click();
  await add.locator("select").selectOption("JP");
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.locator(".place-row")).toHaveCount(1);
  await page.goto("/");
  await expect(page.locator(".scope-tabs").getByRole("tab")).toHaveText(["Global", "Sweden", "Uppsala län", "Bålsta", "Japan"]);
  await page.getByRole("tab", { name: "Bålsta", exact: true }).click();
  await expect(page.getByText("No news for Bålsta yet. Refresh to look for recent stories.")).toBeVisible();
  await refresh(page, /^1 new$/u);
  await expect(rows(page)).toHaveCount(1);
  await expect(page.locator(".news-category")).toHaveText(["Politics and society"]);
  // The global view was not refreshed by refreshing the town.
  await page.getByRole("tab", { name: "Global", exact: true }).click();
  await expect(rows(page)).toHaveCount(0);
  expect(paid).toHaveLength(1);

  await page.goto("/settings/news");
  await page.getByRole("switch", { name: "Sport" }).click();
  await page.getByRole("button", { name: "Move up: Science and technology" }).click();
  await page.getByRole("button", { name: "Move up: Science and technology" }).click();
  await page.goto("/");
  // Hidden categories are not searched.
  await refresh(page, /9 new/u);
  await expect(page.locator(".news-category")).toHaveText(["Science and technology", "Economy", "Politics and society", "Health and medicine", "Climate and environment", "Culture"]);
  await page.goto("/settings/news");
  await page.getByRole("button", { name: "Restore defaults" }).click();
  await expect(page.getByRole("switch", { name: "Sport" })).toHaveAttribute("aria-checked", "true");
  await page.goto("/");
  await expect(page.locator(".news-category").first()).toHaveText("Economy");
  // Removing the home town keeps its lessons and news; its view disappears.
  await page.goto("/settings/news");
  const town = page.locator(".group").first().locator("label", { hasText: "Town" }).locator("input");
  await town.fill("");
  await town.press("Enter");
  await page.locator(".group").first().locator("label", { hasText: "Municipality" }).locator("input").fill("");
  await page.locator(".group").first().locator("label", { hasText: "Municipality" }).locator("input").press("Enter");
  await page.goto("/");
  await expect(page.locator(".scope-tabs").getByRole("tab")).toHaveText(["Global", "Sweden", "Uppsala län", "Japan"]);
});

test("a title becomes a lesson once; states follow real progress; back returns to the same place", async ({ page }) => {
  const paid = paidRequests(page);
  await signIn(page);
  await refresh(page, /10 new/u);
  await page.locator(".news-section", { hasText: "Economy" }).getByRole("button", { name: "Show older news" }).click();
  const title = "New outlook for the world economy from the Meridian Institute (mock)";
  const target = row(page, title);
  await expect(target).toHaveAttribute("data-state", "new");
  // Two quick taps start one lesson.
  await target.locator("button").dblclick();
  await expect(target).toHaveAttribute("data-state", /generating|ready/u);
  await expect(target).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
  await expect(target.locator(".catalog-meta")).toContainText("Ready");
  expect(paid.filter(item => item.path === "/api/lessons")).toHaveLength(1);

  const before = await target.evaluate(element => element.getBoundingClientRect().top);
  await target.locator("button").click();
  await expect(page.locator(".japanese")).toBeVisible();
  await expect(page.locator(".topbar-title h1")).toHaveText(title);
  // Opening is not starting.
  await page.goBack();
  await expect(target).toHaveAttribute("data-state", "ready");
  expect(Math.abs(await target.evaluate(element => element.getBoundingClientRect().top) - before)).toBeLessThan(4);

  // Moving on in the lesson starts it; the catalogue shows the actual sentence.
  await target.locator("button").click();
  await page.locator(".transport").getByRole("button", { name: "Next", exact: true }).dispatchEvent("pointerdown", { button: 0 });
  await page.waitForTimeout(400);
  await page.goBack();
  await expect(target).toHaveAttribute("data-state", "in-progress");
  await expect(target.locator(".catalog-meta")).toContainText(/1\/10|2\/10/u);
  await expect(page.locator(".news-section", { hasText: "Economy" }).locator(".catalog-row")).toHaveCount(4);
  // Reopening an existing lesson never creates another.
  expect(paid.filter(item => item.path === "/api/lessons")).toHaveLength(1);

  // The lesson is listed in Lessons; deleting it returns the title to not prepared.
  await goTo(page, "Lessons");
  await expect(page.locator(".lesson-item", { hasText: title })).toBeVisible();
  await page.locator(".lesson-item", { hasText: title }).getByRole("button", { name: "Delete" }).click();
  await page.locator(".confirm").getByRole("button", { name: "Delete" }).click();
  await goTo(page, "Discover");
  await expect(page.locator(".catalog-row", { hasText: title })).toHaveAttribute("data-state", "new");
});

test("finishing a news lesson marks it completed, replay keeps that, and Back to News returns", async ({ page }) => {
  const paid = paidRequests(page);
  await signIn(page);
  await refresh(page, /10 new/u);
  const title = "The Northern Cup final has been played (mock)";
  await row(page, title).locator("button").click();
  await expect(row(page, title)).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
  await row(page, title).locator("button").click();
  await expect(page.locator(".japanese")).toBeVisible();
  // Go to the last unit and hear it to its end.
  const next = page.locator(".transport").getByRole("button", { name: "Next", exact: true });
  for (let index = 0; index < 60 && await next.isEnabled(); index++) await next.dispatchEvent("pointerdown", { button: 0 });
  await page.locator(".transport-button.main").dispatchEvent("pointerdown", { button: 0 });
  await expect(page.getByRole("button", { name: "Back to News" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Back to News" }).click();
  await expect(row(page, title)).toHaveAttribute("data-state", "completed");
  await expect(row(page, title).locator(".catalog-meta")).toContainText("Completed");
  // Replay opens at the beginning and stays completed.
  await row(page, title).locator("button").click();
  await expect(page.locator(".topbar-title p")).toHaveText(/^Sentence 1 of 10/u);
  await page.goBack();
  await expect(row(page, title)).toHaveAttribute("data-state", "completed");
  // The sources are there, behind a deliberate step.
  await row(page, title).locator("button").click();
  await page.getByRole("button", { name: "Display", exact: true }).click();
  await expect(page.getByText("The sources' own headlines may give the outcome away.")).toBeVisible();
  await expect(page.locator(".source-list")).toHaveCount(0);
  await page.getByRole("button", { name: "Show sources" }).click();
  await expect(page.locator(".source-list a").first()).toHaveAttribute("href", /^https:\/\/news\.example\/mock\//u);
  // Completing, replaying and returning started no paid work: one refresh and one lesson, both requested.
  expect(paid.map(item => item.path)).toEqual(["/api/news/refresh", "/api/lessons"]);
});

test("cached news stays browsable offline; titles that need generating say so; saved lessons open", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "Playwright supports offline service-worker control only in Chromium.");
  await signIn(page);
  await refresh(page, /10 new/u);
  const ready = "New research on exercise and memory (mock)";
  await row(page, ready).locator("button").click();
  await expect(row(page, ready)).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  // Three per category until expanded: four economy events show three.
  await expect(rows(page)).toHaveCount(9);
  await expect(row(page, "New findings in exoplanet research (mock)")).toHaveAttribute("data-state", "unavailable");
  await expect(row(page, "New findings in exoplanet research (mock)").locator(".catalog-meta")).toContainText("Unavailable offline");
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeDisabled();
  await row(page, ready).locator("button").click();
  await expect(page.locator(".japanese")).toBeVisible();
  await context.setOffline(false);
});

test("titles in another support language are prepared only on request, and then cached", async ({ page }) => {
  const paid = paidRequests(page);
  await signIn(page);
  await refresh(page, /10 new/u);
  // Registered after the one in beforeEach, so it wins on every load from now on.
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, supportLanguage: "de" }));
  });
  await page.goto("/");
  await expect(page.getByText(/10 titles are not prepared in German; they are shown in Japanese\./u)).toBeVisible();
  await expect(page.locator(".catalog-title").first()).toHaveAttribute("lang", "ja");
  expect(paid.map(item => item.path)).toEqual(["/api/news/refresh"]);
  await page.getByRole("button", { name: "Prepare titles" }).click();
  await expect(page.getByText(/titles are not prepared/u)).toHaveCount(0);
  await expect(page.locator(".catalog-title").first()).toHaveText(/^\[de\] /u);
  await page.reload();
  await expect(page.locator(".catalog-title").first()).toHaveText(/^\[de\] /u);
  expect(paid.map(item => item.path)).toEqual(["/api/news/refresh", "/api/news/titles"]);
});

test("a version 5 database with a lesson and its position is upgraded in place, and the areas work by keyboard", async ({ page, baseURL }) => {
  // Build the database an earlier version of the app left behind, before the app first opens it.
  await page.goto("/api/health");
  expect((await page.request.post("/api/login", { data: { password: testPassword }, headers: { origin: baseURL as string } })).status()).toBe(200);
  await page.evaluate(async () => {
    const lesson = await (await fetch("/api/lab/lesson")).json();
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("japanese-listening", 5);
      request.onupgradeneeded = () => {
        for (const store of ["lessons", "audio", "audioIndex", "kv", "lexemes", "evidence", "visuals", "exposures", "examples"]) request.result.createObjectStore(store);
        request.transaction?.objectStore("evidence").createIndex("lexemeId", "lexemeId");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(["lessons", "kv"], "readwrite");
      transaction.objectStore("lessons").put({ ...lesson, id: "old-lesson", title: "A lesson from before Discover", savedAt: Date.now() }, "old-lesson");
      transaction.objectStore("kv").put({ step: 5, mode: "phrase", updatedAt: Date.now(), total: 40 }, "position:old-lesson");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    localStorage.setItem("jlc:signed-in", "1");
  });
  await page.goto("/library");
  await expect(page.locator(".lesson-item", { hasText: "A lesson from before Discover" })).toBeVisible();
  // A position saved before start times were recorded still counts as progress.
  await expect(page.locator(".lesson-item", { hasText: "A lesson from before Discover" }).locator(".meta")).toContainText("%");
  const upgraded = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(resolve => {
      const request = indexedDB.open("japanese-listening");
      request.onsuccess = () => resolve(request.result);
    });
    const result = { version: db.version, stores: [...db.objectStoreNames], indexes: [...db.transaction("lessons").objectStore("lessons").indexNames] };
    db.close();
    return result;
  });
  expect(upgraded).toMatchObject({ version: 7, indexes: ["entryId"] });
  expect(upgraded.stores).toEqual(expect.arrayContaining(["news", "stories"]));

  // Areas by keyboard: arrows move between them; only the chosen one is in the tab order.
  await page.goto("/settings/news");
  await page.locator("label", { hasText: "Country" }).first().locator("select").selectOption("JP");
  await page.goto("/");
  await page.getByRole("tab", { name: "Global", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Japan", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "Japan", exact: true })).toBeFocused();
  await expect(page.getByRole("tab", { name: "Global", exact: true })).toHaveAttribute("tabindex", "-1");
  await expect(page.locator("#news-panel")).toBeVisible();
});

test.describe("lesson validation", () => {
  // A service worker can bypass Playwright's one-shot network response in WebKit.
  test.use({ serviceWorkers: "block" });

  test("a failed lesson shows a short localised explanation and retries only on a second tap", async ({ page }) => {
    const paid = paidRequests(page);
    await signIn(page);
    await refresh(page, /10 new/u);
    await page.evaluate(() => {
      const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
      localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, uiLanguage: "sv" }));
    });
    await page.reload();
    await page.route("**/api/lessons", route => route.fulfill({ json: {
      id: "failed-lesson", stage: "failed",
      error: { code: "LESSON_INVALID", message: "The generated lesson failed validation: sentences[0].phrases[0].tokens[0].pronunciation" },
    } }), { times: 1 });
    const title = rows(page).first();
    await title.locator("button").click();
    await expect(title).toHaveAttribute("data-state", "failed");
    await expect(page.locator('.discover-note[data-tone="error"]')).toContainText("kvalitetskontrollen");
    await expect(page.locator("body")).not.toContainText("sentences[0]");
    expect(paid.filter(item => item.path === "/api/lessons")).toHaveLength(1);
    await title.locator("button").click();
    await expect(title).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
    await expect(page.locator('.discover-note[data-tone="error"]')).toHaveCount(0);
    expect(paid.filter(item => item.path === "/api/lessons")).toHaveLength(2);
  });
});
