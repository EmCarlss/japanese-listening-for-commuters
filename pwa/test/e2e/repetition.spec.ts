import { expect, test, type Page } from "@playwright/test";
import { createAndOpenLesson, signIn } from "./helpers.ts";

async function open(page: Page) {
  await signIn(page);
  await createAndOpenLesson(page);
}

const main = (page: Page) => page.locator(".transport-button.main");
const status = (page: Page) => page.locator(".repeat-indicator");
const position = (page: Page) => page.locator(".player-top p");

async function setCount(page: Page, count: string) {
  await page.getByRole("button", { name: "Display", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Plays per phrase or sentence").selectOption(count);
  if (count !== "1") await dialog.getByLabel("Pause between plays").selectOption("1");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
}

test("manual play always replays the same phrase; an automatic series ends there too", async ({ page }) => {
  await open(page);
  const initial = await position(page).innerText();
  await expect(status(page)).toHaveCount(0);
  for (let i = 0; i < 2; i++) {
    await main(page).click();
    await expect(main(page)).toHaveAccessibleName("Stop");
    await expect(main(page)).toHaveAccessibleName("Replay", { timeout: 8000 });
    await expect(position(page)).toHaveText(initial);
  }
  await setCount(page, "2");
  await page.reload();
  await main(page).click();
  await expect(status(page)).toContainText("1 / 2");
  await expect(status(page)).toContainText("2 / 2", { timeout: 8000 });
  await expect(main(page)).toHaveAccessibleName("Replay", { timeout: 8000 });
  await expect(position(page)).toHaveText(initial);
});

test("stop during an infinite pause cancels the loop; only Next advances", async ({ page }) => {
  await open(page);
  const initial = await position(page).innerText();
  await setCount(page, "0");
  await main(page).click();
  await expect(status(page)).toHaveAttribute("data-waiting", "true", { timeout: 8000 });
  await expect(main(page)).toHaveAccessibleName("Stop");
  await main(page).click();
  await page.waitForTimeout(1400);
  await expect(main(page)).not.toHaveAccessibleName("Stop");
  await expect(position(page)).toHaveText(initial);
  await page.locator(".transport").getByRole("button", { name: "Next" }).click();
  await expect(position(page)).toContainText("Phrase 2 of 4");
  await expect(status(page)).toContainText("1 / ∞");
  await setCount(page, "1");
  await expect(main(page)).not.toHaveAccessibleName("Stop");
});

test("a double tap spells only the selected word in all stages, without revealing its meaning", async ({ page }) => {
  await open(page);
  const first = page.locator(".japanese .word").first();
  const purpose = page.locator(".beats-slot");
  for (const stage of ["Listen", "Read", "Listen again"]) {
    await page.locator(".stage-cycle").getByRole("button", { name: stage, exact: true }).click();
    await first.dblclick({ delay: 50 });
    await expect(purpose).toHaveAttribute("data-purpose", "spell");
    await expect(page.locator(".word-panel-meaning, .word-panel-meaning-line")).toHaveCount(0);
    if (stage !== "Read") await expect(page.locator('.word[data-visible="true"]')).toHaveCount(1);
    await page.locator(".japanese .word").nth(1).tap();
    await expect(purpose).toHaveAttribute("data-purpose", "slow-word");
    await page.locator(".word-panel .spell-button").click();
    await expect(purpose).toHaveAttribute("data-purpose", "spell");
    await page.locator(".word-panel").getByRole("button", { name: "Close", exact: true }).click();
  }
  await expect(page.locator(".gesture-hint")).toHaveCount(0);
});

test("Swedish player keeps the main button centred and controls readable at phone widths", async ({ page }) => {
  await open(page);
  await page.evaluate(() => localStorage.setItem("jlc:prefs", JSON.stringify({ uiLanguage: "sv" })));
  await page.reload();
  await expect(main(page)).toHaveAccessibleName("Spela");
  await expect(page.locator(".stage-cycle button")).toHaveCount(3);
  await expect(page.locator(".transport button")).toHaveCount(3);
  for (const width of [320, 360, 393, 430]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 700 });
    for (const stage of ["Lyssna", "Läs"]) {
      await page.locator(".stage-cycle").getByRole("button", { name: stage, exact: true }).click();
      const bounds = await main(page).boundingBox();
      expect(Math.abs(bounds!.x + bounds!.width / 2 - width / 2)).toBeLessThan(1);
      const issues = await page.locator(".controls button, .stage-cycle button").evaluateAll(buttons =>
        buttons.filter(b => b.clientHeight < 44 || b.scrollWidth > b.clientWidth + 1 ||
          b.getBoundingClientRect().right > innerWidth || b.getBoundingClientRect().bottom > innerHeight).map(b => b.textContent));
      expect(issues).toEqual([]);
      await page.locator(".japanese .word").first().tap();
      await expect(page.locator(".spell-button")).toBeVisible();
      const after = await main(page).boundingBox();
      expect(after?.y).toBe(bounds?.y);
      await page.locator(".word-panel").getByRole("button", { name: "Stäng", exact: true }).click();
    }
  }
});

test("two touch taps on a hidden neighbouring phrase spell the word and keep the current phrase", async ({ page }) => {
  await open(page);
  await page.locator(".stage-cycle").getByRole("button", { name: "Read", exact: true }).click();
  const neighbour = page.locator('.japanese .phrase[data-unit="false"] .word').first();
  const box = await neighbour.boundingBox();
  const tap = () => page.touchscreen.tap(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await tap();
  await tap();
  await expect(page.locator(".beats-slot")).toHaveAttribute("data-purpose", "spell");
  await expect(page.locator(".listen-panel .spell-button")).toBeVisible();
  await expect(position(page)).toContainText("Phrase 1 of 4");
  await expect(page.locator(".word-panel-meaning-line")).toHaveCount(0);
});
