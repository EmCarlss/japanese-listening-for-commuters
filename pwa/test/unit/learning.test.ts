import { describe, expect, test } from "vitest";
import type { ModelInfo } from "../../shared/api.ts";
import { defaultArticulation } from "../../shared/audio/articulation.ts";
import { type Lesson, locate, sentenceStart, type Word } from "../../shared/lesson/model.ts";
import {
  contextFor,
  exportVocabulary,
  mergeItems,
  parseVocabularyExport,
  recordInteraction,
  unmark,
  vocabularyIdentity,
} from "../../shared/vocabulary.ts";
import { migratePrefs } from "../../src/app/prefs.ts";
import { articulationPlan, articulationRequests } from "../../src/lesson/articulation.ts";
import { initialSession, listeningAgain, reduceSession, type SessionAction, unitStage } from "../../src/lesson/session.ts";
import { lesson } from "./fixtures.ts";

// The listening-first learning cycle, progressive word assistance, word articulation plans and the vocabulary model,
// all deterministic and tested without a browser.

const value = lesson(3);
const run = (actions: SessionAction[], start = initialSession(value)) => actions.reduce((state, action) => reduceSession(value, state, action), start);
const wordsOf = (sentence: Lesson["sentences"][number]) => sentence.phrases.flatMap(phrase => phrase.tokens.filter((token): token is Word => token.kind === "word"));

describe("listening first", () => {
  test("a new sentence starts in listening, with every phrase obscured", () => {
    const state = initialSession(value);
    expect(unitStage(value, state)).toBe("listen");
    expect(state.phrases).toEqual({});
    const next = run([{ type: "stage", stage: "read" }, { type: "mode", mode: "sentence" }, { type: "move", direction: 1 }]);
    expect(next.sentenceIndex).toBe(1);
    expect(unitStage(value, next)).toBe("listen");
    expect(next.phrases).toEqual({});
  });

  test("reading reveals the current unit only: the phrase in phrase mode, the sentence in sentence mode", () => {
    const phrase = run([{ type: "stage", stage: "read" }]);
    expect(phrase.phrases).toEqual({ s1p1: "read" });
    const sentence = run([{ type: "mode", mode: "sentence" }, { type: "stage", stage: "read" }]);
    expect(Object.keys(sentence.phrases)).toEqual(value.sentences[0].phrases.map(item => item.id));
  });

  test("listening again obscures the unit and remembers that it was read", () => {
    const state = run([{ type: "stage", stage: "read" }, { type: "stage", stage: "listen" }]);
    expect(unitStage(value, state)).toBe("listen");
    expect(listeningAgain(value, state)).toBe(true);
    expect(listeningAgain(value, initialSession(value))).toBe(false);
  });

  test("moving between phrases of one sentence keeps what was revealed; the position is never changed by the stage", () => {
    const state = run([{ type: "stage", stage: "read" }, { type: "move", direction: 1 }]);
    expect(state.step).toBe(1);
    expect(state.phrases).toEqual({ s1p1: "read" });
    expect(unitStage(value, state)).toBe("listen");
    const back = run([{ type: "move", direction: -1 }], state);
    expect(unitStage(value, back)).toBe("read");
    const toggled = run([{ type: "stage", stage: "listen" }, { type: "stage", stage: "read" }], back);
    expect(toggled.step).toBe(back.step);
  });

  test("the written translation belongs to reading and is hidden for listening again", () => {
    const state = run([{ type: "stage", stage: "read" }, { type: "translation" }, { type: "stage", stage: "listen" }]);
    expect(state.translationShown).toBe(false);
  });
});

describe("progressive word assistance", () => {
  const read = run([{ type: "stage", stage: "read" }]);
  const [first, second] = wordsOf(value.sentences[0]);

  test("first tap: Japanese help (level 1); second tap: the support-language meaning (level 2); third tap closes", () => {
    const one = run([{ type: "assist", wordId: first.id }], read);
    expect(one).toMatchObject({ selectedWordId: first.id, assist: { [first.id]: 1 } });
    const two = run([{ type: "assist", wordId: first.id }], one);
    expect(two.assist[first.id]).toBe(2);
    const closed = run([{ type: "assist", wordId: first.id }], two);
    expect(closed.selectedWordId).toBeUndefined();
    expect(closed.assist[first.id]).toBe(2);
  });

  test("each word progresses independently: another word's meaning never appears by itself", () => {
    const state = run([{ type: "assist", wordId: first.id }, { type: "assist", wordId: first.id }, { type: "assist", wordId: second.id }], read);
    expect(state).toMatchObject({ selectedWordId: second.id, assist: { [first.id]: 2, [second.id]: 1 } });
  });

  test("returning to a word shows the level it reached; the panel's button reveals the meaning only from level 1", () => {
    const state = run([{ type: "assist", wordId: first.id }, { type: "assist", wordId: second.id }, { type: "assist", wordId: first.id }], read);
    expect(state).toMatchObject({ selectedWordId: first.id, assist: { [first.id]: 1 } });
    expect(run([{ type: "reveal-meaning", wordId: first.id }], state).assist[first.id]).toBe(2);
    expect(run([{ type: "reveal-meaning", wordId: second.id }], state)).toBe(state);
  });

  test("assistance and selection belong to the sentence: a new sentence starts clean", () => {
    const state = run([{ type: "assist", wordId: first.id }, { type: "mode", mode: "sentence" }, { type: "move", direction: 1 }], read);
    expect(state.assist).toEqual({});
    expect(state.selectedWordId).toBeUndefined();
  });

  test("targeting a hidden word for articulation changes no assistance", () => {
    const state = run([{ type: "target", wordId: first.id }]);
    expect(state.selectedWordId).toBe(first.id);
    expect(state.assist).toEqual({});
  });
});

describe("word articulation plans", () => {
  const voice = { provider: "p", model: "m", voice: "v" };
  const timed: ModelInfo = { id: "m", label: "m", generatedSpeeds: ["natural", "slow", "very-slow"], alignment: true, unitPauses: true, estimatedUsdPer1kChars: 0 };
  const prefs = { speed: "slow", slowing: "generated", phraseAudio: "auto" } as const;
  const boj = lesson(1).sentences[0];
  const rate = wordsOf(boj).find(word => word.text === "政策金利") as Word;
  const plan = (overrides: Partial<Parameters<typeof articulationPlan>[0]> = {}) =>
    articulationPlan({ word: rate, sentence: boj, voice, model: timed, settings: defaultArticulation, prefs, ...overrides });

  test("mora by mora: one recording per spoken unit, exact pauses, then the natural word cut from the sentence", () => {
    const outcome = plan();
    if (!outcome.ok) throw new Error(outcome.reason);
    const clips = outcome.plan.parts.filter(part => part.kind === "clip");
    expect(clips.map(part => part.kind === "clip" && part.request.text)).toEqual(["せ", "え", "さ", "く", "き", "ん", "り"]);
    expect(outcome.plan.beats).toBe(7);
    const last = outcome.plan.parts.at(-1);
    expect(last).toMatchObject({ kind: "cut", tokenId: rate.id, sentence: { text: boj.text, speed: "slow" }, fallback: { text: "せーさくきんり", speed: "natural" } });
    expect(outcome.plan.parts.at(-2)).toEqual({ kind: "gap", ms: defaultArticulation.naturalPauseMs, beats: [] });
  });

  test("a geminate is a silent beat, not a spoken っ", () => {
    const nippon = wordsOf(boj)[0];
    const outcome = plan({ word: nippon });
    if (!outcome.ok) throw new Error(outcome.reason);
    const silent = outcome.plan.parts.find(part => part.kind === "gap" && part.beats.length > 0);
    expect(silent).toMatchObject({ kind: "gap", beats: [1] });
    expect(articulationRequests(outcome.plan).some(request => request.text.includes("っ"))).toBe(false);
  });

  test("identical units share one recording across words", () => {
    const a = plan();
    const b = plan({ word: wordsOf(boj).find(word => word.text === "金融緩和") as Word });
    if (!a.ok || !b.ok) throw new Error("expected plans");
    const key = (request: { text: string; speed: string }) => `${request.text}/${request.speed}`;
    const shared = articulationRequests(a.plan).filter(request => articulationRequests(b.plan).some(other => key(other) === key(request)));
    expect(shared.map(request => request.text)).toContain("き");
  });

  test("mora chant sends one units request built from the pronunciation; voices that cannot pause refuse it", () => {
    const outcome = plan({ technique: "mora-chant" });
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.plan.parts[0]).toMatchObject({ kind: "clip", request: { text: "せえさくきんり", form: { kind: "units", units: ["せ", "え", "さ", "く", "き", "ん", "り"] } } });
    expect(plan({ technique: "mora-chant", model: { ...timed, unitPauses: false } })).toEqual({ ok: false, reason: "FORM_UNSUPPORTED" });
  });

  test("slow word uses the slowest generated speed; stretched adds pitch-preserving rate", () => {
    const slow = plan({ technique: "slow-word" });
    const stretched = plan({ technique: "slow-word-stretched" });
    if (!slow.ok || !stretched.ok) throw new Error("expected plans");
    expect(slow.plan.parts[0]).toMatchObject({ kind: "clip", request: { text: "せーさくきんり", speed: "very-slow" }, rate: 1 });
    expect(stretched.plan.parts[0]).toMatchObject({ kind: "clip", rate: 0.75 });
  });

  test("the particle は is articulated as わ, from the pronunciation", () => {
    const wa = wordsOf(boj).find(word => word.text === "は") as Word;
    const outcome = plan({ word: wa });
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(articulationRequests(outcome.plan)[0].text).toBe("わ");
  });

  test("without timing the natural word is generated, never estimated from the sentence", () => {
    const outcome = plan({ model: { ...timed, alignment: false } });
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.plan.parts.at(-1)).toMatchObject({ kind: "clip", role: "natural", request: { text: "せーさくきんり" } });
  });

  test("an older lesson without a pronunciation gets only the continuous slow word from its reading", () => {
    const { pronunciation: _p, ...legacy } = rate;
    const outcome = plan({ word: legacy as Word });
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.plan).toMatchObject({ technique: "slow-word", basis: "reading" });
    expect(outcome.plan.parts[0]).toMatchObject({ request: { text: "せいさくきんり" } });
  });
});

describe("vocabulary identity and the difficult-word collection", () => {
  const boj = value.sentences[0];
  const words = wordsOf(boj);
  const word = (text: string) => words.find(item => item.text === text) as Word;
  const at = (iso: string) => new Date(iso);
  const context = (w: Word, iso = "2026-12-12T10:00:00.000Z", lessonValue = value) => contextFor(lessonValue, boj, w, at(iso));

  test("inflected forms of one lemma are one item; the identity is deterministic", () => {
    const shimeshita = word("示しました");
    expect(vocabularyIdentity(shimeshita)).toMatchObject({ id: "lemma:示す|しめす", basis: "lemma" });
    const other = { ...shimeshita, id: "s9p1w1", text: "示す", reading: "しめす", segments: [["示", "しめ"], ["す"]] } as Word;
    expect(vocabularyIdentity(other).id).toBe(vocabularyIdentity(shimeshita).id);
  });

  test("the same written form with different readings or meanings stays apart", () => {
    const base = word("日本銀行");
    const kyou = { ...base, text: "今日", reading: "きょう", lemma: "今日", lemmaReading: "きょう" };
    const konnichi = { ...base, text: "今日", reading: "こんにち", lemma: "今日", lemmaReading: "こんにち" };
    expect(vocabularyIdentity(kyou).id).not.toBe(vocabularyIdentity(konnichi).id);
    const kakeru = { ...base, text: "かける", reading: undefined, lemma: "掛ける", lemmaReading: "かける" };
    const kakeru2 = { ...kakeru, lemma: "欠ける" };
    expect(vocabularyIdentity(kakeru).id).not.toBe(vocabularyIdentity(kakeru2).id);
  });

  test("older lessons are identified by surface form and never merged with lemma items", () => {
    const { lemma: _l, lemmaReading: _r, ...legacy } = word("示しました");
    expect(vocabularyIdentity(legacy as Word)).toMatchObject({ id: "surface:示しました|しめしました", basis: "surface" });
  });

  test("only revealing the meaning makes a word difficult; listening and the Japanese definition are signals", () => {
    const w = word("政策金利");
    let item = recordInteraction(undefined, w, "pronunciation", context(w));
    item = recordInteraction(item, w, "definition", context(w));
    expect(item.difficult).toBe(false);
    expect(item.counts).toEqual({ pronunciation: 1, definition: 1, translation: 0 });
    item = recordInteraction(item, w, "translation", context(w, "2026-12-12T10:01:00.000Z"));
    expect(item).toMatchObject({ difficult: true, markedAt: "2026-12-12T10:01:00.000Z", counts: { translation: 1 } });
    expect(item.contexts[0]).toMatchObject({ surface: "政策金利", translation: "policy interest rate", language: "en", sentence: boj.text });
    expect(item.contexts[0].definition?.[0]).toEqual(["中央", "ちゅうおう"]);
  });

  test("repeated interactions with one occurrence add no duplicate; another occurrence adds an encounter", () => {
    const w = word("政策金利");
    let item = recordInteraction(undefined, w, "translation", context(w));
    item = recordInteraction(item, w, "translation", context(w));
    expect(item.encounters).toBe(1);
    expect(item.contexts).toHaveLength(1);
    const elsewhere = recordInteraction(item, w, "translation", context(w, "2026-12-13T09:00:00.000Z", { ...value, id: "other-lesson" }));
    expect(elsewhere.encounters).toBe(2);
    expect(elsewhere.contexts.map(entry => entry.lessonId)).toEqual(["other-lesson", value.id]);
    expect(elsewhere.firstSeenAt).toBe("2026-12-12T10:00:00.000Z");
    expect(elsewhere.lastSeenAt).toBe("2026-12-13T09:00:00.000Z");
  });

  test("removing keeps the history; importing is idempotent and merges by identity", () => {
    const w = word("方針");
    const item = recordInteraction(undefined, w, "translation", context(w));
    expect(unmark(item)).toMatchObject({ difficult: false, markedAt: null, counts: { translation: 1 } });
    const file = JSON.parse(JSON.stringify(exportVocabulary([item], at("2026-12-12T12:00:00Z"))));
    const parsed = parseVocabularyExport(file);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(mergeItems(item, parsed.items[0])).toEqual(mergeItems(mergeItems(item, parsed.items[0]), parsed.items[0]));
    expect(parseVocabularyExport({ format: "other" })).toMatchObject({ ok: false });
  });

  test("review state is ready for a future scheduler but schedules nothing", () => {
    const w = word("方針");
    expect(recordInteraction(undefined, w, "translation", context(w)).review).toEqual({ scheduler: null, state: "new", due: null, stability: null, difficulty: null, reps: 0, lapses: 0, lastReview: null });
  });
});

describe("preferences from earlier versions", () => {
  test("the reading aid becomes the reading guide, never defaulting to romaji", () => {
    expect(migratePrefs({ readingAid: "none" }).readingGuide).toBe("furigana");
    expect(migratePrefs({ readingAid: "romaji" }).readingGuide).toBe("romaji");
    expect(migratePrefs({}).readingGuide).toBe("furigana");
  });

  test("the text display gives way to the stages, keeping only the wish for highlighting", () => {
    expect(migratePrefs({ textDisplay: "full" }).highlight).toBe(false);
    expect(migratePrefs({ textDisplay: "progressive" }).highlight).toBe(true);
    expect(migratePrefs({ textDisplay: "hidden" })).not.toHaveProperty("textDisplay");
  });

  test("a continuous slow-word technique chosen before Slow word and Spell were separate becomes the Slow word source", () => {
    expect(migratePrefs({ articulation: { technique: "slow-word" } }).articulation).toMatchObject({ technique: "mora-clips", slowWord: "generated", units: "mora" });
    expect(migratePrefs({ articulation: { technique: "slow-word-stretched", units: "syllable" } }).articulation).toMatchObject({ technique: "mora-clips", slowWord: "generated", units: "syllable" });
    expect(migratePrefs({ articulation: { technique: "mora-chant" } }).articulation).toMatchObject({ technique: "mora-chant", slowWord: "context" });
    expect(migratePrefs({}).articulation).toMatchObject({ technique: "mora-clips", slowWord: "context" });
    expect(migratePrefs({ articulation: { technique: "unknown", slowWord: "nonsense" } }).articulation).toMatchObject({ technique: "mora-clips", slowWord: "context" });
  });
});

test("fixture sanity: the authored lesson has multi-phrase sentences", () => {
  expect(locate(value, sentenceStart(value, 0)).sentence.phrases.length).toBeGreaterThan(1);
});
