import { describe, expect, test } from "vitest";
import { activeTokenIndex, characterTimes, type CharAlignment, unitTiming } from "../../shared/audio/timing.ts";
import { lesson } from "./fixtures.ts";

function alignment(text: string, step = 0.1, start = 0.2): CharAlignment {
  const characters = Array.from(text);
  return { characters, starts: characters.map((_, index) => start + index * step), ends: characters.map((_, index) => start + (index + 1) * step) };
}

describe("alignment to tokens", () => {
  const sentence = lesson(1).sentences[0];

  test("an exact alignment maps every word and cuts phrases in the pauses between them", () => {
    const result = unitTiming(sentence.phrases, alignment(sentence.text), 6);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.timing.status).toBe("exact");
    const words = sentence.phrases.flatMap(phrase => phrase.tokens.filter(token => token.kind === "word"));
    expect(result.timing.tokens.map(token => token.tokenId)).toEqual(words.map(word => word.id));
    // 日本銀行 is the first four characters.
    expect(result.timing.tokens[0]).toMatchObject({ start: 0.2, end: expect.closeTo(0.6, 5) });
    const phrases = result.timing.phrases;
    expect(phrases[0].cutStart).toBeCloseTo(0.08, 5);
    for (let index = 1; index < phrases.length; index++) {
      expect(phrases[index].cutStart).toBeCloseTo(phrases[index - 1].cutEnd, 9);
      expect(phrases[index].cutStart).toBeGreaterThanOrEqual(phrases[index - 1].end);
      expect(phrases[index].cutStart).toBeLessThanOrEqual(phrases[index].start);
    }
    expect(phrases.at(-1)?.cutEnd).toBeLessThanOrEqual(6);
  });

  test("differences only in spacing or punctuation are mapped, and reported as mapped", () => {
    const text = sentence.text;
    const spoken = text.replaceAll("、", " ").replace("。", "");
    const result = unitTiming(sentence.phrases, alignment(spoken));
    expect(result.ok && result.timing.status).toBe("mapped");
  });

  test("normalized speech that no longer matches the written text is refused, never estimated", () => {
    const text = "東京から大阪までは、新幹線でおよそ2時間30分かかります。";
    const normalized = text.replace("2時間30分", "にじかんさんじゅっぷん");
    expect(characterTimes(text, alignment(normalized))).toMatchObject({ ok: false, reason: expect.stringMatching(/differ/) });
  });

  test("inconsistent alignment data is rejected", () => {
    expect(characterTimes("あい", { characters: ["あ", "い"], starts: [0], ends: [0.1, 0.2] }).ok).toBe(false);
    expect(characterTimes("あい", { characters: ["あ", "い"], starts: [0.5, 0.1], ends: [0.6, 0.2] }).ok).toBe(false);
    expect(characterTimes("あい", { characters: ["あ", "い"], starts: [0, Number.NaN], ends: [0.1, 0.2] }).ok).toBe(false);
  });

  test("the active word is the last one that has started, and stays through the pause after it", () => {
    const tokens = [{ tokenId: "a", start: 0.2, end: 0.5 }, { tokenId: "b", start: 0.8, end: 1 }];
    expect(activeTokenIndex(tokens, 0.1)).toBe(-1);
    expect(activeTokenIndex(tokens, 0.6)).toBe(0);
    expect(activeTokenIndex(tokens, 0.8)).toBe(1);
    expect(activeTokenIndex(tokens, 5)).toBe(1);
  });
});
