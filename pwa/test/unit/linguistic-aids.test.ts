import { describe, expect, it } from "vitest";
import { articulationUnits, moraRanges, speechKana } from "../../shared/audio/articulation.ts";
import { formatAnnotated, kanaDefinition, parseAnnotated } from "../../shared/lesson/annotated.ts";
import { moraCount, morae, moraVowel, toHiragana, toKatakana } from "../../shared/lesson/kana.ts";
import { checkAids, validateLesson } from "../../server/lesson/validate.ts";
import { lesson, output, settings } from "./fixtures.ts";

// Deterministic handling of linguistic information the model established: mora segmentation of pronunciations,
// articulation units, the annotated notation of simple Japanese definitions, and validation of the learning aids.

describe("mora segmentation", () => {
  it("keeps combined kana together and counts special morae separately", () => {
    expect(morae("キョー")).toEqual(["キョ", "ー"]);
    expect(morae("シャシン")).toEqual(["シャ", "シ", "ン"]);
    expect(morae("ガッコー")).toEqual(["ガ", "ッ", "コ", "ー"]);
    expect(morae("サンジュップン")).toEqual(["サ", "ン", "ジュ", "ッ", "プ", "ン"]);
    expect(morae("ティーシャツ")).toEqual(["ティ", "ー", "シャ", "ツ"]);
    expect(morae("ファイル")).toEqual(["ファ", "イ", "ル"]);
  });

  it("gives the 政策金利 example seven morae", () => {
    expect(morae("セーサクキンリ")).toEqual(["セ", "ー", "サ", "ク", "キ", "ン", "リ"]);
    expect(moraCount(toKatakana("せいさくきんり"))).toBe(7);
  });

  it("does not join a small kana onto a special mora", () => {
    expect(morae("ッャ")).toEqual(["ッ", "ャ"]);
  });

  it("converts between hiragana and katakana, keeping ー", () => {
    expect(toHiragana("セーサクキンリ")).toBe("せーさくきんり");
    expect(toKatakana("きょう")).toBe("キョウ");
    expect(toHiragana("ヴァ")).toBe("ゔぁ");
  });

  it("reads the vowel of a mora from its last kana", () => {
    expect(moraVowel("キョ")).toBe("オ");
    expect(moraVowel("セ")).toBe("エ");
    expect(moraVowel("ティ")).toBe("イ");
    expect(moraVowel("ン")).toBeUndefined();
  });
});

describe("articulation units", () => {
  it("mora policy: one unit per beat, long vowels as their vowel, geminates as silence", () => {
    const units = articulationUnits("セーサクキンリ", "mora");
    expect(units.map(unit => unit.spoken)).toEqual(["セ", "エ", "サ", "ク", "キ", "ン", "リ"]);
    expect(units.every(unit => unit.morae.length === 1)).toBe(true);
    const school = articulationUnits("ガッコー", "mora");
    expect(school.map(unit => [unit.spoken, unit.silent])).toEqual([["ガ", false], ["", true], ["コ", false], ["オ", false]]);
    expect(articulationUnits("トーキョー", "mora").map(unit => unit.spoken)).toEqual(["ト", "オ", "キョ", "オ"]);
  });

  it("syllable policy joins ー, ッ and ン to the syllable before", () => {
    expect(articulationUnits("セーサクキンリ", "syllable").map(unit => unit.spoken)).toEqual(["セー", "サ", "ク", "キン", "リ"]);
    expect(articulationUnits("ガッコー", "syllable").map(unit => unit.spoken)).toEqual(["ガッ", "コー"]);
    expect(articulationUnits("サンジュップン", "syllable").map(unit => unit.morae.length)).toEqual([2, 2, 2]);
  });

  it("keeps every mora exactly once in order under both policies", () => {
    for (const pronunciation of ["ニッポンギンコー", "チョサクケン", "コジンジョーホー", "エネルギー", "ワ"]) {
      for (const policy of ["mora", "syllable"] as const) {
        expect(articulationUnits(pronunciation, policy).flatMap(unit => unit.morae)).toEqual(morae(pronunciation));
      }
    }
  });

  it("speaks the particle は as わ because the pronunciation says so", () => {
    expect(articulationUnits("ワ", "mora").map(unit => speechKana(unit.spoken))).toEqual(["わ"]);
  });

  it("sends hiragana for native words and katakana for katakana words", () => {
    expect(speechKana("セーサクキンリ", "政策金利")).toBe("せーさくきんり");
    expect(speechKana("エネルギー", "エネルギー")).toBe("エネルギー");
    expect(speechKana("ワ", "は")).toBe("わ");
  });

  it("maps beats onto character ranges", () => {
    expect(moraRanges("きょう")).toEqual([{ from: 0, to: 2 }, { from: 2, to: 3 }]);
  });
});

describe("annotated simple Japanese", () => {
  it("parses readings after each kanji run", () => {
    const parsed = parseAnnotated("中央[ちゅうおう]銀行[ぎんこう]が決[き]める金利[きんり]。");
    expect(parsed).toEqual({
      ok: true,
      plain: "中央銀行が決める金利。",
      segments: [["中央", "ちゅうおう"], ["銀行", "ぎんこう"], ["が"], ["決", "き"], ["める"], ["金利", "きんり"], ["。"]],
    });
    if (parsed.ok) expect(formatAnnotated(parsed.segments)).toBe("中央[ちゅうおう]銀行[ぎんこう]が決[き]める金利[きんり]。");
    if (parsed.ok) expect(kanaDefinition(parsed.segments)).toBe("ちゅうおうぎんこうがきめるきんり。");
  });

  it("never invents a kana definition when an old lesson lacks a complete reading", () => {
    expect(kanaDefinition([["影響"]])).toBeUndefined();
    expect(kanaDefinition([["影響", "えいきょう"], ["をうける。"]])).toBe("えいきょうをうける。");
  });

  it("treats digits and kanji together as one run needing a reading", () => {
    expect(parseAnnotated("1時間[いちじかん]の半分[はんぶん]。").ok).toBe(true);
  });

  it("refuses kanji without readings, readings after kana and readings not in hiragana", () => {
    expect(parseAnnotated("中央銀行が決める。")).toMatchObject({ ok: false, reason: expect.stringContaining("中央銀行") });
    expect(parseAnnotated("決める[きめる]")).toMatchObject({ ok: false, reason: expect.stringContaining("directly after") });
    expect(parseAnnotated("金利[キンリ]")).toMatchObject({ ok: false, reason: expect.stringContaining("not hiragana") });
    expect(parseAnnotated("金利[きんり")).toMatchObject({ ok: false });
    expect(parseAnnotated("金利]")).toMatchObject({ ok: false });
  });

  it("accepts definitions written entirely in kana", () => {
    expect(parseAnnotated("だいたい。")).toEqual({ ok: true, plain: "だいたい。", segments: [["だいたい。"]] });
  });
});

describe("learning-aid validation", () => {
  const word = { text: "政策金利", reading: "せいさくきんり", romaji: "seisaku kinri", meaning: "policy rate", lemma: "政策金利", lemma_reading: "せいさくきんり", pronunciation: "セーサクキンリ", pos: "noun", definition_ja: "中央[ちゅうおう]銀行[ぎんこう]が決[き]める金利[きんり]。" };

  it("accepts complete aids and parses the definition", () => {
    const { aids, issues } = checkAids(word, word.reading);
    expect(issues).toEqual([]);
    expect(aids.lemma).toBe("政策金利");
    expect(aids.definition?.[0]).toEqual(["中央", "ちゅうおう"]);
    expect(aids.definitionKana).toBe("ちゅうおうぎんこうがきめるきんり。");
  });

  it("refuses a pronunciation whose mora count differs from the reading", () => {
    const { aids, issues } = checkAids({ ...word, pronunciation: "セサクキンリ" }, word.reading);
    expect(issues[0]).toMatchObject({ field: "pronunciation", message: expect.stringContaining("6 morae") });
    expect(aids.pronunciation).toBeUndefined();
    expect(aids.definition).toBeDefined();
  });

  it("checks the pronunciation of kana words against their written form", () => {
    expect(checkAids({ ...word, text: "は", reading: undefined, pronunciation: "ワ" }, undefined).issues).toEqual([]);
    expect(checkAids({ ...word, text: "は", reading: undefined, pronunciation: "ワワ" }, undefined).issues[0].field).toBe("pronunciation");
  });

  it("keeps or drops lemma and lemma reading together", () => {
    const { aids, issues } = checkAids({ ...word, lemma_reading: "セイサクキンリ" }, word.reading);
    expect(issues.map(issue => issue.field)).toEqual(["lemma_reading"]);
    expect(aids.lemma).toBeUndefined();
    expect(aids.lemmaReading).toBeUndefined();
  });

  it("refuses unknown parts of speech and overlong definitions", () => {
    expect(checkAids({ ...word, pos: "gerund" }, word.reading).issues[0].field).toBe("pos");
    expect(checkAids({ ...word, definition_ja: "あ".repeat(61) }, word.reading).issues[0].field).toBe("definition_ja");
  });

  it("validated lessons carry schema 2 aids for every authored word", () => {
    const words = lesson(7).sentences.flatMap(sentence => sentence.phrases.flatMap(phrase => phrase.tokens)).filter(token => token.kind === "word");
    expect(words.length).toBeGreaterThan(100);
    expect(words.every(item => item.definition && item.pronunciation && item.lemma && item.lemmaReading && item.pos)).toBe(true);
    expect(lesson(1).schemaVersion).toBe(2);
    expect(lesson(1).learnerLevel).toBe("intermediate");
  });

  it("reports aid problems for repair, and accepts them on the last attempt without the faulty aids", () => {
    const broken = output(1);
    const token = broken.sentences[0].phrases[0].tokens[0] as Record<string, unknown>;
    token.definition_ja = "日本のお金を出す銀行。";
    const request = { id: "x", createdAt: new Date().toISOString(), settings: settings({ sentenceCount: 1 }), output: broken, sources: [], provenance: { generator: "t", promptVersion: "t", repaired: false } };
    const first = validateLesson(request);
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.issues[0]).toContain("definition_ja");
    const last = validateLesson({ ...request, acceptAidIssues: true });
    expect(last.ok).toBe(true);
    if (last.ok) {
      const word0 = last.lesson.sentences[0].phrases[0].tokens[0];
      expect(word0.kind === "word" && word0.definition).toBeUndefined();
      expect(word0.kind === "word" && word0.pronunciation).toBe("ニッポンギンコー");
      expect(last.lesson.provenance.omittedAids).toBe(1);
      expect(last.omittedAids).toHaveLength(1);
    }
  });

  it("never accepts core problems, even on the last attempt", () => {
    const broken = output(1);
    broken.sentences[0].phrases[0].tokens[0].text = "日本";
    const result = validateLesson({ id: "x", createdAt: new Date().toISOString(), settings: settings({ sentenceCount: 1 }), output: broken, sources: [], provenance: { generator: "t", promptVersion: "t", repaired: false }, acceptAidIssues: true });
    expect(result.ok).toBe(false);
  });

  it("still validates lessons from models that return no aids at all, as repairable problems", () => {
    const bare = output(1);
    for (const phrase of bare.sentences[0].phrases) {
      for (const item of phrase.tokens as Record<string, unknown>[]) {
        for (const key of ["lemma", "lemma_reading", "pronunciation", "pos", "definition_ja"]) delete item[key];
      }
    }
    const request = { id: "x", createdAt: new Date().toISOString(), settings: settings({ sentenceCount: 1 }), output: bare, sources: [], provenance: { generator: "t", promptVersion: "t", repaired: false } };
    expect(validateLesson(request).ok).toBe(false);
    const accepted = validateLesson({ ...request, acceptAidIssues: true });
    expect(accepted.ok).toBe(true);
  });
});
