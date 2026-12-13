import type { Lesson, Word } from "../lesson/model.ts";
import type { Modality } from "./exposure.ts";

// Expected lexical familiarity of a lesson for this learner: for N running words, C = (sum of each word's estimated
// probability of being understood without help) / N, in the modality the material practises. It is a prediction about
// words, not about meaning: 95% familiar words does not mean 95% of the meaning is understood, and the 95% goal is a
// product hypothesis taken from research on English listening, not an established threshold for Japanese.
//
// How words are counted (docs/standalone-pwa/familiarity.md):
// - Every word token counts, each running occurrence separately, as segmented in the lesson (a fixed expression the
//   model kept as one token is one word). Repeated occurrences of one word count each time, with the same estimate.
// - Particles and auxiliaries count like any word: running-word coverage in the research includes function words.
// - Punctuation is not a word and is never counted.
// - Proper nouns are left out of the count and reported separately: names are learned from context, not vocabulary.
// - Review words count with their own estimate and are reported separately.

export type WordEstimate = { readonly p: number; readonly evidence: boolean };

export type FamiliarityReport = {
  readonly modality: Modality;
  readonly goal: number;
  /** Running words counted. */
  readonly counted: number;
  /** Proper nouns left out. */
  readonly excluded: number;
  /** C: the expected share of running words understood without help. */
  readonly expected: number;
  /** Binomial standard deviation of that share given the estimates; it does not include error in the estimates themselves. */
  readonly spread: number;
  /** Running words that are review words (selected targets), with the share of all counted words. */
  readonly targets: number;
  /** Other running words by estimate: familiar (≥ 0.8), uncertain (0.5–0.8), likely unfamiliar (< 0.5). */
  readonly familiar: number;
  readonly uncertain: number;
  readonly unfamiliar: number;
  /** Running words whose estimate rests only on the prior (no evidence from this learner). */
  readonly priorOnly: number;
  /** The highest share of likely unfamiliar non-review words in one sentence. */
  readonly densest: number;
  /** Distinct likely unfamiliar non-review words, least familiar first (at most 12). */
  readonly unfamiliarWords: readonly { readonly lemma: string; readonly reading: string; readonly p: number; readonly evidence: boolean }[];
  /** Estimates from the learned model, the baseline, or both. */
  readonly source: "model" | "baseline" | "mixed";
};

export const familiarityGoal = 0.95;
export const familiarAt = 0.8;
export const unfamiliarBelow = 0.5;

export function lexicalFamiliarity(
  lesson: Pick<Lesson, "sentences">,
  estimate: (word: Word) => WordEstimate & { readonly source?: "model" | "baseline" },
  targetTokenIds: ReadonlySet<string>,
  modality: Modality,
  goal = familiarityGoal,
): FamiliarityReport {
  let counted = 0;
  let excluded = 0;
  let sum = 0;
  let variance = 0;
  let targets = 0;
  let familiar = 0;
  let uncertain = 0;
  let unfamiliar = 0;
  let priorOnly = 0;
  let densest = 0;
  const sources = new Set<string>();
  const unfamiliarWords = new Map<string, { lemma: string; reading: string; p: number; evidence: boolean }>();
  for (const sentence of lesson.sentences) {
    let sentenceCounted = 0;
    let sentenceUnfamiliar = 0;
    for (const token of sentence.phrases.flatMap(phrase => phrase.tokens)) {
      if (token.kind !== "word") continue;
      if (token.pos === "proper-noun") {
        excluded++;
        continue;
      }
      const result = estimate(token);
      const p = Math.min(1, Math.max(0, result.p));
      counted++;
      sentenceCounted++;
      sum += p;
      variance += p * (1 - p);
      if (result.source) sources.add(result.source);
      if (!result.evidence) priorOnly++;
      if (targetTokenIds.has(token.id)) {
        targets++;
        continue;
      }
      if (p >= familiarAt) familiar++;
      else if (p >= unfamiliarBelow) uncertain++;
      else {
        unfamiliar++;
        sentenceUnfamiliar++;
        const lemma = token.lemma ?? token.text;
        const reading = token.lemmaReading ?? token.reading ?? token.text;
        const key = `${lemma}|${reading}`;
        const existing = unfamiliarWords.get(key);
        if (!existing || p < existing.p) unfamiliarWords.set(key, { lemma, reading, p, evidence: result.evidence });
      }
    }
    if (sentenceCounted > 0) densest = Math.max(densest, sentenceUnfamiliar / sentenceCounted);
  }
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return {
    modality,
    goal,
    counted,
    excluded,
    expected: round(counted > 0 ? sum / counted : 1),
    spread: round(counted > 0 ? Math.sqrt(variance) / counted : 0),
    targets,
    familiar,
    uncertain,
    unfamiliar,
    priorOnly,
    densest: round(densest),
    unfamiliarWords: [...unfamiliarWords.values()].sort((a, b) => a.p - b.p).slice(0, 12).map(item => ({ ...item, p: round(item.p) })),
    source: sources.size === 2 ? "mixed" : sources.has("model") ? "model" : "baseline",
  };
}

/**
 * Whether a generated review lesson is far enough from the goal to be worth one revision. Naturalness comes first: a
 * lesson somewhat below the goal is kept. A revision is advised only when the expected share is more than 10 points
 * below the goal, at least three distinct non-review words are likely unfamiliar, and most estimates rest on the
 * learner's own evidence rather than on the prior alone (priors cannot justify paying for a rewrite).
 */
export function revisionAdvice(report: FamiliarityReport) {
  const replace = report.unfamiliarWords.filter(word => word.evidence || report.priorOnly / Math.max(1, report.counted) < 0.5);
  const advised = report.expected < report.goal - 0.1 && replace.length >= 3 && report.priorOnly / Math.max(1, report.counted) < 0.5;
  return { advised, replace: advised ? replace.slice(0, 8) : [] };
}
