import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseLanguage, labels, languageName } from "../src/labels.ts";
import { geminids as lesson } from "../src/lesson/geminids.ts";
import {
  completedSentenceIndex,
  locate,
  phraseRomaji,
  phraseText,
  sentenceText,
  speechInstruction,
  speechRequest,
  stepCount,
  wordReading,
} from "../src/lesson/model.ts";

// Deterministic checks of lesson structure and logic. They do not evaluate the linguistic quality of the content.
const sentences = [
  "ふたご座流星群は、毎年12月に見られる流星群です。",
  "空の暗い場所では、たくさんの流れ星が見えることもあります。",
  "観察するときは、暖かい服を着て、空を広く見渡しましょう。",
];
const phrases = [
  ["ふたご座流星群は、", "毎年12月に", "見られる流星群です。"],
  ["空の暗い場所では、", "たくさんの流れ星が", "見えることもあります。"],
  ["観察するときは、", "暖かい服を着て、", "空を広く見渡しましょう。"],
];
const allPhrases = lesson.sentences.flatMap(sentence => sentence.phrases);
const allTokens = allPhrases.flatMap(phrase => phrase.tokens);
const words = allTokens.filter(token => token.kind === "word");
const kanji = /\p{Script=Han}/u;

test("phrases and words reconstruct the original Japanese sentences in order", () => {
  assert.deepEqual(lesson.sentences.map(sentenceText), sentences);
  assert.deepEqual(lesson.sentences.map(sentence => sentence.phrases.map(phraseText)), phrases);
});

test("every sentence, phrase and token has its own identity", () => {
  const ids = [...lesson.sentences, ...allPhrases, ...allTokens].map(item => item.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every(id => /^s\d+(p\d+([wx]\d+)?)?$/u.test(id)));
});

test("readings cover exactly the kanji segments and romaji is present", () => {
  for (const word of words) {
    assert.ok(word.segments.length > 0, word.id);
    for (const [text, reading] of word.segments) {
      if (kanji.test(text)) assert.match(reading ?? "", /^\p{Script=Hiragana}+$/u, word.id);
      else assert.equal(reading, undefined, word.id);
    }
    assert.match(word.romaji, /^[a-zāīūēō]+( [a-zāīūēō]+)*$/u, word.id);
  }
  for (const token of allTokens.filter(token => token.kind === "punctuation")) {
    assert.deepEqual([token.text, token.romaji], token.text === "、" ? ["、", ","] : ["。", "."]);
  }
  assert.equal(wordReading(words[0]), "ふたござりゅうせいぐん");
  assert.equal(phraseRomaji(allPhrases[0]), "futagoza ryūseigun wa,");
  assert.equal(phraseRomaji(allPhrases[8]), "sora o hiroku miwatashimashō.");
});

test("every support language has every translation and word meaning", () => {
  const languages = [...lesson.supportLanguages].sort();
  for (const localized of [
    lesson.title,
    ...lesson.sentences.map(sentence => sentence.translation),
    ...allPhrases.map(phrase => phrase.translation),
    ...words.map(word => word.meaning),
  ]) {
    assert.deepEqual(Object.keys(localized).sort(), languages);
    assert.ok(Object.values(localized).every(text => text.trim().length > 0));
  }
});

test("interface labels have the same complete keys in every support language", () => {
  const keys = Object.keys(labels.en).sort();
  for (const code of lesson.supportLanguages) {
    assert.ok(labels[code], code);
    assert.deepEqual(Object.keys(labels[code]).sort(), keys);
    assert.ok(Object.values(labels[code]).every(text => text.trim().length > 0));
  }
});

test("navigation visits every phrase once in lesson order and stops at the boundaries", () => {
  assert.equal(stepCount(lesson), 9);
  const visited = Array.from({ length: 9 }, (_, step) => locate(lesson, step));
  assert.deepEqual(visited.map(({ phrase }) => phraseText(phrase)), phrases.flat());
  assert.deepEqual(
    visited.map(({ sentenceIndex, phraseIndex }) => [sentenceIndex, phraseIndex]),
    [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [2, 0], [2, 1], [2, 2]],
  );
  assert.throws(() => locate(lesson, -1), RangeError);
  assert.throws(() => locate(lesson, 9), RangeError);
});

test("the completed sentence is the current one at its last phrase, otherwise the previous one", () => {
  assert.deepEqual(
    Array.from({ length: 9 }, (_, step) => completedSentenceIndex(lesson, step)),
    [undefined, undefined, 0, 0, 0, 1, 1, 1, 2],
  );
});

test("speech requests carry exactly the requested Japanese text after a fixed instruction", () => {
  assert.doesNotMatch(speechInstruction, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u);
  for (const text of [...phrases.flat(), ...sentences]) {
    assert.deepEqual(speechRequest(text), [{ type: "text", text: speechInstruction + text }]);
  }
});

test("the support language follows the host locale and otherwise the lesson's first language", () => {
  assert.equal(chooseLanguage(["en", "sv"], "sv-SE"), "sv");
  assert.equal(chooseLanguage(["en", "sv"], "en-GB"), "en");
  assert.equal(chooseLanguage(["en", "sv"], "ja-JP"), "en");
  assert.equal(chooseLanguage(["sv", "en"], "ja-JP"), "sv");
  assert.equal(chooseLanguage(["sv", "en"], "not a locale"), "sv");
  assert.equal(languageName("en"), "English");
  assert.equal(languageName("sv"), "svenska");
});
