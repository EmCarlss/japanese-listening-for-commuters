import type { JlptLevel } from "../lesson/levels.ts";
import type { PartOfSpeech } from "../lesson/model.ts";
import type { Exposure, Modality } from "./exposure.ts";
import { modalityOf, type Snapshot, wordShape } from "./familiarity.ts";
import type { FrequencyLookup } from "./frequency.ts";
import { type Dimension, type ReviewCard, type Sense, type WordEvidence } from "./model.ts";
import { rateCard, recallProbability } from "./review.ts";

// Building the estimator's inputs from the learner's records, using only what happened before `now`. Used in three
// places: when an outcome is recorded (stored with it, so it can never contain the future), to estimate any word for
// lesson generation, and to reconstruct inputs for outcomes recorded before inputs were stored (with encounters marked
// unknown, since they were not tracked then: nothing is invented).

const day = 86_400_000;
const days = (from: string | null | undefined, now: Date) => (from ? Math.max(0, (now.getTime() - Date.parse(from)) / day) : null);

/** The review cards whose retrievability says most about each modality, most specific first. */
export const modalityCards: Readonly<Record<Modality, readonly Dimension[]>> = {
  auditory: ["connected", "listening", "meaning"],
  orthographic: ["reading", "meaning", "pronunciation"],
};

export type SnapshotInput = {
  readonly modality: Modality;
  readonly level: JlptLevel;
  readonly frequency: FrequencyLookup;
  readonly lemma: string;
  readonly lemmaReading: string;
  readonly pos?: PartOfSpeech;
  /** The sense, when the learner has one recorded. */
  readonly sense?: Sense;
  /** Evidence about this sense (any order); only events before `now` are used. */
  readonly events: readonly WordEvidence[];
  readonly exposure?: Exposure;
  /** False for outcomes recorded before encounters were tracked. */
  readonly exposureKnown: boolean;
  /** The card being tested, in its state before the outcome; otherwise the most relevant reviewed card is used. */
  readonly card?: ReviewCard | null;
  readonly now: Date;
};

export function buildSnapshot(input: SnapshotInput): Snapshot {
  const { modality, now } = input;
  const before = input.events.filter(event => Date.parse(event.at) < now.getTime());
  const helpStage = modality === "auditory" ? "listen" : "read";
  const dismissed = input.sense?.dismissedAt;
  const help = new Set(before
    .filter(event => event.source === "observed" && event.stage === helpStage && !(dismissed && event.at <= dismissed))
    .map(event => `${event.lessonId ?? ""}|${event.wordId ?? event.id}`)).size;
  const outcomes = before
    .filter(event => event.kind === "review" && event.source === "self-assessed" && !event.assisted && event.rating && modalityOf[event.activity ?? ""] === modality)
    .sort((a, b) => (a.at < b.at ? -1 : 1));
  let successes = 0;
  let partial = 0;
  let failures = 0;
  let lastSuccess: string | null = null;
  for (const event of outcomes) {
    if (event.rating === "good" || event.rating === "easy") {
      successes++;
      lastSuccess = event.at;
    } else if (event.rating === "hard") partial++;
    else failures++;
  }
  const last = outcomes.at(-1);
  const counts = input.exposure ? (modality === "auditory" ? input.exposure.heard : input.exposure.read) : undefined;
  const card = input.card !== undefined
    ? input.card
    : modalityCards[modality].map(dimension => input.sense?.reviews[dimension]).find(item => !!item?.lastReview) ?? null;
  const band = input.frequency.band(input.lemma, input.lemmaReading);
  return {
    modality,
    level: input.level,
    band: band ?? null,
    ...(input.pos ? { pos: input.pos } : {}),
    ...wordShape(input.lemma, input.lemmaReading),
    exposures: input.exposureKnown ? counts?.n ?? 0 : null,
    contexts: input.exposureKnown ? counts?.contexts ?? 0 : null,
    daysSinceExposure: input.exposureKnown ? days(counts?.last, now) : null,
    help,
    successes,
    partial,
    failures,
    daysSinceSuccess: days(lastSuccess, now),
    daysSinceAttempt: days(last?.at, now),
    lastFailed: last?.rating === "again",
    fsrs: card ? recallProbability(card, now) : null,
  };
}

/**
 * The card of one sense and dimension as it was just before each of its review events, by replaying the recorded
 * outcomes through the scheduler from an empty card (deterministic, as scheduling has no random fuzz). Postponements
 * change only the due date, not memory state, so they do not affect retrievability.
 */
export function cardsBefore(events: readonly WordEvidence[], dimension: Dimension): Map<string, ReviewCard | null> {
  const reviews = events
    .filter(event => event.kind === "review" && event.dimension === dimension && event.rating)
    .sort((a, b) => (a.at < b.at ? -1 : 1));
  const result = new Map<string, ReviewCard | null>();
  let card: ReviewCard | undefined;
  for (const event of reviews) {
    result.set(event.id, card ?? null);
    card = rateCard(card, event.rating as NonNullable<WordEvidence["rating"]>, event.assisted ?? false, new Date(event.at));
  }
  return result;
}
