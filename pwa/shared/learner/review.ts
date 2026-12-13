import { type Card, createEmptyCard, fsrs, generatorParameters, type Grade, Rating as FsrsRating, type State } from "ts-fsrs";
import type { Knowledge } from "./evidence.ts";
import { type Dimension, dimensions, type Lexeme, type Rating, type ReviewCard, type Sense } from "./model.ts";

// Spaced retrieval with an established scheduler: FSRS through ts-fsrs (MIT, open-spaced-repetition), with its
// default parameters and desired retention of 0.9, without fuzz so schedules are reproducible. Each sense has one card
// per dimension, so passing a reading review never postpones a listening review.
//
// Self-assessment is not measurement: the learner rates a silent retrieval attempt. Three answers are offered, each a
// distinct FSRS grade: Missed (Again), Unsure (Hard) and Knew it (Good). Easy is not offered. Its only effect is a
// faster-growing interval for trivially easy items, and the words that reach review are by selection the ones that are
// not trivially easy; offering it would cost a fourth button on every review for a rarely meaningful distinction. Easy
// ratings already recorded and imported keep their meaning.
//
// Help before the answer: the hints offered stay in the tested modality (the word again more slowly; for a written
// word, its sentence). A success after such a hint is a retrieval with difficulty, so Knew it is scheduled as Hard, and
// the card remembers that the attempt was assisted, so it never counts as unaided recall. A hint that changed the
// modality (showing the text of a sentence in a listening test) would mean the tested retrieval failed, and would have
// to be scheduled as Again; no such hint is offered.

const scheduler = fsrs(generatorParameters({ enable_fuzz: false }));
const fsrsRating: Record<Rating, Grade> = {
  again: FsrsRating.Again,
  hard: FsrsRating.Hard,
  good: FsrsRating.Good,
  easy: FsrsRating.Easy,
};

function toCard(card: ReviewCard | undefined, now: Date): Card {
  if (!card || card.state === 0 && card.reps === 0) return createEmptyCard(card ? new Date(card.due) : now);
  return {
    due: new Date(card.due),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsed_days: card.elapsedDays,
    scheduled_days: card.scheduledDays,
    learning_steps: card.learningSteps,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state as State,
    ...(card.lastReview ? { last_review: new Date(card.lastReview) } : {}),
  } as Card;
}

/** The answers offered after a retrieval attempt, and the grade each schedules. */
export type Answer = "missed" | "unsure" | "knew";
export const answers = ["missed", "unsure", "knew"] as const satisfies readonly Answer[];
export const answerRating: Record<Answer, Rating> = { missed: "again", unsure: "hard", knew: "good" };

/**
 * The cards a check in a review lesson updates. The check is a connected-speech retrieval: hearing the word in a new
 * sentence, before reading it, and understanding it. Its own card is the connected card. Knowing it also demonstrates
 * the easier tasks it contains (recognizing the word by ear, knowing its meaning), so Knew it also counts for those
 * cards when they were what the word was chosen for. Missed or Unsure says nothing certain about the easier tasks (the
 * learner may know the meaning but not catch the word in speech), so it updates only the connected card. Reading and
 * pronunciation cards are never updated by a listening check.
 */
export function lessonCheckCards(chosenFor: readonly Dimension[], answer: Answer): Dimension[] {
  const implied = answer === "knew" ? chosenFor.filter(dimension => dimension === "listening" || dimension === "meaning") : [];
  return ["connected", ...new Set(implied)];
}

/** The rating the scheduler receives: a success with help visible counts as Hard. */
export function scheduledRating(rating: Rating, assisted: boolean): Rating {
  return assisted && (rating === "good" || rating === "easy") ? "hard" : rating;
}

/** The card after a retrieval attempt. */
export function rateCard(card: ReviewCard | undefined, rating: Rating, assisted: boolean, now: Date): ReviewCard {
  const previous = card?.lastReview ? Date.parse(card.lastReview) : undefined;
  const next = scheduler.next(toCard(card, now), now, fsrsRating[scheduledRating(rating, assisted)]).card;
  return {
    due: next.due.toISOString(),
    stability: next.stability,
    difficulty: next.difficulty,
    elapsedDays: previous === undefined ? 0 : Math.max(0, Math.round((now.getTime() - previous) / 86_400_000)),
    scheduledDays: next.scheduled_days,
    learningSteps: next.learning_steps,
    reps: next.reps,
    lapses: next.lapses,
    state: next.state as 0 | 1 | 2 | 3,
    lastReview: now.toISOString(),
    lastRating: rating,
    lastAssisted: assisted,
  };
}

/** Postpones a review to tomorrow without a retrieval attempt: no rating, no change to memory state. */
export function postponeCard(card: ReviewCard | undefined, now: Date): ReviewCard {
  const tomorrow = new Date(now.getTime() + 86_400_000).toISOString();
  if (card) return { ...card, due: tomorrow };
  return { due: tomorrow, stability: 0, difficulty: 0, elapsedDays: 0, scheduledDays: 0, learningSteps: 0, reps: 0, lapses: 0, state: 0, lastReview: null, lastRating: null, lastAssisted: false };
}

/** The scheduler's estimate of the probability of recall now, for cards that have been reviewed; null otherwise. */
export function recallProbability(card: ReviewCard | undefined, now: Date): number | null {
  if (!card?.lastReview || card.reps === 0) return null;
  const value = scheduler.retrievability(toCard(card, now), now) as unknown;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** lesson-check: understanding a review word when first hearing it in a new sentence of a review lesson. */
export type ReviewActivity = "auditory" | "connected" | "orthographic" | "pronunciation" | "meaning" | "lesson-check";

/** The activity that tests each dimension. */
export const activityFor: Record<Dimension, ReviewActivity> = {
  listening: "auditory",
  connected: "connected",
  reading: "orthographic",
  pronunciation: "pronunciation",
  meaning: "meaning",
};

export type ReviewItem = {
  readonly lexemeId: string;
  readonly senseId: string;
  readonly dimension: Dimension;
  readonly activity: ReviewActivity;
  /** due: a scheduled review. confirm: a first test of a possible difficulty. */
  readonly reason: "due" | "confirm";
  readonly due?: string;
};

const han = /\p{Script=Han}/u;

/** Whether a dimension can be tested for a word: reading and pronunciation tests need a written form with kanji. */
export function testable(lexeme: Lexeme, sense: Sense, dimension: Dimension) {
  if (dimension === "reading" || dimension === "pronunciation") return han.test(lexeme.lemma) || sense.occurrences.some(item => han.test(item.surface));
  if (dimension === "listening" || dimension === "connected") return sense.occurrences.length > 0;
  return true;
}

/**
 * What to review now: scheduled reviews that are due (most overdue first), then first tests of possible difficulties
 * (strongest evidence first, at most `newLimit`). A sense appears once before any sense appears twice, so one
 * dimension's answer does not prime another's in the same run.
 */
export function reviewQueue(views: readonly { lexeme: Lexeme; sense: Sense; knowledge: Knowledge }[], now: Date, options: { limit: number; newLimit: number }): ReviewItem[] {
  const due: (ReviewItem & { at: number })[] = [];
  const confirm: (ReviewItem & { score: number })[] = [];
  for (const { lexeme, sense, knowledge } of views) {
    for (const dimension of dimensions) {
      if (!testable(lexeme, sense, dimension)) continue;
      const card = sense.reviews[dimension];
      const base = { lexemeId: lexeme.id, senseId: sense.id, dimension, activity: activityFor[dimension] };
      if (card && Date.parse(card.due) <= now.getTime()) due.push({ ...base, reason: "due", due: card.due, at: Date.parse(card.due) });
      else if (!card && knowledge[dimension].state === "possible") confirm.push({ ...base, reason: "confirm", score: knowledge[dimension].score });
    }
  }
  due.sort((a, b) => a.at - b.at);
  confirm.sort((a, b) => b.score - a.score);
  const ordered = [...due, ...confirm.slice(0, options.newLimit)].map(({ at: _at, score: _score, ...item }: ReviewItem & { at?: number; score?: number }) => item);
  const first: ReviewItem[] = [];
  const later: ReviewItem[] = [];
  const seen = new Set<string>();
  for (const item of ordered) {
    (seen.has(item.senseId) ? later : first).push(item);
    seen.add(item.senseId);
  }
  return [...first, ...later].slice(0, options.limit);
}
