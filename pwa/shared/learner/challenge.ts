// The individual lexical challenge of mini-stories: the expected share of familiar running words a new story aims at.
// It starts at 95% and moves slowly within 92–98%. It is a pedagogical hypothesis taken from research on English
// (docs/standalone-pwa/research-discover.md), not an established threshold for Japanese, and it is never shown.
//
// Three things are kept apart: which words are probably understood (the familiarity estimator), how much unfamiliar
// language is manageable (this target), and the general level (grammar, syntax, register: shared/learner/level.ts).
//
// How a heard story moves the target:
// | Evidence after a story                                                    | Signal |
// | Rated too hard / too easy                                                 | +1 / −1 (towards more / less familiar) |
// | Rated about right                                                         | 0, and it counts as evidence |
// | Listening help on at least max(10%, 2 × the expected unfamiliar share)    | +0.5 |
// | Little listening help (≤ a third of the expected unfamiliar share) on a story that was really challenging (aimed at or below the target) and heard to the end | −0.5 |
// | No help on an easy story                                                  | nothing: absence of help is not evidence of ease |
// Explicit and implicit signals that disagree are damped to half the explicit one. Estimates resting mostly on the
// prior halve the help signals. A story heard for fewer than five sentences, unrated and not finished, is no evidence.
// The signal is smoothed (strain ← 0.7 × strain + 0.3 × signal); the target moves by 0.5 points only when the strain
// reaches ±0.3 after at least three stories with evidence, at most one step per story, and not when the general level
// changed after the same story. After a step the strain is halved, so the next step needs fresh evidence.

export const challengeRange = { min: 0.92, max: 0.98, initial: 0.95, step: 0.005, threshold: 0.3, smoothing: 0.3, minStories: 3 } as const;

export type ChallengeState = {
  readonly target: number;
  /** Smoothed evidence: positive when stories have been effortful, negative when challenge was handled comfortably. */
  readonly strain: number;
  /** Stories that gave evidence. */
  readonly stories: number;
  readonly updatedAt: string;
  readonly history: readonly { readonly at: string; readonly lessonId: string; readonly target: number; readonly strain: number; readonly signal: number; readonly reason: string }[];
};

export function initialChallenge(now: Date): ChallengeState {
  return { target: challengeRange.initial, strain: 0, stories: 0, updatedAt: now.toISOString(), history: [] };
}

/** What a story's listening showed, recorded after it was heard. Predictions are those made before it was heard. */
export type StoryOutcome = {
  readonly lessonId: string;
  /** The target the story was written for, and its predicted familiar share by ear, before listening. */
  readonly target: number;
  readonly predicted: number;
  /** Share of the prediction resting only on the prior. */
  readonly priorOnlyShare: number;
  /** Distinct words heard, and those with a request for help while listening. */
  readonly wordsHeard: number;
  readonly wordsHelped: number;
  readonly sentencesHeard: number;
  readonly completed: boolean;
  readonly rating?: "too-easy" | "right" | "too-hard";
  /** Whether the general level changed after this same story: then the target is held. */
  readonly levelChanged: boolean;
};

/** The signal one story gives, or null when it gives no evidence. */
export function challengeSignal(outcome: StoryOutcome): { signal: number; reason: string } | null {
  const rated = outcome.rating !== undefined;
  if (!rated && !outcome.completed && outcome.sentencesHeard < 5) return null;
  const explicit = outcome.rating === "too-hard" ? 1 : outcome.rating === "too-easy" ? -1 : 0;
  const expectedUnfamiliar = Math.max(0.02, 1 - outcome.predicted);
  const helpRate = outcome.wordsHeard > 0 ? outcome.wordsHelped / outcome.wordsHeard : 0;
  const weight = outcome.priorOnlyShare > 0.6 ? 0.5 : 1;
  let implicit = 0;
  let reason = rated ? `rated ${outcome.rating}` : "heard";
  if (outcome.wordsHeard >= 20 && helpRate >= Math.max(0.1, 2 * expectedUnfamiliar)) {
    implicit = 0.5 * weight;
    reason += ", much listening help";
  } else if (outcome.completed && outcome.wordsHeard >= 40 && outcome.predicted <= outcome.target + 0.01 && helpRate <= expectedUnfamiliar / 3) {
    implicit = -0.5 * weight;
    reason += ", challenge handled with little help";
  }
  let signal: number;
  if (explicit !== 0 && implicit !== 0 && Math.sign(explicit) !== Math.sign(implicit)) {
    signal = 0.5 * explicit;
    reason += " (conflicting: damped)";
  } else {
    signal = Math.max(-1, Math.min(1, explicit + implicit));
  }
  return { signal, reason };
}

const round = (value: number) => Math.round(value * 10_000) / 10_000;

/** The state after one story. Recording the same story twice changes nothing. */
export function applyStory(state: ChallengeState, outcome: StoryOutcome, now: Date): ChallengeState {
  if (state.history.some(item => item.lessonId === outcome.lessonId)) return state;
  const result = challengeSignal(outcome);
  if (!result) return state;
  let strain = (1 - challengeRange.smoothing) * state.strain + challengeRange.smoothing * result.signal;
  const stories = state.stories + 1;
  let target = state.target;
  let reason = result.reason;
  if (outcome.levelChanged) reason += "; held: the level changed";
  else if (stories >= challengeRange.minStories && Math.abs(strain) >= challengeRange.threshold) {
    target = Math.max(challengeRange.min, Math.min(challengeRange.max, target + Math.sign(strain) * challengeRange.step));
    if (target !== state.target) {
      reason += strain > 0 ? "; more familiar" : "; more challenge";
      strain /= 2;
    }
  }
  return {
    target: round(target),
    strain: round(strain),
    stories,
    updatedAt: now.toISOString(),
    history: [{ at: now.toISOString(), lessonId: outcome.lessonId, target: round(target), strain: round(strain), signal: result.signal, reason }, ...state.history].slice(0, 30),
  };
}

export function validChallenge(value: unknown): ChallengeState | null {
  const state = value as ChallengeState | null;
  if (!state || typeof state.target !== "number" || !Number.isFinite(state.target) || typeof state.strain !== "number" || !Array.isArray(state.history)) return null;
  return {
    ...state,
    target: Math.max(challengeRange.min, Math.min(challengeRange.max, state.target)),
    strain: Math.max(-1, Math.min(1, state.strain)),
    stories: Math.max(0, Math.floor(state.stories ?? 0)),
    history: state.history.slice(0, 30),
  };
}

/**
 * How much challenge a story of this length and level carries at a target: the expected unfamiliar running words
 * (sentences × typical words per sentence × (1 − target)), split between words from the learner's own challenge list
 * (about two thirds, each of which may recur) and other new words the writer may introduce, at least one. A planning
 * guide for the writer, checked after writing by the estimator, never a quota.
 */
export function challengeBudget(target: number, sentences: number, wordsPerSentence: number, available: number) {
  const unfamiliar = sentences * wordsPerSentence * (1 - target);
  const fromProfile = Math.min(available, 10, Math.max(0, Math.round(unfamiliar * 0.66)));
  return { unfamiliar: Math.round(unfamiliar * 10) / 10, fromProfile, newWords: Math.max(1, Math.round(unfamiliar - fromProfile)) };
}
