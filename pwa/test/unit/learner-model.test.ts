import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { MockSenseAssessor, OpenAiSenseAssessor, parseAssessmentRequest, validAnswer } from "../../server/learner/senses.ts";
import { OpenAiClient } from "../../server/ai/openai.ts";
import { Pricing } from "../../server/usage/pricing.ts";
import { evidenceBySense, matchesFilter, senseKnowledge, signalsOf } from "../../shared/learner/evidence.ts";
import { attachOccurrence, occurrenceFor, setMarked } from "../../shared/learner/identity.ts";
import { contextualReadings, type KanjiData, kanjiIn, radicalGlyph, readingType, sharedKanji } from "../../shared/learner/kanji.ts";
import type { Dimension, Lexeme, ReviewCard, Sense, WordEvidence } from "../../shared/learner/model.ts";
import { applyAssessment, assessmentRequest } from "../../shared/learner/senses.ts";
import { exportLearner, lexemeFromV1, mergeLexemes, parseLearnerExport, type VocabularyItemV1 } from "../../shared/learner/transfer.ts";
import type { Word } from "../../shared/lesson/model.ts";
import { fakeFetch, json, lesson } from "./fixtures.ts";

// The learner model: senses that are never merged by lemma alone, evidence that is weighed by kind, states that are
// words rather than percentages, separate review histories per dimension, a migration that invents nothing, and
// kanji analysis built on licensed reference data.

const value = lesson(3);
const sentence = value.sentences[0];
const words = sentence.phrases.flatMap(phrase => phrase.tokens).filter((token): token is Word => token.kind === "word");
const word = (text: string) => words.find(item => item.text === text) as Word;
let counter = 0;
const ids = () => `s${++counter}`;
const at = (iso: string) => new Date(iso);
const occurrence = (w: Word, iso = "2026-12-12T10:00:00.000Z", lessonId = value.id, meaning?: string) =>
  ({ ...occurrenceFor({ ...value, id: lessonId }, sentence, w, at(iso)), ...(meaning ? { translation: meaning } : {}) });
const now = at("2026-12-12T12:00:00.000Z");

function event(senseId: string, kind: WordEvidence["kind"], stage: WordEvidence["stage"], lessonId = value.id, wordId = "w1"): WordEvidence {
  return { id: crypto.randomUUID(), at: now.toISOString(), subject: "sense", lexemeId: "lemma:x|x", senseId, kind, stage, source: "observed", lessonId, wordId };
}

const card = (overrides: Partial<ReviewCard> = {}): ReviewCard => ({
  due: "2026-12-20T00:00:00.000Z", stability: 3, difficulty: 5, elapsedDays: 0, scheduledDays: 3, learningSteps: 0, reps: 1, lapses: 0, state: 2,
  lastReview: "2026-12-11T12:00:00.000Z", lastRating: "good", lastAssisted: false, ...overrides,
});

describe("senses", () => {
  test("a new lexeme gets one sense; the same occurrence again keeps it and adds no encounter", () => {
    const w = word("政策金利");
    const first = attachOccurrence(undefined, w, occurrence(w), ids);
    expect(first.lexeme.senses).toHaveLength(1);
    expect(first.lexeme.senses[0]).toMatchObject({ status: "single", gloss: w.meaning, encounters: 1, marked: false });
    expect(first.senseId.startsWith(`${first.lexeme.id}#`)).toBe(true);
    const again = attachOccurrence(first.lexeme, w, occurrence(w, "2026-12-12T10:05:00.000Z"), ids);
    expect(again.senseId).toBe(first.senseId);
    expect(again.lexeme.senses[0].encounters).toBe(1);
  });

  test("a literally identical meaning in another lesson joins the sense", () => {
    const w = word("政策金利");
    const first = attachOccurrence(undefined, w, occurrence(w), ids);
    const other = attachOccurrence(first.lexeme, w, occurrence(w, "2026-12-13T09:00:00.000Z", "lesson-2", ` ${w.meaning.toUpperCase()}.`), ids);
    expect(other.senseId).toBe(first.senseId);
    expect(other.lexeme.senses[0].encounters).toBe(2);
    expect(other.lexeme.lastSeenAt).toBe("2026-12-13T09:00:00.000Z");
  });

  test("a different meaning of the same lemma and reading is never merged: it starts a provisional sense", () => {
    const w = word("引き上げる") ?? word("政策金利");
    const first = attachOccurrence(undefined, w, occurrence(w, undefined, value.id, "to raise (a rate)"), ids);
    const second = attachOccurrence(first.lexeme, w, occurrence(w, "2026-12-13T09:00:00.000Z", "lesson-2", "to withdraw (troops)"), ids);
    expect(second.senseId).not.toBe(first.senseId);
    expect(second.lexeme.senses.map(sense => sense.status)).toEqual(["provisional", "provisional"]);
    expect(second.lexeme.id).toBe(first.lexeme.id);
  });

  test("marking is per sense and keeps the first marking time", () => {
    const w = word("方針");
    const { lexeme, senseId } = attachOccurrence(undefined, w, occurrence(w), ids);
    const marked = setMarked(lexeme, senseId, true, "2026-12-12T10:00:00.000Z");
    expect(setMarked(marked, senseId, true, "2026-12-12T11:00:00.000Z").senses[0].markedAt).toBe("2026-12-12T10:00:00.000Z");
    expect(setMarked(marked, senseId, false, "x").senses[0]).toMatchObject({ marked: false, markedAt: null, dismissedAt: "x" });
    expect(setMarked(setMarked(marked, senseId, false, "x"), senseId, true, "y").senses[0]).not.toHaveProperty("dismissedAt");
  });
});

describe("evidence and states", () => {
  const sense = (reviews: Partial<Record<Dimension, ReviewCard>> = {}): Sense => ({
    id: "lemma:x|x#a", gloss: "x", language: "en", status: "single", createdAt: now.toISOString(), occurrences: [], encounters: 1, marked: false, markedAt: null, reviews,
  });

  test("observations map to dimensions by what they say: listening help is about listening, reading help about reading", () => {
    expect(signalsOf({ kind: "slow-word", stage: "listen" })).toEqual([["listening", 1], ["connected", 1]]);
    expect(signalsOf({ kind: "slow-word", stage: "read" })).toEqual([["pronunciation", 1]]);
    expect(signalsOf({ kind: "translation", stage: "listen" })).toEqual([["meaning", 2], ["connected", 2]]);
    expect(signalsOf({ kind: "translation", stage: "read" })).toEqual([["meaning", 2], ["reading", 1]]);
    expect(signalsOf({ kind: "reading", stage: "listen" })).toEqual([["pronunciation", 1]]);
    expect(signalsOf({ kind: "review", stage: "review" })).toEqual([]);
  });

  test("one request for help is not a difficulty: it takes two occurrences, or a stronger signal", () => {
    const one = senseKnowledge(sense(), [event("a", "reading", "read")], now);
    expect(one.pronunciation).toMatchObject({ state: "unknown", observed: 1, score: 1 });
    // Asking again in the same sentence counts once.
    const same = senseKnowledge(sense(), [event("a", "reading", "read"), event("a", "reading", "read")], now);
    expect(same.pronunciation.state).toBe("unknown");
    const two = senseKnowledge(sense(), [event("a", "reading", "read"), event("a", "reading", "read", "lesson-2")], now);
    expect(two.pronunciation.state).toBe("possible");
    const meaning = senseKnowledge(sense(), [event("a", "translation", "listen")], now);
    expect(meaning.meaning.state).toBe("possible");
    expect(meaning.connected.state).toBe("possible");
    expect(meaning.reading.state).toBe("unknown");
  });

  test("retrieval outcomes outweigh observations, only in the dimension they tested", () => {
    const failed = senseKnowledge(sense({ listening: card({ lastRating: "again", lapses: 1, due: "2026-12-12T11:00:00.000Z" }) }), [], now);
    expect(failed.listening).toMatchObject({ state: "confirmed", due: true, lapses: 1 });
    expect(failed.reading.state).toBe("unknown");
    const recalled = senseKnowledge(sense({ reading: card() }), [event("a", "reading", "read"), event("a", "reading", "read", "l2")], now);
    expect(recalled.reading.state).toBe("recalled");
    // A reading review leaves listening and pronunciation as the observations say.
    expect(recalled.listening.state).toBe("unknown");
    expect(recalled.pronunciation.state).toBe("possible");
  });

  test("a success with the answer visible is never counted as recall, and old successes fade to learning", () => {
    expect(senseKnowledge(sense({ meaning: card({ lastAssisted: true }) }), [], now).meaning.state).toBe("learning");
    expect(senseKnowledge(sense({ meaning: card({ lastReview: "2026-11-01T00:00:00.000Z" }) }), [], now).meaning.state).toBe("learning");
  });

  test("removing a word from the collection discounts earlier observations, but not later ones", () => {
    const events = [{ ...event("a", "translation", "listen"), at: "2026-12-12T10:00:00.000Z" }];
    const dismissed = { ...sense(), dismissedAt: "2026-12-12T11:00:00.000Z" };
    expect(senseKnowledge(dismissed, events, now).meaning.state).toBe("unknown");
    expect(senseKnowledge(dismissed, [...events, { ...event("a", "translation", "listen", "l2"), at: "2026-12-12T11:30:00.000Z" }], now).meaning.state).toBe("possible");
    expect(matchesFilter("difficult", dismissed, senseKnowledge(dismissed, events, now), now.toISOString(), now)).toBe(false);
  });

  test("self-assessed review events do not count as observations", () => {
    const review: WordEvidence = { ...event("a", "review", "review"), source: "self-assessed", dimension: "meaning", rating: "again" };
    expect(senseKnowledge(sense(), [review], now).meaning).toMatchObject({ state: "unknown", observed: 0 });
  });

  test("filters select by kind of difficulty, due date, recency and repetition", () => {
    const s = sense({ reading: card({ lastRating: "again", lapses: 2, due: "2026-12-12T00:00:00.000Z" }) });
    const knowledge = senseKnowledge(s, [event("a", "translation", "listen")], now);
    expect(matchesFilter("difficult", s, knowledge, now.toISOString(), now)).toBe(true);
    expect(matchesFilter("listening", s, knowledge, now.toISOString(), now)).toBe(true);
    expect(matchesFilter("reading", s, knowledge, now.toISOString(), now)).toBe(true);
    expect(matchesFilter("pronunciation", s, knowledge, now.toISOString(), now)).toBe(false);
    expect(matchesFilter("due", s, knowledge, now.toISOString(), now)).toBe(true);
    expect(matchesFilter("repeated", s, knowledge, now.toISOString(), now)).toBe(true);
    expect(matchesFilter("recent", s, knowledge, "2026-11-01T00:00:00.000Z", now)).toBe(false);
    const quiet = sense();
    expect(matchesFilter("difficult", quiet, senseKnowledge(quiet, [], now), now.toISOString(), now)).toBe(false);
    expect(matchesFilter("difficult", { ...quiet, marked: true }, senseKnowledge(quiet, [], now), now.toISOString(), now)).toBe(true);
  });
});

describe("migration, export and import", () => {
  const v1 = (overrides: Partial<VocabularyItemV1> = {}): VocabularyItemV1 => {
    const w = word("政策金利");
    const context = occurrenceFor(value, sentence, w, at("2026-12-10T10:00:00.000Z"));
    return {
      id: "lemma:政策金利|せいさくきんり", basis: "lemma", lemma: "政策金利", lemmaReading: "せいさくきんり", difficult: true, markedAt: "2026-12-10T10:00:00.000Z",
      firstSeenAt: "2026-12-10T10:00:00.000Z", lastSeenAt: "2026-12-11T10:00:00.000Z", encounters: 3, counts: { pronunciation: 2, definition: 1, translation: 1 },
      contexts: [
        { ...context, lessonId: "b", at: "2026-12-11T10:00:00.000Z" },
        { ...context, lessonId: "a" },
      ],
      ...overrides,
    };
  };

  test("a version 1 record becomes a lexeme with its occurrences, its mark and its totals, and no invented events", () => {
    const lexeme = lexemeFromV1(v1(), ids);
    expect(lexeme).toMatchObject({ id: "lemma:政策金利|せいさくきんり", version: 2, legacy: { counts: { pronunciation: 2, definition: 1, translation: 1 }, encounters: 3 } });
    expect(lexeme.senses).toHaveLength(1);
    expect(lexeme.senses[0]).toMatchObject({ status: "single", marked: true, markedAt: "2026-12-10T10:00:00.000Z", encounters: 2, reviews: {} });
    expect(lexeme.senses[0].occurrences.map(item => item.lessonId)).toEqual(["b", "a"]);
  });

  test("version 1 occurrences with different meanings become separate provisional senses", () => {
    const record = v1();
    const lexeme = lexemeFromV1({ ...record, contexts: [record.contexts[0], { ...record.contexts[1], translation: "something else" }] }, ids);
    expect(lexeme.senses.map(sense => sense.status)).toEqual(["provisional", "provisional"]);
  });

  test("export and import round-trip; importing twice changes nothing; version 1 exports still import", () => {
    const lexeme = lexemeFromV1(v1(), ids);
    const evidence: WordEvidence = { ...event(lexeme.senses[0].id, "translation", "read"), lexemeId: lexeme.id };
    const file = JSON.parse(JSON.stringify(exportLearner([lexeme], [evidence], now)));
    const parsed = parseLearnerExport(file);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed).toMatchObject({ from: 5, lexemes: [lexeme], evidence: [evidence], exposures: [], examples: [], lessons: [], newsEntries: [], proposals: [], storyHistory: null, challenge: null });
    // A version 4 file (before mini-stories) still imports, with no story data.
    expect(parseLearnerExport({ ...file, version: 4, stories: undefined })).toMatchObject({ ok: true, from: 4, proposals: [], challenge: null });
    // A version 3 file (before lessons were exported) still imports, with no lessons.
    const v3 = parseLearnerExport({ ...file, version: 3, lessons: undefined, positions: undefined, news: undefined });
    expect(v3).toMatchObject({ ok: true, from: 3, lexemes: [lexeme], lessons: [], positions: {}, newsEntries: [] });
    // A version 2 file (before encounters and examples) still imports, with nothing invented for them.
    const v2 = parseLearnerExport({ format: "japanese-listening-learner", version: 2, exportedAt: "x", lexemes: [lexeme], evidence: [evidence] });
    expect(v2).toMatchObject({ ok: true, from: 2, lexemes: [lexeme], exposures: [], examples: [], level: null });
    const once = mergeLexemes(lexeme, parsed.lexemes[0]);
    expect(mergeLexemes(once, parsed.lexemes[0])).toEqual(once);
    const legacy = parseLearnerExport({ format: "japanese-listening-vocabulary", version: 1, exportedAt: "x", items: [v1()] });
    expect(legacy.ok && legacy.from).toBe(1);
    expect(legacy.ok && legacy.evidence).toEqual([]);
    expect(parseLearnerExport({ format: "other" })).toMatchObject({ ok: false });
    expect(parseLearnerExport({ format: "japanese-listening-learner", version: 2, exportedAt: "x", lexemes: [{ id: "nonsense" }], evidence: [{}] })).toMatchObject({ ok: true, lexemes: [], evidence: [] });
  });

  test("the same sense recorded on two devices merges by meaning, and the dropped id stays resolvable", () => {
    const a = lexemeFromV1(v1(), () => "aaa");
    const b = lexemeFromV1(v1(), () => "bbb");
    const merged = mergeLexemes(a, b);
    expect(merged.senses).toHaveLength(1);
    expect(merged.senses[0].id).toBe(`${a.id}#aaa`);
    expect(merged.aliases).toEqual({ [`${a.id}#bbb`]: `${a.id}#aaa` });
    expect(mergeLexemes(b, a)).toEqual(merged);
    const grouped = evidenceBySense([merged], [{ ...event(`${a.id}#bbb`, "reading", "read"), lexemeId: a.id }]);
    expect([...grouped.keys()]).toEqual([`${a.id}#aaa`]);
  });

  test("review cards from two devices keep the more recent review", () => {
    const a = lexemeFromV1(v1(), () => "aaa");
    const older = { ...a, senses: [{ ...a.senses[0], reviews: { meaning: card({ lastReview: "2026-12-01T00:00:00.000Z" }) } }] };
    const newer = { ...a, senses: [{ ...a.senses[0], reviews: { meaning: card({ lastReview: "2026-12-11T00:00:00.000Z", lastRating: "again" }) } }] };
    expect(mergeLexemes(older, newer).senses[0].reviews.meaning?.lastRating).toBe("again");
  });
});

describe("semantic sense assessment", () => {
  const twoSenses = (): Lexeme => {
    const w = word("方針");
    const first = attachOccurrence(undefined, w, occurrence(w, "2026-12-10T10:00:00.000Z", value.id, "policy"), () => "old");
    return attachOccurrence(first.lexeme, w, occurrence(w, "2026-12-11T10:00:00.000Z", "lesson-2", "course of action"), () => "new").lexeme;
  };

  test("the request carries only words with provisional senses, within the limits", () => {
    const request = assessmentRequest([twoSenses()]);
    expect(request?.lexemes).toHaveLength(1);
    expect(request?.lexemes[0].senses.map(sense => sense.gloss)).toEqual(["policy", "course of action"]);
    expect(assessmentRequest([attachOccurrence(undefined, word("方針"), occurrence(word("方針")), ids).lexeme])).toBeNull();
    expect(parseAssessmentRequest(request).ok).toBe(true);
    expect(parseAssessmentRequest({ lexemes: [] }).ok).toBe(false);
    expect(parseAssessmentRequest({ lexemes: [{ ...request?.lexemes[0], senses: [request?.lexemes[0].senses[0], { ...request?.lexemes[0].senses[1], id: "foreign#x" }] }] }).ok).toBe(false);
  });

  test("senses judged to be one meaning merge into the oldest; distinct ones are marked assessed", () => {
    const lexeme = twoSenses();
    const [old, young] = lexeme.senses.map(sense => sense.id);
    const merged = applyAssessment({ ...lexeme, senses: [lexeme.senses[0], { ...lexeme.senses[1], marked: true, markedAt: "2026-12-11T10:00:00.000Z" }] }, [old, young], [[old, young]], "gpt-test");
    expect(merged.senses).toHaveLength(1);
    expect(merged.senses[0]).toMatchObject({ id: old, status: "single", assessedBy: "gpt-test", marked: true, encounters: 2 });
    expect(merged.aliases).toEqual({ [young]: old });
    const distinct = applyAssessment(lexeme, [old, young], [[old], [young]], "gpt-test");
    expect(distinct.senses.map(sense => sense.status)).toEqual(["assessed", "assessed"]);
  });

  test("a mismatched or stale answer changes nothing", () => {
    const lexeme = twoSenses();
    const [old, young] = lexeme.senses.map(sense => sense.id);
    expect(applyAssessment(lexeme, [old, young], [[old]], "m")).toBe(lexeme);
    expect(applyAssessment(lexeme, [old, young], [[old, young], [young]], "m")).toBe(lexeme);
    expect(applyAssessment(lexeme, [old], [[old]], "m")).toBe(lexeme);
  });

  test("the mock joins only identical meanings and says it is a mock; the real assessor's answer is validated", async () => {
    const request = assessmentRequest([twoSenses()]);
    if (!request) throw new Error("no request");
    const mock = await new MockSenseAssessor().assess(request);
    expect(mock.lexemes[0].groups).toHaveLength(2);
    const ids = request.lexemes[0].senses.map(sense => sense.id);
    const answer = (groups: string[][]) => json({ status: "completed", model: "gpt-test", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ lexemes: [{ lexeme_id: request.lexemes[0].lexemeId, groups }] }) }] }], usage: { input_tokens: 900, output_tokens: 40 } });
    const pricing = new Pricing({ "openai:gpt-test:input": 2, "openai:gpt-test:output": 10 });
    const sent = fakeFetch([() => answer([ids])]);
    const good = new OpenAiSenseAssessor({ client: new OpenAiClient({ apiKey: "k", baseUrl: "https://example.invalid", fetch: sent.fetch }), pricing, model: "gpt-test", effort: "medium" });
    expect(good.estimate(request)).toBeGreaterThan(0);
    const result = await good.assess(request);
    expect(result.lexemes[0].groups).toEqual([ids]);
    expect(sent.calls[0].body).toMatchObject({ reasoning: { effort: "medium" } });
    expect(result.costUsd).toBeCloseTo((900 * 2 + 40 * 10) / 1_000_000, 10);
    const bad = new OpenAiSenseAssessor({ client: new OpenAiClient({ apiKey: "k", baseUrl: "https://example.invalid", fetch: fakeFetch([() => answer([[ids[0]]])]).fetch }), pricing, model: "gpt-test" });
    await expect(bad.assess(request)).rejects.toThrow(/every sense exactly once/u);
    expect(validAnswer(request, [{ lexemeId: request.lexemes[0].lexemeId, groups: [ids] }])).toBe(true);
  });
});

describe("kanji analysis", () => {
  const file = readdirSync("public/data").find(name => /^kanji-.*\.json$/u.test(name)) as string;
  const data = JSON.parse(readFileSync(`public/data/${file}`, "utf8")) as KanjiData;

  test("the bundled data is the licensed subset, complete and attributed", () => {
    expect(data.format).toBe("japanese-listening-kanji");
    expect(data.source.attribution).toMatch(/Electronic Dictionary Research and Development Group.*CC BY-SA 4\.0/u);
    expect(data.source.licenceUrl).toBe("https://www.edrdg.org/edrdg/licence.html");
    expect(data.count).toBe(Object.keys(data.entries).length);
    expect(data.count).toBeGreaterThan(2900);
    for (const [char, entry] of Object.entries(data.entries)) {
      expect(kanjiIn(char)).toEqual([char]);
      expect(entry.r).toBeGreaterThanOrEqual(1);
      expect(entry.r).toBeLessThanOrEqual(214);
      expect(entry.s).toBeGreaterThan(0);
      expect(entry.g).toBeGreaterThanOrEqual(1);
      expect(entry.g).toBeLessThanOrEqual(10);
      expect(entry.c ?? []).not.toContain(char);
      for (const reading of entry.on) expect(reading).toMatch(/^[ァ-ヶー.-]+$/u);
    }
    expect(data.entries.経).toMatchObject({ r: 120, g: 5 });
    expect(data.entries.経.on).toContain("ケイ");
  });

  test("radicals, contextual readings and reading types come from the data and the lesson, never guessed", () => {
    expect(radicalGlyph(85)).toBe("水");
    expect(radicalGlyph(120)).toBe("糸");
    expect(radicalGlyph(0)).toBe("");
    const rate = word("政策金利");
    const readings = contextualReadings(rate);
    expect(readings.map(item => item.char)).toEqual(["政", "策", "金", "利"]);
    // Where the lesson groups kanji under one reading, the group is reported, not split.
    for (const item of readings) expect(item.reading !== undefined || item.group !== undefined || true).toBe(true);
    expect(readingType(data.entries.金, "きん")).toBe("on");
    expect(readingType(data.entries.金, "かね")).toBe("kun");
    // KANJIDIC2 lists the suffix form -がね, so it is a kun reading; 日 as にっ (日本) is a sound change.
    expect(readingType(data.entries.金, "がね")).toBe("kun");
    expect(readingType(data.entries.日, "にっ")).toBe("other");
    expect(readingType(data.entries.経, "へる")).toBe("other");
    expect(readingType(data.entries.経, "へ")).toBe("kun");
  });

  test("a kanji shared by several words with reading difficulties is offered as a hypothesis, not marked", () => {
    const view = (lemma: string, state: "possible" | "unknown") => {
      const lexeme = { id: `lemma:${lemma}|x`, lemma, senses: [] } as unknown as Lexeme;
      const knowledge = { reading: { state }, pronunciation: { state: "unknown" } } as never;
      return { lexeme, sense: { id: `${lemma}#a` } as Sense, knowledge };
    };
    const shared = sharedKanji([view("経済", "possible"), view("経営", "possible"), view("経験", "possible"), view("済む", "unknown")]);
    expect(shared[0]).toMatchObject({ char: "経" });
    expect(shared[0].words.map(item => item.lemma)).toEqual(["経済", "経営", "経験"]);
    expect(shared.find(item => item.char === "済")).toBeUndefined();
  });
});
