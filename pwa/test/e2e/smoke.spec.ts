import { expect, test } from "@playwright/test";
import { testPassword } from "../../playwright.config.ts";
import { goTo } from "./helpers.ts";

// A first launch with nothing stored on the device: sign in, open every screen, and fail on any uncaught page error,
// console error or paid request. The other specs also start from empty browser storage; this one only checks that
// the whole app opens cleanly before anything has been created.

test("with an empty local database every screen opens without errors and nothing paid is requested", async ({ page }) => {
  const errors: string[] = [];
  const paid: string[] = [];
  page.on("pageerror", error => errors.push(`page: ${error.message}`));
  page.on("console", message => {
    // The sign-in check before signing in answers 401 by design; any other console error fails the test.
    if (message.type() === "error" && !/status of 401/u.test(message.text())) errors.push(`console: ${message.text()}`);
  });
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && /^\/api\/(news|stories|lessons|speech|transcribe|learner|visuals)/u.test(path)) paid.push(path);
  });

  await page.addInitScript(() => {
    if (!localStorage.getItem("jlc:prefs")) localStorage.setItem("jlc:prefs", JSON.stringify({ uiLanguage: "en" }));
  });
  await page.goto("/");
  expect(await page.evaluate(async () => (await indexedDB.databases()).filter(db => db.name === "japanese-listening").length)).toBeLessThanOrEqual(1);
  await page.getByPlaceholder("Password").fill(testPassword);
  await page.getByRole("button", { name: "Sign in" }).click();

  // Discover: both tabs, empty.
  await expect(page.getByRole("tab", { name: "News", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("No news for Global yet. Refresh to look for recent stories.")).toBeVisible();
  await page.getByRole("tab", { name: "Mini-stories", exact: true }).click();
  await expect(page.getByText("Ask for suggestions to see short stories written for your level.")).toBeVisible();

  // The other destinations and secondary screens.
  await goTo(page, "Review");
  await expect(page.getByRole("heading", { name: "Review", exact: true })).toBeVisible();
  await goTo(page, "Lessons");
  await expect(page.getByRole("heading", { name: "Lessons", exact: true })).toBeVisible();
  await expect(page.getByText("Lessons you create are saved here and work offline.")).toBeVisible();
  await goTo(page, "Words");
  await expect(page.getByRole("heading", { name: "Difficult words", exact: true })).toBeVisible();
  for (const [path, heading] of [["/settings", "Settings"], ["/settings/news", "News"], ["/new", "New lesson"], ["/lab", "Speech lab"]] as const) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading, exact: true }).first()).toBeVisible();
  }
  await page.goto("/lesson/does-not-exist");
  await expect(page.getByText("This lesson is not on this device.")).toBeVisible();

  // The database exists now, at the current version, with every store.
  const database = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(resolve => {
      const request = indexedDB.open("japanese-listening");
      request.onsuccess = () => resolve(request.result);
    });
    const result = { version: db.version, stores: [...db.objectStoreNames].sort() };
    db.close();
    return result;
  });
  expect(database.version).toBe(7);
  expect(database.stores).toEqual(["audio", "audioIndex", "evidence", "examples", "exposures", "kv", "lessons", "lexemes", "news", "stories", "visuals"]);
  expect(errors).toEqual([]);
  expect(paid).toEqual([]);
});
