import type { Lesson, Word } from "../lesson/model.ts";
import { type FamiliarityReport, unfamiliarBelow, type WordEstimate } from "./coverage.ts";

// How a story's predicted difficulty is distributed, beyond the overall share of familiar words
// (shared/learner/coverage.ts, which stays the one coverage metric and is unchanged). Everything here is a prediction
// from the familiarity estimator, made before listening: not measured comprehension.
//
// - Type familiarity: the mean estimate over distinct words, so a frequent easy word does not hide rare hard ones.
// - Content-word familiarity: running words without particles and auxiliaries, which are frequent and usually
//   familiar and can make running coverage look easier than the vocabulary is. Reported beside the established
//   metric, which keeps counting them as the research does.
// - Per sentence: likely unfamiliar words (p < 0.5) that are not planned challenge words, and the longest run of
//   them. Short sentences make percentages unstable, so clusters are counted in words, not shares.
// - Key sentences: the opening, the ending and the sentences the writer marked as essential to the plot (the
//   writer's own marking: not a verified semantic classification).

export type SentenceDiagnostic = {
  readonly index: number;
  readonly counted: number;
  readonly expected: number;
  /** Likely unfamiliar words that are not planned challenge words. */
  readonly unfamiliar: number;
  readonly challenge: number;
  readonly longestRun: number;
  readonly key: boolean;
};

export type StoryDiagnostics = {
  readonly typeExpected: number;
  readonly contentExpected: number;
  readonly distinctChallenging: number;
  readonly sentences: readonly SentenceDiagnostic[];
  /** Key sentences with three or more likely unfamiliar words, or a run of two or more. */
  readonly clusters: readonly number[];
};

const grammatical = new Set(["particle", "auxiliary"]);
const round = (value: number) => Math.round(value * 1000) / 1000;

export function storyDiagnostics(
  lesson: Pick<Lesson, "sentences">,
  estimate: (word: Word) => WordEstimate,
  challengeTokenIds: ReadonlySet<string>,
  keySentences: readonly number[],
): StoryDiagnostics {
  const key = new Set([0, lesson.sentences.length - 1, ...keySentences.filter(index => index >= 0 && index < lesson.sentences.length)]);
  const types = new Map<string, number>();
  let contentSum = 0;
  let contentCount = 0;
  const challenging = new Set<string>();
  const sentences = lesson.sentences.map((sentence, index): SentenceDiagnostic => {
    let counted = 0;
    let sum = 0;
    let unfamiliar = 0;
    let challenge = 0;
    let run = 0;
    let longestRun = 0;
    for (const token of sentence.phrases.flatMap(phrase => phrase.tokens)) {
      if (token.kind !== "word" || token.pos === "proper-noun") continue;
      const p = Math.min(1, Math.max(0, estimate(token).p));
      counted++;
      sum += p;
      const identity = `${token.lemma ?? token.text}|${token.lemmaReading ?? token.reading ?? token.text}`;
      types.set(identity, Math.min(types.get(identity) ?? 1, p));
      if (!grammatical.has(token.pos ?? "")) {
        contentSum += p;
        contentCount++;
      }
      if (challengeTokenIds.has(token.id)) {
        challenge++;
        run = 0;
        continue;
      }
      if (p < unfamiliarBelow) {
        unfamiliar++;
        challenging.add(identity);
        run++;
        longestRun = Math.max(longestRun, run);
      } else run = 0;
    }
    return { index, counted, expected: round(counted ? sum / counted : 1), unfamiliar, challenge, longestRun, key: key.has(index) };
  });
  const typeValues = [...types.values()];
  return {
    typeExpected: round(typeValues.length ? typeValues.reduce((total, value) => total + value, 0) / typeValues.length : 1),
    contentExpected: round(contentCount ? contentSum / contentCount : 1),
    distinctChallenging: challenging.size,
    sentences,
    clusters: sentences.filter(item => item.key && (item.unfamiliar >= 3 || item.longestRun >= 2)).map(item => item.index),
  };
}

export type RepairAdvice = {
  readonly advised: boolean;
  readonly reason: "none" | "below-target" | "cluster" | "prior-dominated";
  readonly replace: readonly { readonly lemma: string; readonly reading: string }[];
  /** Sentences to make easier. */
  readonly ease: readonly number[];
};

/**
 * Whether a written story deserves its one revision. Naturalness and the story come first, so a revision is advised
 * only when it is clearly needed and the learner's own evidence supports it:
 * - when the estimates rest mostly on the prior (half or more of the running words): never;
 * - expected familiarity by ear at least 4 points below the target, with three or more distinct likely unfamiliar
 *   words that are not challenge words and rest on evidence: replace those words;
 * - otherwise a cluster of unfamiliar words in a key sentence (opening, ending, plot-essential): ease those sentences.
 * High familiarity is never a reason, and neither is a small deviation (91.8% for a 92% target is fine).
 */
export function storyRepairAdvice(report: FamiliarityReport, diagnostics: StoryDiagnostics, target: number, challengeLemmas: ReadonlySet<string>): RepairAdvice {
  const none = { advised: false, replace: [], ease: [] };
  if (report.counted === 0) return { ...none, reason: "none" };
  if (report.priorOnly / report.counted >= 0.5) return { ...none, reason: "prior-dominated" };
  const candidates = report.unfamiliarWords.filter(word => word.evidence && !challengeLemmas.has(word.lemma)).map(word => ({ lemma: word.lemma, reading: word.reading }));
  if (report.expected < target - 0.04 && candidates.length >= 3) {
    return { advised: true, reason: "below-target", replace: candidates.slice(0, 8), ease: diagnostics.clusters.slice(0, 3) };
  }
  if (diagnostics.clusters.length > 0 && candidates.length >= 1) {
    return { advised: true, reason: "cluster", replace: candidates.slice(0, 6), ease: diagnostics.clusters.slice(0, 3) };
  }
  return { ...none, reason: "none" };
}

/**
 * After a revision: whether the revised story replaces the original. It must be at least as familiar by ear (within
 * half a point), have no more clusters, keep all but at most one of the challenge words the original used, and be
 * an improvement in familiarity or clusters. Otherwise the original is kept.
 */
export function revisionBetter(original: { expected: number; clusters: number; challengeUsed: number }, revised: { expected: number; clusters: number; challengeUsed: number }) {
  const noWorse = revised.expected >= original.expected - 0.005 && revised.clusters <= original.clusters && revised.challengeUsed >= original.challengeUsed - 1;
  const better = revised.expected > original.expected + 0.005 || revised.clusters < original.clusters;
  return noWorse && better;
}
