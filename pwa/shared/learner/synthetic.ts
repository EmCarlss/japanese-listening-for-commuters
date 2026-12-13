import { type JlptLevel, vocabularySize } from "../lesson/levels.ts";
import type { Modality } from "./exposure.ts";
import { type Example, sigmoid, type Snapshot } from "./familiarity.ts";
import { approximateRank } from "./frequency.ts";

// Synthetic learner histories with a known truth, for verifying the estimator's algorithms (training, evaluation,
// leakage, numerical stability) and for measuring their speed. Synthetic results say nothing about how well the model
// predicts a real learner: the truth here is whatever this generator assumes.
//
// The simulated learner differs from the baseline's assumptions in ways a learned model can detect: a vocabulary
// larger than the nominal level, longer words that are harder, encounters that help more than the baseline credits,
// and forgetting with time since the last success. Reviews are biased towards difficult words, as real reviews are.

/** A small deterministic pseudo-random generator (mulberry32). */
export function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type SyntheticOptions = {
  readonly seed: number;
  readonly words: number;
  readonly outcomes: number;
  readonly level: JlptLevel;
  readonly modality?: Modality;
  /** Days covered by the history. */
  readonly days?: number;
};

type Word = { band: number | null; morae: number; kanji: number; base: number; exposures: number; contexts: number; lastExposure: number | null; help: number; successes: number; failures: number; lastSuccess: number | null; lastAttempt: number | null; lastFailed: boolean };

export function syntheticHistory(options: SyntheticOptions): (Example & { at: string; truth: number })[] {
  const next = random(options.seed);
  const modality = options.modality ?? "auditory";
  const days = options.days ?? 180;
  const start = Date.UTC(2026, 0, 1);
  const words: Word[] = Array.from({ length: options.words }, () => {
    const listed = next() < 0.85;
    const band = listed ? 1 + Math.floor(next() * 48) : null;
    const morae = 2 + Math.floor(next() * 5);
    const kanji = Math.floor(next() * 3);
    // The truth: a vocabulary 1.6 times the nominal size, longer words harder, and individual variation.
    const rank = approximateRank(band ?? undefined);
    const base = (Math.log(vocabularySize[options.level] * 1.6) - Math.log(rank)) / 0.7 - 0.35 * (morae - 3) + (next() - 0.5) * 1.2;
    return { band, morae, kanji, base, exposures: 0, contexts: 0, lastExposure: null, help: 0, successes: 0, failures: 0, lastSuccess: null, lastAttempt: null, lastFailed: false };
  });
  const truthOf = (word: Word, day: number) => {
    const forgetting = word.lastSuccess === null ? 0 : -0.25 * Math.log1p(day - word.lastSuccess);
    return sigmoid(word.base + 0.45 * Math.log1p(word.exposures) + 0.6 * word.successes - 0.3 * word.failures + forgetting);
  };
  const examples: (Example & { at: string; truth: number })[] = [];
  for (let index = 0; index < options.outcomes; index++) {
    const day = (index / options.outcomes) * days;
    // Encounters between reviews, and help requested for words that are not understood.
    for (let encounter = 0; encounter < 3; encounter++) {
      const word = words[Math.floor(next() * words.length)];
      word.exposures++;
      if (next() < 0.7) word.contexts++;
      word.lastExposure = day;
      if (next() > truthOf(word, day)) word.help++;
    }
    // Reviews favour difficult words: a candidate is kept with a probability that falls as the truth rises.
    let word = words[Math.floor(next() * words.length)];
    for (let tries = 0; tries < 4 && next() < truthOf(word, day); tries++) word = words[Math.floor(next() * words.length)];
    const truth = truthOf(word, day);
    const snapshot: Snapshot = {
      modality,
      level: options.level,
      band: word.band,
      morae: word.morae,
      kanji: word.kanji,
      exposures: word.exposures,
      contexts: word.contexts,
      daysSinceExposure: word.lastExposure === null ? null : day - word.lastExposure,
      help: word.help,
      successes: word.successes,
      partial: 0,
      failures: word.failures,
      daysSinceSuccess: word.lastSuccess === null ? null : day - word.lastSuccess,
      daysSinceAttempt: word.lastAttempt === null ? null : day - word.lastAttempt,
      lastFailed: word.lastFailed,
      fsrs: null,
    };
    const y = next() < truth ? 1 : 0;
    examples.push({ snapshot, y, at: new Date(start + day * 86_400_000).toISOString(), truth });
    // The outcome changes the word only after its inputs were recorded.
    word.lastAttempt = day;
    if (y === 1) {
      word.successes++;
      word.lastSuccess = day;
      word.lastFailed = false;
    } else {
      word.failures++;
      word.lastFailed = true;
    }
  }
  return examples;
}
