import { mkdirSync } from "node:fs";
import { type Browser, devices, expect, type Page, test } from "@playwright/test";
import { createAndOpenLesson, setPlaybackMode, signIn } from "./helpers.ts";

// Screens of the review experience and lesson creation, for visual inspection before and after a redesign: iPhone 14
// Pro, a 360 px phone, a tablet and a desktop, in light and dark appearance. Run with
//   npm run screenshots -- review-screens      (or REVIEW_SHOTS=<folder> for another folder)
// Images go to docs/standalone-pwa/screenshots/phase5-after; the state before the redesign is in phase5-before.

const out = `../docs/standalone-pwa/screenshots/${process.env.REVIEW_SHOTS ?? "phase5-after"}`;

type Size = { name: string; options: Parameters<Browser["newContext"]>[0] };

const sizes: Size[] = [
  { name: "iphone", options: { ...devices["iPhone 14 Pro"], deviceScaleFactor: 2 } },
  { name: "narrow", options: { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
  { name: "tablet", options: { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true } },
  { name: "desktop", options: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 } },
];

async function open(browser: Browser, size: Size, theme: "light" | "dark", baseURL: string) {
  const context = await browser.newContext({ ...size.options, baseURL });
  const page = await context.newPage();
  await page.addInitScript(value => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, theme: value, uiLanguage: "en", autoplay: false }));
  }, theme);
  return { context, page };
}

const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(400);
  mkdirSync(out, { recursive: true });
  await page.screenshot({ path: `${out}/${name}.png` });
};

/** Gives the learner something to review: meanings revealed while listening. */
async function struggle(page: Page) {
  await createAndOpenLesson(page);
  await setPlaybackMode(page, "sentence");
  for (const text of ["金融緩和", "政策金利", "方針"]) {
    await page.locator(".japanese .word", { hasText: text }).first().click();
    await page.locator(".listen-panel").getByRole("button", { name: "English", exact: true }).click();
  }
  await page.waitForTimeout(500);
}

const press = (page: Page, name: string) => page.locator(".transport").getByRole("button", { name, exact: true }).dispatchEvent("pointerdown", { button: 0 });

for (const theme of ["light", "dark"] as const) {
  for (const size of sizes) {
    test(`review screens, ${size.name}, ${theme}`, async ({ browser, baseURL }) => {
      test.setTimeout(180_000);
      const { context, page } = await open(browser, size, theme, baseURL as string);
      const prefix = `${size.name}-${theme}`;
      await signIn(page);
      await struggle(page);
      // A cold start at the root reopens the last lesson; forget it to show the library.
      await page.evaluate(() => localStorage.removeItem("jlc:last-route"));
      await page.goto("/library");
      await expect(page.getByRole("heading", { name: "Lessons", exact: true })).toBeVisible();
      await shot(page, `${prefix}-01-library`);
      await page.goto("/review");
      await page.waitForTimeout(600);
      await shot(page, `${prefix}-02-review`);
      const answer = page.getByRole("button", { name: "Show the answer" });
      if (await answer.isVisible().catch(() => false)) {
        await answer.click();
        await shot(page, `${prefix}-03-review-answer`);
      }
      const options = page.getByRole("button", { name: "Review options" });
      if (await options.isVisible().catch(() => false)) {
        await options.click();
        await shot(page, `${prefix}-03-review-options`);
        await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
      }
      const words = page.getByRole("button", { name: /^Word exercises/u });
      if (await words.isVisible().catch(() => false)) {
        await words.click();
        await page.waitForTimeout(400);
        await shot(page, `${prefix}-06-exercise`);
        await page.getByRole("button", { name: "Show the answer" }).click();
        await shot(page, `${prefix}-07-exercise-answer`);
        await page.goto("/review");
      }
      const start = page.getByRole("button", { name: "Start review" });
      if (await start.isVisible().catch(() => false)) {
        await start.click();
        await expect(page.locator(".player")).toBeVisible({ timeout: 15_000 });
        await shot(page, `${prefix}-08-review-lesson-listen`);
        await page.locator(".stage-cycle").getByRole("button", { name: "Read", exact: true }).click();
        await shot(page, `${prefix}-09-review-lesson-check`);
        const sentences = await page.locator(".progress span").count();
        for (let index = 1; index < sentences; index++) await press(page, "Next");
        await press(page, "Play");
        await expect(page.locator(".review-complete")).toBeVisible({ timeout: 20_000 });
        await shot(page, `${prefix}-10-review-complete`);
      }
      await page.goto("/new");
      await page.waitForTimeout(400);
      await shot(page, `${prefix}-04-new-lesson`);
      const more = page.getByRole("button", { name: "More options" });
      if (await more.isVisible().catch(() => false)) {
        await more.click();
        await shot(page, `${prefix}-05-new-lesson-more`);
      } else {
        await page.goto("/new?practice");
        await page.waitForTimeout(400);
        await shot(page, `${prefix}-05-new-practice`);
      }
      await context.close();
    });
  }
}
