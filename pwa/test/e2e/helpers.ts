import { expect, type Page } from "@playwright/test";
import { testPassword } from "../../playwright.config.ts";

export async function signIn(page: Page) {
  await page.goto("/");
  await page.getByPlaceholder(/password|lösenord/i).fill(testPassword);
  await page.getByRole("button", { name: /sign in|logga in/i }).click();
  await expect(page.getByRole("heading", { name: /^(News|Nyheter)$/u })).toBeVisible();
}

/** Goes to one of the four destinations with the tab bar (phones) or the rail (wide screens), whichever is shown. */
export async function goTo(page: Page, destination: "Discover" | "Review" | "Lessons" | "Words") {
  await page.locator("nav.tabbar:visible, nav.rail:visible").first().getByRole("button", { name: destination, exact: true }).click();
}

/** Creates a mock lesson of one source from Lessons → New lesson, without opening it. */
export async function createLesson(page: Page, tile = "This week") {
  if (!(await page.locator("nav.tabbar:visible, nav.rail:visible").count())) await page.goto("/library");
  else await goTo(page, "Lessons");
  await page.getByRole("button", { name: "New lesson" }).click();
  await page.locator(".source-option", { hasText: tile }).click();
  await page.getByRole("button", { name: "Create lesson", exact: true }).click();
  await expect(page.getByRole("button", { name: "Open lesson" })).toBeVisible({ timeout: 15_000 });
}

/** Creates a mock lesson of one source from Lessons → New lesson and opens it. */
export async function createAndOpenLesson(page: Page, tile = "This week") {
  await createLesson(page, tile);
  await page.getByRole("button", { name: "Open lesson" }).click();
  await expect(page.locator(".japanese")).toBeVisible();
}

/** Change the persisted playback unit through the same Settings control the learner uses. */
export async function setPlaybackMode(page: Page, mode: "phrase" | "sentence") {
  await page.goto("/settings");
  await page.getByRole("group", { name: "Phrase or sentence" }).getByRole("button", { name: mode === "sentence" ? "Sentence" : "Phrase", exact: true }).click();
  await page.goBack();
  await expect(page.locator(".player")).toBeVisible();
}
