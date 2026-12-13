import { random } from "../learner/synthetic.ts";
import { type FlatSpec, maxCast, nest, type StoryContext, violations } from "./compatibility.ts";
import type { StorySpec } from "./model.ts";
import {
  agencies,
  ageGroups,
  competences,
  conflicts,
  type DimensionName,
  endings,
  environments,
  eras,
  formIds,
  forms,
  type Genre,
  genreIds,
  genres,
  goals,
  institutions,
  morals,
  motivations,
  openings,
  paces,
  perspectives,
  regionIds,
  regions,
  relationships,
  roles,
  seasons,
  structures,
  taxonomyVersion,
  techniques,
  temperaments,
  themes,
  times,
  tones,
  transformations,
} from "./taxonomy.ts";

// The local variation engine: builds a batch of compatible, varied story specifications before any model is asked to
// write. Transparent weighted sampling with a seeded generator, so a batch can be reproduced from its seed and history:
//
//   weight(value) = base × novelty × interest × batch penalty × pair penalty
//
// - base: a few deliberate preferences (ordinary protagonists more often than experts; romance and far-future places
//   less often, fictional realms only for fantasy);
// - novelty: values offered less often in earlier batches are favoured ((1 + mean) / (1 + offered), between 0.3 and
//   2.5), with offered counts decaying by batch so the engine keeps exploring;
// - interest: values of stories the learner actually chose get a mild boost (at most 1.5×). Proposals not chosen are
//   never penalized as dislikes: they only count as offered;
// - batch penalty: a value already in this batch is multiplied by 0.3 per repetition for the main dimensions (genre,
//   region, era, form, tone, structure, role, conflict) and 0.65 for the others;
// - pair penalty: a genre–region, genre–era or region–era pair already in the batch, or among the recent combinations,
//   is multiplied by 0.25 (batch) or 0.6 (recent).
// Each candidate is checked against the values already chosen (shared/stories/compatibility.ts); a dead end restarts
// the specification. The space is large; nothing is enumerated.

export type StoryHistory = {
  readonly version: string;
  readonly batches: number;
  /** Values offered, by "dimension:value", decayed by 0.85 per batch. */
  readonly offered: Readonly<Record<string, number>>;
  /** Values of stories the learner selected, decayed by 0.97 per selection. */
  readonly selected: Readonly<Record<string, number>>;
  /** Recent genre|region|era combinations offered, newest first. */
  readonly recentCombos: readonly string[];
  /** Recent proposal titles (normalized), newest first, to ask for different ones. */
  readonly recentTitles: readonly string[];
};

export const emptyHistory: StoryHistory = { version: taxonomyVersion, batches: 0, offered: {}, selected: {}, recentCombos: [], recentTitles: [] };

export const samplerSettings = {
  offeredDecay: 0.85,
  selectedDecay: 0.97,
  noveltyRange: [0.3, 2.5] as const,
  interestMax: 1.5,
  batchPenaltyMain: 0.3,
  batchPenaltyOther: 0.65,
  pairPenaltyBatch: 0.25,
  pairPenaltyRecent: 0.6,
  recentCombos: 64,
  recentTitles: 60,
  restarts: 40,
} as const;

const mainDimensions = new Set<DimensionName>(["genre", "region", "era", "form", "tone", "structure", "role", "conflict"]);

type Candidate<T> = { readonly value: T; readonly base: number };
const uniform = <T>(values: readonly T[]): Candidate<T>[] => values.map(value => ({ value, base: 1 }));

/** The candidate values of each dimension with their base weights. */
function candidates(dimension: DimensionName, context: StoryContext): Candidate<unknown>[] {
  switch (dimension) {
    case "genre":
      return genreIds.map(value => ({ value, base: value === "romance" ? 0.6 : 1 }));
    case "realism":
      return [{ value: "realistic", base: 2 }, { value: "speculative", base: 1 }, { value: "fantasy", base: 1 }, { value: "surreal", base: 0.7 }];
    case "era":
      return eras.map(value => ({ value, base: value === "present" ? 1.5 : value === "timeless" ? 0.5 : 1 }));
    case "region":
      return regionIds.map(value => ({ value, base: !regions[value].real ? (value === "mars" || value === "orbital-station" ? 0.5 : 0.7) : value === "open-sea" ? 0.6 : 1 }));
    case "environment":
      return uniform(Object.keys(environments));
    case "institution":
      return uniform(Object.keys(institutions));
    case "role":
      return uniform(Object.keys(roles));
    case "age":
      return (Object.keys(ageGroups) as (keyof typeof ageGroups)[]).map(value => ({ value, base: value === "teenager" ? 0.5 : value === "adult" || value === "middle-aged" ? 1.2 : 1 }));
    case "competence":
      return (Object.keys(competences) as (keyof typeof competences)[]).map(value => ({ value, base: competences[value] }));
    case "temperament":
      return uniform(temperaments);
    case "goal":
      return uniform(goals);
    case "moral":
      return uniform(morals);
    case "agency":
      return uniform(agencies);
    case "transformation":
      return uniform(transformations);
    case "cast":
      return [1, 2, 3, 4].filter(value => value <= maxCast(context.sentences)).map(value => ({ value, base: value === 2 ? 1.5 : value === 1 ? 1 : value === 3 ? 0.8 : 0.3 }));
    case "relationship":
      return uniform(relationships);
    case "form":
      return formIds.map(value => ({ value, base: value === "narration" || value === "mixed" ? 1.2 : forms[value].dialogue === "high" ? 1 : 0.8 }));
    case "perspective":
      return uniform(Object.keys(perspectives));
    case "conflict":
      return uniform(conflicts);
    case "motivation":
      return uniform(motivations);
    case "structure":
      return uniform(Object.keys(structures));
    case "ending":
      return uniform(Object.keys(endings));
    case "tone":
      return uniform(tones);
    case "opening":
      return uniform(openings);
    case "pace":
      return uniform(Object.keys(paces));
    case "season":
      return seasons.map(value => ({ value, base: value === "unspecified" ? 2 : 1 }));
    case "time":
      return times.map(value => ({ value, base: value === "unspecified" ? 2 : 1 }));
    case "techniques":
    case "themes":
      return [];
  }
}

/** Order of sampling: the frame first, then people, form and plot, then texture. */
const order: readonly DimensionName[] = [
  "genre", "realism", "era", "region", "environment", "institution", "form", "cast", "relationship", "perspective", "role", "age",
  "competence", "temperament", "goal", "moral", "agency", "transformation", "conflict", "motivation", "structure", "ending", "tone",
  "opening", "techniques", "themes", "pace", "season", "time",
];

const key = (dimension: string, value: unknown) => `${dimension}:${String(value)}`;

type BatchCounts = Map<string, number>;

function weightOf(dimension: DimensionName, value: unknown, base: number, history: StoryHistory, batch: BatchCounts, partial: Partial<FlatSpec>, means: Map<string, number>) {
  const offered = history.offered[key(dimension, value)] ?? 0;
  const mean = means.get(dimension) ?? 0;
  const novelty = Math.min(samplerSettings.noveltyRange[1], Math.max(samplerSettings.noveltyRange[0], (1 + mean) / (1 + offered)));
  const selectedTotal = Object.entries(history.selected).filter(([name]) => name.startsWith(`${dimension}:`)).reduce((sum, [, count]) => sum + count, 0);
  // The value's share of earlier selections in its dimension (with four pseudo-selections, so one choice is a hint).
  const share = (history.selected[key(dimension, value)] ?? 0) / (selectedTotal + 4);
  const interest = 1 + (samplerSettings.interestMax - 1) * Math.min(1, 2 * share);
  const repeats = batch.get(key(dimension, value)) ?? 0;
  const penalty = (mainDimensions.has(dimension) ? samplerSettings.batchPenaltyMain : samplerSettings.batchPenaltyOther) ** repeats;
  let pair = 1;
  const pairs: [string, string][] = [];
  if (dimension === "region" && partial.genre) pairs.push(["genre-region", `${partial.genre}|${String(value)}`]);
  if (dimension === "era" && partial.genre) pairs.push(["genre-era", `${partial.genre}|${String(value)}`]);
  if (dimension === "region" && partial.era) pairs.push(["region-era", `${String(value)}|${partial.era}`]);
  for (const [name, combo] of pairs) {
    if (batch.has(`${name}:${combo}`)) pair *= samplerSettings.pairPenaltyBatch;
    if (dimension === "region" && partial.genre && partial.era && history.recentCombos.includes(`${partial.genre}|${String(value)}|${partial.era}`)) pair *= samplerSettings.pairPenaltyRecent;
  }
  return base * novelty * Math.min(samplerSettings.interestMax, interest) * penalty * pair;
}

function pick<T>(items: readonly { value: T; weight: number }[], next: () => number): T | undefined {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  if (!(total > 0)) return undefined;
  let r = next() * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item.value;
  }
  return items.at(-1)?.value;
}

function meansOf(history: StoryHistory) {
  const sums = new Map<string, { sum: number; n: number }>();
  for (const [name, count] of Object.entries(history.offered)) {
    const dimension = name.slice(0, name.indexOf(":"));
    const entry = sums.get(dimension) ?? { sum: 0, n: 0 };
    entry.sum += count;
    entry.n++;
    sums.set(dimension, entry);
  }
  return new Map([...sums].map(([dimension, { sum, n }]) => [dimension, sum / Math.max(1, n)]));
}

/** One specification, or undefined after too many dead ends. */
function sampleOne(context: StoryContext, history: StoryHistory, batch: BatchCounts, next: () => number, means: Map<string, number>, forcedGenre?: Genre): FlatSpec | undefined {
  for (let attempt = 0; attempt < samplerSettings.restarts; attempt++) {
    const partial: Partial<FlatSpec> = {};
    let failed = false;
    for (const dimension of order) {
      if (dimension === "techniques") {
        const count = next() < 0.55 ? 1 : 2;
        const pool = (Object.keys(techniques) as (keyof typeof techniques)[]).filter(item => count === 1 || item !== "quiet-characterization");
        const chosen: (keyof typeof techniques)[] = [];
        for (let index = 0; index < count; index++) {
          const options = pool
            .filter(item => !chosen.includes(item))
            .map(item => ({ value: item, weight: weightOf("techniques", item, item === "quiet-characterization" ? 1.5 : 1, history, batch, partial, means) }))
            .filter(item => violations({ ...partial, techniques: [...chosen, item.value] }, { ...context, sentences: context.sentences }).filter(problem => problem !== "techniques/count").length === 0);
          const value = pick(options, next);
          if (value === undefined) break;
          chosen.push(value);
        }
        if (chosen.length === 0 || violations({ ...partial, techniques: chosen }, context).length > 0) {
          failed = true;
          break;
        }
        partial.techniques = chosen;
        continue;
      }
      if (dimension === "themes") {
        const count = next() < 0.6 ? 1 : 2;
        const chosen: string[] = [];
        for (let index = 0; index < count; index++) {
          const value = pick(themes.filter(item => !chosen.includes(item)).map(item => ({ value: item, weight: weightOf("themes", item, 1, history, batch, partial, means) })), next);
          if (value) chosen.push(value);
        }
        partial.themes = chosen;
        continue;
      }
      let options = candidates(dimension, context);
      if (dimension === "genre" && forcedGenre) options = options.filter(item => item.value === forcedGenre);
      const weighted = options
        .filter(item => violations({ ...partial, [dimension]: item.value }, context).length === 0)
        .map(item => ({ value: item.value, weight: weightOf(dimension, item.value, item.base, history, batch, partial, means) }));
      const value = pick(weighted, next);
      if (value === undefined) {
        failed = true;
        break;
      }
      (partial as Record<string, unknown>)[dimension] = value;
    }
    if (!failed && violations(partial, context).length === 0) return partial as FlatSpec;
  }
  return undefined;
}

function count(batch: BatchCounts, name: string) {
  batch.set(name, (batch.get(name) ?? 0) + 1);
}

/** Adds a sampled specification to the batch counts used for within-batch penalties. */
function remember(batch: BatchCounts, spec: FlatSpec) {
  for (const [dimension, value] of Object.entries(spec)) {
    if (Array.isArray(value)) for (const item of value) count(batch, key(dimension, item));
    else count(batch, key(dimension, value));
  }
  count(batch, `genre-region:${spec.genre}|${spec.region}`);
  count(batch, `genre-era:${spec.genre}|${spec.era}`);
  count(batch, `region-era:${spec.region}|${spec.era}`);
}

export type SampleOptions = {
  readonly seed: number;
  readonly count: number;
  readonly context: StoryContext;
  readonly history?: StoryHistory;
  /** An explicit genre preference (the genre filter when the learner asked for suggestions): about half the batch. */
  readonly preferGenre?: Genre;
};

/** A batch of compatible, mutually varied specifications. Reproducible from the same seed, history and context. */
export function sampleBatch(options: SampleOptions): StorySpec[] {
  const next = random(options.seed);
  const history = options.history?.version === taxonomyVersion ? options.history : emptyHistory;
  const means = meansOf(history);
  const batch: BatchCounts = new Map();
  const result: StorySpec[] = [];
  const preferred = options.preferGenre ? Math.ceil(options.count / 2) : 0;
  for (let index = 0; index < options.count; index++) {
    const forced = index < preferred ? options.preferGenre : undefined;
    const flat = sampleOne(options.context, history, batch, next, means, forced) ?? (forced ? sampleOne(options.context, history, batch, next, means) : undefined);
    if (!flat) continue;
    remember(batch, flat);
    result.push(nest(flat, taxonomyVersion));
  }
  return result;
}

/** Every "dimension:value" of a specification. */
export function valueKeys(spec: StorySpec): string[] {
  const { version: _version, protagonist, ...rest } = spec;
  const flat: Record<string, unknown> = { ...rest, ...protagonist };
  return Object.entries(flat).flatMap(([dimension, value]) => (Array.isArray(value) ? value.map(item => key(dimension, item)) : [key(dimension, value)]));
}

const comboOf = (spec: StorySpec) => `${spec.genre}|${spec.region}|${spec.era}`;
export const normalizeTitle = (title: string) => title.normalize("NFKC").toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, " ").trim();

/** History after a batch was offered: earlier counts decay, the new values and combinations are added. */
export function recordOffered(history: StoryHistory, specs: readonly StorySpec[], titles: readonly string[] = []): StoryHistory {
  const base = history.version === taxonomyVersion ? history : emptyHistory;
  const offered: Record<string, number> = {};
  for (const [name, value] of Object.entries(base.offered)) {
    const decayed = value * samplerSettings.offeredDecay;
    if (decayed >= 0.05) offered[name] = Math.round(decayed * 1000) / 1000;
  }
  for (const spec of specs) for (const name of valueKeys(spec)) offered[name] = (offered[name] ?? 0) + 1;
  return {
    ...base,
    batches: base.batches + 1,
    offered,
    recentCombos: [...specs.map(comboOf), ...base.recentCombos].slice(0, samplerSettings.recentCombos),
    recentTitles: [...titles.map(normalizeTitle), ...base.recentTitles].filter((title, index, all) => title && all.indexOf(title) === index).slice(0, samplerSettings.recentTitles),
  };
}

/** History after the learner chose a story: its values gain interest. Nothing is recorded for stories not chosen. */
export function recordSelected(history: StoryHistory, spec: StorySpec): StoryHistory {
  const base = history.version === taxonomyVersion ? history : emptyHistory;
  const selected: Record<string, number> = {};
  for (const [name, value] of Object.entries(base.selected)) {
    const decayed = value * samplerSettings.selectedDecay;
    if (decayed >= 0.05) selected[name] = Math.round(decayed * 1000) / 1000;
  }
  for (const name of valueKeys(spec)) selected[name] = (selected[name] ?? 0) + 1;
  return { ...base, selected };
}

export function validHistory(value: unknown): StoryHistory | null {
  const history = value as StoryHistory | null;
  if (!history || typeof history !== "object" || typeof history.version !== "string" || typeof history.batches !== "number") return null;
  const numbers = (record: unknown) => (record && typeof record === "object" ? Object.fromEntries(Object.entries(record).filter(([, item]) => typeof item === "number" && Number.isFinite(item))) : {});
  const strings = (list: unknown, max: number) => (Array.isArray(list) ? list.filter((item): item is string => typeof item === "string").slice(0, max) : []);
  return {
    version: history.version,
    batches: Math.max(0, Math.floor(history.batches)),
    offered: numbers(history.offered),
    selected: numbers(history.selected),
    recentCombos: strings(history.recentCombos, samplerSettings.recentCombos),
    recentTitles: strings(history.recentTitles, samplerSettings.recentTitles),
  };
}
