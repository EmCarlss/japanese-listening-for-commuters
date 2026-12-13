import { type JlptLevel, levelFromValue, levelValue } from "../lesson/levels.ts";

// The adaptive level: where the app currently pitches new lessons when the learner chose Adaptive. It moves gradually
// and is never presented as an assessment. Grammar knowledge is not modelled: the level steers grammar through the
// writing instructions, and the adjustments below use only explicit, interpretable signals. docs/standalone-pwa/difficulty.md.
//
// | Signal after a lesson                                            | Change |
// | The learner says it was too hard / too easy                       | −0.5 / +0.5 |
// | Words with listening help ≥ 15% of distinct words heard           | −0.25 |
// | No help at all over at least 5 heard sentences (and ≥ 40 words)   | +0.25 |
// | Unaided recall in review-lesson checks < 50% / ≥ 90% (at least 5) | −0.25 / +0.25 |
// At most one step of 0.5 per lesson in total, and always within N5–N1. The level shown is the value rounded.

export type LevelState = {
  readonly value: number;
  /** The level the learner started from: the reference for the familiarity prior, never moved by outcomes. */
  readonly initial: number;
  readonly updatedAt: string;
  readonly history: readonly { readonly at: string; readonly value: number; readonly reason: string; readonly lessonId?: string }[];
};

export const maxStep = 0.5;

export function initialLevelState(start: JlptLevel, now: Date): LevelState {
  return { value: levelValue[start], initial: levelValue[start], updatedAt: now.toISOString(), history: [] };
}

export type LessonSignals = {
  readonly lessonId: string;
  readonly rating?: "too-easy" | "right" | "too-hard";
  /** Distinct words heard in the lesson, and those with a request for help while listening. */
  readonly wordsHeard: number;
  readonly wordsHelped: number;
  readonly sentencesHeard: number;
  /** Checks of review words in the lesson: how many, and how many were known without help. */
  readonly checks: number;
  readonly knownChecks: number;
};

/** The change one lesson justifies, with its reasons. */
export function levelChange(signals: LessonSignals): { delta: number; reasons: string[] } {
  let delta = 0;
  const reasons: string[] = [];
  if (signals.rating === "too-hard") {
    delta -= 0.5;
    reasons.push("rated too hard");
  } else if (signals.rating === "too-easy") {
    delta += 0.5;
    reasons.push("rated too easy");
  }
  if (signals.wordsHeard > 0 && signals.wordsHelped / signals.wordsHeard >= 0.15) {
    delta -= 0.25;
    reasons.push("much listening help");
  } else if (signals.wordsHelped === 0 && signals.sentencesHeard >= 5 && signals.wordsHeard >= 40) {
    delta += 0.25;
    reasons.push("no listening help");
  }
  if (signals.checks >= 5) {
    const rate = signals.knownChecks / signals.checks;
    if (rate < 0.5) {
      delta -= 0.25;
      reasons.push("review words often missed");
    } else if (rate >= 0.9) {
      delta += 0.25;
      reasons.push("review words known");
    }
  }
  return { delta: Math.max(-maxStep, Math.min(maxStep, delta)), reasons };
}

/** The state after one lesson. Recording the same lesson twice changes nothing. */
export function applyLesson(state: LevelState, signals: LessonSignals, now: Date): LevelState {
  if (state.history.some(item => item.lessonId === signals.lessonId)) return state;
  const { delta, reasons } = levelChange(signals);
  if (delta === 0) return state;
  const value = Math.max(1, Math.min(5, state.value + delta));
  return {
    ...state,
    value,
    updatedAt: now.toISOString(),
    history: [{ at: now.toISOString(), value, reason: reasons.join(", "), lessonId: signals.lessonId }, ...state.history].slice(0, 30),
  };
}

export const effectiveLevel = (state: LevelState) => levelFromValue(state.value);
export const referenceLevel = (state: LevelState) => levelFromValue(state.initial);

export function validLevelState(value: unknown): LevelState | null {
  const state = value as LevelState | null;
  if (!state || typeof state.value !== "number" || !Number.isFinite(state.value) || typeof state.initial !== "number" || !Array.isArray(state.history)) return null;
  return { ...state, value: Math.max(1, Math.min(5, state.value)), initial: Math.max(1, Math.min(5, state.initial)) };
}
