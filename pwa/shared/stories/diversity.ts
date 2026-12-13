import { flatten, type StoryContext, violations } from "./compatibility.ts";
import type { StorySpec } from "./model.ts";

// Measures of variety in specifications, for evaluating the sampler on synthetic batches and for checking a real
// batch. They describe the plans, not the stories: a varied plan can still be written dully, and these numbers say
// nothing about narrative quality. Text similarity of premises is a deterministic indicator of near-repetition, not a
// judgment of meaning.

/** The dimensions compared between specifications. */
export const keyDimensions = ["genre", "region", "era", "environment", "institution", "role", "form", "perspective", "conflict", "structure", "ending", "tone", "opening", "pace"] as const;

const valueOf = (spec: StorySpec, dimension: (typeof keyDimensions)[number]) => String(flatten(spec)[dimension]);

function distribution(values: readonly string[]) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

/** Shannon entropy divided by its maximum for the number of values seen (1 when spread evenly; 0 when one value). */
export function normalizedEntropy(values: readonly string[]) {
  const counts = distribution(values);
  if (counts.size <= 1) return 0;
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / values.length;
    entropy -= p * Math.log(p);
  }
  return entropy / Math.log(counts.size);
}

/** Herfindahl–Hirschman concentration: the sum of squared shares (1 when one value; 1/k when k values are even). */
export function concentration(values: readonly string[]) {
  const counts = distribution(values);
  let sum = 0;
  for (const count of counts.values()) sum += (count / values.length) ** 2;
  return sum;
}

/** Share of key dimensions in which two specifications differ. */
export function distance(a: StorySpec, b: StorySpec) {
  return keyDimensions.filter(dimension => valueOf(a, dimension) !== valueOf(b, dimension)).length / keyDimensions.length;
}

const round = (value: number) => Math.round(value * 1000) / 1000;

export type BatchMetrics = {
  readonly count: number;
  /** Per dimension: distinct values, the largest share of one value, normalized entropy and concentration. */
  readonly dimensions: Readonly<Record<string, { distinct: number; maxShare: number; entropy: number; concentration: number }>>;
  /** Specifications that repeat a genre|region|era combination of another in the batch. */
  readonly repeatedTriples: number;
  /** Per pair of dimensions: the share of specifications whose pair of values occurs more than once. */
  readonly repeatedPairs: Readonly<Record<string, number>>;
  readonly meanDistance: number;
  readonly minDistance: number;
  readonly violations: number;
};

const pairs = [["genre", "region"], ["genre", "era"], ["region", "era"], ["genre", "form"], ["genre", "tone"], ["structure", "ending"]] as const;

export function batchMetrics(specs: readonly StorySpec[], context: StoryContext): BatchMetrics {
  const dimensions: Record<string, { distinct: number; maxShare: number; entropy: number; concentration: number }> = {};
  for (const dimension of keyDimensions) {
    const values = specs.map(spec => valueOf(spec, dimension));
    const counts = distribution(values);
    dimensions[dimension] = {
      distinct: counts.size,
      maxShare: round(Math.max(0, ...counts.values()) / Math.max(1, values.length)),
      entropy: round(normalizedEntropy(values)),
      concentration: round(concentration(values)),
    };
  }
  const triples = specs.map(spec => `${spec.genre}|${spec.region}|${spec.era}`);
  const tripleCounts = distribution(triples);
  const repeatedPairs: Record<string, number> = {};
  for (const [a, b] of pairs) {
    const combos = specs.map(spec => `${valueOf(spec, a)}|${valueOf(spec, b)}`);
    const counts = distribution(combos);
    repeatedPairs[`${a}-${b}`] = round(combos.filter(combo => (counts.get(combo) ?? 0) > 1).length / Math.max(1, combos.length));
  }
  const distances: number[] = [];
  for (let i = 0; i < specs.length; i++) for (let j = i + 1; j < specs.length; j++) distances.push(distance(specs[i], specs[j]));
  return {
    count: specs.length,
    dimensions,
    repeatedTriples: triples.filter(triple => (tripleCounts.get(triple) ?? 0) > 1).length,
    repeatedPairs,
    meanDistance: round(distances.reduce((sum, value) => sum + value, 0) / Math.max(1, distances.length)),
    minDistance: round(distances.length ? Math.min(...distances) : 1),
    violations: specs.filter(spec => violations(flatten(spec), context).length > 0).length,
  };
}

/** Across many batches: how much of each dimension's value space was used, and how evenly. */
export function longRunMetrics(batches: readonly (readonly StorySpec[])[], available: Readonly<Record<string, number>>) {
  const all = batches.flat();
  const result: Record<string, { coverage: number; entropy: number; maxShare: number }> = {};
  for (const dimension of keyDimensions) {
    const values = all.map(spec => valueOf(spec, dimension));
    const counts = distribution(values);
    result[dimension] = {
      coverage: round(counts.size / Math.max(1, available[dimension] ?? counts.size)),
      entropy: round(normalizedEntropy(values)),
      maxShare: round(Math.max(0, ...counts.values()) / Math.max(1, values.length)),
    };
  }
  return result;
}

/** Content words of a premise or title, for near-repetition checks (Latin script, four letters or more, or any CJK run). */
function words(text: string) {
  return new Set((text.normalize("NFKC").toLowerCase().match(/[\p{Script=Latin}]{4,}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{2,}/gu) ?? []));
}

/** Jaccard similarity of the content words of two texts: an indicator of a repeated premise, not of meaning. */
export function textSimilarity(a: string, b: string) {
  const left = words(a);
  const right = words(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared++;
  return shared / (left.size + right.size - shared);
}

/** Premises at least this similar to an earlier one are treated as repetitions. */
export const repeatedPremiseAt = 0.5;
