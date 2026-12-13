// Linguistic difficulty of new lessons, named after the JLPT levels as approximate reference points only. The
// application does not assess or certify a JLPT level, and no official word-by-word JLPT list exists (the JLPT stopped
// publishing them in 2010). See docs/standalone-pwa/difficulty.md.

export type JlptLevel = "n5" | "n4" | "n3" | "n2" | "n1";
export const jlptLevels = ["n5", "n4", "n3", "n2", "n1"] as const satisfies readonly JlptLevel[];

/** What the learner chose: a fixed level, or adaptive (the app adjusts the level gradually). */
export type LevelChoice = "adaptive" | JlptLevel;
export const levelChoices = ["adaptive", ...jlptLevels] as const satisfies readonly LevelChoice[];

/** Levels on a continuous scale for gradual adjustment: 1 = N5 … 5 = N1. */
export const levelValue: Record<JlptLevel, number> = { n5: 1, n4: 2, n3: 3, n2: 4, n1: 5 };

export function levelFromValue(value: number): JlptLevel {
  const index = Math.min(5, Math.max(1, Math.round(Number.isFinite(value) ? value : 3))) - 1;
  return jlptLevels[index];
}

/**
 * Approximate vocabulary size at each level, for the cold-start familiarity prior only. Levels 4, 3, 2 and 1 of the
 * pre-2010 JLPT were specified at about 800, 1,500, 6,000 and 10,000 words; N5, N4, N2 and N1 correspond roughly to
 * them. N3 bridges the old levels 3 and 2 and has no official figure: 3,000 is the geometric mean of the two, an
 * assumption. These are not measurements of any learner.
 */
export const vocabularySize: Record<JlptLevel, number> = { n5: 800, n4: 1_500, n3: 3_000, n2: 6_000, n1: 10_000 };

/**
 * Typical running words per sentence at each level, counting particles and other grammatical words as words: used
 * only to size review lessons (how many review words fit while most words stay familiar). A planning assumption,
 * checked after generation by counting the actual words.
 */
export const wordsPerSentence: Record<JlptLevel, number> = { n5: 8, n4: 10, n3: 12, n2: 14, n1: 16 };
