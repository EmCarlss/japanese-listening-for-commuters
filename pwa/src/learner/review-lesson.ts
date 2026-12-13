import { type FamiliarityReport, revisionAdvice } from "../../shared/learner/coverage.ts";
import type { Modality } from "../../shared/learner/exposure.ts";
import { lexemeIdentity } from "../../shared/learner/identity.ts";
import type { Dimension } from "../../shared/learner/model.ts";
import type { PlannedTarget, ReviewPlan } from "../../shared/learner/plan.ts";
import { recallProbability, reviewQueue } from "../../shared/learner/review.ts";
import { type CalibrationCandidate, reviewSentenceCount, reviewTargetCount, selectCalibration, selectTargets } from "../../shared/learner/targets.ts";
import { segmentsText } from "../../shared/lesson/annotated.ts";
import type { JlptLevel } from "../../shared/lesson/levels.ts";
import type { Lesson, Word } from "../../shared/lesson/model.ts";
import { type LessonSettings, localDate, type PracticeFocus, type PracticeKind, type PracticeStyle, type PracticeTarget } from "../../shared/lesson/settings.ts";
import { defaultSupportLanguage } from "../../shared/languages.ts";
import { all } from "../app/db.ts";
import { learnerSnapshot, type LearnerSnapshot } from "../app/learner.ts";
import type { Prefs } from "../app/prefs.ts";
import { effectiveLevel, estimate, type Estimator, lessonFamiliarity, loadEstimator, startingLevel } from "./estimator.ts";

// Personalized review lessons: what to practise, how much, and in what kind of text, decided on the device from FSRS
// schedules, the evidence and the familiarity estimator, so that the learner only presses Start review. The existing
// practice pipeline writes the text; nothing here is a second generator. docs/standalone-pwa/review.md.

export type ReviewFocusPref = Prefs["review"]["focus"];

export const focusOf = (focus: ReviewFocusPref): PracticeFocus => (focus === "auto" ? "balanced" : focus);
/** Review lessons are heard first: the reading focus is the only one whose words are estimated as written words. */
export const modalityFor = (focus: PracticeFocus): Modality => (focus === "reading" ? "orthographic" : "auditory");

/** A story reads well from about six sentences; shorter reviews are separate sentences. */
export function styleFor(style: Prefs["review"]["style"], sentences: number): PracticeStyle {
  if (style !== "auto") return style;
  return sentences >= 6 ? "story" : "sentences";
}

export function kindFor(focus: PracticeFocus, style: PracticeStyle): PracticeKind {
  return focus === "listening" ? "listening" : focus === "reading" ? "reading" : style;
}

/** The level review material and new lessons are written at now. */
export function currentLevel(prefs: Pick<Prefs, "level">, estimator: Estimator): JlptLevel {
  return prefs.level === "adaptive" ? effectiveLevel(estimator.levelState) : prefs.level;
}

/** What the review screen shows before anything is prepared: cheap, from the snapshot only. */
export function reviewSummary(snapshot: LearnerSnapshot, focus: ReviewFocusPref, now = new Date()) {
  const words = selectTargets(snapshot.senses, focusOf(focus), now, 50, { forLesson: true }).length;
  const exercises = reviewQueue(snapshot.senses, now, { limit: 20, newLimit: 8 }).length;
  const known = snapshot.lexemes.length;
  return { words, exercises, known };
}

export type Prepared =
  | { readonly ok: true; readonly settings: LessonSettings; readonly plan: ReviewPlan; readonly mode: "due" | "maintenance" }
  | { readonly ok: false; readonly reason: "no-words" };

const grammatical = new Set(["particle", "auxiliary", "proper-noun"]);

/**
 * Everything for one review lesson: the review words and why, a few calibration words, the learner profile for the
 * writer, the length and the level. Nothing is sent until the caller creates the lesson.
 */
export async function prepareReview(prefs: Prefs, now = new Date()): Promise<Prepared> {
  const estimator = await loadEstimator(startingLevel(prefs.level, prefs.register), now);
  const level = currentLevel(prefs, estimator);
  const snapshot = await learnerSnapshot(now);
  const exposures = await all("exposures");
  const focus = focusOf(prefs.review.focus);
  const modality = modalityFor(focus);
  const options = { frequency: estimator.frequency, forLesson: true };
  const available = selectTargets(snapshot.senses, focus, now, 50, options);
  let mode: "due" | "maintenance" = "due";
  let chosen: { target: PracticeTarget; lexemeId: string; senseId?: string; dimensions: readonly Dimension[]; reason: string; predicted: number }[] = [];
  let sentences = prefs.review.sentences;
  const predictedFor = (lexemeId: string, senseId: string | undefined) => {
    const view = snapshot.senses.find(item => item.lexeme.id === lexemeId && item.sense.id === senseId);
    if (!view) return 0.5;
    return estimate({ ...estimator, now }, { lemma: view.lexeme.lemma, lemmaReading: view.lexeme.lemmaReading, pos: view.lexeme.pos, sense: view.sense, events: view.evidence, exposure: exposures.find(item => item.id === lexemeId) }, modality).p;
  };
  if (available.length > 0) {
    sentences = reviewSentenceCount(available.length, prefs.review.sentences, level);
    chosen = available.slice(0, reviewTargetCount(sentences, level)).map(item => ({
      target: item.target,
      lexemeId: item.lexemeId,
      senseId: item.target.id,
      dimensions: item.dimensions,
      reason: item.target.reasons[0] ?? "review",
      predicted: predictedFor(item.lexemeId, item.target.id),
    }));
  } else {
    // Nothing due and no difficulty: keep words fresh that have been reviewed, least likely remembered first. Nothing
    // is presented as a difficulty.
    mode = "maintenance";
    sentences = Math.min(prefs.review.sentences, 5);
    const reviewed = snapshot.senses
      .filter(view => !grammatical.has(view.lexeme.pos ?? "") && Object.values(view.sense.reviews).some(card => card?.lastReview))
      .map(view => ({ view, r: Math.min(...Object.values(view.sense.reviews).map(card => recallProbability(card, now) ?? 1)) }))
      .sort((a, b) => a.r - b.r)
      .filter((item, index, list) => list.findIndex(other => other.view.lexeme.id === item.view.lexeme.id) === index)
      .slice(0, Math.max(1, reviewTargetCount(sentences, level) - 1));
    chosen = reviewed.map(({ view }) => ({
      target: {
        id: view.sense.id,
        lemma: view.lexeme.lemma,
        lemmaReading: view.lexeme.lemmaReading,
        gloss: view.sense.gloss,
        ...(view.sense.definition ? { definition: segmentsText(view.sense.definition) } : {}),
        ...(view.lexeme.pos ? { pos: view.lexeme.pos } : {}),
        seenIn: [...new Set(view.sense.occurrences.map(item => item.sentence))].slice(0, 2),
        reasons: ["maintenance"],
      },
      lexemeId: view.lexeme.id,
      senseId: view.sense.id,
      dimensions: ["connected"] as Dimension[],
      reason: "maintenance",
      predicted: predictedFor(view.lexeme.id, view.sense.id),
    }));
  }

  // Calibration words: encountered, not difficult, not already chosen. A deterministic sample keeps this cheap.
  const taken = new Set(chosen.map(item => item.lexemeId));
  const difficult = new Set(snapshot.senses.filter(view => view.sense.marked || Object.values(view.knowledge).some(item => item.state === "possible" || item.state === "confirmed")).map(view => view.lexeme.id));
  const seed = `${localDate(now)}|${chosen.length}`;
  const pool = exposures
    .filter(item => item.heard.n + item.read.n > 0 && item.gloss && !taken.has(item.id) && !difficult.has(item.id) && !grammatical.has(item.pos ?? ""))
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .slice(0, 400);
  const lexemeById = new Map(snapshot.lexemes.map(lexeme => [lexeme.id, lexeme]));
  const candidates: CalibrationCandidate[] = pool.map(item => {
    const lexeme = lexemeById.get(item.id);
    const sense = lexeme?.senses.length === 1 ? lexeme.senses[0] : undefined;
    const view = sense ? snapshot.senses.find(entry => entry.sense.id === sense.id) : undefined;
    const prediction = estimate({ ...estimator, now }, { lemma: item.lemma, lemmaReading: item.lemmaReading, pos: item.pos, sense, events: view?.evidence ?? [], exposure: item }, modality);
    return {
      lexemeId: item.id,
      ...(sense ? { senseId: sense.id } : {}),
      lemma: item.lemma,
      lemmaReading: item.lemmaReading,
      gloss: sense?.gloss ?? item.gloss ?? "",
      ...(item.pos ? { pos: item.pos } : {}),
      ...(sense?.definition ? { definition: segmentsText(sense.definition) } : {}),
      ...(sense?.occurrences[0] ? { seenIn: sense.occurrences[0].sentence } : {}),
      p: prediction.p,
      evidence: prediction.evidence,
    };
  });
  const calibration = selectCalibration(candidates, chosen.length, seed);
  if (chosen.length === 0 && calibration.length === 0) return { ok: false, reason: "no-words" };

  // The learner profile: a sample of confidently familiar words to build the text from, and known difficulties to avoid.
  const familiar = candidates.filter(item => item.evidence && item.p >= 0.9).map(item => item.lemma);
  const familiarFromSenses = snapshot.senses
    .filter(view => Object.values(view.knowledge).some(item => item.state === "recalled") && !taken.has(view.lexeme.id))
    .map(view => view.lexeme.lemma);
  const avoid = snapshot.senses
    .filter(view => difficult.has(view.lexeme.id) && !taken.has(view.lexeme.id) && !grammatical.has(view.lexeme.pos ?? ""))
    .map(view => view.lexeme.lemma);
  const profile = { familiar: [...new Set([...familiarFromSenses, ...familiar])].slice(0, 60), avoid: [...new Set(avoid)].slice(0, 20) };

  const style = styleFor(prefs.review.style, sentences);
  const targets = [...chosen.map(item => item.target), ...calibration.map(item => item.target)];
  const planned: PlannedTarget[] = [
    ...chosen.map(item => ({ id: item.target.id, lexemeId: item.lexemeId, ...(item.senseId ? { senseId: item.senseId } : {}), dimensions: item.dimensions, role: "review" as const, reason: item.reason, predicted: round(item.predicted) })),
    ...calibration.map(item => ({ id: item.target.id, lexemeId: item.lexemeId, ...(item.senseId ? { senseId: item.senseId } : {}), dimensions: ["connected"] as Dimension[], role: "calibration" as const, reason: `calibration:${item.stratum}`, predicted: round(item.p) })),
  ];
  const settings: LessonSettings = {
    source: "practice",
    sentenceCount: sentences,
    supportLanguage: prefs.supportLanguage ?? defaultSupportLanguage(navigator.language),
    register: level === "n1" ? "natural" : "gentler",
    learnerLevel: prefs.learnerLevel,
    level,
    levelChoice: prefs.level === "adaptive" ? "adaptive" : "manual",
    date: localDate(now),
    practice: { kind: kindFor(focus, style), style, focus, targets, ...(profile.familiar.length + profile.avoid.length > 0 ? { profile } : {}) },
  };
  const plan: ReviewPlan = { createdAt: now.toISOString(), focus, modality, targets: planned };
  return { ok: true, settings, plan, mode };
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** The review words of a review lesson, as planned; older practice lessons get a plan from their report. */
export function plannedTargets(lesson: Lesson): readonly PlannedTarget[] {
  if (lesson.review) return lesson.review.targets;
  const words = new Map(lesson.sentences.flatMap(sentence => sentence.phrases.flatMap(phrase => phrase.tokens)).filter((token): token is Word => token.kind === "word").map(word => [word.id, word]));
  return (lesson.practice?.included ?? []).map(item => {
    const word = words.get(item.tokenIds[0]);
    return { id: item.id, lexemeId: word ? lexemeIdentity(word).id : item.id.split("#")[0], senseId: item.id, dimensions: ["connected"], role: "review" as const, reason: "practice", predicted: Number.NaN };
  });
}

/** The tokens of each planned review word that the lesson uses in the intended sense. */
export function targetTokens(lesson: Lesson): Map<string, PlannedTarget> {
  const planned = new Map(plannedTargets(lesson).map(target => [target.id, target]));
  const byToken = new Map<string, PlannedTarget>();
  for (const item of lesson.practice?.included ?? []) {
    const target = planned.get(item.id);
    if (target) for (const tokenId of item.tokenIds) byToken.set(tokenId, target);
  }
  return byToken;
}

/**
 * After generation: the lesson's expected familiarity for this learner, and whether one revision is worth asking for.
 * With an earlier version (this is the revision), the better of the two is kept: a revision that is not more familiar,
 * or that drops review words, does not replace the original.
 */
export async function finalizeReview(lesson: Lesson, plan: ReviewPlan, settings: LessonSettings, prefs: Prefs, original?: Lesson): Promise<{ lesson: Lesson; revise?: LessonSettings }> {
  const estimator = await loadEstimator(startingLevel(prefs.level, prefs.register));
  const ids = new Set((lesson.practice?.included ?? []).flatMap(item => item.tokenIds));
  const familiarity: FamiliarityReport = await lessonFamiliarity(lesson, ids, plan.modality, estimator);
  const withPlan = (item: Lesson, report: FamiliarityReport | undefined, revision: ReviewPlan["revision"]): Lesson => ({ ...item, review: { ...plan, ...(report ? { familiarity: report } : {}), revision } });
  if (original) {
    const before = original.review?.familiarity;
    const included = (item: Lesson) => item.practice?.included.length ?? 0;
    const better = !before || (familiarity.expected > before.expected && included(lesson) >= included(original) - 1);
    return { lesson: better ? withPlan(lesson, familiarity, "revised") : withPlan(original, before, "kept") };
  }
  const advice = revisionAdvice(familiarity);
  const reviewed = withPlan(lesson, familiarity, "none");
  if (!advice.advised || !settings.practice) return { lesson: reviewed };
  return {
    lesson: reviewed,
    revise: {
      ...settings,
      practice: {
        ...settings.practice,
        revise: { sentences: lesson.sentences.map(sentence => sentence.text.slice(0, 200)), replace: advice.replace.map(word => ({ lemma: word.lemma.slice(0, 40), reading: word.reading.slice(0, 80) })) },
      },
    },
  };
}
