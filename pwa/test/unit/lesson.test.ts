import { describe, expect, test } from "vitest";
import { labMaterial, materialAsOutput, materialText } from "../../shared/lab/material.ts";
import { adjacentStep, clampStep, isLesson, locate, sentenceStart, stepCount, unitTokens } from "../../shared/lesson/model.ts";
import { addDays, daysBetween, isDate, newsWindow } from "../../shared/lesson/settings.ts";
import { alignReading, checkSettings, checkSources, validateLesson } from "../../server/lesson/validate.ts";
import { lesson, output, settings, today } from "./fixtures.ts";

const validate = (overrides: Partial<Parameters<typeof validateLesson>[0]> = {}) => validateLesson({
  id: "11111111-1111-4111-8111-111111111111",
  createdAt: new Date().toISOString(),
  settings: settings(),
  output: output(3),
  sources: [],
  provenance: { generator: "test", promptVersion: "test", repaired: false },
  ...overrides,
});

describe("lesson validation (adapted from the plugin)", () => {
  test("every authored lab sentence passes validation and keeps its original Japanese", () => {
    const result = validate({ settings: settings({ sentenceCount: labMaterial.length }), output: { ...output(0), sentences: labMaterial.map(materialAsOutput) } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lesson.sentences.map(sentence => sentence.text)).toEqual(labMaterial.map(materialText));
    for (const sentence of result.lesson.sentences) {
      expect(sentence.phrases.map(phrase => phrase.tokens.map(token => token.text).join("")).join("")).toBe(sentence.text);
    }
  });

  test("units get stable, unique identities, and repeated words keep their own", () => {
    const first = lesson(3);
    const ids = first.sentences.flatMap(sentence => [sentence.id, ...sentence.phrases.flatMap(phrase => [phrase.id, ...phrase.tokens.map(token => token.id)])]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every(id => /^s\d+(p\d+([wx]\d+)?)?$/u.test(id))).toBe(true);
    expect(lesson(3)).toEqual({ ...first, createdAt: expect.any(String) });
  });

  test("a sentence may be a single phrase", () => {
    const single = labMaterial.findIndex(sentence => sentence.phrases.length === 1);
    const result = validate({ settings: settings({ sentenceCount: 1 }), output: { ...output(0), sentences: [materialAsOutput(labMaterial[single])] } });
    expect(result.ok && result.lesson.sentences[0].phrases.length).toBe(1);
  });

  test("phrases that do not rebuild the sentence exactly are rejected with the problem", () => {
    const broken = output(1);
    broken.sentences[0].phrases[1].text = broken.sentences[0].phrases[1].text.slice(1);
    const result = validate({ settings: settings({ sentenceCount: 1 }), output: broken });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.issues.join("\n")).toMatch(/join to/);
  });

  test("readings must be hiragana that fit the word's kana, and words need romaji and a meaning", () => {
    const broken = output(1);
    const tokens = broken.sentences[0].phrases[1].tokens as Record<string, unknown>[];
    // 長く: the reading must contain the written kana く. 続いた: readings are hiragana. 金融緩和: romaji and meaning.
    tokens[0] = { ...tokens[0], reading: "ながか" };
    tokens[1] = { ...tokens[1], reading: "ツヅイタ" };
    tokens[2] = { ...tokens[2], romaji: null, meaning: "  " };
    const result = validate({ settings: settings({ sentenceCount: 1 }), output: broken });
    const issues = !result.ok ? result.issues.join("\n") : "";
    expect(issues).toMatch(/reading: must be written in hiragana/);
    expect(issues).toMatch(/does not match the kana/);
    expect(issues).toMatch(/romaji: is required/);
    expect(issues).toMatch(/meaning: is required/);
  });

  test("the sentence count must match the request", () => {
    const result = validate({ settings: settings({ sentenceCount: 4 }), output: output(3) });
    expect(!result.ok && result.issues[0]).toMatch(/has 3 sentences, but 4 were requested/);
  });

  test("readings are placed over the characters they belong to", () => {
    expect(alignReading("見られる", "みられる")).toEqual([["見", "み"], ["られる"]]);
    expect(alignReading("引き上げる", "ひきあげる")).toEqual([["引", "ひ"], ["き"], ["上", "あ"], ["げる"]]);
    expect(alignReading("あり方", "ありかた")).toEqual([["あり"], ["方", "かた"]]);
    expect(alignReading("30分", "さんじゅっぷん")).toEqual([["30分", "さんじゅっぷん"]]);
    expect(alignReading("上の上", "うえのうえのうえ")).toEqual([["上の上", "うえのうえのうえ"]]);
    // Structure only: a reading that fits the kana is accepted whatever it says; correctness is the model's judgment.
    expect(alignReading("見る", "たべる")).toEqual([["見", "たべ"], ["る"]]);
    expect(alignReading("見る", "みた")).toBeUndefined();
  });
});

describe("settings and news sources", () => {
  test("settings are validated against the server clock and normalized", () => {
    const now = new Date();
    expect(checkSettings({ ...settings(), supportLanguage: "pt-br" }, now)).toEqual({ ok: true, settings: { ...settings(), supportLanguage: "pt-BR", learnerLevel: "intermediate" } });
    // A client from before schema 2 sends no learner level; the server supplies the default. An explicit level is kept.
    expect(checkSettings({ ...settings(), learnerLevel: "beginner" }, now)).toMatchObject({ ok: true, settings: { learnerLevel: "beginner" } });
    expect(checkSettings({ ...settings(), learnerLevel: "expert" }, now).ok).toBe(false);
    const japanese = checkSettings({ ...settings(), supportLanguage: "ja" }, now);
    expect(!japanese.ok && japanese.issues[0]).toMatch(/must not be Japanese/);
    const stale = checkSettings({ ...settings(), date: addDays(today(), -3) }, now);
    expect(!stale.ok && stale.issues[0]).toMatch(/current date/);
    const noTopic = checkSettings({ ...settings(), topic: "  " }, now);
    expect(!noTopic.ok && noTopic.issues[0]).toMatch(/topic: is required/);
    expect(checkSettings({ ...settings(), extra: true }, now).ok).toBe(false);
    expect(checkSettings({ ...settings(), sentenceCount: 21 }, now).ok).toBe(false);
  });

  test("news sources must be published inside the requested window", () => {
    const week = settings({ source: "week" });
    const source = { title: "t", publisher: "p", url: "https://example.org/a", published: today() };
    expect(checkSources(week, [source])).toEqual([]);
    expect(checkSources(week, [{ ...source, published: addDays(today(), -9) }])[0]).toMatch(/outside the requested window/);
    expect(checkSources(week, [{ ...source, url: "javascript:alert(1)" }])[0]).toMatch(/web address/);
    expect(checkSources(week, [])[0]).toMatch(/at least one verified report/);
    expect(checkSources(settings(), [])).toEqual([]);
  });

  test("news windows follow the learner's date", () => {
    expect(newsWindow("today", "2026-12-11")).toEqual({ from: "2026-12-11", to: "2026-12-11" });
    expect(newsWindow("japan", "2026-12-11")).toEqual({ from: "2026-12-05", to: "2026-12-11" });
    expect(newsWindow("topic", "2026-12-11")).toBeUndefined();
    expect(isDate("2026-02-30")).toBe(false);
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
  });
});

describe("lesson navigation (ported from the plugin)", () => {
  const value = lesson(3);
  test("phrase positions cover every phrase in order", () => {
    const total = value.sentences.reduce((count, sentence) => count + sentence.phrases.length, 0);
    expect(stepCount(value)).toBe(total);
    expect(locate(value, 0).phrase.id).toBe("s1p1");
    expect(locate(value, total - 1).phrase.id).toBe(value.sentences.at(-1)?.phrases.at(-1)?.id);
    expect(() => locate(value, total)).toThrow(RangeError);
  });

  test("sentence mode moves a sentence at a time and lands on the first phrase", () => {
    const second = sentenceStart(value, 1);
    expect(adjacentStep(value, 1, "sentence", 1)).toBe(second);
    expect(adjacentStep(value, second + 1, "sentence", -1)).toBe(0);
    expect(adjacentStep(value, 0, "phrase", -1)).toBeUndefined();
    expect(adjacentStep(value, stepCount(value) - 1, "phrase", 1)).toBeUndefined();
  });

  test("units, restoring and structural checks", () => {
    expect(unitTokens(value, 0, "sentence").length).toBeGreaterThan(unitTokens(value, 0, "phrase").length);
    expect(clampStep(value, 999)).toBe(stepCount(value) - 1);
    expect(clampStep(value, "x")).toBe(0);
    expect(isLesson(value)).toBe(true);
    expect(isLesson({ id: "x", title: "x", sentences: [] })).toBe(false);
  });
});
