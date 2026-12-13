import { describe, expect, test } from "vitest";
import { OpenAiClient } from "../../server/ai/openai.ts";
import { openDatabase } from "../../server/db.ts";
import { MockLessonGenerator, OpenAiLessonGenerator } from "../../server/lesson/generator.ts";
import { LessonJobs } from "../../server/lesson/jobs.ts";
import { acceptProposals, parseProposalRequest, timeFits } from "../../server/stories/validate.ts";
import { MockStoryWriter } from "../../server/stories/writer.ts";
import { UsageLedger } from "../../server/usage/ledger.ts";
import { Pricing } from "../../server/usage/pricing.ts";
import { applyStory, challengeBudget, challengeRange, challengeSignal, initialChallenge, type StoryOutcome } from "../../shared/learner/challenge.ts";
import { type FamiliarityReport, lexicalFamiliarity } from "../../shared/learner/coverage.ts";
import { baselineProbability } from "../../shared/learner/familiarity.ts";
import { emptyFrequency } from "../../shared/learner/frequency.ts";
import { buildSnapshot } from "../../shared/learner/snapshot.ts";
import { revisionBetter, storyDiagnostics, storyRepairAdvice } from "../../shared/learner/story-coverage.ts";
import { type ProfileCandidate, selectStoryProfile } from "../../shared/learner/story-profile.ts";
import type { WordEvidence } from "../../shared/learner/model.ts";
import type { Word } from "../../shared/lesson/model.ts";
import { complexityBudget, flatten, violations } from "../../shared/stories/compatibility.ts";
import { batchMetrics, textSimilarity } from "../../shared/stories/diversity.ts";
import type { ProposalRequest, StorySpec } from "../../shared/stories/model.ts";
import { emptyHistory, recordOffered, recordSelected, sampleBatch, validHistory } from "../../shared/stories/sampler.ts";
import { taxonomyVersion } from "../../shared/stories/taxonomy.ts";
import { fakeFetch, json, lesson as fixtureLesson, output, today } from "./fixtures.ts";
import { startServer } from "./server-auth.test.ts";

const context = { sentences: 10, level: "n3" as const };
const key = () => crypto.randomUUID();
const limits = { dailyUsd: 5, monthlyUsd: 50, dailyLessons: 10, concurrentLessons: 1, concurrentSpeech: 2 };

describe("the variation engine", () => {
  test("a batch is reproducible from its seed and history, compatible throughout, and varied within itself", () => {
    const first = sampleBatch({ seed: 42, count: 16, context });
    expect(sampleBatch({ seed: 42, count: 16, context })).toEqual(first);
    expect(sampleBatch({ seed: 43, count: 16, context })).not.toEqual(first);
    expect(first).toHaveLength(16);
    expect(first.every(spec => spec.version === taxonomyVersion && violations(flatten(spec), context).length === 0)).toBe(true);
    for (let seed = 1; seed <= 12; seed++) {
      const metrics = batchMetrics(sampleBatch({ seed, count: 16, context }), context);
      expect(metrics.violations).toBe(0);
      expect(metrics.repeatedTriples).toBe(0);
      for (const dimension of ["genre", "region", "era", "form", "tone", "structure"]) expect(metrics.dimensions[dimension].maxShare).toBeLessThanOrEqual(0.25);
      expect(metrics.meanDistance).toBeGreaterThan(0.85);
    }
  });

  test("history steers later batches towards what was offered less, and choices are interest, not offers", () => {
    let history = emptyHistory;
    const first = sampleBatch({ seed: 5, count: 16, context, history });
    history = recordOffered(history, first, ["The Bookseller in Kyoto"]);
    const second = sampleBatch({ seed: 6, count: 16, context, history });
    const triples = (specs: StorySpec[]) => new Set(specs.map(spec => `${spec.genre}|${spec.region}|${spec.era}`));
    const overlap = [...triples(second)].filter(item => triples(first).has(item)).length;
    expect(overlap).toBeLessThanOrEqual(1);
    expect(history.recentTitles).toEqual(["the bookseller in kyoto"]);
    // Choosing a story adds interest to its values; stories not chosen add nothing beyond having been offered.
    const chosen = recordSelected(history, first[0]);
    expect(chosen.selected[`genre:${first[0].genre}`]).toBe(1);
    expect(Object.keys(chosen.selected).every(name => !name.startsWith(`genre:${first[1].genre === first[0].genre ? "none" : first[1].genre}`))).toBe(true);
    expect(validHistory(JSON.parse(JSON.stringify(chosen)))).toEqual(chosen);
    expect(validHistory({ nonsense: true })).toBeNull();
  });

  test("an explicit genre preference fills about half the batch; the rest stays varied", () => {
    const specs = sampleBatch({ seed: 9, count: 16, context, preferGenre: "historical" });
    const historical = specs.filter(spec => spec.genre === "historical").length;
    expect(historical).toBeGreaterThanOrEqual(8);
    expect(new Set(specs.map(spec => spec.genre)).size).toBeGreaterThanOrEqual(6);
    expect(specs.filter(spec => spec.genre === "historical").every(spec => !["present", "near-future", "far-future"].includes(spec.era))).toBe(true);
  });

  test("compatibility: eras, places, forms, cast, perspective and complexity fit together", () => {
    const base = flatten(sampleBatch({ seed: 1, count: 1, context })[0]);
    expect(violations({ ...base, region: "mars", era: "c19", realism: "speculative" }, context)).toContain("region/era");
    expect(violations({ genre: "historical", era: "present" }, context)).toContain("genre/era");
    expect(violations({ institution: "radio-station", era: "early-modern" }, context)).toContain("institution/era");
    expect(violations({ role: "programmer", era: "c19" }, context)).toContain("role/era");
    expect(violations({ form: "dialogue", cast: 1 }, context)).toContain("form/cast");
    expect(violations({ form: "strangers-conversation", relationship: "old friends" }, context)).toContain("form/relationship");
    expect(violations({ perspective: "multiple" }, context)).toContain("perspective/length");
    expect(violations({ perspective: "multiple" }, { sentences: 14, level: "n2" })).not.toContain("perspective/length");
    expect(violations({ cast: 4 }, context)).toContain("cast/length");
    expect(violations({ techniques: ["unreliable-narration"], perspective: "third-observer" }, context)).toContain("technique/perspective");
    expect(violations({ techniques: ["red-herring"], genre: "romance" }, context)).toContain("technique/genre");
    // Simpler structure at simple levels; themes are never limited by level.
    expect(complexityBudget({ sentences: 10, level: "n5" })).toBeLessThan(complexityBudget({ sentences: 10, level: "n2" }));
    expect(violations({ techniques: ["unreliable-narration"], perspective: "unreliable-first" }, { sentences: 10, level: "n5" })).toContain("complexity");
    const simple = sampleBatch({ seed: 3, count: 16, context: { sentences: 10, level: "n5" } });
    expect(simple.every(spec => violations(flatten(spec), { sentences: 10, level: "n5" }).length === 0)).toBe(true);
    expect(new Set(simple.flatMap(spec => spec.themes)).size).toBeGreaterThanOrEqual(10);
  });

  test("premise repetition is an indicator from shared content words", () => {
    expect(textSimilarity("A retired engineer repairs the lighthouse clock in winter", "The retired engineer repairs a lighthouse clock in spring")).toBeGreaterThan(0.5);
    expect(textSimilarity("A retired engineer repairs the lighthouse clock", "A translator receives a letter from Antarctica")).toBeLessThan(0.2);
  });
});

function proposalRequest(count = 4, extra: Partial<ProposalRequest> = {}): ProposalRequest {
  const specs = sampleBatch({ seed: 11, count, context }).map(spec => ({ ...spec, id: key() }));
  return { idempotencyKey: key(), language: "en", level: "n3", sentences: 10, specs, recentTitles: [], ...extra };
}

describe("proposals", () => {
  test("requests must use the current taxonomy and compatible specifications with unique ids", () => {
    const request = proposalRequest();
    expect(parseProposalRequest(request).ok).toBe(true);
    expect(parseProposalRequest({ ...request, specs: [{ ...request.specs[0], version: "stories-0" }] }).ok).toBe(false);
    expect(parseProposalRequest({ ...request, specs: [{ ...request.specs[0], region: "mars", era: "c19" }] })).toMatchObject({ ok: false });
    expect(parseProposalRequest({ ...request, specs: [request.specs[0], request.specs[0]] })).toMatchObject({ ok: false });
    expect(parseProposalRequest({ ...request, language: "ja" }).ok).toBe(false);
  });

  test("proposals are matched by the ids the device assigned; invalid, anachronistic and repeated ones are left out", () => {
    const request = proposalRequest(4, { recentTitles: ["The Bookseller in Kyoto"] });
    const [a, b, c, d] = request.specs;
    const item = (id: string, overrides: object = {}) => ({ id, title: "A Conversation on the Night Train", title_ja: "夜行列車での会話", place: "Hokkaido", time: "Present day", premise: `Premise ${id}: two strangers on a night train discover they share a forgotten connection to a closed library.`, plan: ["one", "two", "three", "four"], resolution: "They part as friends.", ...overrides });
    const result = acceptProposals({
      proposals: [
        item(a.id),
        item(b.id, { title: "The Bookseller in Kyoto", premise: "A completely different premise about a bookseller who keeps one book nobody may buy." }),
        item(c.id, { title: "A Different Title Altogether", time: a.era === "present" ? "1750" : "2999" }),
        item(d.id, { title: "Another Night Train Story" }),
        item("not-a-requested-id", { title: "Invented id" }),
      ],
    }, request);
    expect(result.proposals.map(proposal => proposal.id)).toEqual([a.id]);
    expect(result.dropped).toBe(3);
    expect(timeFits("1932", "early-c20")).toBe(true);
    expect(timeFits("1750", "present")).toBe(false);
    expect(timeFits("Edo period", "early-modern")).toBe(true);
  });

  test("the mock writer returns one usable proposal per specification, never a story", async () => {
    const request = proposalRequest(6);
    const outcome = await new MockStoryWriter().proposals(request, { now: new Date(), onStage: () => undefined });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.proposals.map(item => item.id)).toEqual(request.specs.map(spec => spec.id));
    expect(outcome.result.proposals.every(item => item.premise && item.plan.length >= 3 && !("sentences" in item))).toBe(true);
  });
});

const outcome = (overrides: Partial<StoryOutcome> = {}): StoryOutcome => ({
  lessonId: key(), target: 0.95, predicted: 0.95, priorOnlyShare: 0.2, wordsHeard: 80, wordsHelped: 4, sentencesHeard: 10, completed: true, levelChanged: false, ...overrides,
});

describe("the lexical challenge target", () => {
  test("starts at 95%, never moves after one story, and moves gradually within 92–98% with consistent evidence", () => {
    const start = initialChallenge(new Date());
    expect(start.target).toBe(0.95);
    const once = applyStory(start, outcome({ rating: "too-hard", wordsHelped: 20 }), new Date());
    expect(once.target).toBe(0.95);
    let state = start;
    const targets: number[] = [];
    for (let index = 0; index < 30; index++) {
      state = applyStory(state, outcome({ rating: "too-hard", wordsHelped: 20 }), new Date());
      targets.push(state.target);
    }
    expect(Math.max(...targets.map((value, index) => (index ? Math.abs(value - targets[index - 1]) : 0)))).toBeLessThanOrEqual(challengeRange.step + 1e-9);
    expect(state.target).toBe(0.98);
    state = start;
    for (let index = 0; index < 40; index++) state = applyStory(state, outcome({ rating: "too-easy", predicted: 0.94, wordsHelped: 0 }), new Date());
    expect(state.target).toBe(0.92);
  });

  test("alternating feedback keeps it stable; conflicting evidence is damped; a level change holds it", () => {
    let state = initialChallenge(new Date());
    for (let index = 0; index < 20; index++) state = applyStory(state, outcome({ rating: index % 2 ? "too-hard" : "too-easy" }), new Date());
    expect(Math.abs(state.target - 0.95)).toBeLessThanOrEqual(0.005);
    expect(challengeSignal(outcome({ rating: "too-easy", wordsHelped: 20 }))).toMatchObject({ signal: -0.5 });
    let held = initialChallenge(new Date());
    for (let index = 0; index < 10; index++) held = applyStory(held, outcome({ rating: "too-hard", levelChanged: true }), new Date());
    expect(held.target).toBe(0.95);
    expect(held.history[0].reason).toContain("held");
  });

  test("no evidence from an unfinished, unrated story; no extra challenge from mere absence of help; priors halve help signals", () => {
    expect(challengeSignal(outcome({ sentencesHeard: 3, completed: false, rating: undefined }))).toBeNull();
    // Easy story (predicted well above the target) with no help: absence of help is not evidence of ease.
    expect(challengeSignal(outcome({ predicted: 0.99, wordsHelped: 0, rating: undefined }))).toMatchObject({ signal: 0 });
    // A genuinely challenging story handled with little help counts as comfort.
    expect(challengeSignal(outcome({ predicted: 0.93, wordsHelped: 0, rating: undefined }))?.signal).toBe(-0.5);
    expect(challengeSignal(outcome({ predicted: 0.93, wordsHelped: 0, rating: undefined, priorOnlyShare: 0.8 }))?.signal).toBe(-0.25);
    const state = applyStory(initialChallenge(new Date()), outcome({ lessonId: "same", rating: "too-hard" }), new Date());
    expect(applyStory(state, outcome({ lessonId: "same", rating: "too-hard" }), new Date())).toBe(state);
  });

  test("the budget turns the target into a planning guide for the writer", () => {
    expect(challengeBudget(0.95, 10, 12, 20)).toEqual({ unfamiliar: 6, fromProfile: 4, newWords: 2 });
    expect(challengeBudget(0.98, 10, 8, 20)).toMatchObject({ fromProfile: 1, newWords: 1 });
    expect(challengeBudget(0.92, 10, 12, 0)).toMatchObject({ fromProfile: 0, newWords: 10 });
  });
});

// --- Synthetic learner profiles --------------------------------------------------------------------------------------

const candidate = (lemma: string, auditory: number, orthographic: number, extra: Partial<ProfileCandidate> = {}): ProfileCandidate => ({
  lemma, reading: lemma, gloss: lemma, pos: "noun", band: 5, auditory: { p: auditory, evidence: true }, orthographic: { p: orthographic, evidence: true },
  difficult: false, encountered: true, lastSeen: "2026-12-10T00:00:00Z", ...extra,
});

describe("profiles from the learner's evidence", () => {
  test("reading-known but listening-uncertain words are listening challenges, never familiar; the reverse is limited", () => {
    const words = [
      ...Array.from({ length: 40 }, (_, index) => candidate(`既知${index}`, 0.95, 0.95)),
      candidate("政策", 0.5, 0.92),
      candidate("金利", 0.55, 0.9),
      candidate("会議", 0.9, 0.4),
      candidate("議論", 0.92, 0.5),
      candidate("検討", 0.95, 0.3),
      candidate("経済", 0.6, 0.6),
      candidate("は", 0.99, 0.99, { pos: "particle" }),
      candidate("東京", 0.99, 0.99, { pos: "proper-noun" }),
      candidate("難題", 0.3, 0.3, { difficult: true }),
      candidate("未知", 0.2, 0.2, { auditory: { p: 0.2, evidence: false }, orthographic: { p: 0.2, evidence: false } }),
    ];
    const { profile, stats } = selectStoryProfile(words, 6);
    expect(profile.challenge.filter(item => item.why === "listening").map(item => item.lemma)).toEqual(["政策", "金利"]);
    expect(profile.challenge.filter(item => item.why === "reading")).toHaveLength(2);
    expect(profile.familiar).not.toContain("政策");
    expect(profile.familiar).not.toContain("は");
    expect(profile.familiar).not.toContain("東京");
    expect(profile.avoid).toEqual(["難題"]);
    expect([...profile.familiar, ...profile.challenge.map(item => item.lemma), ...profile.avoid]).not.toContain("未知");
    expect(stats.sparse).toBe(false);
  });

  test("sparse evidence gives a small profile marked sparse; priors alone never become familiar words", () => {
    const { profile, stats } = selectStoryProfile(Array.from({ length: 200 }, (_, index) => candidate(`語${index}`, 0.97, 0.97, { auditory: { p: 0.97, evidence: false }, orthographic: { p: 0.97, evidence: false } })), 6);
    expect(profile).toEqual({ familiar: [], challenge: [], avoid: [] });
    expect(stats.sparse).toBe(true);
  });

  test("help counts by modality: listening help lowers the ear estimate, not the written one, and repeated exposure is not recall", () => {
    const frequency = emptyFrequency;
    const event = (stage: "listen" | "read", index: number): WordEvidence => ({ id: `e${stage}${index}`, at: `2026-12-0${index + 1}T00:00:00Z`, subject: "sense", lexemeId: "lemma:政策|せいさく", senseId: "s1", kind: stage === "listen" ? "listen-word-help" : "reading", stage, source: "observed", lessonId: `l${index}`, wordId: `w${index}` } as WordEvidence);
    const input = (events: WordEvidence[], modality: "auditory" | "orthographic") => buildSnapshot({ modality, level: "n3", frequency, lemma: "政策", lemmaReading: "せいさく", events, exposureKnown: true, exposure: { id: "lemma:政策|せいさく", lemma: "政策", lemmaReading: "せいさく", heard: { n: 9, contexts: 9, last: "2026-12-09T00:00:00Z" }, read: { n: 0, contexts: 0 } } as never, now: new Date("2026-12-12T00:00:00Z") });
    const listening = [event("listen", 0), event("listen", 1), event("listen", 2)];
    expect(input(listening, "auditory").help).toBe(3);
    expect(input(listening, "orthographic").help).toBe(0);
    const heardOften = input([], "auditory");
    // Nine unaided encounters count at most as one success: exposure is not recall.
    expect(heardOften.successes).toBe(0);
    expect(baselineProbability(heardOften)).toBeLessThan(baselineProbability({ ...heardOften, successes: 3 }));
  });
});

// --- Diagnostics ---------------------------------------------------------------------------------------------------

function estimates(map: Record<string, number>, evidence = true) {
  return (word: Word) => ({ p: map[word.lemma ?? word.text] ?? 0.97, evidence });
}

describe("story coverage diagnostics and repair", () => {
  const story = fixtureLesson(6);
  const words = story.sentences.flatMap(sentence => sentence.phrases.flatMap(phrase => phrase.tokens)).filter((token): token is Word => token.kind === "word");
  const firstSentenceWords = story.sentences[0].phrases.flatMap(phrase => phrase.tokens).filter((token): token is Word => token.kind === "word" && token.pos !== "particle" && token.pos !== "proper-noun");

  test("running, type and content coverage are computed separately; clusters are found in key sentences", () => {
    const hard = Object.fromEntries(firstSentenceWords.slice(0, 3).map(word => [word.lemma ?? word.text, 0.2]));
    const diagnostics = storyDiagnostics(story, estimates(hard), new Set(), [3]);
    expect(diagnostics.sentences[0]).toMatchObject({ key: true, unfamiliar: 3 });
    expect(diagnostics.clusters).toContain(0);
    expect(diagnostics.sentences.filter(item => item.key).map(item => item.index)).toEqual([0, 3, 5]);
    expect(diagnostics.contentExpected).toBeLessThan(diagnostics.typeExpected + 0.2);
    const report = lexicalFamiliarity(story, estimates(hard), new Set(), "auditory", 0.95);
    expect(report.expected).toBeLessThan(1);
    // A planned challenge word is not part of a cluster.
    const planned = new Set(firstSentenceWords.slice(0, 3).map(word => word.id));
    expect(storyDiagnostics(story, estimates(hard), planned, []).clusters).not.toContain(0);
  });

  test("repair only for material, evidence-backed problems: never for high coverage, small deviations or prior-dominated estimates", () => {
    const report = (expected: number, extra: Partial<FamiliarityReport> = {}): FamiliarityReport => ({
      modality: "auditory", goal: 0.95, counted: 100, excluded: 0, expected, spread: 0.02, targets: 0, familiar: 90, uncertain: 5, unfamiliar: 5, priorOnly: 10,
      densest: 0.2, unfamiliarWords: [{ lemma: "甲", reading: "こう", p: 0.2, evidence: true }, { lemma: "乙", reading: "おつ", p: 0.3, evidence: true }, { lemma: "丙", reading: "へい", p: 0.3, evidence: true }, { lemma: "挑", reading: "ちょう", p: 0.3, evidence: true }],
      source: "baseline", ...extra,
    });
    const calm = { typeExpected: 0.9, contentExpected: 0.9, distinctChallenging: 4, sentences: [], clusters: [] };
    expect(storyRepairAdvice(report(0.99), calm, 0.95, new Set()).advised).toBe(false);
    expect(storyRepairAdvice(report(0.918), calm, 0.95, new Set()).advised).toBe(false);
    expect(storyRepairAdvice(report(0.85, { priorOnly: 60 }), calm, 0.95, new Set())).toMatchObject({ advised: false, reason: "prior-dominated" });
    const below = storyRepairAdvice(report(0.88), calm, 0.95, new Set(["挑"]));
    expect(below).toMatchObject({ advised: true, reason: "below-target" });
    expect(below.replace.map(word => word.lemma)).toEqual(["甲", "乙", "丙"]);
    expect(storyRepairAdvice(report(0.94), { ...calm, clusters: [0] }, 0.95, new Set())).toMatchObject({ advised: true, reason: "cluster", ease: [0] });
    expect(revisionBetter({ expected: 0.88, clusters: 1, challengeUsed: 4 }, { expected: 0.93, clusters: 0, challengeUsed: 4 })).toBe(true);
    expect(revisionBetter({ expected: 0.88, clusters: 1, challengeUsed: 4 }, { expected: 0.93, clusters: 0, challengeUsed: 2 })).toBe(false);
    expect(revisionBetter({ expected: 0.94, clusters: 0, challengeUsed: 4 }, { expected: 0.941, clusters: 0, challengeUsed: 4 })).toBe(false);
  });
});

// --- Story lessons -------------------------------------------------------------------------------------------------

function storySettings(overrides: object = {}) {
  const spec = sampleBatch({ seed: 21, count: 1, context: { sentences: 3, level: "n3" } })[0];
  return {
    source: "story" as const, sentenceCount: 3, supportLanguage: "en", register: "gentler" as const, level: "n3" as const, date: today(),
    story: {
      proposalId: key(), title: "The Bookseller in Kyoto", spec, premise: "A bookseller keeps one book nobody may buy, and a stranger asks for it every evening.",
      plan: ["The stranger arrives.", "The bookseller refuses.", "The reason is revealed."], resolution: "The book was the stranger's own childhood diary.",
      target: 0.95, newWords: 2, profile: { familiar: ["本", "店"], challenge: [{ lemma: "古書", reading: "こしょ", gloss: "old book", why: "listening" as const }], avoid: ["謄本"] },
      ...overrides,
    },
  };
}

describe("story lessons", () => {
  test("a story lesson keeps the proposal's title and the writer's key sentences; settings are checked before any reservation", async () => {
    const db = openDatabase(":memory:");
    const ledger = new UsageLedger(db, limits);
    const jobs = new LessonJobs(db, ledger, new MockLessonGenerator(0));
    const created = await jobs.create("owner", { idempotencyKey: key(), settings: storySettings() });
    if (!created.ok) throw new Error(JSON.stringify(created));
    await jobs.settled(created.job.id);
    const lesson = jobs.get("owner", created.job.id)?.lesson;
    expect(lesson).toMatchObject({ source: "story", title: "The Bookseller in Kyoto", keySentences: [1] });
    const before = ledger.summary("owner").recent.length;
    const incompatible = storySettings({ spec: { ...storySettings().story.spec, region: "mars", era: "c19" } });
    expect(await jobs.create("owner", { idempotencyKey: key(), settings: incompatible })).toMatchObject({ ok: false, code: "INVALID_SETTINGS" });
    expect(await jobs.create("owner", { idempotencyKey: key(), settings: { ...storySettings(), source: "topic", topic: "x" } })).toMatchObject({ ok: false });
    expect(ledger.summary("owner").recent.length).toBe(before);
  });

  test("the writer gets the story plan, the lexical policy and the profile before writing, with the story schema and no tools", async () => {
    const { fetch, calls } = fakeFetch([() => json({ status: "completed", model: "gpt-6-luna", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ ...output(3), key_sentences: [1, 9], sentences: output(3).sentences.map((sentence, index) => ({ ...sentence, speaker: index === 1 ? "店主" : null })) }) }] }], usage: { input_tokens: 3000, output_tokens: 4000 } })]);
    const generator = new OpenAiLessonGenerator({ client: new OpenAiClient({ apiKey: "sk-test-not-real", baseUrl: "https://api.invalid/v1", fetch }), pricing: new Pricing(), researchModel: "gpt-6-luna", lessonModel: "gpt-6-luna", researchEffort: "low", lessonEffort: "low", researchFormat: "text", maxSearchCalls: 3, maxRepairs: 1 });
    const result = await generator.generate({ id: key(), settings: storySettings(), now: new Date(), onStage: () => undefined });
    expect(result.ok).toBe(true);
    const body = calls[0].body as { tools?: unknown; input: string; instructions: string; text: { format: { name: string } } };
    expect(body.tools).toBeUndefined();
    expect(body.text.format.name).toBe("mini_story");
    expect(body.instructions).toContain("about 95 of every 100 running words");
    expect(body.instructions).toContain("never through labels");
    expect(body.input).toContain('<familiar_words>["本","店"]</familiar_words>');
    expect(body.input).toContain("古書");
    expect(body.input).toContain("A bookseller keeps one book nobody may buy");
    if (result.ok) {
      expect(result.lesson.keySentences).toEqual([1]);
      expect(result.lesson.sentences[1].speaker).toBe("店主");
      expect(result.lesson.sentences[0].speaker).toBeUndefined();
      expect(result.lesson.title).toBe("The Bookseller in Kyoto");
    }
  });

  test("news lessons may carry familiar words; facts come first in the instructions", async () => {
    const { fetch, calls } = fakeFetch([() => json({ status: "completed", model: "gpt-6-luna", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(output(3)) }] }], usage: { input_tokens: 1000, output_tokens: 1000 } })]);
    const generator = new OpenAiLessonGenerator({ client: new OpenAiClient({ apiKey: "sk-test-not-real", baseUrl: "https://api.invalid/v1", fetch }), pricing: new Pricing(), researchModel: "gpt-6-luna", lessonModel: "gpt-6-luna", researchEffort: "low", lessonEffort: "low", researchFormat: "text", maxSearchCalls: 3, maxRepairs: 0 });
    const report = { id: "r", eventId: "n1", scopeId: "global", retrievedAt: new Date().toISOString(), category: "economy", tags: [], summary: "s", facts: ["f"], claims: [], sources: [{ url: "https://news.example/a", title: "t", publisher: "p", published: today(), dateBasis: "page" }], model: "m", signature: "sig-0123456789" };
    await generator.generate({ id: key(), settings: { source: "news", sentenceCount: 3, supportLanguage: "en", register: "natural", date: today(), news: { entryId: "n1", title: "New figures on trade", reports: [report as never], profile: { familiar: ["貿易"] } } }, now: new Date(), onStage: () => undefined });
    const body = calls[0].body as { input: string; instructions: string };
    expect(body.input).toContain('<familiar_words>["貿易"]</familiar_words>');
    expect(body.instructions).toContain("Facts, attributions and established terminology always come first");
  });
});

describe("stories over HTTP", () => {
  test("suggestions are explicit, authenticated, idempotent jobs reserved as stories; titles in another language on request", async () => {
    const server = await startServer();
    const request = proposalRequest(5);
    expect((await server.request("/api/stories/proposals", { method: "POST", json: request })).status).toBe(401);
    await server.login();
    expect(((await (await server.request("/api/catalog")).json()) as { stories: unknown }).stories).toEqual({ id: "mock", mock: true });
    const created = await server.request("/api/stories/proposals", { method: "POST", json: request });
    expect(created.status).toBe(202);
    const job = await created.json() as { id: string };
    await server.app.stories.settled(job.id);
    const done = await (await server.request(`/api/stories/jobs/${job.id}`)).json() as { stage: string; result: { proposals: { id: string }[] } };
    expect(done.stage).toBe("done");
    expect(done.result.proposals.map(item => item.id)).toEqual(request.specs.map(spec => spec.id));
    expect((await server.request("/api/stories/proposals", { method: "POST", json: request })).status).toBe(200);
    expect((await server.request(`/api/news/jobs/${job.id}`)).status).toBe(404);
    const usage = await (await server.request("/api/admin/usage")).json() as { recent: { kind: string }[] };
    expect(usage.recent.map(item => item.kind)).toEqual(["story"]);
    const titles = await server.request("/api/stories/titles", { method: "POST", json: { language: "de", items: [{ id: request.specs[0].id, title: "The Bookseller in Kyoto", premise: "A bookseller keeps one book." }] } });
    expect(titles.status).toBe(200);
    expect((await server.request("/api/stories/titles", { method: "POST", json: { language: "ja", items: [] } })).status).toBe(400);
    const invalid = await server.request("/api/stories/proposals", { method: "POST", json: { ...proposalRequest(1), specs: [{ ...request.specs[0], era: "c19", region: "mars", realism: "speculative" }] } });
    expect(invalid.status).toBe(400);
  });
});

describe("backup of mini-stories", () => {
  test("version 5 carries the proposals lessons were made from, the variation history and the challenge state", async () => {
    const { exportLearner, parseLearnerExport } = await import("../../shared/learner/transfer.ts");
    const spec = sampleBatch({ seed: 2, count: 1, context })[0];
    const proposal = (id: string) => ({ id, kind: "story" as const, batchId: "b", createdAt: "2026-12-13T08:00:00.000Z", spec, titles: { en: "The Final Patient", ja: "最後の患者" }, place: "Uppsala", time: "Present day", metaLanguage: "en", premise: "p", plan: ["a", "b", "c"], resolution: "r", level: "n3" as const, sentences: 10, model: "m" });
    const made = { ...fixtureLesson(3), id: "55555555-5555-4555-8555-555555555555", origin: { kind: "story" as const, entryId: "linked" } };
    const history = recordOffered(emptyHistory, [spec]);
    const challenge = applyStory(initialChallenge(new Date()), outcome({ rating: "too-hard" }), new Date());
    const file = JSON.parse(JSON.stringify(exportLearner([], [], new Date(), { lessons: [made], proposals: [proposal("linked"), proposal("transient")], storyHistory: history, challenge })));
    const parsed = parseLearnerExport(file);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.from).toBe(5);
    expect(parsed.proposals.map(item => item.id)).toEqual(["linked"]);
    expect(parsed.storyHistory).toEqual(history);
    expect(parsed.challenge).toEqual(challenge);
    expect(parsed.lessons[0].origin).toEqual({ kind: "story", entryId: "linked" });
  });
});
