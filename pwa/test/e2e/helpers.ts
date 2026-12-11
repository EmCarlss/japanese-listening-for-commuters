import { expect, type Page } from "@playwright/test";
import { testPassword } from "../../playwright.config.ts";

export async function signIn(page: Page) {
  await page.goto("/");
  await page.getByPlaceholder(/password|lösenord/i).fill(testPassword);
  await page.getByRole("button", { name: /sign in|logga in/i }).click();
  await expect(page.getByRole("heading", { name: "Listening", exact: true })).toBeVisible();
}

/** Creates a mock lesson from the library's quick tiles and opens it. */
export async function createAndOpenLesson(page: Page, tile = "This week") {
  await page.locator(".quick-tile", { hasText: tile }).click();
  await expect(page.getByRole("button", { name: "Open lesson" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Open lesson" }).click();
  await expect(page.locator(".japanese")).toBeVisible();
}
