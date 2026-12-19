import { mkdirSync } from "node:fs";
import { type Browser, devices, expect, type Page, test } from "@playwright/test";
import { createAndOpenLesson, goTo, setPlaybackMode, signIn } from "./helpers.ts";

// Renders the app's screens and the learning cycle's states for visual review: iPhone 14 Pro, a narrow phone, a
// tablet and two desktop widths, in light and dark appearance. Run with npm run screenshots. Images go to
// docs/standalone-pwa/screenshots. Earlier versions are kept in screenshots/before for comparison.

const out = "../docs/standalone-pwa/screenshots";

type Size = { name: string; options: Parameters<Browser["newContext"]>[0] };

const sizes: Size[] = [
  { name: "iphone", options: { ...devices["iPhone 14 Pro"], deviceScaleFactor: 2 } },
  { name: "narrow", options: { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
  { name: "tablet", options: { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true } },
  { name: "desktop-1280", options: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 } },
  { name: "desktop-1512", options: { viewport: { width: 1512, height: 900 }, deviceScaleFactor: 1 } },
];

async function open(browser: Browser, size: Size, theme: "light" | "dark", baseURL: string) {
  const context = await browser.newContext({ ...size.options, baseURL });
  const page = await context.newPage();
  await page.addInitScript(value => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, theme: value, uiLanguage: "en" }));
  }, theme);
  return { context, page };
}

const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(350);
  const directory = test.info().project.name === "screenshots-chromium" ? "test-results/chromium-screens" : out;
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: `${directory}/${name}.png` });
};
const press = (page: Page, name: string) => page.locator(".transport").getByRole("button", { name, exact: true }).dispatchEvent("pointerdown", { button: 0 });
const word = (page: Page, text: string) => page.locator(".japanese .word", { hasText: text }).first();

/** The learning cycle on one sentence, in sentence mode. */
async function cycle(page: Page, prefix: string, all: boolean) {
  await setPlaybackMode(page, "sentence");
  await shot(page, `${prefix}-01-listen`);
  await press(page, "Play");
  await page.waitForTimeout(1400);
  await shot(page, `${prefix}-02-listen-highlight`);
  await page.waitForTimeout(6000);
  await word(page, "金融緩和").click();
  await page.waitForTimeout(700);
  await shot(page, `${prefix}-03-word-slowly`);
  await page.waitForTimeout(3000);
  const panel = page.locator(".listen-panel");
  await panel.getByRole("button", { name: "Reading", exact: true }).click();
  await shot(page, `${prefix}-03b-listen-reading`);
  if (all) {
    await panel.getByRole("button", { name: "English", exact: true }).click();
    await shot(page, `${prefix}-03c-listen-word-help`);
  }
  await panel.getByRole("button", { name: "Close" }).click();
  await page.locator(".stage-cycle").getByRole("button", { name: "Read", exact: true }).click();
  await shot(page, `${prefix}-04-read`);
  await word(page, "政策金利").click();
  await shot(page, `${prefix}-05-read-japanese-help`);
  await page.locator(".meaning-button").click();
  await shot(page, `${prefix}-06-read-meaning`);
  await page.getByRole("button", { name: "Analyze kanji" }).click();
  await shot(page, `${prefix}-06b-kanji`);
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  if (all) {
    await word(page, "示しました").click();
    await shot(page, `${prefix}-07-read-another-word`);
    await page.locator(".stage-actions").getByRole("button", { name: "Translation", exact: true }).click();
    await shot(page, `${prefix}-08-read-translation`);
  }
  await page.locator(".stage-cycle").getByRole("button", { name: "Listen again", exact: true }).click();
  await shot(page, `${prefix}-09-listen-again`);
}

for (const theme of ["light", "dark"] as const) {
  test(`phone screens in ${theme} appearance`, async ({ browser, baseURL }) => {
    test.setTimeout(180_000);
    const { context, page } = await open(browser, sizes[0], theme, baseURL as string);
    await page.goto("/");
    await shot(page, `${theme}-01-login`);
    await signIn(page);
    await shot(page, `${theme}-02-library-empty`);
    await createAndOpenLesson(page);
    await shot(page, `${theme}-10-player-phrase-listen`);
    await cycle(page, `${theme}-player`, true);
    await page.getByRole("button", { name: "Display", exact: true }).click();
    await shot(page, `${theme}-11-display-sheet`);
    await page.getByRole("button", { name: "Blur", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
    await press(page, "Next");
    await page.waitForTimeout(900);
    await shot(page, `${theme}-12-player-blur-veil`);
    await page.getByRole("button", { name: "Display", exact: true }).click();
    await page.getByRole("button", { name: "Shapes", exact: true }).click();
    await page.getByRole("dialog").getByRole("switch", { name: /Images while listening/u }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Prepare images for this lesson" }).click();
    await expect(page.getByRole("dialog").getByText(/Images planned/u)).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
    await press(page, "Next");
    await press(page, "Next");
    await expect(page.locator(".sentence-image")).toBeVisible();
    await shot(page, `${theme}-12b-listen-image`);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Lessons", exact: true })).toBeVisible();
    await shot(page, `${theme}-13-library`);
    await goTo(page, "Words");
    await page.locator(".word-item-main").first().click();
    await shot(page, `${theme}-14-difficult-words`);
    await page.goto("/new");
    await page.locator(".source-option", { hasText: "Your topic" }).click();
    await page.getByPlaceholder(/For example/).fill("The history of Japanese railways");
    await shot(page, `${theme}-15-new-lesson`);
    await page.goto("/review");
    await expect(page.getByRole("button", { name: "Start review" })).toBeVisible();
    await shot(page, `${theme}-15b-review`);
    await page.goto("/review/words");
    await expect(page.locator(".exercise")).toBeVisible();
    await shot(page, `${theme}-18-exercise-prompt`);
    await page.getByRole("button", { name: "Show the answer" }).click();
    await shot(page, `${theme}-19-exercise-answer`);
    await page.goto("/lab");
    await expect(page.getByRole("heading", { name: "Speech lab" })).toBeVisible();
    await page.locator(".punctuation-lab").scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, -80));
    await shot(page, `${theme}-16b-lab-punctuation`);
    await page.locator(".articulation-lab").scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, -80));
    await page.locator(".articulation-sample .sample").first().dispatchEvent("pointerdown", { button: 0 });
    await page.waitForTimeout(800);
    await shot(page, `${theme}-16-lab-articulation`);
    await page.goto("/settings");
    await expect(page.getByText(/Usage and costs/)).toBeVisible();
    await page.getByText("Slow word and spelling").scrollIntoViewIfNeeded();
    await shot(page, `${theme}-17-settings`);
    await context.close();
  });

  for (const size of sizes.slice(1)) {
    test(`${size.name} learning cycle in ${theme} appearance`, async ({ browser, baseURL }) => {
      test.setTimeout(120_000);
      const { context, page } = await open(browser, size, theme, baseURL as string);
      await signIn(page);
      await createAndOpenLesson(page);
      await cycle(page, `${theme}-${size.name}`, false);
      if (size.name.startsWith("desktop")) {
        await page.locator(".rail").getByRole("button", { name: "Lessons" }).click();
        await shot(page, `${theme}-${size.name}-library`);
      }
      await context.close();
    });
  }
}
