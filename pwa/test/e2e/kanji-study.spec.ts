import { expect, test, type Page } from "@playwright/test";
import { testPassword } from "../../playwright.config.ts";

async function openReview(page: Page) {
  await page.goto("/review");
  await page.locator("#password").fill(testPassword);
  await page.locator('button[type="submit"]').click();
  await expect(page.locator(".kc-entry")).toBeVisible();
}

test("a new learner can finish a silent session, resume a choice offline and export the schedule", async ({ page, context, browser, baseURL }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await openReview(page);
  const screen = page.locator(".kc-screen");
  const next = screen.locator(".kc-actions .primary");
  await page.locator(".kc-entry").click();
  await expect(screen.locator(".kc-glyph")).toHaveText("一");
  await screen.locator(".kc-tools .link-button").click();
  await expect(screen.locator(".kc-tools p")).toHaveText("one");
  await screen.locator(".kc-actions .link-button").click();
  await expect(page.getByRole("dialog").locator(".kc-example")).toHaveCount(3);
  await page.getByRole("dialog").locator(".sheet-header button").click();
  for (const char of "一二三四五") {
    await expect(screen.locator(".kc-glyph")).toHaveText(char);
    await next.click();
  }
  await expect(screen.locator(".kc-choices button")).toHaveCount(4);
  const pairs = new Map([["一", "いち"], ["二", "に"], ["三", "さん"], ["四", "よん"], ["五", "ご"]]);
  const reverse = new Map([...pairs].map(([char, kana]) => [kana, char]));
  const question = screen.locator(".kc-glyph");
  const correct = pairs.get(await question.innerText())!;
  const wrong = (await screen.locator(".kc-choices button span").allTextContents()).find(option => option !== correct)!;
  await screen.locator(".kc-choices button").filter({ hasText: wrong }).click();
  await expect(screen.locator("[data-result=wrong]")).toHaveText(wrong);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await expect(screen.locator("[data-result=right]")).toHaveText(correct);
  await expect(screen.locator("[data-result=wrong]")).toHaveText(wrong);
  await next.click();
  for (let i = 1; i < 10; i++) {
    await expect(screen.locator(".topbar-title p")).toHaveText(`Step ${6 + i} of 20`);
    const answer = (i < 5 ? pairs : reverse).get(await question.innerText())!;
    await screen.locator(".kc-choices button").filter({ hasText: answer }).click();
    await expect(screen.locator("[data-result=right]")).toHaveText(answer);
    await next.click();
  }
  for (let i = 0; i < 5; i++) {
    await expect(screen.locator(".topbar-title p")).toHaveText(`Step ${16 + i} of 20`);
    const answer = pairs.get(await question.innerText())!;
    await expect(screen.locator(".kc-kana, .kc-choices, .kc-definition, .kc-tools")).toHaveCount(0);
    if (i === 0) {
      await screen.getByRole("button", { name: "Show a hint" }).click();
      await expect(screen.locator(".kc-definition")).toBeVisible();
    }
    await next.click();
    await expect(screen.locator(".kc-kana")).toHaveText(answer);
    await screen.locator('[data-answer="knew"]').click();
  }
  await expect(screen.locator(".kc-empty")).toContainText("Practised 5 of 100 kanji");
  await expect(screen.locator(".kc-empty")).toContainText("Next review");
  await context.setOffline(false);
  await page.goto("/words");
  const file = page.waitForEvent("download");
  await page.locator(".words-tools button").first().click();
  const download = await file;
  const backup = JSON.parse((await import("node:fs")).readFileSync(await download.path(), "utf8"));
  expect(Object.keys(backup.kanji.cards)).toHaveLength(5);
  expect(backup.kanji.cards["一"].lastAssisted).toBe(true);
  expect(backup.kanji.state.session).toBeNull();
  expect(backup.lexemes).toHaveLength(0);
  const other = await browser.newPage({ baseURL });
  try {
    await openReview(other);
    await other.goto("/words");
    await other.locator('input[type="file"]').setInputFiles(await download.path());
    await expect(other.locator(".words-message")).toContainText("Kanji in backup: 5");
    await other.goto("/review");
    await expect(other.locator(".kc-entry")).toContainText("0 new");
  } finally {
    await other.close();
  }
  expect(backup.evidence.filter((e: { kind: string }) => e.kind === "review")).toHaveLength(5);
});

test("Swedish course options, browse and resume at narrow width", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("jlc:prefs", JSON.stringify({ uiLanguage: "sv", supportLanguage: "sv" })));
  await page.setViewportSize({ width: 320, height: 640 });
  await openReview(page);
  await page.locator(".kc-entry").click();
  await page.getByRole("button", { name: "Översättning", exact: true }).click();
  await expect(page.locator(".kc-tools p")).toHaveText("ett");
  await page.getByRole("button", { name: "Kanjiinställningar" }).click();
  await page.getByRole("button", { name: "−", exact: true }).click();
  await expect(page.locator(".stepper output")).toHaveText("4");
  await page.locator(".kc-browse").click();
  await expect(page.locator(".kc-grid button")).toHaveCount(100);
  await page.getByRole("dialog").locator(".sheet-header button").click();
  await page.locator(".kc-actions .primary").click();
  await expect(page.locator(".kc-glyph")).toHaveText("二");
  await page.locator(".kc-screen .topbar button").first().click();
  await expect(page.locator(".kc-entry")).toContainText("Fortsätt");
  await page.locator(".kc-entry").click();
  await expect(page.locator(".kc-glyph")).toHaveText("二");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("audio is opt-in and requests just the Japanese reading", async ({ page }) => {
  const speech: unknown[] = [];
  page.on("request", req => {
    if (req.url().endsWith("/api/speech")) speech.push(req.postDataJSON());
  });
  await openReview(page);
  await page.locator(".kc-entry").click();
  const button = page.locator(".kc-tools .icon-button");
  await expect(button).toBeVisible();
  expect(speech).toEqual([]);
  const response = page.waitForResponse(r => r.url().endsWith("/api/speech"));
  await button.click();
  expect((await response).ok()).toBe(true);
  expect(speech).toEqual([expect.objectContaining({ language: "ja", text: "いち", utterance: "word" })]);
});
