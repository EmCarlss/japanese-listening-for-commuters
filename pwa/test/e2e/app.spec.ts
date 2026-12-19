import { expect, type Page, test } from "@playwright/test";
import { testPassword } from "../../playwright.config.ts";
import { createAndOpenLesson, goTo, setPlaybackMode, signIn } from "./helpers.ts";

// Functional tests of the installed-app experience against the real server with mock providers. They verify
// behaviour and layout in Chromium and WebKit. They cannot hear audio or verify iOS-specific audio behaviour.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, uiLanguage: "en" }));
  });
});

const subtitle = (page: Page) => page.locator(".topbar-title p");
const mainButton = (page: Page) => page.locator(".transport-button.main");
const press = (page: Page, name: string) => page.locator(".transport").getByRole("button", { name, exact: true }).dispatchEvent("pointerdown", { button: 0 });

test("the API refuses unauthenticated requests and the app requires the password", async ({ page, request }) => {
  expect((await request.get("/api/catalog")).status()).toBe(401);
  expect((await request.post("/api/lessons", { data: {} })).status()).toBe(403);
  await page.goto("/");
  await page.getByPlaceholder("Password").fill("not the password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("That password is not correct.");
  await page.getByPlaceholder("Password").fill(testPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("tab", { name: "News", exact: true })).toBeVisible();
});

test("a lesson is created, opened and navigated phrase by phrase with audio", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await expect(subtitle(page)).toHaveText("Sentence 1 of 10 · Phrase 1 of 4");
  await press(page, "Play");
  await expect(mainButton(page)).toHaveAttribute("aria-label", "Stop");
  await expect(page.locator('.word[data-spoken="current"]')).toHaveCount(1);
  await press(page, "Next");
  await expect(subtitle(page)).toHaveText("Sentence 1 of 10 · Phrase 2 of 4");
  await press(page, "Previous");
  await expect(subtitle(page)).toHaveText("Sentence 1 of 10 · Phrase 1 of 4");
  await expect(mainButton(page)).toHaveAttribute("aria-label", /Replay|Play|Stop/);
});

test("switching listening mode keeps the position, and display settings never start audio", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  for (let index = 0; index < 5; index++) await press(page, "Next");
  await page.getByRole("button", { name: "Stop" }).dispatchEvent("pointerdown", { button: 0 }).catch(() => undefined);
  await expect(subtitle(page)).toHaveText("Sentence 2 of 10 · Phrase 2 of 5");
  await setPlaybackMode(page, "sentence");
  await expect(subtitle(page)).toHaveText("Sentence 2 of 10");
  await setPlaybackMode(page, "phrase");
  await expect(subtitle(page)).toHaveText("Sentence 2 of 10 · Phrase 2 of 5");
  await page.waitForTimeout(3500);
  await expect(mainButton(page)).not.toHaveAttribute("aria-label", "Stop");
  await page.getByRole("button", { name: "Display", exact: true }).click();
  await page.getByRole("button", { name: "Romaji", exact: true }).click();
  await page.getByRole("button", { name: "Blur", exact: true }).click();
  await page.getByRole("button", { name: "Very slow", exact: true }).last().click();
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  await page.locator(".stage-cycle").getByRole("button", { name: "Read", exact: true }).click();
  await page.locator(".stage-actions").getByRole("button", { name: "Translation", exact: true }).click();
  await expect(page.locator(".translation")).toBeVisible();
  await expect(mainButton(page)).not.toHaveAttribute("aria-label", "Stop");
});

test("rapid presses move exactly one step each and leave one playback", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await page.evaluate(() => {
    const next = [...document.querySelectorAll<HTMLButtonElement>(".transport-button")].find(button => button.getAttribute("aria-label") === "Next");
    for (let index = 0; index < 6; index++) next?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
  });
  await expect(subtitle(page)).toHaveText("Sentence 2 of 10 · Phrase 3 of 5");
  await expect(mainButton(page)).toHaveAttribute("aria-label", "Stop");
});

test("the position is restored after the app is reopened", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await press(page, "Next");
  await press(page, "Next");
  await expect(subtitle(page)).toHaveText("Sentence 1 of 10 · Phrase 3 of 4");
  await page.waitForTimeout(300);
  await page.goto("/");
  await expect(subtitle(page)).toHaveText("Sentence 1 of 10 · Phrase 3 of 4");
});

test("the playback unit persists and an older per-lesson choice is migrated", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await setPlaybackMode(page, "sentence");
  await expect(subtitle(page)).toHaveText("Sentence 1 of 10");
  await page.reload();
  await expect(subtitle(page)).toHaveText("Sentence 1 of 10");

  // Simulate preferences saved before listeningMode became global. The existing lesson still remembers its unit.
  await page.evaluate(() => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    delete prefs.listeningMode;
    localStorage.setItem("jlc:prefs", JSON.stringify(prefs));
  });
  await page.reload();
  await expect(subtitle(page)).toHaveText("Sentence 1 of 10");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}").listeningMode)).toBe("sentence");
});

test("pausing AI generation keeps saved lessons available and blocks new ones", async ({ page, baseURL }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  try {
    await page.goto("/settings");
    await expect(page.getByText("Usage and costs")).toBeVisible();
    await page.getByRole("switch", { name: "AI generation" }).click();
    await expect(page.getByRole("switch", { name: "AI generation" })).toHaveAttribute("aria-checked", "false");
    await page.goto("/");
    await expect(page.getByText("AI generation is paused in Settings.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeDisabled();
    await goTo(page, "Lessons");
    await page.getByRole("button", { name: /Continue/ }).click();
    await expect(page.locator(".japanese")).toBeVisible();
  } finally {
    // Leave the shared server as it was, whatever happened above.
    await page.request.post("/api/admin/ai", { data: { enabled: true }, headers: { origin: baseURL as string } });
  }
});

test("every control has an accessible name", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  for (const path of ["/", "/settings", "/lab", "/words"]) {
    if (path !== "/") await page.goto(path);
    await page.waitForTimeout(400);
    const unnamed = await page.evaluate(() =>
      [...document.querySelectorAll("button, [role=button], [role=switch], input, select")]
        .filter(element => {
          const label = element.getAttribute("aria-label") ?? element.getAttribute("aria-labelledby") ?? element.textContent?.trim() ?? "";
          const labelled = element.id && document.querySelector(`label[for="${element.id}"]`);
          return !label && !labelled && !element.closest("label") && (element as HTMLInputElement).type !== "radio";
        })
        .map(element => element.outerHTML.slice(0, 120))
    );
    expect(unnamed, path).toEqual([]);
  }
});

test("the speech lab runs a blinded comparison between two voices", async ({ page }) => {
  await signIn(page);
  await page.goto("/lab");
  await expect(page.locator(".voice-slot").first()).toBeVisible();
  await page.getByRole("button", { name: "Add voice" }).click();
  await page.locator(".voice-slot").nth(1).getByLabel("Voice", { exact: true }).selectOption("tone-high");
  await page.getByRole("button", { name: "Start a blind round" }).click();
  for (const sample of [1, 2]) {
    for (const criterion of ["naturalness", "pronunciation", "intelligibility"]) {
      await page.getByRole("group", { name: `${criterion}, sample ${sample}` }).getByRole("button", { name: String(sample + 2) }).click();
    }
  }
  await page.getByLabel("I would rather learn from this one").first().check();
  await page.getByRole("button", { name: "Reveal and save" }).click();
  await expect(page.locator("table.results").last()).toContainText("Low tone");
  await expect(page.locator("table.results").last()).toContainText("High tone");
});

test("saved lessons and previously played audio work offline", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "Playwright supports offline service-worker control only in Chromium.");
  await signIn(page);
  await createAndOpenLesson(page);
  await press(page, "Play");
  await expect(mainButton(page)).toHaveAttribute("aria-label", "Stop");
  await page.waitForTimeout(3500);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".japanese")).toBeVisible();
  await press(page, "Play");
  await expect(mainButton(page)).toHaveAttribute("aria-label", "Stop");
  await expect(page.locator(".status-line")).not.toHaveAttribute("data-tone", "error");
  await context.setOffline(false);
});

test("the bundled kanji and frequency data are precached and work offline", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "Playwright supports offline service-worker control only in Chromium.");
  await signIn(page);
  await createAndOpenLesson(page);
  await setPlaybackMode(page, "sentence");
  await page.evaluate(() => navigator.serviceWorker.ready);
  const names = await page.evaluate(async () => [...(await (await fetch("/sw.js")).text()).matchAll(/"(\/data\/[^"]+\.json)"/gu)].map(match => match[1]));
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".japanese")).toBeVisible();
  const files = await page.evaluate(async list => Promise.all(list.map(async name => ({ name, status: (await fetch(name)).status }))), names);
  expect(files.map(file => file.name.replace(/-[^/]*$/u, ""))).toEqual(["/data/frequency", "/data/kanji"]);
  expect(files.every(file => file.status === 200)).toBe(true);
  await page.locator(".stage-cycle").getByRole("button", { name: "Read", exact: true }).click();
  await page.locator(".japanese .word", { hasText: "政策金利" }).first().click();
  await page.getByRole("button", { name: "Analyze kanji" }).click();
  await expect(page.getByRole("dialog").locator(".kanji-glyph")).toHaveText("政");
  await context.setOffline(false);
});
