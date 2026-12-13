// Synthetic evaluation of the story variation engine (npm run measure-stories). Runs the engine for 30 batches of 16
// with its history, and a naive baseline that samples each dimension uniformly and independently (rejecting
// incompatible combinations, no history, no batch penalties), and writes the metrics to
// docs/standalone-pwa/measurements/story-diversity.json. These are properties of plans, not of stories.
import { writeFileSync } from "node:fs";
import { random } from "../shared/learner/synthetic.ts";
import { flatten, nest, type StoryContext, violations } from "../shared/stories/compatibility.ts";
import { batchMetrics, keyDimensions, longRunMetrics } from "../shared/stories/diversity.ts";
import type { StorySpec } from "../shared/stories/model.ts";
import { emptyHistory, recordOffered, sampleBatch } from "../shared/stories/sampler.ts";
import * as taxonomy from "../shared/stories/taxonomy.ts";

const context: StoryContext = { sentences: 10, level: "n3" };
const batches = 30;
const size = 16;

const available: Record<string, number> = {
  genre: taxonomy.genreIds.length, region: taxonomy.regionIds.length, era: taxonomy.eras.length, environment: Object.keys(taxonomy.environments).length,
  institution: Object.keys(taxonomy.institutions).length, role: Object.keys(taxonomy.roles).length, form: taxonomy.formIds.length,
  perspective: Object.keys(taxonomy.perspectives).length, conflict: taxonomy.conflicts.length, structure: Object.keys(taxonomy.structures).length,
  ending: Object.keys(taxonomy.endings).length, tone: taxonomy.tones.length, opening: taxonomy.openings.length, pace: Object.keys(taxonomy.paces).length,
};

function engine() {
  let history = emptyHistory;
  const all: StorySpec[][] = [];
  for (let index = 0; index < batches; index++) {
    const specs = sampleBatch({ seed: 1000 + index, count: size, context, history });
    history = recordOffered(history, specs);
    all.push(specs);
  }
  return all;
}

/** Independent uniform choices per dimension, retried until compatible. */
function naive() {
  const all: StorySpec[][] = [];
  const next = random(7);
  const choose = <T>(values: readonly T[]) => values[Math.floor(next() * values.length)];
  for (let index = 0; index < batches; index++) {
    const specs: StorySpec[] = [];
    while (specs.length < size) {
      const flat = {
        genre: choose(taxonomy.genreIds), realism: choose(["realistic", "speculative", "fantasy", "surreal"] as const), era: choose(taxonomy.eras),
        region: choose(taxonomy.regionIds), environment: choose(Object.keys(taxonomy.environments)) as taxonomy.Environment,
        institution: choose(Object.keys(taxonomy.institutions)) as taxonomy.Institution, role: choose(Object.keys(taxonomy.roles)) as taxonomy.Role,
        age: choose(Object.keys(taxonomy.ageGroups)) as taxonomy.AgeGroup, competence: choose(Object.keys(taxonomy.competences)) as taxonomy.Competence,
        temperament: choose(taxonomy.temperaments), goal: choose(taxonomy.goals), moral: choose(taxonomy.morals), agency: choose(taxonomy.agencies),
        transformation: choose(taxonomy.transformations), relationship: choose(taxonomy.relationships), cast: choose([1, 2, 3]),
        form: choose(taxonomy.formIds), perspective: choose(Object.keys(taxonomy.perspectives)) as taxonomy.Perspective, conflict: choose(taxonomy.conflicts),
        motivation: choose(taxonomy.motivations), structure: choose(Object.keys(taxonomy.structures)) as taxonomy.Structure,
        ending: choose(Object.keys(taxonomy.endings)) as taxonomy.Ending, tone: choose(taxonomy.tones), opening: choose(taxonomy.openings),
        techniques: [choose(Object.keys(taxonomy.techniques)) as taxonomy.Technique], themes: [choose(taxonomy.themes)],
        pace: choose(Object.keys(taxonomy.paces)) as taxonomy.Pace, season: choose(taxonomy.seasons), time: choose(taxonomy.times),
      };
      if (violations(flat, context).length === 0) specs.push(nest(flat, taxonomy.taxonomyVersion));
    }
    all.push(specs);
  }
  return all;
}

function summarize(name: string, all: StorySpec[][]) {
  const perBatch = all.map(specs => batchMetrics(specs, context));
  const mean = (pick: (metrics: (typeof perBatch)[number]) => number) => Math.round(perBatch.reduce((sum, item) => sum + pick(item), 0) / perBatch.length * 1000) / 1000;
  const worst = (pick: (metrics: (typeof perBatch)[number]) => number) => Math.max(...perBatch.map(pick));
  const within = Object.fromEntries(keyDimensions.map(dimension => [dimension, {
    meanDistinct: mean(item => item.dimensions[dimension].distinct),
    meanMaxShare: mean(item => item.dimensions[dimension].maxShare),
    worstMaxShare: worst(item => item.dimensions[dimension].maxShare),
    meanEntropy: mean(item => item.dimensions[dimension].entropy),
  }]));
  return {
    name,
    batches: all.length,
    batchSize: size,
    withinBatch: {
      meanPairwiseDistance: mean(item => item.meanDistance),
      meanMinimumDistance: mean(item => item.minDistance),
      meanRepeatedTriples: mean(item => item.repeatedTriples),
      repeatedPairs: Object.fromEntries(Object.keys(perBatch[0].repeatedPairs).map(pair => [pair, mean(item => item.repeatedPairs[pair])])),
      violations: perBatch.reduce((sum, item) => sum + item.violations, 0),
      dimensions: within,
    },
    longRun: longRunMetrics(all, available),
  };
}

const started = performance.now();
const result = engine();
const ms = Math.round(performance.now() - started);
const report = {
  generatedAt: new Date().toISOString(),
  taxonomyVersion: taxonomy.taxonomyVersion,
  context,
  note: "Synthetic plans only: these metrics describe the variety of specifications, not the quality of stories written from them.",
  engineMsFor30Batches: ms,
  engine: summarize("engine (history, batch and pair penalties)", result),
  baseline: summarize("naive (independent uniform, rejection of incompatible combinations)", naive()),
  example: flatten(result[0][0]),
};
writeFileSync(new URL("../../docs/standalone-pwa/measurements/story-diversity.json", import.meta.url), `${JSON.stringify(report, null, 2)}\n`);
const line = (label: string, a: number, b: number) => console.log(`${label.padEnd(34)} engine ${String(a).padEnd(8)} naive ${b}`);
line("mean pairwise distance", report.engine.withinBatch.meanPairwiseDistance, report.baseline.withinBatch.meanPairwiseDistance);
line("mean minimum distance", report.engine.withinBatch.meanMinimumDistance, report.baseline.withinBatch.meanMinimumDistance);
line("repeated genre|region|era", report.engine.withinBatch.meanRepeatedTriples, report.baseline.withinBatch.meanRepeatedTriples);
for (const dimension of ["genre", "region", "era", "form", "tone", "structure"] as const) {
  line(`${dimension}: worst max share`, report.engine.withinBatch.dimensions[dimension].worstMaxShare, report.baseline.withinBatch.dimensions[dimension].worstMaxShare);
  line(`${dimension}: long-run coverage`, report.engine.longRun[dimension].coverage, report.baseline.longRun[dimension].coverage);
}
console.log(`violations: engine ${report.engine.withinBatch.violations}, naive ${report.baseline.withinBatch.violations}; ${ms} ms for 30 batches`);
