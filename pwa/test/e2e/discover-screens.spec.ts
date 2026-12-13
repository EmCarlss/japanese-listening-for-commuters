import { mkdirSync } from "node:fs";
import { type Browser, devices, expect, type Page, test } from "@playwright/test";
import { goTo, signIn } from "./helpers.ts";

// Discover, news settings and the lesson states for visual inspection: iPhone 14 Pro, a 360 px phone, a tablet and a
// desktop, in light and dark appearance. Run with
//   npm run screenshots -- discover-screens      (or DISCOVER_SHOTS=<folder> for another folder)
// Images go to docs/standalone-pwa/screenshots/phase6-after; the state before Discover is in phase6-before.

const out = `../docs/standalone-pwa/screenshots/${process.env.DISCOVER_SHOTS ?? "phase6-after"}`;

type Size = { name: string; options: Parameters<Browser["newContext"]>[0] };

const sizes: Size[] = [
  { name: "iphone", options: { ...devices["iPhone 14 Pro"], deviceScaleFactor: 2 } },
  { name: "narrow", options: { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
  { name: "tablet", options: { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true } },
  { name: "desktop", options: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 } },
];

async function open(browser: Browser, size: Size, theme: "light" | "dark", baseURL: string) {
  const context = await browser.newContext({ ...size.options, baseURL, locale: "en-GB", timezoneId: "Europe/Stockholm" });
  const page = await context.newPage();
  await page.addInitScript(value => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, theme: value, uiLanguage: "en", autoplay: false, supportLanguage: "en" }));
  }, theme);
  return { context, page };
}

const shot = async (page: Page, name: string, fullPage = false) => {
  await page.waitForTimeout(400);
  mkdirSync(out, { recursive: true });
  await page.screenshot({ path: `${out}/${name}.png`, fullPage });
};

const row = (page: Page, text: string) => page.locator(".catalog-row", { hasText: text });

/** Marks a lesson's saved position as completed, as the player records it, without playing it through. */
async function markCompleted(page: Page, lessonId: string) {
  await page.evaluate(async id => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("japanese-listening");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("kv", "readwrite");
      const store = transaction.objectStore("kv");
      const read = store.get(`position:${id}`);
      read.onsuccess = () => store.put({ step: 0, mode: "phrase", total: 40, ...read.result, startedAt: "2026-12-13T07:00:00.000Z", completedAt: "2026-12-13T07:20:00.000Z" }, `position:${id}`);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
  }, lessonId);
}

async function prepare(page: Page, title: string) {
  await row(page, title).locator("button").click();
  await expect(row(page, title)).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
}

for (const theme of ["light", "dark"] as const) {
  for (const size of sizes) {
    test(`discover screens, ${size.name}, ${theme}`, async ({ browser, baseURL }) => {
      test.setTimeout(180_000);
      const { context, page } = await open(browser, size, theme, baseURL as string);
      const prefix = `${size.name}-${theme}`;
      await signIn(page);
      await shot(page, `${prefix}-01-discover-empty`);

      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await expect(page.locator(".catalog-row").first()).toBeVisible({ timeout: 15_000 });
      await page.getByRole("button", { name: "Dismiss" }).click();
      // Four states side by side: ready, in progress, completed and not prepared.
      await prepare(page, "New research on exercise and memory");
      await prepare(page, "New findings in exoplanet research");
      await row(page, "New findings in exoplanet research").locator("button").click();
      await expect(page.locator(".japanese")).toBeVisible();
      for (let index = 0; index < 9; index++) await page.locator(".transport").getByRole("button", { name: "Next", exact: true }).dispatchEvent("pointerdown", { button: 0 });
      await page.waitForTimeout(300);
      await page.goBack();
      await prepare(page, "The Northern Cup final has been played");
      const completed = await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>(resolve => {
          const request = indexedDB.open("japanese-listening");
          request.onsuccess = () => resolve(request.result);
        });
        const lessons = await new Promise<{ id: string; title: string }[]>(resolve => {
          const request = db.transaction("lessons").objectStore("lessons").getAll();
          request.onsuccess = () => resolve(request.result);
        });
        db.close();
        return lessons.find(lesson => lesson.title.startsWith("The Northern Cup"))?.id ?? "";
      });
      await markCompleted(page, completed);
      await page.reload();
      await expect(row(page, "The Northern Cup final")).toHaveAttribute("data-state", "completed");
      await shot(page, `${prefix}-02-discover-news`);
      await shot(page, `${prefix}-03-discover-full`, true);
      await page.locator(".news-section", { hasText: "Economy" }).getByRole("button", { name: "Show older news" }).click();
      await page.getByRole("button", { name: "Titles in Japanese" }).click();
      await shot(page, `${prefix}-04-discover-japanese`);
      await page.getByRole("button", { name: "Titles in Japanese" }).click();

      // Home location and another country.
      await page.goto("/settings/news");
      await page.locator("label", { hasText: "Country" }).first().locator("select").selectOption("SE");
      for (const [label, value] of [["Region", "Uppsala län"], ["Municipality", "Håbo"], ["Town", "Bålsta"]]) {
        const field = page.locator(".group").first().locator("label", { hasText: label }).locator("input");
        await field.fill(value);
        await field.press("Enter");
      }
      await page.getByRole("button", { name: "Add an area" }).click();
  const add = page.locator(".add-place");
      await add.getByRole("button", { name: "Country", exact: true }).click();
      await add.locator("select").selectOption("JP");
      await add.getByRole("button", { name: "Add", exact: true }).click();
      await shot(page, `${prefix}-05-news-settings`);
      await page.locator(".section-label", { hasText: "Categories" }).scrollIntoViewIfNeeded();
      await shot(page, `${prefix}-06-news-settings-categories`);
      await page.goto("/");
      await page.getByRole("tab", { name: "Bålsta", exact: true }).click();
      await shot(page, `${prefix}-07-discover-local-empty`);
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await expect(page.locator(".catalog-row")).toHaveCount(1, { timeout: 15_000 });
      await shot(page, `${prefix}-08-discover-local`);

      await goTo(page, "Lessons");
      await expect(page.getByRole("heading", { name: "Lessons", exact: true })).toBeVisible();
      await shot(page, `${prefix}-09-library`);

      // A news lesson at its end, and its sources behind a deliberate step.
      await goTo(page, "Discover");
      await page.getByRole("tab", { name: "Global", exact: true }).click();
      await row(page, "New research on exercise and memory").locator("button").click();
      await expect(page.locator(".japanese")).toBeVisible();
      const next = page.locator(".transport").getByRole("button", { name: "Next", exact: true });
      for (let index = 0; index < 60 && await next.isEnabled(); index++) await next.dispatchEvent("pointerdown", { button: 0 });
      await page.locator(".transport-button.main").dispatchEvent("pointerdown", { button: 0 });
      await expect(page.getByRole("button", { name: "Back to News" })).toBeVisible({ timeout: 15_000 });
      await shot(page, `${prefix}-10-news-lesson-end`);
      await page.getByRole("button", { name: "Display", exact: true }).click();
      await page.getByRole("button", { name: "Show sources" }).click();
      await page.locator(".source-list").scrollIntoViewIfNeeded();
      await shot(page, `${prefix}-11-sources`);
      await context.close();
    });
  }
}
