// Measures the familiarity estimator's computation on synthetic learner histories: training (with its chronological
// evaluation), fitting alone, prediction, and the familiarity of a lesson. Synthetic data, so the timings are
// representative and the accuracy figures are not: they describe the simulated learner, not a real one.
//
//   npm run measure-familiarity
//
// Writes docs/standalone-pwa/measurements/familiarity-node.json.

import { writeFileSync } from "node:fs";
import { lexicalFamiliarity } from "../shared/learner/coverage.ts";
import { fit, predict, train } from "../shared/learner/familiarity.ts";
import { syntheticHistory } from "../shared/learner/synthetic.ts";
import type { Lesson, Word } from "../shared/lesson/model.ts";

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

function time(run: () => unknown, repeat = 3) {
  const samples: number[] = [];
  for (let index = 0; index < repeat; index++) {
    const started = performance.now();
    run();
    samples.push(performance.now() - started);
  }
  return Math.round(median(samples) * 10) / 10;
}

const results: Record<string, unknown> = { node: process.version, date: new Date().toISOString().slice(0, 10), synthetic: true };
const sizes = [300, 1_000, 3_000, 10_000];
const training: Record<string, unknown>[] = [];
for (const outcomes of sizes) {
  const examples = syntheticHistory({ seed: outcomes, words: Math.max(500, outcomes), outcomes, level: "n3" });
  const state = train(examples, new Date());
  const evaluation = state.evaluations.auditory;
  training.push({
    outcomes,
    trainWithEvaluationMs: time(() => train(examples, new Date()), outcomes >= 10_000 ? 1 : 3),
    fitMs: time(() => fit(examples)),
    evaluated: evaluation?.n ?? 0,
    active: evaluation?.active ?? false,
    logLoss: evaluation ? { baseline: Number(evaluation.baseline.logLoss.toFixed(4)), model: Number(evaluation.model.logLoss.toFixed(4)) } : null,
  });
}
results.training = training;

const examples = syntheticHistory({ seed: 1, words: 30_000, outcomes: 3_000, level: "n3" });
const state = train(examples, new Date());
const snapshots = syntheticHistory({ seed: 2, words: 30_000, outcomes: 30_000, level: "n3" }).map(item => item.snapshot);
results.predict30000WordsMs = time(() => {
  for (const snapshot of snapshots) predict(snapshot, state);
});

// A ten-sentence lesson of 16 words per sentence, each estimated.
const word = (id: string): Word => ({ id, kind: "word", text: "語", segments: [["語"]], romaji: "", meaning: "word", lemma: `語${id}`, lemmaReading: "ご", pos: "noun" });
const lesson: Pick<Lesson, "sentences"> = {
  sentences: Array.from({ length: 10 }, (_, sentence) => ({
    id: `s${sentence}`, text: "", translation: "",
    phrases: [{ id: `p${sentence}`, text: "", translation: "", tokens: Array.from({ length: 16 }, (_, index) => word(`${sentence}-${index}`)) }],
  })),
};
results.lessonFamiliarity160WordsMs = time(() => lexicalFamiliarity(lesson, (_, index = 0) => ({ ...predict(snapshots[index % snapshots.length], state), source: "model" as const }), new Set(), "auditory"), 5);

writeFileSync(new URL("../../docs/standalone-pwa/measurements/familiarity-node.json", import.meta.url), `${JSON.stringify(results, null, 2)}\n`);
console.log(JSON.stringify(results, null, 2));
