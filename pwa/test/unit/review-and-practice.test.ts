import { describe, expect, test } from "vitest";
import { OpenAiClient } from "../../server/ai/openai.ts";
import { MockLessonGenerator, OpenAiLessonGenerator } from "../../server/lesson/generator.ts";
import { practiceCandidates, practiceReport } from "../../server/lesson/practice.ts";
import { writingInput, writingInstructions } from "../../server/lesson/prompts.ts";
import { checkSettings as validateSettings } from "../../server/lesson/validate.ts";
import { Pricing } from "../../server/usage/pricing.ts";
import { senseKnowledge } from "../../shared/learner/evidence.ts";
import type { Dimension, Lexeme, ReviewCard, Sense, WordEvidence } from "../../shared/learner/model.ts";
import { postponeCard, rateCard, recallProbability, reviewQueue, scheduledRating } from "../../shared/learner/review.ts";
import { scoreSense, selectTargets, targetLimits } from "../../shared/learner/targets.ts";
import type { PracticeTarget } from "../../shared/lesson/settings.ts";
import { fakeFetch, json, lesson, output, settings } from "./fixtures.ts";

// Spaced retrieval with FSRS per dimension, the review queue, the transparent choice of review words, and practice
// material whose coverage is verified by sense, never by the written form alone.

const now = new Date("2026-12-12T12:00:00.000Z");
const day = 86_400_000;

describe("scheduling", () => {
  test("a good recall schedules the card later; a failure relapses it, per FSRS", () => {
    const first = rateCard(undefined, "good", false, now);
    expect(first).toMatchObject({ reps: 1, lapses: 0, lastRating: "good", lastAssisted: false, lastReview: now.toISOString() });
    expect(Date.parse(first.due)).toBeGreaterThan(now.getTime());
    const second = rateCard(first, "good", false, new Date(Date.parse(first.due)));
    expect(Date.parse(second.due) - Date.parse(first.due)).toBeGreaterThan(day);
    const failed = rateCard(second, "again", false, new Date(Date.parse(second.due)));
    expect(failed).toMatchObject({ lapses: 1, state: 3, lastRating: "again" });
    expect(Date.parse(failed.due) - Date.parse(second.due)).toBeLessThan(day);
  });

  test("a success with help visible is scheduled as Hard and remembered as assisted", () => {
    expect(scheduledRating("good", true)).toBe("hard");
    expect(scheduledRating("easy", true)).toBe("hard");
    expect(scheduledRating("again", true)).toBe("again");
    const base = rateCard(rateCard(undefined, "good", false, now), "good", false, new Date(now.getTime() + 2 * day));
    const at = new Date(Date.parse(base.due));
    const assisted = rateCard(base, "easy", true, at);
    expect(assisted).toMatchObject({ lastRating: "easy", lastAssisted: true });
    expect(assisted.due).toBe(rateCard(base, "hard", false, at).due);
    expect(Date.parse(assisted.due)).toBeLessThan(Date.parse(rateCard(base, "easy", false, at).due));
  });

  test("postponing moves the due date to tomorrow and changes nothing else", () => {
    const card = rateCard(undefined, "good", false, now);
    expect(postponeCard(card, now)).toEqual({ ...card, due: new Date(now.getTime() + day).toISOString() });
    expect(postponeCard(undefined, now)).toMatchObject({ reps: 0, lastReview: null, state: 0 });
  });

  test("recall probability exists only for reviewed cards and falls with time", () => {
    expect(recallProbability(undefined, now)).toBeNull();
    expect(recallProbability(postponeCard(undefined, now), now)).toBeNull();
    const card = rateCard(rateCard(undefined, "good", false, now), "good", false, new Date(now.getTime() + day));
    const soon = recallProbability(card, new Date(now.getTime() + 2 * day)) as number;
    const late = recallProbability(card, new Date(now.getTime() + 30 * day)) as number;
    expect(soon).toBeGreaterThan(late);
    expect(late).toBeGreaterThan(0);
  });
});

function view(lemma: string, options: { reviews?: Partial<Record<Dimension, ReviewCard>>; events?: WordEvidence[]; marked?: boolean; seen?: string; encounters?: number } = {}) {
  const lexemeId = `lemma:${lemma}|x`;
  const sense: Sense = {
    id: `${lexemeId}#a`, gloss: `${lemma} meaning`, language: "en", status: "single", createdAt: "2026-12-01T00:00:00.000Z",
    occurrences: [{ lessonId: "l1", lessonTitle: "L", sentenceId: "s", wordId: "w", surface: lemma, offset: 0, translation: "t", language: "en", sentence: `${lemma}がある。`, sentenceTranslation: "x", at: options.seen ?? "2026-12-10T00:00:00.000Z" }],
    encounters: options.encounters ?? 1, marked: options.marked ?? false, markedAt: null, reviews: options.reviews ?? {},
  };
  const lexeme = { id: lexemeId, version: 2, basis: "lemma", lemma, lemmaReading: "x", firstSeenAt: "2026-12-01T00:00:00.000Z", lastSeenAt: "2026-12-10T00:00:00.000Z", senses: [sense] } as Lexeme;
  return { lexeme, sense, knowledge: senseKnowledge(sense, options.events ?? [], now) };
}

const observed = (kind: WordEvidence["kind"], stage: WordEvidence["stage"], lessonId = "l1"): WordEvidence =>
  ({ id: crypto.randomUUID(), at: "2026-12-10T00:00:00.000Z", subject: "sense", lexemeId: "x", senseId: "x", kind, stage, source: "observed", lessonId, wordId: "w" });

describe("the review queue", () => {
  const dueCard = (due: string): ReviewCard => ({ ...rateCard(undefined, "good", false, new Date("2026-12-01T00:00:00.000Z")), due });

  test("due reviews come first, most overdue first, then first tests of possible difficulties", () => {
    const queue = reviewQueue([
      view("経済", { reviews: { reading: dueCard("2026-12-11T00:00:00.000Z") } }),
      view("経営", { reviews: { meaning: dueCard("2026-12-05T00:00:00.000Z") } }),
      view("経験", { events: [observed("translation", "listen")] }),
      view("未来", { reviews: { reading: dueCard("2026-12-20T00:00:00.000Z") } }),
    ], now, { limit: 10, newLimit: 5 });
    expect(queue.map(item => [item.lexemeId.slice(6, 8), item.dimension, item.reason])).toEqual([
      ["経営", "meaning", "due"],
      ["経済", "reading", "due"],
      // Equal evidence: dimensions in their fixed order.
      ["経験", "connected", "confirm"],
      ["経験", "meaning", "confirm"],
    ]);
  });

  test("new tests are limited, a sense appears once before any appears twice, and kana words skip script tests", () => {
    const many = [view("あ", { events: [observed("reading", "read"), observed("reading", "read", "l2")] }), view("経験", { events: [observed("translation", "read")] })];
    const queue = reviewQueue(many, now, { limit: 10, newLimit: 1 });
    expect(queue).toHaveLength(1);
    // あ has a possible pronunciation difficulty, but a kana word has no reading to test.
    expect(reviewQueue([many[0]], now, { limit: 10, newLimit: 5 })).toEqual([]);
    const spread = reviewQueue([view("経験", { events: [observed("translation", "listen")] }), view("経営", { events: [observed("translation", "listen")] })], now, { limit: 10, newLimit: 10 });
    expect(spread.slice(0, 2).map(item => item.lexemeId)).toEqual(["lemma:経験|x", "lemma:経営|x"]);
  });
});

describe("choosing review words for practice", () => {
  test("scores are transparent: due, confirmed and possible difficulties, forgetting, lapses and context variety", () => {
    const failed = rateCard(rateCard(undefined, "good", false, new Date("2026-12-01T00:00:00.000Z")), "again", false, new Date("2026-12-04T00:00:00.000Z"));
    const confirmed = scoreSense(view("経済", { reviews: { listening: { ...failed, due: "2026-12-10T00:00:00.000Z" } } }), "listening", now);
    expect(confirmed.reasons).toEqual(expect.arrayContaining(["due:listening", "confirmed:listening", "few-contexts"]));
    const possible = scoreSense(view("経営", { events: [observed("translation", "listen")] }), "story", now);
    expect(possible.reasons).toEqual(expect.arrayContaining(["possible:meaning", "possible:connected"]));
    expect(confirmed.score).toBeGreaterThan(possible.score);
    // Nothing observed and not in the collection: not a review word at all.
    expect(scoreSense(view("未来"), "story", now).score).toBe(0);
  });

  test("the material's focus decides which difficulties count", () => {
    const reading = view("経済", { events: [observed("reading", "read"), observed("reading", "read", "l2")] });
    expect(scoreSense(reading, "reading", now).score).toBeGreaterThan(0);
    expect(scoreSense(reading, "listening", now).score).toBe(0);
  });

  test("recently met words and recently recalled ones are held back", () => {
    const met = view("経営", { events: [observed("translation", "listen")], seen: "2026-12-12T10:00:00.000Z" });
    expect(scoreSense(met, "story", now).reasons).toContain("just-met");
    expect(scoreSense(met, "story", now).score).toBeLessThan(scoreSense(view("経営", { events: [observed("translation", "listen")] }), "story", now).score);
  });

  test("one sense per word, the best first, within the limit; the targets carry only what the model needs", () => {
    const views = Array.from({ length: 30 }, (_, index) => view(`語${index}`, { events: [observed("translation", "listen")], marked: index % 2 === 0 }));
    const chosen = selectTargets(views, "story", now);
    expect(chosen).toHaveLength(targetLimits.story);
    expect(chosen[0].score).toBeGreaterThanOrEqual(chosen.at(-1)?.score ?? 0);
    expect(chosen[0].target).toMatchObject({ lemma: expect.any(String), gloss: expect.any(String), seenIn: [expect.any(String)] });
    expect(Object.keys(chosen[0].target).sort()).toEqual(["gloss", "id", "lemma", "lemmaReading", "reasons", "seenIn"]);
  });
});

const target = (overrides: Partial<PracticeTarget> = {}): PracticeTarget => ({ id: "lemma:政策金利|せいさくきんり#a", lemma: "政策金利", lemmaReading: "せいさくきんり", gloss: "policy interest rate", seenIn: [], reasons: ["possible:meaning"], ...overrides });

describe("practice settings and prompts", () => {
  test("practice needs review words, and review words are only ever used in practice", () => {
    const today = settings().date;
    expect(validateSettings(settings({ source: "practice", practice: { kind: "story", targets: [target()] } }), new Date()).ok).toBe(true);
    expect(validateSettings(settings({ source: "practice" }), new Date())).toMatchObject({ ok: false });
    expect(validateSettings(settings({ source: "week", practice: { kind: "story", targets: [target()] }, date: today }), new Date())).toMatchObject({ ok: false });
    expect(validateSettings(settings({ source: "practice", practice: { kind: "story", targets: [target(), target()] } }), new Date())).toMatchObject({ ok: false });
    expect(validateSettings(settings({ source: "practice", practice: { kind: "story", targets: Array.from({ length: 21 }, (_, index) => target({ id: `x#${index}` })) } }), new Date())).toMatchObject({ ok: false });
  });

  test("the prompt asks for natural fiction, never news, and carries only the bounded review words", () => {
    const value = settings({ source: "practice", topic: "the history of money", practice: { kind: "story", targets: [target({ seenIn: ["日銀は政策金利を上げた。"] })] } });
    const instructions = writingInstructions(value);
    expect(instructions).toMatch(/Never invent news events/u);
    expect(instructions).toMatch(/80–90%/u);
    expect(instructions).toMatch(/never force a word into an unnatural sentence/u);
    const text = writingInput(value);
    expect(text).toContain("<review_words>");
    expect(text).toContain("seen_in");
    expect(text).toContain("the history of money");
    expect(text).not.toContain("possible:meaning");
  });
});

describe("levels and review material", () => {
  test("every lesson type takes a level; it reaches the lesson and the prompt, and ideas and kanji stay", () => {
    for (const source of ["today", "week", "japan", "science", "topic", "practice"] as const) {
      const value = settings({ source, ...(source === "topic" ? { topic: "monetary policy" } : {}), ...(source === "practice" ? { practice: { kind: "story", targets: [target()] } } : {}), level: "n4", levelChoice: "adaptive" });
      const checked = validateSettings(value, new Date());
      expect(checked).toMatchObject({ ok: true, settings: { level: "n4", levelChoice: "adaptive" } });
      const instructions = writingInstructions(value);
      expect(instructions).toMatch(/elementary learner \(about JLPT N4\)/u);
      expect(instructions).toMatch(/explaining a complex subject through simpler constructions/u);
      expect(instructions).toMatch(/never simplify by writing such words in hiragana/u);
      expect(writingInput(value)).toContain("Japanese level: N4 (elementary).");
    }
    expect(validateSettings(settings({ level: "n6" as never }), new Date()).ok).toBe(false);
    // N1 is the former natural register, unchanged; without a level the register decides, as before.
    expect(writingInstructions(settings({ level: "n1" }))).toMatch(/Slow down the language, not the ideas/u);
    expect(writingInstructions(settings({ register: "gentler" }))).toMatch(/more common vocabulary/u);
  });

  test("review material carries a bounded learner profile, a supportive context for repeatedly missed words, and a bounded revision", () => {
    const practice = {
      kind: "listening" as const,
      style: "story" as const,
      focus: "listening" as const,
      targets: [target({ support: "high" })],
      profile: { familiar: ["経済", "会社"], avoid: ["為替"] },
      revise: { sentences: ["日銀は政策金利を上げた。"], replace: [{ lemma: "為替", reading: "かわせ" }] },
    };
    const value = settings({ source: "practice", practice });
    expect(validateSettings(value, new Date()).ok).toBe(true);
    const instructions = writingInstructions(value);
    expect(instructions).toMatch(/Form: one coherent short story/u);
    expect(instructions).toMatch(/support: high has been missed repeatedly/u);
    expect(instructions).toMatch(/About 95 of every 100 words/u);
    expect(instructions).toMatch(/This is a revision/u);
    const text = writingInput(value);
    expect(text).toContain("<familiar_words>[\"経済\",\"会社\"]</familiar_words>");
    expect(text).toContain("<avoid_words>[\"為替\"]</avoid_words>");
    expect(text).toContain("<previous_sentences>");
    expect(text).toContain("\"support\":\"high\"");
    // Bounded: a profile is a sample, never the vocabulary.
    const huge = { ...practice, profile: { familiar: Array.from({ length: 81 }, (_, index) => `語${index}`), avoid: [] } };
    expect(validateSettings(settings({ source: "practice", practice: huge }), new Date()).ok).toBe(false);
    const tooMany = { ...practice, revise: { sentences: ["文。"], replace: Array.from({ length: 13 }, () => ({ lemma: "語", reading: "ご" })) } };
    expect(validateSettings(settings({ source: "practice", practice: tooMany }), new Date()).ok).toBe(false);
  });
});

describe("practice coverage", () => {
  const value = lesson(3);
  const tokens = value.sentences.flatMap(sentence => sentence.phrases.flatMap(phrase => phrase.tokens));

  test("uses are found by dictionary form and reading, so inflected forms count; the written form alone does not decide", () => {
    const continued = target({ id: "lemma:続く|つづく#a", lemma: "続く", lemmaReading: "つづく", gloss: "to continue" });
    const candidates = practiceCandidates(value, [continued, target(), target({ id: "lemma:未来|みらい#a", lemma: "未来", lemmaReading: "みらい", gloss: "future" })]);
    expect(candidates.find(item => item.targetId === continued.id)?.surface).toBe("続いた");
    const verdicts = new Map(candidates.map(item => [`${item.targetId}|${item.tokenId}`, item.targetId !== continued.id]));
    const report = practiceReport(value, { kind: "story", targets: [continued, target(), target({ id: "lemma:未来|みらい#a", lemma: "未来", lemmaReading: "みらい", gloss: "future" })] }, candidates, verdicts);
    expect(report.included.map(item => item.id)).toEqual([target().id]);
    expect(report.wrongSense).toEqual([continued.id]);
    expect(report.missed).toEqual(["lemma:未来|みらい#a"]);
    expect(report.coverage).toBeCloseTo(1 / 3, 3);
    expect(report.verification).toBe("model");
    expect(report.difficulty.kanjiRatio).toBeGreaterThan(0);
    expect(tokens.length).toBeGreaterThan(0);
  });

  test("without a verdict a use is not counted; lemma-only matching is labelled as such", () => {
    const candidates = practiceCandidates(value, [target()]);
    expect(practiceReport(value, { kind: "story", targets: [target()] }, candidates, new Map()).included).toEqual([]);
    expect(practiceReport(value, { kind: "story", targets: [target()] }, candidates, null)).toMatchObject({ verification: "lemma-only", coverage: 1 });
  });
});

describe("practice generation", () => {
  const body = (text: string) => json({ status: "completed", model: "gpt-test", output: [{ type: "message", content: [{ type: "output_text", text }] }], usage: { input_tokens: 1000, output_tokens: 500 } });
  const generator = (fetch: typeof globalThis.fetch, maxRepairs = 1, semanticEffort = "low", semanticModel = "gpt-6-luna") => new OpenAiLessonGenerator({
    client: new OpenAiClient({ apiKey: "sk-test-not-real", baseUrl: "https://api.invalid/v1", fetch }),
    pricing: new Pricing(), researchModel: "gpt-6-luna", lessonModel: "gpt-6-luna", semanticModel, researchEffort: "low", lessonEffort: "low", semanticEffort, researchFormat: "text", maxSearchCalls: 3, maxRepairs,
  });
  const missing = target({ id: "lemma:未来|みらい#a", lemma: "未来", lemmaReading: "みらい", gloss: "future" });
  const practiceSettings = (targets: PracticeTarget[]) => settings({ source: "practice", practice: { kind: "story", targets } });
  const input = (value = practiceSettings([target()])) => ({ id: "33333333-3333-4333-8333-333333333333", settings: value, now: new Date(), onStage: () => undefined });
  const check = (verdict: boolean) => (_url: string, init: RequestInit) => {
    const sent = JSON.parse(String(init.body)) as { input: string };
    const uses = (JSON.parse(sent.input) as { review_words: { target_id: string; uses: { token_id: string }[] }[] }).review_words;
    return body(JSON.stringify({ checks: uses.flatMap(word => word.uses.map(use => ({ target_id: word.target_id, token_id: use.token_id, same_sense: verdict }))) }));
  };

  test("an explicit semantic-model escalation increases the practice reservation", () => {
    const fetch = fakeFetch([]).fetch;
    const request = practiceSettings([target()]);
    expect(generator(fetch, 1, "low", "gpt-6.1-terra").estimate(request)).toBeGreaterThan(generator(fetch).estimate(request));
  });

  test("no web research; the lesson is written, its review words checked by sense, and the report attached", async () => {
    const { fetch, calls } = fakeFetch([() => body(JSON.stringify(output(3))), check(true)]);
    const outcome = await generator(fetch, 1, "medium").generate(input());
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(calls).toHaveLength(2);
    expect(calls[1].body).toMatchObject({ reasoning: { effort: "medium" } });
    expect(JSON.stringify(calls[0].body)).not.toContain("web_search");
    expect(outcome.lesson.source).toBe("practice");
    expect(outcome.lesson.sources).toEqual([]);
    expect(outcome.lesson.practice).toMatchObject({ coverage: 1, verification: "model", missed: [], wrongSense: [] });
  });

  test("low coverage gets one revision within the repair budget, and the better version is kept", async () => {
    const { fetch, calls } = fakeFetch([() => body(JSON.stringify(output(3))), check(true), () => body(JSON.stringify(output(3))), check(true)]);
    const outcome = await generator(fetch).generate(input(practiceSettings([target(), missing])));
    expect(calls).toHaveLength(4);
    expect(String((calls[2].body as { input: string }).input)).toContain("Missing review words");
    expect(outcome.ok && outcome.lesson.practice).toMatchObject({ coverage: 0.5, missed: [missing.id] });
  });

  test("an answer that does not verify a sense counts nothing as included", async () => {
    const { fetch } = fakeFetch([() => body(JSON.stringify(output(3))), () => body("not json")]);
    const outcome = await generator(fetch, 0).generate(input());
    expect(outcome.ok && outcome.lesson.practice).toMatchObject({ coverage: 0, wrongSense: [target().id] });
  });

  test("the reservation covers the sense checks; the mock matches forms only and says so", async () => {
    const plain = generator(fakeFetch([]).fetch).estimate(settings({ source: "topic", topic: "x" }));
    expect(generator(fakeFetch([]).fetch).estimate(practiceSettings([target()]))).toBeGreaterThan(plain);
    const mock = await new MockLessonGenerator(0).generate(input());
    expect(mock.ok && mock.lesson.practice).toMatchObject({ verification: "lemma-only", coverage: 1 });
    expect(mock.ok && mock.lesson.title).toMatch(/Mock practice/u);
  });
});
