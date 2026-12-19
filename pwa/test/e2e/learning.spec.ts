import { expect, type Page, test } from "@playwright/test";
import { createAndOpenLesson, setPlaybackMode, signIn } from "./helpers.ts";

// The listening-first learning cycle in a real browser, against the real server with mock providers: obscured text,
// word articulation, progressive Japanese-first assistance, the difficult-word collection, layout stability, shared
// state across mobile and desktop layouts, and older lessons. Audio is the mock voice: these tests verify behaviour,
// not how anything sounds.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, uiLanguage: "en" }));
  });
});

const cjk = /[぀-ヿ一-鿿]/u;
const words = (page: Page) => page.locator(".japanese .word");
const word = (page: Page, text: string) => page.locator(".japanese .word", { hasText: text }).first();
const stageButton = (page: Page, name: "Listen" | "Read") => page.locator(".stage-cycle").getByRole("button", { name, exact: true });
const press = (page: Page, name: string) => page.locator(".transport").getByRole("button", { name, exact: true }).dispatchEvent("pointerdown", { button: 0 });
const glyphColors = (page: Page) => page.locator(".japanese .word .glyphs").evaluateAll(elements => elements.map(element => getComputedStyle(element).color));
/**
 * Every word's box relative to the sentence, and the sentence's own size: layout, independent of scrolling. (The
 * stage may scroll to keep a selected word clear of the explanation below it on short screens; that is not a layout
 * change.)
 */
const boxes = (page: Page) => page.locator(".japanese").evaluate(paragraph => {
  const origin = paragraph.getBoundingClientRect();
  const round = (value: number) => Math.round(value * 10) / 10;
  return {
    sentence: [origin.width, origin.height].map(round),
    words: [...paragraph.querySelectorAll(".word")].map(element => {
      const rect = element.getBoundingClientRect();
      return [rect.x - origin.x, rect.y - origin.y, rect.width, rect.height].map(round);
    }),
  };
});

async function sentenceMode(page: Page) {
  await setPlaybackMode(page, "sentence");
}

test("a new sentence starts in listening, with its words in place but unreadable and unexposed", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await expect(page.locator(".player")).toHaveAttribute("data-stage", "listen");
  await expect(words(page)).toHaveCount(14);
  await expect(page.locator('.japanese .word[data-visible="true"]')).toHaveCount(0);
  expect(new Set(await glyphColors(page))).toEqual(new Set(["rgba(0, 0, 0, 0)"]));
  // Nothing in the accessibility tree, tooltips or labels gives the Japanese away; words are named by position.
  const snapshot = await page.locator(".stage-area").ariaSnapshot();
  expect(snapshot).not.toMatch(cjk);
  expect(snapshot).toContain("Word 1 of 14");
  await expect(page.locator(".stage-area [title]")).toHaveCount(0);
  expect(await page.locator(".japanese").evaluate(element => {
    const style = getComputedStyle(element.querySelector(".word") as Element) as CSSStyleDeclaration & { webkitUserSelect?: string };
    return style.userSelect || style.webkitUserSelect;
  })).toBe("none");
  await expect(page.locator(".assist [data-level]")).toHaveCount(0);
});

test("highlighting follows the audio and keeps the spoken word obscured", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await press(page, "Play");
  const current = page.locator('.japanese .word[data-spoken="current"]');
  await expect(current).toHaveCount(1);
  await expect(current).toHaveAttribute("data-visible", "false");
  expect(await current.locator(".glyphs").evaluate(element => getComputedStyle(element).color)).toBe("rgba(0, 0, 0, 0)");
  expect(await page.locator(".stage-area").ariaSnapshot()).not.toMatch(cjk);
});

test("tapping an obscured word reveals only it and its kana definition while playing it slowly", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await words(page).nth(7).click();
  await expect(words(page).nth(7)).toHaveAttribute("data-articulating", "true");
  await expect(page.locator(".beats span")).toHaveCount(7);
  // The selected word and its Japanese explanation appear on the first tap.
  await expect(page.locator(".listen-panel")).toBeVisible();
  await expect(page.locator('.japanese .word[data-peek="true"]')).toHaveCount(1);
  const definition = await page.locator(".listen-panel .word-panel-definition").innerText();
  expect(definition).toMatch(/[ぁ-ゖァ-ヴ]/u);
  expect(definition).not.toMatch(/[一-鿿A-Za-z]/u);
  await expect(page.locator(".listen-panel .word-panel-meaning-line")).toHaveCount(0);
  await expect(page.locator(".annotation")).toHaveCount(0);
  await expect(page.locator(".translation")).toHaveCount(0);
  await expect(page.locator(".player")).toHaveAttribute("data-stage", "listen");
  expect((await glyphColors(page)).filter(color => color !== "rgba(0, 0, 0, 0)")).toHaveLength(1);
  // The word controls name their target and act on it.
  await expect(page.locator(".word-panel-position")).toHaveText("Word 8/14");
  await expect(page.locator(".transport-button")).toHaveCount(3);
  await page.waitForTimeout(3000);
  await page.getByRole("button", { name: "Spell word 8 of 14, mora by mora" }).click();
  await expect(words(page).nth(7)).toHaveAttribute("data-articulating", "true");
  await expect(page.locator(".beats-slot")).toHaveAttribute("data-purpose", "spell");
});

test("one word can be investigated while listening: first tap reveals Japanese help, translation stays optional", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await sentenceMode(page);
  const before = await boxes(page);
  await words(page).nth(3).click();
  const panel = page.locator(".listen-panel");
  await expect(panel.getByRole("button", { name: "Show word" })).toHaveCount(0);
  // Exactly one word is readable: the selected one, in place; every other glyph stays transparent.
  await expect(page.locator('.japanese .word[data-visible="true"]')).toHaveCount(1);
  const shown = page.locator('.japanese .word[data-peek="true"]');
  await expect(shown).toHaveAttribute("aria-pressed", "true");
  expect(await shown.innerText()).toMatch(cjk);
  const colors = await glyphColors(page);
  expect(colors.filter(color => color !== "rgba(0, 0, 0, 0)")).toHaveLength(1);
  await expect(page.locator('.punct[data-visible="true"]')).toHaveCount(0);
  await expect(page.locator(".annotation")).toHaveCount(0);
  // Furigana and support-language meaning remain separate requests.
  await panel.getByRole("button", { name: "Reading", exact: true }).click();
  await expect(shown.locator(".annotation")).toHaveCount(1);
  await expect(page.locator(".annotation")).toHaveCount(1);
  await expect(panel.locator(".word-panel-definition")).toBeVisible();
  await panel.getByRole("button", { name: "English", exact: true }).click();
  await expect(panel.locator(".word-panel-meaning-line")).toBeVisible();
  await expect(page.locator(".player")).toHaveAttribute("data-stage", "listen");
  // Nothing moved.
  expect(await boxes(page)).toEqual(before);
  // Selecting another word conceals the first; Close restores full concealment.
  await words(page).nth(5).click();
  await expect(page.locator('.japanese .word[data-visible="true"]')).toHaveCount(1);
  await expect(words(page).nth(3)).not.toHaveAttribute("data-peek", "true");
  await expect(words(page).nth(5)).toHaveAttribute("data-peek", "true");
  await page.locator(".listen-panel").getByRole("button", { name: "Close" }).click();
  await expect(page.locator(".listen-panel")).toHaveCount(0);
  await expect(page.locator('.japanese .word[data-visible="true"]')).toHaveCount(0);
});

test("a phrase generated on its own is requested as a phrase, and its trailing punctuation is not sent to the voice", async ({ page }) => {
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem("jlc:prefs") ?? "{}");
    localStorage.setItem("jlc:prefs", JSON.stringify({ ...prefs, phraseAudio: "separate" }));
  });
  const sent: { text: string; utterance?: string; input?: string }[] = [];
  page.on("response", async response => {
    if (!response.url().endsWith("/api/speech") || response.request().method() !== "POST") return;
    const body = response.request().postDataJSON() as { text: string; utterance?: string };
    const result = await response.json().catch(() => ({})) as { input?: { text: string } };
    sent.push({ text: body.text, utterance: body.utterance, input: result.input?.text });
  });
  await signIn(page);
  await createAndOpenLesson(page);
  await press(page, "Play");
  await expect.poll(() => sent.some(item => item.utterance === "phrase" && /[、。]$/u.test(item.text))).toBe(true);
  const phrase = sent.find(item => item.utterance === "phrase" && /[、。]$/u.test(item.text));
  expect(phrase?.input).toBe(phrase?.text.replace(/[、。]$/u, ""));
});

test("reading reveals the sentence; the first tap gives only Japanese help, the card reveals the translation", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await sentenceMode(page);
  await stageButton(page, "Read").click();
  await expect(page.locator('.japanese .word[data-visible="false"]')).toHaveCount(0);
  expect((await glyphColors(page)).every(color => color !== "rgba(0, 0, 0, 0)")).toBe(true);
  await expect(page.locator(".annotation")).toHaveCount(0);

  const rate = word(page, "政策金利");
  await rate.click();
  await expect(rate.locator(".annotation")).toHaveText("せいさくきんり");
  await expect(page.locator(".annotation")).toHaveCount(1);
  await expect(page.locator(".word-panel-definition")).toContainText("決");
  await expect(page.locator(".word-panel")).not.toContainText("policy interest rate");
  await expect(page.locator(".word-panel")).not.toContainText("seisaku");
  await expect(page.locator(".word-panel-meaning")).toHaveCount(0);

  await page.locator(".meaning-button").click();
  await expect(page.locator(".word-panel-meaning")).toContainText("policy interest rate");
  await expect(page.locator(".word-panel-meaning")).toContainText("Added to difficult words");

  // Another word starts its own sequence: its translation does not appear by itself.
  await word(page, "方針").click();
  await expect(page.locator(".word-panel-meaning")).toHaveCount(0);
  await expect(page.locator(".word-panel-definition")).toContainText("考");
  // The furigana of the word asked about first stays above it.
  await expect(page.locator(".annotation")).toHaveCount(2);
});

test("revealed readings and switching between listening and reading never move a word", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await sentenceMode(page);
  const listening = await boxes(page);
  await stageButton(page, "Read").click();
  expect(await boxes(page)).toEqual(listening);
  for (const text of ["日本銀行", "金融緩和", "政策金利", "示しました"]) await word(page, text).click();
  await expect(page.locator(".annotation")).toHaveCount(4);
  expect(await boxes(page)).toEqual(listening);
  // Returning to a word shows the level it reached (1); the card reveals its translation.
  await word(page, "政策金利").click();
  await expect(page.locator(".word-panel-meaning")).toHaveCount(0);
  await page.locator(".meaning-button").click();
  await expect(page.locator(".word-panel-meaning")).toBeVisible();
  expect(await boxes(page)).toEqual(listening);
  await page.locator(".stage-cycle").getByRole("button", { name: "Listen again", exact: true }).click();
  expect(await boxes(page)).toEqual(listening);
  await expect(page.locator(".stage-cycle [aria-current=step]")).toHaveText("Listen again");
});

test("revealing a translation collects the word once, it survives a restart, and it can be removed", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await sentenceMode(page);
  await stageButton(page, "Read").click();
  const rate = word(page, "政策金利");
  // Hearing it and reading its Japanese definition do not make it difficult.
  await rate.click();
  await expect(rate).toHaveAttribute("data-articulating", "true");
  await page.goto("/words");
  await expect(page.locator(".word-item")).toHaveCount(0);
  await page.goBack();
  await sentenceMode(page);
  await stageButton(page, "Read").click();
  await rate.click();
  await page.locator(".meaning-button").click();
  await expect(page.locator(".word-panel-meaning")).toBeVisible();
  // The same occurrence again: no duplicate.
  await rate.click();
  await rate.click();
  await page.goto("/words");
  await expect(page.locator(".word-item")).toHaveCount(1);
  await expect(page.locator(".word-item")).toContainText("政策金利");
  await expect(page.locator(".word-item")).toContainText("policy interest rate");
  await expect(page.locator(".word-item")).toContainText("In 1 sentence");
  await page.reload();
  await expect(page.locator(".word-item")).toHaveCount(1);
  await page.locator(".word-item-main").click();
  await expect(page.locator(".context-sentence mark")).toHaveText("政策金利");
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.locator(".word-item")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".word-item")).toHaveCount(1);
});

test("the same word met in another lesson is one item with two contexts", async ({ page }) => {
  await signIn(page);
  for (const tile of ["This week", "Today"]) {
    // Back to the library within the app: a fresh load at / would reopen the last lesson.
    if (tile !== "This week") await page.getByRole("button", { name: "Back", exact: true }).click();
    await createAndOpenLesson(page, tile);
    await sentenceMode(page);
    await stageButton(page, "Read").click();
    await word(page, "方針").click();
    await page.locator(".meaning-button").click();
    await expect(page.locator(".word-panel-meaning")).toBeVisible();
  }
  await page.goto("/words");
  await expect(page.locator(".word-item")).toHaveCount(1);
  await expect(page.locator(".word-item")).toContainText("In 2 sentences");
});

test("resizing between phone and desktop layouts keeps the position, the open word and the playback", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await press(page, "Next");
  await sentenceMode(page);
  await stageButton(page, "Read").click();
  const rate = word(page, "政策金利");
  await rate.click();
  await page.locator(".meaning-button").click();
  await page.getByRole("button", { name: "Very slow", exact: true }).click();
  await expect(page.locator(".transport-button.main")).toHaveAttribute("aria-label", "Stop");
  const before = await page.locator(".topbar-title p").textContent();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator(".rail")).toBeVisible();
  await expect(page.locator(".topbar-title p")).toHaveText(before ?? "");
  await expect(page.locator(".player")).toHaveAttribute("data-stage", "read");
  await expect(page.locator(".word-panel-meaning")).toContainText("policy interest rate");
  await expect(page.locator(".transport-button.main")).toHaveAttribute("aria-label", "Stop");
  await page.setViewportSize({ width: 412, height: 839 });
  await expect(page.locator(".rail")).toBeHidden();
  await expect(page.locator(".word-panel-meaning")).toBeVisible();
  await expect(page.locator(".player")).toHaveAttribute("data-stage", "read");
});

test("desktop keyboard: L switches listening and reading, W plays the target word slowly, M spells it, H shows it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  await createAndOpenLesson(page);
  await page.locator("body").click({ position: { x: 5, y: 400 } });
  await page.keyboard.press("l");
  await expect(page.locator(".player")).toHaveAttribute("data-stage", "read");
  await page.keyboard.press("l");
  await expect(page.locator(".player")).toHaveAttribute("data-stage", "listen");
  // The assistance column explains what to do without revealing any Japanese while listening.
  expect(await page.locator(".assist").innerText()).not.toMatch(cjk);
  await page.keyboard.press("w");
  await expect(page.locator('.japanese .word[data-articulating="true"]')).toHaveAttribute("aria-label", "Word 1 of 14");
  await expect(page.locator(".beats-slot")).toHaveAttribute("data-purpose", "slow-word");
  await page.keyboard.press("m");
  await expect(page.locator(".beats-slot")).toHaveAttribute("data-purpose", "spell");
  await words(page).nth(2).click();
  await page.locator("body").click({ position: { x: 5, y: 400 } }).catch(() => undefined);
  await page.keyboard.press("h");
  await expect(page.locator('.japanese .word[data-peek="true"]')).toHaveCount(0);
  await page.keyboard.press("h");
  await expect(page.locator('.japanese .word[data-peek="true"]')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator('.japanese .word[data-visible="true"]')).toHaveCount(0);
});

test("rapid taps on words and controls never play two sounds at once, and the last tap wins", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await sentenceMode(page);
  const result = await page.evaluate(async () => {
    const diagnostics = (window as Window & { jlcDiagnostics?: { playing: () => number } }).jlcDiagnostics;
    if (!diagnostics) throw new Error("no diagnostics");
    const items = [...document.querySelectorAll<HTMLElement>(".japanese .word")];
    let max = 0;
    let running = true;
    const sample = () => {
      max = Math.max(max, diagnostics.playing());
      if (running) requestAnimationFrame(sample);
    };
    sample();
    const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
    for (let index = 0; index < 6; index++) {
      items[index].click();
      await wait(25);
    }
    document.querySelector(".transport-button.main")?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    await wait(40);
    items[3].click();
    let last: string | null | undefined;
    for (let index = 0; index < 120 && !last; index++) {
      await wait(10);
      last = document.querySelector('.japanese .word[data-peek="true"]')?.textContent;
    }
    await wait(600);
    running = false;
    return { max, last };
  });
  expect(result.max).toBeLessThanOrEqual(1);
  expect(result.last).toBe(await words(page).nth(3).textContent());
});

test("a lesson from before schema 2 still plays, shows furigana and its meaning, and never invents a definition", async ({ page }) => {
  await signIn(page);
  await createAndOpenLesson(page);
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("japanese-listening");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const all = await new Promise<Record<string, unknown>[]>(resolve => {
      const request = db.transaction("lessons").objectStore("lessons").getAll();
      request.onsuccess = () => resolve(request.result as Record<string, unknown>[]);
    });
    const legacy = structuredClone(all[0]) as Record<string, unknown> & { sentences: { phrases: { tokens: Record<string, unknown>[] }[] }[] };
    delete legacy.schemaVersion;
    delete legacy.learnerLevel;
    legacy.id = "legacy-lesson-v1";
    legacy.title = "Legacy lesson";
    for (const sentence of legacy.sentences) for (const phrase of sentence.phrases) for (const token of phrase.tokens) {
      for (const key of ["lemma", "lemmaReading", "pronunciation", "definition", "definitionKana", "pos"]) delete token[key];
    }
    await new Promise<void>(resolve => {
      const transaction = db.transaction("lessons", "readwrite");
      transaction.objectStore("lessons").put(legacy, legacy.id as string);
      transaction.oncomplete = () => resolve();
    });
  });
  await page.goto("/lesson/legacy-lesson-v1");
  await expect(page.locator(".player")).toHaveAttribute("data-stage", "listen");
  await words(page).nth(7).click();
  await expect(page.locator('.japanese .word[data-articulating="true"]')).toHaveCount(1);
  // Spelling needs the contextual pronunciation this lesson does not have: said, not guessed.
  await page.waitForTimeout(2500);
  await page.getByRole("button", { name: "Spell word 8 of 14, mora by mora" }).click();
  await expect(page.locator(".status-line")).toContainText("Spelling needs the word's pronunciation");
  await sentenceMode(page);
  await stageButton(page, "Read").click();
  const rate = word(page, "政策金利");
  await rate.click();
  await expect(rate.locator(".annotation")).toHaveText("せいさくきんり");
  await expect(page.locator(".word-panel-note")).toContainText("before Japanese explanations");
  await expect(page.locator(".word-panel-definition")).toHaveCount(0);
  await page.locator(".meaning-button").click();
  await expect(page.locator(".word-panel-meaning")).toContainText("policy interest rate");
  await page.goto("/words");
  await expect(page.locator(".word-item")).toContainText("政策金利");
});
