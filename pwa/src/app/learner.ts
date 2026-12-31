import { useEffect, useState } from "react";
import { evidenceBySense, type Knowledge, senseKnowledge } from "../../shared/learner/evidence.ts";
import { addExposure, mergeExposures, type Modality } from "../../shared/learner/exposure.ts";
import { validLevelState } from "../../shared/learner/level.ts";
import { modalityOf, outcomeOf } from "../../shared/learner/familiarity.ts";
import { attachOccurrence, attachToSense, lexemeIdentity, occurrenceFor, randomId, setMarked } from "../../shared/learner/identity.ts";
import type { PlannedTarget } from "../../shared/learner/plan.ts";
import { type Evidence, type EvidenceKind, type EvidenceStage, type KanjiEvidence, type Lexeme, type Rating, resolveSense, type ReviewCard, type Sense, type UnitEvidence, type WordEvidence } from "../../shared/learner/model.ts";
import { type Answer, answerRating, lessonCheckCards, postponeCard, rateCard, type ReviewItem } from "../../shared/learner/review.ts";
import { applyAssessment, assessmentRequest } from "../../shared/learner/senses.ts";
import { exportLearner, mergeLexemes, mergeNewsEntries, mergePositions, parseLearnerExport } from "../../shared/learner/transfer.ts";
import type { LessonPosition } from "../../shared/catalog/state.ts";
import { defaultNewsPrefs } from "../../shared/news/geography.ts";
import { validHistory } from "../../shared/stories/sampler.ts";
import { validChallenge } from "../../shared/learner/challenge.ts";
import { getPrefs, setPrefs, validNewsPrefs } from "./prefs.ts";
import type { Lesson, Sentence, Word } from "../../shared/lesson/model.ts";
import { api } from "./api.ts";
import { importStudy, readStudy } from "../kanji/study.ts";
import { loadKanjiCourse } from "../kanji/course.ts";
import { all, evidenceFor, get, getMany, putAll, removeAll, type StoredExample, update, updateMany } from "./db.ts";
import { estimate, type Estimator } from "../learner/estimator.ts";

// The learner model on this device (IndexedDB), the authoritative store. Every observation is appended as an evidence
// event in the same transaction that records the occurrence on its lexeme, so the two never disagree. Writes never
// block the interaction that caused them. Nothing is sent anywhere except a sense assessment the learner asks for.

const listeners = new Set<() => void>();

/**
 * The learner model as last read, kept in memory for this session: reading every evidence event takes hundreds of
 * milliseconds once there are years of them (docs/standalone-pwa/familiarity.md), so after the first read only the
 * words that changed are read again, through the evidence index. Any change not tied to known words rereads all.
 */
let cache: { lexemes: Map<string, Lexeme>; evidence: Map<string, Evidence> } | undefined;
let stale: Set<string> | "all" = "all";

/** Tells the views that the model changed: for these words, or for everything when none are named. */
const notify = (lexemeIds?: readonly string[]) => {
  if (!lexemeIds || stale === "all") stale = "all";
  else for (const id of lexemeIds) stale.add(id);
  for (const listener of listeners) listener();
};

const recentObservations = new Map<string, number>();
const repeatWindowMs = 6 * 3_600_000;

/** How long each stored observation took, for diagnostics: milliseconds, no content. */
export const learnerTimings: number[] = [];

/**
 * Records what the learner did with a word: the occurrence on its lexeme and sense, and the evidence event. Revealing
 * the meaning in the support language also puts the sense in the difficult-word collection, as before.
 */
export async function observeWord(lesson: Lesson, sentence: Sentence, word: Word, kind: Exclude<EvidenceKind, "review">, stage: EvidenceStage, now = new Date()) {
  // The same request about the same occurrence, repeated within a few hours (tapping a word again, replaying it slowly
  // twice), is one observation: repeating it adds no information and would inflate the evidence.
  const key = `${kind}|${stage}|${lesson.id}|${word.id}`;
  const previous = recentObservations.get(key);
  if (previous !== undefined && now.getTime() - previous < repeatWindowMs) return undefined;
  recentObservations.set(key, now.getTime());
  if (recentObservations.size > 500) recentObservations.delete(recentObservations.keys().next().value as string);
  const started = performance.now();
  const { id } = lexemeIdentity(word);
  const occurrence = occurrenceFor(lesson, sentence, word, now);
  let senseId = "";
  const lexeme = await update("lexemes", id, existing => {
    const attached = attachOccurrence(existing, word, occurrence, randomId);
    senseId = attached.senseId;
    return kind === "translation" ? setMarked(attached.lexeme, senseId, true, occurrence.at) : attached.lexeme;
  }, () => {
    const event: WordEvidence = {
      id: crypto.randomUUID(),
      at: occurrence.at,
      subject: "sense",
      lexemeId: id,
      senseId,
      kind,
      stage,
      source: "observed",
      lessonId: lesson.id,
      sentenceId: sentence.id,
      wordId: word.id,
    };
    return [{ store: "evidence", key: event.id, value: event }];
  });
  learnerTimings.push(performance.now() - started);
  if (learnerTimings.length > 100) learnerTimings.shift();
  notify([id]);
  return { lexeme, senseId };
}

/**
 * Records that words were encountered without a request for help: heard in completed listening, or displayed for
 * reading. One compact aggregate per word; the same occurrence counts once per modality. Silent: it does not refresh
 * the learner views, so listening never waits for it.
 */
export async function recordEncounters(lesson: Lesson, sentence: Sentence, words: readonly Word[], modality: Modality, now = new Date()) {
  if (words.length === 0) return;
  const at = now.toISOString();
  const byLexeme = new Map<string, Word[]>();
  for (const word of words) {
    const id = lexemeIdentity(word).id;
    byLexeme.set(id, [...(byLexeme.get(id) ?? []), word]);
  }
  await updateMany("exposures", [...byLexeme.keys()], (id, existing) => {
    let next = existing;
    for (const word of byLexeme.get(id) ?? []) {
      next = addExposure(next, { lexeme: lexemeIdentity(word), ...(word.pos ? { pos: word.pos } : {}), gloss: word.meaning, language: lesson.supportLanguage, lessonId: lesson.id, sentenceId: sentence.id, wordId: word.id, modality, at });
    }
    return next as NonNullable<typeof next>;
  });
}

/** Records a repeat or slowing of a whole unit, without attributing it to any word. */
export async function observeUnit(lesson: Lesson, unitId: string, mode: "phrase" | "sentence", kind: UnitEvidence["kind"], now = new Date()) {
  const event: UnitEvidence = { id: crypto.randomUUID(), at: now.toISOString(), subject: "unit", kind, lessonId: lesson.id, unitId, mode, source: "observed" };
  await putAll([{ store: "evidence", key: event.id, value: event }]);
  cache?.evidence.set(event.id, event);
}

/** Records that the learner looked closely at a kanji. */
export async function observeKanji(char: string, lexemeId: string | undefined, now = new Date()) {
  const event: KanjiEvidence = { id: crypto.randomUUID(), at: now.toISOString(), subject: "kanji", char, kind: "analysis", ...(lexemeId ? { lexemeId } : {}), source: "observed" };
  await putAll([{ store: "evidence", key: event.id, value: event }]);
  cache?.evidence.set(event.id, event);
}

export type SenseView = { readonly lexeme: Lexeme; readonly sense: Sense; readonly knowledge: Knowledge; readonly evidence: readonly WordEvidence[] };

export type LearnerSnapshot = {
  readonly lexemes: readonly Lexeme[];
  readonly evidence: readonly Evidence[];
  /** Every sense with its knowledge state, computed at load time. */
  readonly senses: readonly SenseView[];
};

async function readModel() {
  if (!cache || stale === "all") {
    stale = new Set();
    const [lexemes, evidence] = await Promise.all([all("lexemes"), all("evidence")]);
    cache = { lexemes: new Map(lexemes.map(lexeme => [lexeme.id, lexeme])), evidence: new Map(evidence.map(event => [event.id, event])) };
    return cache;
  }
  if (stale.size > 0) {
    const ids = [...stale];
    stale = new Set();
    const fresh = await Promise.all(ids.map(async id => [id, await get("lexemes", id), await evidenceFor(id)] as const));
    const current = cache;
    for (const [id, lexeme, events] of fresh) {
      if (lexeme) current.lexemes.set(id, lexeme);
      else current.lexemes.delete(id);
      for (const [key, event] of current.evidence) if (event.subject === "sense" && event.lexemeId === id) current.evidence.delete(key);
      for (const event of events) current.evidence.set(event.id, event);
    }
  }
  return cache;
}

export async function learnerSnapshot(now = new Date()): Promise<LearnerSnapshot> {
  const model = await readModel();
  const lexemes = [...model.lexemes.values()];
  const evidence = [...model.evidence.values()];
  const words = evidence.filter((event): event is WordEvidence => event.subject === "sense");
  const grouped = evidenceBySense(lexemes, words);
  const senses = lexemes.flatMap(lexeme => lexeme.senses.map(sense => {
    const events = grouped.get(sense.id) ?? [];
    return { lexeme, sense, knowledge: senseKnowledge(sense, events, now), evidence: events };
  }));
  return { lexemes, evidence, senses };
}

/** The learner model, kept current as observations are recorded. */
export function useLearner(): LearnerSnapshot | null {
  const [snapshot, setSnapshot] = useState<LearnerSnapshot | null>(null);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => void learnerSnapshot().then(value => active && setSnapshot(value));
    // Several observations in quick succession (a tap that plays a word and records help) reload the model once.
    const reload = () => {
      clearTimeout(timer);
      timer = setTimeout(load, 250);
    };
    load();
    listeners.add(reload);
    return () => {
      active = false;
      clearTimeout(timer);
      listeners.delete(reload);
    };
  }, []);
  return snapshot;
}

/** Takes a sense out of the collection, or puts it back. Its evidence stays. */
export async function setSenseMarked(lexemeId: string, senseId: string, marked: boolean, now = new Date()) {
  await update("lexemes", lexemeId, existing => {
    if (!existing) throw new Error("No such word.");
    return setMarked(existing, senseId, marked, now.toISOString());
  });
  notify([lexemeId]);
}

/** Deletes a word entirely: the lexeme, its senses and every evidence event about it. */
export async function forgetLexeme(id: string) {
  const evidence = await all("evidence");
  await removeAll([{ store: "lexemes", key: id }, ...evidence.filter(event => event.subject === "sense" && event.lexemeId === id).map(event => ({ store: "evidence" as const, key: event.id }))]);
  notify([id]);
}

export async function exportFile(now = new Date()) {
  const [lexemes, evidence, exposures, examples, level, lessons, newsEntries, proposals, storyHistory, challenge] = await Promise.all([
    all("lexemes"), all("evidence"), all("exposures"), all("examples"), get("kv", "level-state"), all("lessons"), all("news"), all("stories"),
    get("kv", "story-history"), get("kv", "challenge-state"),
  ]);
  const positions = await getMany("kv", lessons.map(lesson => `position:${lesson.id}`));
  const byLesson = Object.fromEntries([...positions].map(([key, value]) => [key.slice("position:".length), value as LessonPosition]));
  const kanji = await readStudy();
  const data = exportLearner(lexemes, evidence, now, {
    ...(kanji.state.session || kanji.state.limit !== 5 || Object.keys(kanji.cards).length ? { kanji } : {}),
    exposures, examples, level: validLevelState(level), lessons, positions: byLesson, newsEntries, newsPrefs: getPrefs().news,
    proposals, storyHistory: validHistory(storyHistory), challenge: validChallenge(challenge),
  });
  return new Blob([JSON.stringify(data)], { type: "application/json" });
}

/** Imports an export (this version or a version 1 difficult-word export), merging with what is here. */
export async function importFile(text: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false as const, reason: "The file is not valid JSON." };
  }
  const result = parseLearnerExport(parsed);
  if (!result.ok) return result;
  let kanjiCount: number | undefined;
  if (result.kanji) {
    try {
      kanjiCount = await importStudy(await loadKanjiCourse(), result.kanji);
    } catch {
      return { ok: false as const, reason: "Could not restore the kanji course. Please retry." };
    }
  }
  const merged = await Promise.all(result.lexemes.map(async lexeme => {
    const existing = await get("lexemes", lexeme.id);
    return existing ? mergeLexemes(existing, lexeme) : lexeme;
  }));
  const exposures = await Promise.all(result.exposures.map(async exposure => {
    const existing = await get("exposures", exposure.id);
    return existing ? mergeExposures(existing, exposure) : exposure;
  }));
  // Evidence events and examples have unique ids: importing the same file twice adds nothing.
  await putAll([
    ...merged.map(lexeme => ({ store: "lexemes" as const, key: lexeme.id, value: lexeme })),
    ...result.evidence.map(event => ({ store: "evidence" as const, key: event.id, value: event })),
    ...exposures.map(exposure => ({ store: "exposures" as const, key: exposure.id, value: exposure })),
    ...result.examples.map(example => ({ store: "examples" as const, key: example.id, value: example as StoredExample })),
  ]);
  // The adaptive level on this device is kept; an imported one is used only where none exists yet.
  if (result.level && !validLevelState(await get("kv", "level-state"))) await putAll([{ store: "kv", key: "level-state", value: result.level }]);
  // Lessons are never changed after they are written: one already here is kept. Positions merge so that no start or
  // completion is lost; catalogue entries merge their reports, titles and views.
  const lessonIds = result.lessons.map(lesson => lesson.id);
  const [localLessons, localPositions, localEntries, localProposals, localHistory, localChallenge] = await Promise.all([
    getMany("lessons", lessonIds),
    getMany("kv", lessonIds.map(id => `position:${id}`)),
    getMany("news", result.newsEntries.map(entry => entry.id)),
    getMany("stories", result.proposals.map(item => item.id)),
    get("kv", "story-history"),
    get("kv", "challenge-state"),
  ]);
  await putAll([
    ...result.lessons.filter(lesson => !localLessons.has(lesson.id)).map(lesson => ({ store: "lessons" as const, key: lesson.id, value: { ...lesson, savedAt: Date.now() } })),
    ...Object.entries(result.positions).map(([id, position]) => ({ store: "kv" as const, key: `position:${id}`, value: mergePositions(localPositions.get(`position:${id}`) as LessonPosition | undefined, position) })),
    ...result.newsEntries.map(entry => ({ store: "news" as const, key: entry.id, value: mergeNewsEntries(localEntries.get(entry.id), entry) })),
    // Proposals are never changed once written: one already here is kept. The history and the challenge state on this
    // device are kept; imported ones are used only where none exist yet.
    ...result.proposals.filter(item => !localProposals.has(item.id)).map(item => ({ store: "stories" as const, key: item.id, value: item })),
    ...(result.storyHistory && !validHistory(localHistory) ? [{ store: "kv" as const, key: "story-history", value: result.storyHistory }] : []),
    ...(result.challenge && !validChallenge(localChallenge) ? [{ store: "kv" as const, key: "challenge-state", value: result.challenge }] : []),
  ]);
  // News preferences apply only to a device where none were set, so an import never overrides choices made here.
  if (result.newsPrefs !== undefined && JSON.stringify(getPrefs().news) === JSON.stringify(defaultNewsPrefs)) setPrefs({ news: validNewsPrefs(result.newsPrefs) });
  notify();
  return { ok: true as const, count: result.lexemes.length, ...(kanjiCount !== undefined ? { kanjiCount } : {}), events: result.evidence.length, lessons: result.lessons.filter(lesson => !localLessons.has(lesson.id)).length, from: result.from };
}

/** How many words have senses that a semantic assessment could sort, and the request it would send. */
export async function pendingAssessment() {
  return assessmentRequest(await all("lexemes"));
}

/**
 * Asks the server's language model whether provisional senses are one meaning or several, and applies the answer.
 * Explicit and bounded: one request of at most a few words, counted against the spending limits.
 */
export async function assessSenses() {
  const request = await pendingAssessment();
  if (!request) return { ok: true as const, applied: 0, costUsd: 0, mock: false };
  const result = await api.assessSenses(request);
  let applied = 0;
  for (const item of result.lexemes) {
    const asked = request.lexemes.find(entry => entry.lexemeId === item.lexemeId);
    if (!asked) continue;
    await update("lexemes", item.lexemeId, existing => {
      if (!existing) throw new Error("No such word.");
      const next = applyAssessment(existing, asked.senses.map(sense => sense.id), item.groups, result.mock ? "mock" : result.model);
      if (next !== existing) applied++;
      return next;
    });
  }
  notify();
  return { ok: true as const, applied, costUsd: result.costUsd, mock: result.mock };
}

/** The estimator's inputs and predictions for an outcome about to be recorded, computed from the state before it. */
async function exampleFor(estimator: Estimator | undefined, lexemeId: string, senseId: string, activity: string, card: ReviewCard | null, now: Date) {
  const modality = modalityOf[activity];
  if (!estimator || !modality) return undefined;
  const [lexeme, exposure, events] = await Promise.all([get("lexemes", lexemeId), get("exposures", lexemeId), evidenceFor(lexemeId)]);
  if (!lexeme) return undefined;
  const id = resolveSense(lexeme, senseId);
  const sense = lexeme.senses.find(item => item.id === id);
  const own = events.filter((event): event is WordEvidence => event.subject === "sense" && resolveSense(lexeme, event.senseId) === id);
  return estimate({ ...estimator, now }, { lemma: lexeme.lemma, lemmaReading: lexeme.lemmaReading, pos: lexeme.pos, sense, events: own, exposure, card }, modality);
}

function storedExample(event: WordEvidence, prediction: Awaited<ReturnType<typeof exampleFor>>): StoredExample | undefined {
  if (!prediction || !event.rating || !event.activity) return undefined;
  return {
    id: event.id,
    at: event.at,
    lexemeId: event.lexemeId,
    senseId: event.senseId,
    activity: event.activity,
    snapshot: prediction.snapshot,
    rating: event.rating,
    assisted: event.assisted ?? false,
    y: outcomeOf(event.rating),
    ...(event.selectedAs ? { selectedAs: event.selectedAs } : {}),
    predictions: { baseline: prediction.baseline, model: prediction.shadow, used: prediction.source },
  };
}

/**
 * Records a retrieval attempt: the sense's card for the tested dimension is rescheduled, a self-assessed review event
 * is appended, and the outcome is stored with the estimator's inputs as they were just before it, in one transaction.
 */
export async function recordReview(item: ReviewItem, rating: Rating, assisted: boolean, details: { activity: string; novelContext: boolean; lessonId?: string; sentenceId?: string; wordId?: string; selectedAs?: string }, now = new Date(), estimator?: Estimator) {
  const before = await get("lexemes", item.lexemeId);
  const beforeSense = before?.senses.find(sense => sense.id === resolveSense(before, item.senseId));
  const prediction = await exampleFor(estimator, item.lexemeId, item.senseId, details.activity, beforeSense?.reviews[item.dimension] ?? null, now);
  let senseId = item.senseId;
  await update("lexemes", item.lexemeId, existing => {
    if (!existing) throw new Error("No such word.");
    senseId = resolveSense(existing, item.senseId);
    return { ...existing, senses: existing.senses.map(sense => (sense.id === senseId ? { ...sense, reviews: { ...sense.reviews, [item.dimension]: rateCard(sense.reviews[item.dimension], rating, assisted, now) } } : sense)) };
  }, () => {
    const event: WordEvidence = {
      id: crypto.randomUUID(),
      at: now.toISOString(),
      subject: "sense",
      lexemeId: item.lexemeId,
      senseId,
      kind: "review",
      stage: "review",
      dimension: item.dimension,
      rating,
      assisted,
      activity: details.activity,
      novelContext: details.novelContext,
      source: "self-assessed",
      ...(details.selectedAs ? { selectedAs: details.selectedAs } : {}),
      ...(details.lessonId ? { lessonId: details.lessonId } : {}),
      ...(details.sentenceId ? { sentenceId: details.sentenceId } : {}),
      ...(details.wordId ? { wordId: details.wordId } : {}),
    };
    const example = storedExample(event, prediction);
    return [{ store: "evidence", key: event.id, value: event }, ...(example ? [{ store: "examples" as const, key: example.id, value: example }] : [])];
  });
  notify([item.lexemeId]);
}

/**
 * Records the check of a review word in a review lesson: whether the learner understood it when first hearing it in
 * its new sentence. The occurrence joins the planned sense (or, for a calibration word without one, the sense its
 * meaning belongs to), and the cards from lessonCheckCards are rated, with one review event and one stored example.
 */
export async function recordLessonCheck(lesson: Lesson, sentence: Sentence, word: Word, planned: PlannedTarget, answer: Answer, assisted: boolean, now = new Date(), estimator?: Estimator) {
  const rating = answerRating[answer];
  const occurrence = occurrenceFor(lesson, sentence, word, now);
  const known = planned.senseId ? await get("lexemes", planned.lexemeId) : undefined;
  const lexemeId = known && planned.senseId && known.senses.some(sense => sense.id === resolveSense(known, planned.senseId as string)) ? planned.lexemeId : lexemeIdentity(word).id;
  const existing = await get("lexemes", lexemeId);
  const plannedSense = existing && planned.senseId ? resolveSense(existing, planned.senseId) : undefined;
  const prediction = plannedSense ? await exampleFor(estimator, lexemeId, plannedSense, "lesson-check", existing?.senses.find(sense => sense.id === plannedSense)?.reviews.connected ?? null, now) : undefined;
  const cards = lessonCheckCards(planned.dimensions, answer);
  let senseId = "";
  await update("lexemes", lexemeId, current => {
    let lexeme: Lexeme;
    const target = current && planned.senseId ? resolveSense(current, planned.senseId) : undefined;
    if (current && target && current.senses.some(sense => sense.id === target)) {
      lexeme = attachToSense(current, target, occurrence);
      senseId = target;
    } else {
      const attached = attachOccurrence(current, word, occurrence, randomId);
      lexeme = attached.lexeme;
      senseId = attached.senseId;
    }
    return {
      ...lexeme,
      senses: lexeme.senses.map(sense => {
        if (sense.id !== senseId) return sense;
        const reviews = { ...sense.reviews };
        for (const dimension of cards) reviews[dimension] = rateCard(reviews[dimension], rating, assisted, now);
        return { ...sense, reviews };
      }),
    };
  }, () => {
    const event: WordEvidence = {
      id: crypto.randomUUID(),
      at: now.toISOString(),
      subject: "sense",
      lexemeId,
      senseId,
      kind: "review",
      stage: "review",
      dimension: "connected",
      ...(cards.length > 1 ? { implied: cards.slice(1) } : {}),
      rating,
      assisted,
      activity: "lesson-check",
      novelContext: true,
      source: "self-assessed",
      selectedAs: planned.role === "calibration" ? planned.reason : "review",
      lessonId: lesson.id,
      sentenceId: sentence.id,
      wordId: word.id,
    };
    const example = storedExample(event, prediction);
    return [{ store: "evidence", key: event.id, value: event }, ...(example ? [{ store: "examples" as const, key: example.id, value: example }] : [])];
  });
  notify([lexemeId]);
  return { senseId, cards };
}

/** Postpones a review to tomorrow without a retrieval attempt. Nothing is recorded as evidence. */
export async function postponeReview(item: ReviewItem, now = new Date()) {
  await update("lexemes", item.lexemeId, existing => {
    if (!existing) throw new Error("No such word.");
    const senseId = resolveSense(existing, item.senseId);
    return { ...existing, senses: existing.senses.map(sense => (sense.id === senseId ? { ...sense, reviews: { ...sense.reviews, [item.dimension]: postponeCard(sense.reviews[item.dimension], now) } } : sense)) };
  });
  notify([item.lexemeId]);
}

/** Kanji review cards, kept apart from word cards (kv "kanji-cards"). */
export async function kanjiCards(): Promise<Record<string, ReviewCard>> {
  return ((await get("kv", "kanji-cards")) as Record<string, ReviewCard> | undefined) ?? {};
}

export async function recordKanjiReview(char: string, rating: Rating, assisted: boolean, now = new Date()) {
  await update("kv", "kanji-cards", existing => {
    const cards = (existing as Record<string, ReviewCard> | undefined) ?? {};
    return { ...cards, [char]: rateCard(cards[char], rating, assisted, now) };
  });
  const event: KanjiEvidence = { id: crypto.randomUUID(), at: now.toISOString(), subject: "kanji", char, kind: "review", rating, source: "self-assessed" };
  await putAll([{ store: "evidence", key: event.id, value: event }]);
  notify();
}

/** Lets other modules (reviews) refresh views after writing. */
export function learnerChanged() {
  notify();
}
