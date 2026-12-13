import { mkdirSync } from "node:fs";
import { type Browser, devices, expect, type Page, test } from "@playwright/test";
import { signIn } from "./helpers.ts";

// The Mini-stories tab and a story lesson for visual inspection: iPhone 14 Pro, a 360 px phone, a tablet and a
// desktop, in light and dark appearance. Run with
//   npm run screenshots -- stories-screens      (or STORY_SHOTS=<folder> for another folder)
// Images go to docs/standalone-pwa/screenshots/phase7-after; Discover before Mini-stories is in phase6-after.

const out = `../docs/standalone-pwa/screenshots/${process.env.STORY_SHOTS ?? "phase7-after"}`;

type Size = { name: string; options: Parameters<Browser["newContext"]>[0] };

const sizes: Size[] = [
  { name: "iphone", options: { ...devices["iPhone 14 Pro"], deviceScaleFactor: 2 } },
  { name: "narrow", options: { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
  { name: "tablet", options: { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true } },
  { name: "desktop", options: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 } },
];

const shot = async (page: Page, name: string, fullPage = false) => {
  await page.waitForTimeout(400);
  mkdirSync(out, { recursive: true });
  await page.screenshot({ path: `${out}/${name}.png`, fullPage });
};

for (const theme of ["light", "dark"] as const) {
  for (const size of sizes) {
    test(`story screens, ${size.name}, ${theme}`, async ({ browser, baseURL }) => {
      test.setTimeout(180_000);
      const context = await browser.newContext({ ...size.options, baseURL, locale: "en-GB", timezoneId: "Europe/Stockholm" });
      const page = await context.newPage();
      await page.addInitScript(value => {
        const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
        localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, theme: value, uiLanguage: "en", autoplay: false, supportLanguage: "en" }));
      }, theme);
      const prefix = `${size.name}-${theme}`;
      await signIn(page);
      await page.getByRole("tab", { name: "Mini-stories", exact: true }).click();
      await shot(page, `${prefix}-01-stories-empty`);
      await page.getByRole("button", { name: "New suggestions", exact: true }).first().click();
      await expect(page.locator(".catalog-row").first()).toBeVisible({ timeout: 15_000 });
      await page.getByRole("button", { name: "Dismiss" }).click();
      // Ready, in progress and not prepared side by side.
      const rows = page.locator(".catalog-row");
      await rows.nth(1).locator("button").click();
      await expect(rows.nth(1)).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
      await rows.nth(3).locator("button").click();
      await expect(rows.nth(3)).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
      await rows.nth(3).locator("button").click();
      await expect(page.locator(".japanese")).toBeVisible();
      for (let index = 0; index < 13; index++) await page.locator(".transport").getByRole("button", { name: "Next", exact: true }).dispatchEvent("pointerdown", { button: 0 });
      await page.waitForTimeout(300);
      await shot(page, `${prefix}-04-story-player`);
      await page.goBack();
      await expect(rows.nth(3)).toHaveAttribute("data-state", "in-progress");
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot(page, `${prefix}-02-stories`);
      await shot(page, `${prefix}-03-stories-full`, true);
      await page.locator(".scope-bar button[aria-pressed]").nth(2).click();
      await shot(page, `${prefix}-05-stories-genre`);
      await page.locator(".scope-bar button[aria-pressed]").first().click();
      await page.getByRole("button", { name: "Titles in Japanese" }).click();
      await shot(page, `${prefix}-06-stories-japanese`);
      await page.getByRole("button", { name: "Titles in Japanese" }).click();
      await page.getByRole("tab", { name: "News", exact: true }).click();
      await shot(page, `${prefix}-07-news-tab`);
      await context.close();
    });
  }
}
