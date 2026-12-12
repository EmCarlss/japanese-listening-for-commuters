import { expect, type Page, test } from "@playwright/test";
import { createAndOpenLesson, signIn } from "./helpers.ts";

// Images during first listening, with the mock planner and provider: prepared only on request, shown only where the
// plan says they help, disclosed as what they are, withdrawn after reading, available again on request, and recorded
// as the condition of the first listening. Nothing of the sentence is revealed by them.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, uiLanguage: "en", autoplay: false }));
  });
});

async function unitEvents(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("japanese-listening");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const values = await new Promise<Record<string, unknown>[]>(resolve => {
      const request = db.transaction("evidence").objectStore("evidence").getAll();
      request.onsuccess = () => resolve(request.result as Record<string, unknown>[]);
    });
    db.close();
    return values.filter(item => item.subject === "unit");
  });
}

async function enableImages(page: Page, experiment = false) {
  await page.getByRole("button", { name: "Display", exact: true }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("switch", { name: /Images while listening/u }).click();
  // The comparison is chosen before any image is shown, so the first sentence's condition is recorded correctly.
  if (experiment) await sheet.getByRole("switch", { name: /Compare with and without images/u }).click();
  await sheet.getByRole("button", { name: "Prepare images for this lesson" }).click();
  await expect(sheet.getByText(/Images planned for \d+ of 10 sentences/u)).toBeVisible();
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
}

test("an image accompanies the first listening where the plan says it helps, disclosed, and is withdrawn after reading", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await page.locator(".mode-row").getByRole("button", { name: "Sentence", exact: true }).click();
  await expect(page.locator(".sentence-image")).toHaveCount(0);
  await enableImages(page);
  const figure = page.locator(".sentence-image");
  await expect(figure).toBeVisible();
  await expect(figure.locator("figcaption")).toHaveText("Mock illustration: a placeholder, not real content.");
  // The sentence itself stays hidden.
  expect(new Set(await page.locator(".japanese .word .glyphs").evaluateAll(items => items.map(item => getComputedStyle(item).color)))).toEqual(new Set(["rgba(0, 0, 0, 0)"]));
  await expect.poll(async () => (await unitEvents(page)).filter(item => item.kind === "image-shown").length).toBe(1);
  // Reading, then listening again: the image is withdrawn, and available on request.
  await page.locator(".mode-row").getByRole("button", { name: "Read", exact: true }).click();
  await expect(figure).toHaveCount(0);
  await page.locator(".mode-row").getByRole("button", { name: "Listen", exact: true }).click();
  await expect(figure).toHaveCount(0);
  await page.getByRole("button", { name: "Show image" }).click();
  await expect(figure).toBeVisible();
  await figure.getByRole("button", { name: "Hide image" }).click();
  await expect(figure).toHaveCount(0);
  // The next sentence is not one the mock plan marks as helpful: no image, no event.
  await page.locator(".transport-button", { hasText: "Next" }).dispatchEvent("pointerdown", { button: 0 });
  await expect(figure).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show image" })).toHaveCount(0);
});

test("the comparison withholds the image from some sentences, the same ones every time, and records which", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await page.locator(".mode-row").getByRole("button", { name: "Sentence", exact: true }).click();
  await enableImages(page, true);
  const next = page.locator(".transport-button", { hasText: "Next" });
  // The mock plan marks sentences 1, 4, 7 and 10 as helpful.
  for (let sentence = 1; sentence <= 10; sentence++) {
    if ((sentence - 1) % 3 === 0) {
      await expect.poll(async () => {
        const events = (await unitEvents(page)).filter(item => item.kind === "image-shown" || item.kind === "image-withheld");
        return events.length;
      }).toBe(Math.floor((sentence - 1) / 3) + 1);
      const events = await unitEvents(page);
      // Events are stored by random id; their order is their time.
      const last = events.filter(item => item.kind === "image-shown" || item.kind === "image-withheld").sort((a, b) => String(a.at).localeCompare(String(b.at))).at(-1);
      await expect(page.locator(".sentence-image")).toHaveCount(last?.kind === "image-shown" ? 1 : 0);
    }
    if (sentence < 10) await next.dispatchEvent("pointerdown", { button: 0 });
  }
});
