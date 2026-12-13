import { describe, expect, test } from "vitest";
import { bandOf, packBands } from "../../scripts/build-frequency-data.ts";
import { lexicalFamiliarity, revisionAdvice } from "../../shared/learner/coverage.ts";
import { addExposure, mergeExposures, shortHash } from "../../shared/learner/exposure.ts";
import {
  baselineProbability,
  evaluate,
  evaluationRules,
  type Example,
  featureNames,
  features,
  fit,
  predict,
  predictFitted,
  prequential,
  priorProbability,
  scores,
  type Snapshot,
  train,
  validState,
} from "../../shared/learner/familiarity.ts";
import { approximateRank, emptyFrequency, frequencyLookup } from "../../shared/learner/frequency.ts";
import { applyLesson, initialLevelState, levelChange } from "../../shared/learner/level.ts";
import type { Lexeme, ReviewCard, Sense, WordEvidence } from "../../shared/learner/model.ts";
import { retentionByContact } from "../../shared/learner/outcomes.ts";
import { lessonCheckCards, rateCard } from "../../shared/learner/review.ts";
import { buildSnapshot, cardsBefore } from "../../shared/learner/snapshot.ts";
import { random, syntheticHistory } from "../../shared/learner/synthetic.ts";
import { reviewSentenceCount, reviewTargetCount, selectCalibration, selectTargets, stratumOf } from "../../shared/learner/targets.ts";
import { senseKnowledge } from "../../shared/learner/evidence.ts";
import type { Lesson, Word } from "../../shared/lesson/model.ts";

// The familiarity estimator's algorithms, checked deterministically. Synthetic data verifies that training,
// evaluation and the safeguards work; it says nothing about how well the model predicts a real learner.

const base: Snapshot = {
  modality: "auditory",
  level: "n3",
  band: 5,
  morae: 3,
  kanji: 2,
  exposures: 0,
  contexts: 0,
  daysSinceExposure: null,
  help: 0,
  successes: 0,
  partial: 0,
  failures: 0,
  daysSinceSuccess: null,
  daysSinceAttempt: null,
  lastFailed: false,
  fsrs: null,
};
const snap = (change: Partial<Snapshot> = {}): Snapshot => ({ ...base, ...change });

describe("word frequency", () => {
  test("bands come from JMdict priority codes: the nf rank band, or common without a rank", () => {
    expect(bandOf(["news1", "nf03"])).toBe(3);
    expect(bandOf(["ichi1", "nf12", "nf05"])).toBe(5);
    expect(bandOf(["ichi1"])).toBe(0);
    expect(bandOf(["news2"])).toBeUndefined();
    expect(bandOf([])).toBeUndefined();
  });

  test("the compact format round-trips, including kana-only and katakana forms", () => {
    const entries = { "金利|きんり": 1, "する|する": 0, "コンピューター|こんぴゅーたー": 0, "市場|しじょう": 1 };
    const lookup = frequencyLookup({ format: "japanese-listening-frequency", version: 1, bandSize: 500, bands: packBands(entries) });
    expect(lookup.size).toBe(4);
    expect(lookup.band("金利", "きんり")).toBe(1);
    expect(lookup.band("コンピューター", "コンピューター")).toBe(0);
    expect(lookup.band("する", "する")).toBe(0);
    expect(lookup.band("金利", "かねり")).toBeUndefined();
    expect(emptyFrequency.band("金利", "きんり")).toBeUndefined();
  });

  test("ranks: the middle of the band; unranked common words and unlisted words are placed explicitly", () => {
    expect(approximateRank(1)).toBe(250);
    expect(approximateRank(10)).toBe(4750);
    expect(approximateRank(0)).toBe(4000);
    expect(approximateRank(undefined)).toBe(30000);
  });
});

describe("cold-start prior and baseline", () => {
  test("the prior rises with level and with frequency, and stays within bounds", () => {
    expect(priorProbability("n1", 20)).toBeGreaterThan(priorProbability("n3", 20));
    expect(priorProbability("n3", 20)).toBeGreaterThan(priorProbability("n5", 20));
    expect(priorProbability("n3", 1)).toBeGreaterThan(priorProbability("n3", 30));
    expect(priorProbability("n3", null)).toBeLessThan(priorProbability("n3", 40));
    for (const level of ["n5", "n1"] as const) for (const band of [null, 0, 1, 48]) {
      const p = priorProbability(level, band);
      expect(p).toBeGreaterThanOrEqual(0.03);
      expect(p).toBeLessThanOrEqual(0.97);
    }
    // Particles are among the most frequent words of any text, whatever their dictionary band.
    expect(priorProbability("n5", 0, "particle")).toBeGreaterThan(0.9);
  });

  test("without evidence the baseline is the prior; unaided outcomes move it, help lowers it, encounters barely", () => {
    const prior = priorProbability("n3", 5);
    expect(baselineProbability(snap())).toBeCloseTo(prior, 10);
    expect(baselineProbability(snap({ successes: 2 }))).toBeGreaterThan(prior);
    expect(baselineProbability(snap({ failures: 2 }))).toBeLessThan(prior);
    expect(baselineProbability(snap({ help: 2 }))).toBeLessThan(prior);
    expect(baselineProbability(snap({ help: 2 }))).toBeGreaterThan(baselineProbability(snap({ failures: 2 })));
    // Fifty unaided encounters weigh at most one success.
    expect(baselineProbability(snap({ exposures: 50, contexts: 50 }))).toBeCloseTo(baselineProbability(snap({ successes: 1 })), 10);
  });
});

describe("the learned model", () => {
  const history = syntheticHistory({ seed: 3, words: 400, outcomes: 600, level: "n3" });

  test("feature construction is deterministic and finite, with missing values encoded explicitly", () => {
    const a = features(snap({ exposures: null, contexts: null, fsrs: null }));
    expect(a).toEqual(features(snap({ exposures: null, contexts: null, fsrs: null })));
    expect(a).toHaveLength(featureNames.length);
    expect(a.every(Number.isFinite)).toBe(true);
    expect(a[featureNames.indexOf("encounters unknown")]).toBe(1);
    expect(a[featureNames.indexOf("FSRS known")]).toBe(0);
    expect(features(snap({ fsrs: 0.8 }))[featureNames.indexOf("FSRS known")]).toBe(1);
  });

  test("training is deterministic: the same outcomes give the same weights", () => {
    expect(fit(history).weights).toEqual(fit(history).weights);
  });

  test("with no outcomes the model is exactly the baseline (cold start)", () => {
    const model = fit([]);
    for (const item of history.slice(0, 20)) expect(predictFitted(model, item.snapshot)).toBeCloseTo(baselineProbability(item.snapshot), 6);
  });

  test("regularization keeps a handful of outcomes close to the baseline", () => {
    const few = history.slice(0, 5);
    const model = fit(few);
    const drift = history.slice(100, 200).map(item => Math.abs(predictFitted(model, item.snapshot) - baselineProbability(item.snapshot)));
    expect(Math.max(...drift)).toBeLessThan(0.25);
  });

  test("numerically stable: perfectly separable and constant outcomes give finite weights and probabilities", () => {
    const all = history.slice(0, 200).map(item => ({ ...item, y: 1 as const }));
    const separable = history.slice(0, 200).map(item => ({ ...item, y: (item.snapshot.successes > 0 ? 1 : 0) as 0 | 1 }));
    const extreme = history.slice(0, 50).map(item => ({ ...item, snapshot: { ...item.snapshot, exposures: 1e9, help: 1e9, daysSinceSuccess: 1e9 } }));
    for (const data of [all, separable, extreme]) {
      const model = fit(data);
      expect(model.weights.every(Number.isFinite)).toBe(true);
      const p = predictFitted(model, data[0].snapshot);
      expect(p).toBeGreaterThan(0);
      expect(p).toBeLessThan(1);
    }
  });

  test("a serialized state restores to the same predictions; a corrupted or outdated state falls back to the baseline", () => {
    const state = train(history, new Date("2026-12-12T00:00:00Z"));
    const restored = validState(JSON.parse(JSON.stringify(state)));
    expect(restored).not.toBeNull();
    const probe = history[123].snapshot;
    expect(predict(probe, restored).shadow).toBeCloseTo(predict(probe, state).shadow as number, 12);
    expect(validState({ ...state, featureVersion: 99 })).toBeNull();
    expect(validState({ ...state, models: { auditory: { ...state.models.auditory, weights: [1, 2] } } })).toBeNull();
    expect(validState({ ...state, models: { auditory: { ...state.models.auditory, sds: state.models.auditory?.sds.map(() => 0) } } })).toBeNull();
    expect(validState("garbage")).toBeNull();
    expect(predict(probe, null)).toMatchObject({ source: "baseline", shadow: null, p: baselineProbability(probe) });
  });
});

describe("chronological evaluation", () => {
  test("no leakage: changing later outcomes never changes an earlier prediction", () => {
    const history = syntheticHistory({ seed: 11, words: 300, outcomes: 300, level: "n3" });
    const before = prequential("auditory", history);
    const altered = history.map((item, index) => (index >= 200 ? { ...item, y: (1 - item.y) as 0 | 1 } : item));
    const after = prequential("auditory", altered);
    const cutoff = history[200].at;
    const earlier = (list: typeof before) => list.filter(item => item.at < cutoff).map(item => item.model);
    expect(earlier(after)).toEqual(earlier(before));
    // The first predictions need the minimum training set.
    expect(before).toHaveLength(history.length - evaluationRules.minTrain);
  });

  test("too few outcomes are not judged, and the baseline is kept", () => {
    const evaluation = evaluate("auditory", syntheticHistory({ seed: 5, words: 200, outcomes: 90, level: "n3" }));
    expect(evaluation.reason).toBe("too-few");
    expect(evaluation.active).toBe(false);
  });

  test("on a synthetic learner unlike the baseline's assumptions, the learned model wins clearly and is used", () => {
    const history = syntheticHistory({ seed: 21, words: 2_000, outcomes: 1_500, level: "n3" });
    const evaluation = evaluate("auditory", history);
    expect(evaluation.n).toBeGreaterThanOrEqual(evaluationRules.minEvaluated);
    expect(evaluation.model.logLoss).toBeLessThan(evaluation.baseline.logLoss);
    expect(evaluation.active).toBe(true);
  });

  test("when outcomes follow the baseline exactly, the learned model is not reliably better and stays in shadow mode", () => {
    const next = random(9);
    const history = syntheticHistory({ seed: 13, words: 1_000, outcomes: 600, level: "n3" })
      .map(item => ({ ...item, y: (next() < baselineProbability(item.snapshot) ? 1 : 0) as 0 | 1 }));
    const evaluation = evaluate("auditory", history);
    expect(evaluation.active).toBe(false);
    expect(evaluation.reason).toBe("not-better");
  });

  test("scores: log loss, Brier score, AUC and calibration bins", () => {
    const result = scores([{ p: 0.9, y: 1 }, { p: 0.8, y: 1 }, { p: 0.2, y: 0 }, { p: 0.6, y: 0 }]);
    expect(result.auc).toBe(1);
    expect(result.brier).toBeCloseTo((0.01 + 0.04 + 0.04 + 0.36) / 4, 10);
    expect(result.calibration.reduce((sum, bin) => sum + bin.n, 0)).toBe(4);
    expect(scores([{ p: 0.5, y: 1 }]).auc).toBeNull();
  });
});

describe("inputs from the learner's records", () => {
  const at = (day: number) => new Date(Date.UTC(2026, 10, day)).toISOString();
  const event = (day: number, change: Partial<WordEvidence>): WordEvidence => ({
    id: `e${day}${change.kind ?? ""}${change.wordId ?? ""}`, at: at(day), subject: "sense", lexemeId: "lemma:金利|きんり", senseId: "lemma:金利|きんり#a",
    kind: "translation", stage: "listen", source: "observed", lessonId: "L", wordId: "w1", ...change,
  });
  const review = (day: number, rating: WordEvidence["rating"], change: Partial<WordEvidence> = {}) =>
    event(day, { kind: "review", stage: "review", source: "self-assessed", dimension: "connected", activity: "connected", rating, assisted: false, wordId: `r${day}`, ...change });

  test("only what happened before the moment counts: no outcome can see itself or the future", () => {
    const events = [review(1, "again"), review(3, "good"), review(5, "good")];
    const snapshot = buildSnapshot({ modality: "auditory", level: "n3", frequency: emptyFrequency, lemma: "金利", lemmaReading: "きんり", events, exposureKnown: true, now: new Date(at(3)) });
    expect(snapshot).toMatchObject({ successes: 0, failures: 1, lastFailed: true, daysSinceAttempt: 2 });
  });

  test("help counts once per occurrence and only in its modality; assisted attempts are not outcomes", () => {
    const events = [
      event(1, { kind: "listen-word-help" }), event(1, { kind: "slow-word" }), event(2, { kind: "translation", wordId: "w2" }),
      event(2, { kind: "reading", stage: "read", wordId: "w3" }),
      review(3, "good", { assisted: true }),
    ];
    const heard = buildSnapshot({ modality: "auditory", level: "n3", frequency: emptyFrequency, lemma: "金利", lemmaReading: "きんり", events, exposureKnown: true, now: new Date(at(9)) });
    const written = buildSnapshot({ modality: "orthographic", level: "n3", frequency: emptyFrequency, lemma: "金利", lemmaReading: "きんり", events, exposureKnown: true, now: new Date(at(9)) });
    expect(heard.help).toBe(2);
    expect(written.help).toBe(1);
    expect(heard.successes + heard.failures + heard.partial).toBe(0);
  });

  test("outcomes recorded before encounters were tracked have their encounters marked unknown, not zero", () => {
    const snapshot = buildSnapshot({ modality: "auditory", level: "n3", frequency: emptyFrequency, lemma: "金利", lemmaReading: "きんり", events: [], exposureKnown: false, now: new Date(at(3)) });
    expect(snapshot.exposures).toBeNull();
    expect(snapshot.daysSinceExposure).toBeNull();
  });

  test("FSRS cards replayed from the recorded outcomes match the cards stored at the time", () => {
    const events = [review(1, "again"), review(2, "good"), review(9, "hard"), review(20, "good")];
    const before = cardsBefore(events, "connected");
    let card: ReviewCard | undefined;
    for (const item of events) {
      expect(before.get(item.id)).toEqual(card ?? null);
      card = rateCard(card, item.rating as NonNullable<WordEvidence["rating"]>, false, new Date(item.at));
    }
  });
});

describe("expected lexical familiarity of a lesson", () => {
  const word = (id: string, lemma: string, pos: Word["pos"] = "noun"): Word => ({ id, kind: "word", text: lemma, segments: [[lemma]], romaji: "", meaning: lemma, lemma, lemmaReading: lemma, pos });
  const lesson = (tokens: Word[][]): Pick<Lesson, "sentences"> => ({
    sentences: tokens.map((words, index) => ({
      id: `s${index}`, text: "", translation: "",
      phrases: [{ id: `p${index}`, text: "", translation: "", tokens: [...words, { id: `x${index}`, kind: "punctuation", text: "。" }] }],
    })),
  });
  const known: Record<string, number> = { a: 1, b: 1, c: 0.9, t: 0.4, rare: 0.1, name: 0 };

  test("counts running words: punctuation never, proper nouns left out, repeats each time, review words apart", () => {
    const material = lesson([[word("1", "a"), word("2", "a"), word("3", "t"), word("4", "name", "proper-noun")], [word("5", "b"), word("6", "rare"), word("7", "c")]]);
    const report = lexicalFamiliarity(material, item => ({ p: known[item.lemma as string], evidence: item.lemma !== "rare" }), new Set(["3"]), "auditory");
    expect(report.counted).toBe(6);
    expect(report.excluded).toBe(1);
    expect(report.expected).toBeCloseTo((1 + 1 + 0.4 + 1 + 0.1 + 0.9) / 6, 3);
    expect(report).toMatchObject({ targets: 1, familiar: 4, uncertain: 0, unfamiliar: 1, priorOnly: 1 });
    expect(report.unfamiliarWords.map(item => item.lemma)).toEqual(["rare"]);
    expect(report.densest).toBeCloseTo(1 / 3, 3);
  });

  test("one revision is advised only far below the goal, for several unfamiliar words, and never from priors alone", () => {
    const words = Array.from({ length: 20 }, (_, index) => word(`${index}`, index < 4 ? `rare${index}` : "a"));
    const material = lesson([words]);
    const p = (item: Word) => ((item.lemma as string).startsWith("rare") ? 0.1 : 0.95);
    const evidenced = lexicalFamiliarity(material, item => ({ p: p(item), evidence: true }), new Set(), "auditory");
    expect(evidenced.expected).toBeLessThan(0.85);
    expect(revisionAdvice(evidenced)).toMatchObject({ advised: true });
    expect(revisionAdvice(evidenced).replace).toHaveLength(4);
    const priorsOnly = lexicalFamiliarity(material, item => ({ p: p(item), evidence: false }), new Set(), "auditory");
    expect(revisionAdvice(priorsOnly).advised).toBe(false);
    const close = lexicalFamiliarity(lesson([[...words.slice(3)]]), item => ({ p: p(item), evidence: true }), new Set(), "auditory");
    expect(revisionAdvice(close).advised).toBe(false);
  });
});

describe("review words for a review lesson", () => {
  const now = new Date("2026-12-12T12:00:00Z");
  const card = (change: Partial<ReviewCard>): ReviewCard => ({ due: "2026-12-10T00:00:00Z", stability: 2, difficulty: 6, elapsedDays: 2, scheduledDays: 2, learningSteps: 0, reps: 3, lapses: 0, state: 2, lastReview: "2026-12-08T00:00:00Z", lastRating: "good", lastAssisted: false, ...change });
  const view = (lemma: string, reviews: Sense["reviews"], pos: Lexeme["pos"] = "noun") => {
    const sense: Sense = { id: `lemma:${lemma}|x#1`, gloss: lemma, language: "en", status: "single", createdAt: "2026-11-01T00:00:00Z", occurrences: [], encounters: 5, marked: false, markedAt: null, reviews };
    const lexeme: Lexeme = { id: `lemma:${lemma}|x`, version: 2, basis: "lemma", lemma, lemmaReading: "x", pos, firstSeenAt: "2026-11-01T00:00:00Z", lastSeenAt: "2026-11-01T00:00:00Z", senses: [sense] };
    return { lexeme, sense, knowledge: senseKnowledge(sense, [], now) };
  };

  test("the number of review words fits the lesson's length and level", () => {
    expect(reviewTargetCount(10, "n3")).toBe(6);
    expect(reviewTargetCount(10, "n1")).toBe(8);
    expect(reviewTargetCount(3, "n5")).toBe(1);
    expect(reviewTargetCount(20, "n1")).toBe(12);
    // Few words waiting: a shorter lesson, never under three sentences.
    expect(reviewSentenceCount(2, 10, "n3")).toBe(4);
    expect(reviewSentenceCount(1, 10, "n3")).toBe(3);
    expect(reviewSentenceCount(40, 10, "n3")).toBe(10);
  });

  test("failed words take at most half the places, and grammatical words are left to word exercises", () => {
    const failed = Array.from({ length: 6 }, (_, index) => view(`f${index}`, { connected: card({ lastRating: "again", lapses: 3 }) }));
    const due = Array.from({ length: 6 }, (_, index) => view(`d${index}`, { connected: card({}) }));
    const chosen = selectTargets([...failed, ...due, view("を", { connected: card({ lastRating: "again" }) }, "particle")], "balanced", now, 6, { forLesson: true });
    expect(chosen).toHaveLength(6);
    expect(chosen.filter(item => item.target.lemma.startsWith("f"))).toHaveLength(3);
    expect(chosen.some(item => item.target.lemma === "を")).toBe(false);
    // Repeatedly failed words ask for a supportive context.
    expect(chosen.find(item => item.target.lemma.startsWith("f"))?.target.support).toBe("high");
    expect(chosen.find(item => item.target.lemma.startsWith("d"))?.dimensions).toEqual(["connected"]);
  });

  test("calibration words: not difficult, rotating strata, deterministic, with the reason recorded", () => {
    const candidates = [
      { lexemeId: "lemma:a|a", lemma: "a", lemmaReading: "a", gloss: "A", p: 0.95, evidence: true },
      { lexemeId: "lemma:b|b", lemma: "b", lemmaReading: "b", gloss: "B", p: 0.65, evidence: true },
      { lexemeId: "lemma:c|c", lemma: "c", lemmaReading: "c", gloss: "C", p: 0.9, evidence: false },
      { lexemeId: "lemma:は|は", lemma: "は", lemmaReading: "は", gloss: "topic", p: 0.99, evidence: true, pos: "particle" as const },
    ];
    expect(candidates.map(stratumOf)).toEqual(["familiar", "moderate", "uncertain", "familiar"]);
    const one = selectCalibration(candidates, 4, "2026-12-12|4");
    expect(one).toHaveLength(1);
    expect(one).toEqual(selectCalibration(candidates, 4, "2026-12-12|4"));
    expect(one[0].target.reasons[0]).toBe(`calibration:${one[0].stratum}`);
    expect(one[0].target.id).toBe(`calibration:${one[0].lexemeId}`);
    const two = selectCalibration(candidates, 8, "seed");
    expect(two).toHaveLength(2);
    expect(new Set(two.map(item => item.stratum)).size).toBe(2);
    expect(two.some(item => item.target.lemma === "は")).toBe(false);
  });
});

describe("encounters", () => {
  const input = (wordId: string, modality: "auditory" | "orthographic" = "auditory", sentenceId = "s1") => ({
    lexeme: { id: "lemma:金利|きんり", lemma: "金利", lemmaReading: "きんり" }, gloss: "interest rate", language: "en",
    lessonId: "L", sentenceId, wordId, modality, at: "2026-12-12T10:00:00.000Z",
  });

  test("the same occurrence counts once; another occurrence in the same sentence is not a new context", () => {
    let exposure = addExposure(undefined, input("w1"));
    exposure = addExposure(exposure, input("w1"));
    expect(exposure.heard).toMatchObject({ n: 1, contexts: 1 });
    exposure = addExposure(exposure, input("w2"));
    expect(exposure.heard).toMatchObject({ n: 2, contexts: 1 });
    exposure = addExposure(exposure, input("w3", "auditory", "s2"));
    expect(exposure.heard).toMatchObject({ n: 3, contexts: 2 });
  });

  test("heard and read are separate", () => {
    const exposure = addExposure(addExposure(undefined, input("w1")), input("w1", "orthographic"));
    expect(exposure.heard.n).toBe(1);
    expect(exposure.read.n).toBe(1);
  });

  test("merging for import is idempotent", () => {
    const a = addExposure(addExposure(undefined, input("w1")), input("w2", "auditory", "s2"));
    const once = mergeExposures(a, a);
    expect(once.heard.n).toBe(2);
    expect(mergeExposures(once, a)).toEqual(once);
    expect(shortHash("abc")).toBe(shortHash("abc"));
  });
});

describe("checks in review lessons", () => {
  test("Knew it also counts for the easier listening and meaning cards it was chosen for; misses only for connected speech", () => {
    expect(lessonCheckCards(["meaning", "reading", "listening"], "knew")).toEqual(["connected", "meaning", "listening"]);
    expect(lessonCheckCards(["meaning", "listening"], "missed")).toEqual(["connected"]);
    expect(lessonCheckCards(["meaning"], "unsure")).toEqual(["connected"]);
    expect(lessonCheckCards(["reading", "pronunciation"], "knew")).toEqual(["connected"]);
  });
});

describe("adaptive level", () => {
  const signals = { lessonId: "L1", wordsHeard: 100, wordsHelped: 5, sentencesHeard: 10, checks: 0, knownChecks: 0 };

  test("changes are gradual, bounded and explained", () => {
    expect(levelChange(signals).delta).toBe(0);
    expect(levelChange({ ...signals, rating: "too-hard" })).toMatchObject({ delta: -0.5 });
    expect(levelChange({ ...signals, rating: "too-hard", wordsHelped: 30, checks: 6, knownChecks: 1 }).delta).toBe(-0.5);
    expect(levelChange({ ...signals, wordsHelped: 0 })).toMatchObject({ delta: 0.25, reasons: ["no listening help"] });
    expect(levelChange({ ...signals, checks: 4, knownChecks: 0 }).delta).toBe(0);
  });

  test("one lesson counts once, the level stays within N5–N1, and the starting level never moves", () => {
    const now = new Date("2026-12-12T00:00:00Z");
    let state = initialLevelState("n1", now);
    state = applyLesson(state, { ...signals, rating: "too-easy" }, now);
    expect(state.value).toBe(5);
    state = applyLesson(state, { ...signals, lessonId: "L2", rating: "too-hard" }, now);
    expect(state.value).toBe(4.5);
    expect(applyLesson(state, { ...signals, lessonId: "L2", rating: "too-hard" }, now)).toBe(state);
    expect(state.initial).toBe(5);
    expect(state.history[0]).toMatchObject({ lessonId: "L2", reason: "rated too hard" });
  });
});

describe("retention by time since the last contact", () => {
  test("recent encounters are not mistaken for long-term retention; unknown intervals are counted apart", () => {
    const outcome = (daysSinceExposure: number | null, daysSinceAttempt: number | null, y: 0 | 1, exposures: number | null = 3) => ({ snapshot: { exposures, daysSinceExposure, daysSinceAttempt }, y });
    const cells = retentionByContact([
      outcome(0.2, 40, 1),
      outcome(10, 12, 1),
      outcome(45, 60, 0),
      outcome(null, null, 1),
      outcome(null, null, 0, null),
    ]);
    expect(cells.under1d).toEqual({ n: 1, recalled: 1 });
    expect(cells["7d"]).toEqual({ n: 1, recalled: 1 });
    expect(cells["30d"]).toEqual({ n: 1, recalled: 0 });
    expect(cells.first).toEqual({ n: 1, recalled: 1 });
    expect(cells.unknown).toEqual({ n: 1, recalled: 0 });
  });
});

/** Typed so that a change to the example shape is caught here. */
export const exampleShape: Example = { snapshot: base, y: 1 };
