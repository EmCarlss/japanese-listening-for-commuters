import { type FamiliarityReport, lexicalFamiliarity } from "../../shared/learner/coverage.ts";
import { type Exposure, type Modality } from "../../shared/learner/exposure.ts";
import {
  type Example,
  modalityOf,
  type ModelState,
  outcomeOf,
  predict,
  type Prediction,
  retrainAfter,
  type Snapshot,
  train,
  validState,
  evaluationRules,
} from "../../shared/learner/familiarity.ts";
import type { FrequencyLookup } from "../../shared/learner/frequency.ts";
import { glossKey, lexemeIdentity } from "../../shared/learner/identity.ts";
import { effectiveLevel, initialLevelState, type LevelState, referenceLevel, validLevelState } from "../../shared/learner/level.ts";
import { type Dimension, type Lexeme, resolveSense, type ReviewCard, type Sense, type WordEvidence } from "../../shared/learner/model.ts";
import { buildSnapshot, cardsBefore } from "../../shared/learner/snapshot.ts";
import type { JlptLevel, LevelChoice } from "../../shared/lesson/levels.ts";
import type { Lesson, PartOfSpeech, Register, Word } from "../../shared/lesson/model.ts";
import { all, evidenceFor, get, getMany, put, type StoredExample } from "../app/db.ts";
import { loadFrequency } from "./frequency.ts";

// The familiarity estimator on the device: its inputs from IndexedDB, its predictions, the lesson-level familiarity of
// generated material, and training. Nothing here calls a server. docs/standalone-pwa/familiarity.md.

const modelKey = "familiarity-model";
const levelKey = "level-state";
/** When encounters started being recorded on this device: earlier outcomes have their encounters marked unknown. */
const trackingKey = "exposure-tracking-since";

export async function loadModelState(): Promise<ModelState | null> {
  // A missing, corrupted or outdated state means the baseline is used.
  return validState(await get("kv", modelKey));
}

/** The level a learner starts from before any adjustment: their fixed choice, else their former register. */
export function startingLevel(choice: LevelChoice, register: Register): JlptLevel {
  if (choice !== "adaptive") return choice;
  return register === "natural" ? "n1" : "n3";
}

export async function loadLevelState(start: JlptLevel, now = new Date()): Promise<LevelState> {
  const stored = validLevelState(await get("kv", levelKey));
  if (stored) return stored;
  const created = initialLevelState(start, now);
  await put("kv", levelKey, created);
  return created;
}

export async function saveLevelState(state: LevelState) {
  await put("kv", levelKey, state);
}

/** Records, once, when this device started tracking encounters. */
export async function trackingSince(now = new Date()): Promise<string> {
  const stored = await get("kv", trackingKey);
  if (typeof stored === "string") return stored;
  const value = now.toISOString();
  await put("kv", trackingKey, value);
  return value;
}

export type Estimator = {
  readonly frequency: FrequencyLookup;
  readonly model: ModelState | null;
  /** The reference level of the prior. */
  readonly level: JlptLevel;
  readonly levelState: LevelState;
  readonly now: Date;
};

export async function loadEstimator(start: JlptLevel, now = new Date()): Promise<Estimator> {
  const [frequency, model, levelState] = await Promise.all([loadFrequency(), loadModelState(), loadLevelState(start, now)]);
  return { frequency, model, level: referenceLevel(levelState), levelState, now };
}

export { effectiveLevel };

export type WordFacts = {
  readonly lemma: string;
  readonly lemmaReading: string;
  readonly pos?: PartOfSpeech;
  readonly sense?: Sense;
  readonly events: readonly WordEvidence[];
  readonly exposure?: Exposure;
  readonly card?: ReviewCard | null;
};

export function snapshotOf(estimator: Estimator, facts: WordFacts, modality: Modality, exposureKnown = true): Snapshot {
  return buildSnapshot({ ...facts, modality, level: estimator.level, frequency: estimator.frequency, exposureKnown, now: estimator.now });
}

export function estimate(estimator: Estimator, facts: WordFacts, modality: Modality): Prediction & { readonly snapshot: Snapshot } {
  const snapshot = snapshotOf(estimator, facts, modality);
  return { ...predict(snapshot, estimator.model), snapshot };
}

/** The sense a lesson word most probably is: the one with literally the same meaning, else the only one. */
export function senseForWord(lexeme: Lexeme | undefined, word: Pick<Word, "meaning">, language: string): Sense | undefined {
  if (!lexeme) return undefined;
  const key = glossKey(word.meaning, language);
  return lexeme.senses.find(sense => glossKey(sense.gloss, sense.language) === key || sense.occurrences.some(item => glossKey(item.translation, item.language) === key))
    ?? (lexeme.senses.length === 1 ? lexeme.senses[0] : undefined);
}

/** Everything recorded about the words of one lesson, in a few bulk reads. */
async function factsForLesson(lesson: Pick<Lesson, "sentences" | "supportLanguage">) {
  const words = lesson.sentences.flatMap(sentence => sentence.phrases.flatMap(phrase => phrase.tokens)).filter((token): token is Word => token.kind === "word");
  const ids = [...new Set(words.map(word => lexemeIdentity(word).id))];
  const [lexemes, exposures, events] = await Promise.all([
    getMany("lexemes", ids),
    getMany("exposures", ids),
    Promise.all(ids.map(async id => [id, (await evidenceFor(id)).filter((event): event is WordEvidence => event.subject === "sense")] as const)),
  ]);
  return { words, lexemes, exposures, events: new Map(events) };
}

/**
 * The estimate for each word of a lesson in one modality, from one bulk read: the same predictions the lesson's
 * familiarity report is computed from, for diagnostics that need them word by word.
 */
export async function lessonEstimates(lesson: Pick<Lesson, "sentences" | "supportLanguage">, modality: Modality, estimator: Estimator): Promise<(word: Word) => { p: number; evidence: boolean; source: "model" | "baseline" }> {
  const facts = await factsForLesson(lesson);
  const cache = new Map<string, Prediction>();
  return word => {
    const identity = lexemeIdentity(word);
    const lexeme = facts.lexemes.get(identity.id);
    const sense = senseForWord(lexeme, word, lesson.supportLanguage);
    const key = `${identity.id}#${sense?.id ?? ""}`;
    let prediction = cache.get(key);
    if (!prediction) {
      const all = facts.events.get(identity.id) ?? [];
      const events = sense && lexeme ? all.filter(event => resolveSense(lexeme, event.senseId) === sense.id) : all;
      prediction = estimate(estimator, {
        lemma: identity.lemma,
        lemmaReading: identity.lemmaReading,
        pos: word.pos ?? lexeme?.pos,
        sense,
        events,
        exposure: facts.exposures.get(identity.id),
      }, modality);
      cache.set(key, prediction);
    }
    return { p: prediction.p, evidence: prediction.evidence, source: prediction.source };
  };
}

/** The expected lexical familiarity of a lesson for this learner, in one modality. */
export async function lessonFamiliarity(lesson: Pick<Lesson, "sentences" | "supportLanguage">, targetTokenIds: ReadonlySet<string>, modality: Modality, estimator: Estimator): Promise<FamiliarityReport> {
  return lexicalFamiliarity(lesson, await lessonEstimates(lesson, modality, estimator), targetTokenIds, modality);
}

// --- Training --------------------------------------------------------------------------------------------------

/**
 * Every review outcome usable for training, in time order: those stored with their inputs, and earlier ones whose
 * inputs are reconstructed from the evidence (FSRS cards replayed, encounters marked unknown). Attempts with help
 * visible are not outcomes.
 */
export async function trainingExamples(estimator: Estimator): Promise<(Example & { at: string })[]> {
  const [stored, lexemes, evidence] = await Promise.all([all("examples"), all("lexemes"), all("evidence")]);
  const examples: (Example & { at: string })[] = stored.filter(item => !item.assisted).map(item => ({ snapshot: item.snapshot, y: item.y, at: item.at }));
  const have = new Set(stored.map(item => item.id));
  const lexemeById = new Map(lexemes.map(lexeme => [lexeme.id, lexeme]));
  const words = evidence.filter((event): event is WordEvidence => event.subject === "sense");
  const bySense = new Map<string, WordEvidence[]>();
  for (const event of words) {
    const lexeme = lexemeById.get(event.lexemeId);
    const id = lexeme ? resolveSense(lexeme, event.senseId) : event.senseId;
    const list = bySense.get(id);
    if (list) list.push(event);
    else bySense.set(id, [event]);
  }
  for (const [senseId, events] of bySense) {
    const missing = events.filter(event => event.kind === "review" && event.rating && !event.assisted && !have.has(event.id) && modalityOf[event.activity ?? ""]);
    if (missing.length === 0) continue;
    const lexeme = lexemeById.get(missing[0].lexemeId);
    if (!lexeme) continue;
    const sense = lexeme.senses.find(item => item.id === senseId);
    const replayed = new Map<Dimension, Map<string, ReviewCard | null>>();
    for (const event of missing) {
      const dimension = event.dimension ?? "connected";
      if (!replayed.has(dimension)) replayed.set(dimension, cardsBefore(events, dimension));
      const snapshot = snapshotOf({ ...estimator, now: new Date(event.at) }, {
        lemma: lexeme.lemma,
        lemmaReading: lexeme.lemmaReading,
        pos: lexeme.pos,
        sense,
        events,
        card: replayed.get(dimension)?.get(event.id) ?? null,
      }, modalityOf[event.activity as string], false);
      examples.push({ snapshot, y: outcomeOf(event.rating as NonNullable<WordEvidence["rating"]>), at: event.at });
    }
  }
  return examples.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

export const trainingTimings: number[] = [];

/**
 * Trains when enough new outcomes have accumulated (or when forced from the diagnostics), and stores the state.
 * Returns the state in use afterwards.
 */
export async function maybeTrain(estimator: Estimator, force = false): Promise<ModelState | null> {
  const examples = await trainingExamples(estimator);
  const current = estimator.model;
  const due = current ? examples.length - current.outcomes >= retrainAfter : examples.length >= evaluationRules.minTrain;
  if (!force && !due) return current;
  const { state, ms } = await trainOffMainThread(examples);
  trainingTimings.push(ms);
  await put("kv", modelKey, state);
  return state;
}

/** Trains in a Web Worker where there is one, else on the main thread (same code, same result). */
async function trainOffMainThread(examples: (Example & { at: string })[]): Promise<{ state: ModelState; ms: number }> {
  const now = new Date().toISOString();
  if (typeof Worker === "function") {
    try {
      const worker = new Worker(new URL("./train-worker.ts", import.meta.url), { type: "module" });
      const result = await new Promise<{ state: ModelState; ms: number }>((resolve, reject) => {
        worker.onmessage = event => resolve(event.data as { state: ModelState; ms: number });
        worker.onerror = event => reject(new Error(event.message));
        worker.postMessage({ examples, now });
      });
      worker.terminate();
      return result;
    } catch {
      // Fall through to the main thread.
    }
  }
  const started = performance.now();
  return { state: train(examples, new Date(now)), ms: performance.now() - started };
}

/**
 * After a review session: train if enough new outcomes have accumulated. Deferred so the screen that finished the
 * session is not held up, and never run in the background otherwise.
 */
export function trainAfterReview(start: JlptLevel) {
  setTimeout(() => {
    void loadEstimator(start).then(estimator => maybeTrain(estimator)).catch(() => undefined);
  }, 0);
}

export async function resetModel() {
  await put("kv", modelKey, null);
}

export type { StoredExample };
