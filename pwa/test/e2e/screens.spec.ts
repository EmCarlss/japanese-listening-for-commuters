import { expect, type Page, test } from "@playwright/test";
import { createAndOpenLesson, signIn } from "./helpers.ts";

// Renders every major screen at iPhone 14 Pro size in light and dark appearance, for visual review. Run with
// npm run screenshots. Images go to docs/standalone-pwa/screenshots.

const out = "../docs/standalone-pwa/screenshots";

async function shot(page: Page, name: string) {
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${out}/${name}.png` });
}

for (const theme of ["light", "dark"] as const) {
  test(`screens in ${theme} appearance`, async ({ page }) => {
    await page.addInitScript(value => {
      const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
      localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, theme: value, uiLanguage: "en" }));
    }, theme);
    await page.goto("/");
    await shot(page, `${theme}-01-login`);
    await signIn(page);
    await shot(page, `${theme}-02-library-empty`);
    await createAndOpenLesson(page);
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await page.waitForTimeout(900);
    await shot(page, `${theme}-03-player-phrase-playing`);
    await page.waitForTimeout(2500);
    await page.locator(".word").nth(0).click();
    await shot(page, `${theme}-04-player-word-meaning`);
    await page.getByRole("button", { name: "Display", exact: true }).click();
    await shot(page, `${theme}-05-display-sheet`);
    await page.getByRole("button", { name: "Furigana", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
    await page.locator(".word").first().click();
    await expect(page.locator(".annotation")).toBeVisible();
    await shot(page, `${theme}-06-player-furigana`);
    await page.locator(".utility-row").getByRole("button", { name: "Sentence", exact: true }).click();
    await page.getByRole("button", { name: "Translation", exact: true }).click();
    await shot(page, `${theme}-07-player-sentence-translation`);
    await page.locator(".utility-row").getByRole("button", { name: "Phrase", exact: true }).click();
    await page.getByRole("button", { name: "Translation", exact: true }).click();
    await page.getByRole("button", { name: "Display", exact: true }).click();
    await page.getByRole("button", { name: "Hidden", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Next", exact: true }).dispatchEvent("pointerdown", { button: 0 });
    await page.waitForTimeout(600);
    await shot(page, `${theme}-07b-player-listen-first`);
    await page.getByRole("button", { name: "Display", exact: true }).click();
    await page.getByRole("button", { name: "Highlight", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Listening", exact: true })).toBeVisible();
    await shot(page, `${theme}-08-library`);
    await page.getByRole("button", { name: /Your topic/ }).click();
    await page.getByPlaceholder(/For example/).fill("The history of Japanese railways");
    await shot(page, `${theme}-09-new-lesson`);
    await page.goto("/lab");
    await expect(page.getByText("Speech lab")).toBeVisible();
    await page.locator(".sample").first().dispatchEvent("pointerdown", { button: 0 });
    await page.waitForTimeout(1200);
    await shot(page, `${theme}-10-lab`);
    await page.locator(".voice-slot").first().scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, -60));
    await shot(page, `${theme}-10b-lab-voices`);
    await page.locator(".waveform").scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, -140));
    await shot(page, `${theme}-10c-lab-alignment`);
    await page.goto("/settings");
    await expect(page.getByText(/Usage and costs/)).toBeVisible();
    await shot(page, `${theme}-11-settings`);
  });
}
