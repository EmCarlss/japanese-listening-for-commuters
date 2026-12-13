import { moraCount } from "../lesson/kana.ts";
import { type JlptLevel, vocabularySize } from "../lesson/levels.ts";
import type { PartOfSpeech } from "../lesson/model.ts";
import type { Modality } from "./exposure.ts";
import { approximateRank } from "./frequency.ts";
import type { Rating } from "./model.ts";

// The vocabulary familiarity estimator: the probability that the learner recognizes and understands a word sense
// without help, in one modality (heard or written), now. It runs entirely on the device. FSRS still schedules every
// review; this estimates the learner's broader vocabulary, including words never reviewed, to choose the surrounding
// language of review material and to estimate how familiar a lesson's words are. See docs/standalone-pwa/familiarity.md.
//
// The observable outcome it is trained on is not latent knowledge: it is a self-rated retrieval attempt without help
// visible, in an activity of that modality, rated Good or Easy (1) or Again or Hard (0). Attempts with help visible are
// not outcomes. Everything else (encounters, help requests, review history) is an input, never a label.
//
// Three predictors, compared on the learner's own data in time order:
// - the baseline: a frequency-and-level prior updated with the learner's evidence (transparent, always available);
// - FSRS: the scheduler's retrievability, only for a card that has been reviewed;
// - the learned model: a small L2-regularized logistic regression per modality, whose prior is the baseline itself, so
//   that with little data it reproduces the baseline and moves away only as the learner's outcomes justify.
// The learned model influences lesson generation only after a chronological evaluation shows it predicts better.

export const featureVersion = 1;

/** Which modality a review activity tests. The kanji check is not a word outcome. */
export const modalityOf: Readonly<Record<string, Modality>> = {
  auditory: "auditory",
  connected: "auditory",
  "lesson-check": "auditory",
  orthographic: "orthographic",
  meaning: "orthographic",
  pronunciation: "orthographic",
};

/** The training label of a rating: confident recall (Good, Easy) or not (Again, Hard). */
export const outcomeOf = (rating: Rating): 0 | 1 => (rating === "good" || rating === "easy" ? 1 : 0);

/**
 * Everything known about one sense in one modality at one moment, before the outcome being predicted. Stored with
 * each review outcome as it happens (so nothing from the future can leak into it), and built the same way for words
 * that have never been reviewed.
 */
export type Snapshot = {
  readonly modality: Modality;
  /** The level the learner started from: the reference for the prior, never adjusted by outcomes. */
  readonly level: JlptLevel;
  /** Newspaper frequency band, 0 for common without a rank, null when not listed. */
  readonly band: number | null;
  readonly pos?: PartOfSpeech;
  /** Morae in the reading of the dictionary form. */
  readonly morae: number;
  /** Kanji characters in the dictionary form. */
  readonly kanji: number;
  /** Distinct encounters in this modality; null when unknown (outcomes recorded before encounters were tracked). */
  readonly exposures: number | null;
  readonly contexts: number | null;
  readonly daysSinceExposure: number | null;
  /** Distinct occurrences with a request for help in this modality. */
  readonly help: number;
  /** Earlier unaided outcomes in this modality. */
  readonly successes: number;
  readonly partial: number;
  readonly failures: number;
  readonly daysSinceSuccess: number | null;
  readonly daysSinceAttempt: number | null;
  readonly lastFailed: boolean;
  /** FSRS retrievability of the tested card before this outcome; null when the card was never reviewed. */
  readonly fsrs: number | null;
};

// --- Numerics --------------------------------------------------------------------------------------------------

export const sigmoid = (x: number) => (x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x)));
const clampP = (p: number, eps = 1e-6) => Math.min(1 - eps, Math.max(eps, p));
export const logit = (p: number) => {
  const q = clampP(p);
  return Math.log(q / (1 - q));
};

// --- Cold-start prior ------------------------------------------------------------------------------------------

/**
 * Softness of the vocabulary-size boundary, in natural-log units of rank: a word 10 times more frequent than the
 * boundary is about 96% likely known, one 10 times rarer about 4%. A judgment, replaced by the learned model as data
 * accumulates.
 */
export const boundarySoftness = 0.7;
/** Grammatical words (particles, auxiliaries) are among the most frequent words of any text. */
const grammaticalRank = 50;
const grammatical = new Set<PartOfSpeech>(["particle", "auxiliary"]);

/** The probability that a learner at this level knows a word of this frequency, before any evidence about it. */
export function priorProbability(level: JlptLevel, band: number | null, pos?: PartOfSpeech) {
  const rank = pos && grammatical.has(pos) ? grammaticalRank : band === 0 ? 2_000 : approximateRank(band ?? undefined);
  const p = sigmoid((Math.log(vocabularySize[level]) - Math.log(rank)) / boundarySoftness);
  return Math.min(0.97, Math.max(0.03, p));
}

// --- Baseline --------------------------------------------------------------------------------------------------

/**
 * Weight of the prior, in observations: two. One unaided outcome moves the estimate as much as half the prior. A
 * conventional weak prior, not a fitted value.
 */
export const priorStrength = 2;
/** A request for help counts as half a failure: it may mean difficulty, curiosity or checking. */
export const helpWeight = 0.5;
/** An encounter without help counts as a tenth of a success, at most one success in all: weak, passive evidence. */
export const encounterWeight = 0.1;

export function baselineProbability(snapshot: Snapshot) {
  const prior = priorProbability(snapshot.level, snapshot.band, snapshot.pos);
  const unaided = Math.max(0, (snapshot.contexts ?? 0) - snapshot.help);
  const successes = snapshot.successes + 0.5 * snapshot.partial + Math.min(1, encounterWeight * unaided);
  const failures = snapshot.failures + 0.5 * snapshot.partial + helpWeight * snapshot.help;
  return (priorStrength * prior + successes) / (priorStrength + successes + failures);
}

/** Whether a prediction rests on the learner's own evidence, or only on the prior. */
export const hasEvidence = (snapshot: Snapshot) =>
  (snapshot.exposures ?? 0) > 0 || snapshot.help > 0 || snapshot.successes + snapshot.partial + snapshot.failures > 0 || snapshot.fsrs !== null;

// --- Learned model ---------------------------------------------------------------------------------------------

export const featureNames = [
  "bias",
  "baseline logit",
  "FSRS logit",
  "FSRS known",
  "log encounters",
  "encounters unknown",
  "log days since encounter",
  "log days since success",
  "never succeeded",
  "last attempt failed",
  "log help requests",
  "log morae",
  "log kanji",
  "inflecting word",
] as const;

/** Features left on their own scale (logits); the others are standardized on the training data. */
const unscaled = 4;
const priorMean: readonly number[] = featureNames.map((_, index) => (index === 1 ? 1 : 0));
/**
 * Regularization towards the prior: a precision of 2 (standard deviation about 0.7) per standardized weight, and 0.5
 * for the bias, which may shift more freely to correct overall calibration.
 */
export const regularization = { weights: 2, bias: 0.5 } as const;

const inflecting = new Set<PartOfSpeech>(["verb", "i-adjective"]);

/** Logit inputs are bounded (probabilities 0.03% to 99.97%) so that extreme values cannot dominate the fit. */
const boundedLogit = (p: number) => Math.max(-8, Math.min(8, logit(p)));

export function features(snapshot: Snapshot): number[] {
  const fsrs = snapshot.fsrs;
  return [
    1,
    boundedLogit(baselineProbability(snapshot)),
    fsrs === null ? 0 : boundedLogit(fsrs),
    fsrs === null ? 0 : 1,
    Math.log1p(snapshot.exposures ?? 0),
    snapshot.exposures === null ? 1 : 0,
    Math.log1p(snapshot.daysSinceExposure ?? 0),
    Math.log1p(snapshot.daysSinceSuccess ?? 0),
    snapshot.daysSinceSuccess === null ? 1 : 0,
    snapshot.lastFailed ? 1 : 0,
    Math.log1p(snapshot.help),
    Math.log1p(snapshot.morae),
    Math.log1p(snapshot.kanji),
    snapshot.pos && inflecting.has(snapshot.pos) ? 1 : 0,
  ];
}

export type Fitted = {
  readonly weights: readonly number[];
  readonly means: readonly number[];
  readonly sds: readonly number[];
  /** Training examples. */
  readonly n: number;
  readonly iterations: number;
};

export type Example = { readonly snapshot: Snapshot; readonly y: 0 | 1 };

/** Solves A x = b for a symmetric positive definite A (Cholesky). */
function solve(a: number[][], b: number[]) {
  const n = b.length;
  const l = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = a[i][j];
      for (let k = 0; k < j; k++) sum -= l[i][k] * l[j][k];
      if (i === j) l[i][i] = Math.sqrt(Math.max(sum, 1e-12));
      else l[i][j] = sum / l[j][j];
    }
  }
  const z = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let sum = b[i];
    for (let k = 0; k < i; k++) sum -= l[i][k] * z[k];
    z[i] = sum / l[i][i];
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = z[i];
    for (let k = i + 1; k < n; k++) sum -= l[k][i] * x[k];
    x[i] = sum / l[i][i];
  }
  return x;
}

/**
 * Fits the model by damped Newton's method on the penalized log likelihood: each step is halved until the objective
 * decreases, so the fit converges even from a poor start or with separable outcomes. Deterministic: the same examples
 * in the same order give the same weights. Bounded: at most 50 iterations over a 14 × 14 system.
 */
export function fit(examples: readonly Example[]): Fitted {
  const d = featureNames.length;
  const rows = examples.map(example => features(example.snapshot));
  const means = new Array<number>(d).fill(0);
  const sds = new Array<number>(d).fill(1);
  for (let j = unscaled; j < d; j++) {
    const values = rows.map(row => row[j]);
    const mean = values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
    const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, values.length);
    means[j] = mean;
    sds[j] = Math.max(Math.sqrt(variance), 1e-3);
  }
  const x = rows.map(row => row.map((value, j) => (j >= unscaled ? (value - means[j]) / sds[j] : value)));
  const precision = featureNames.map((_, j) => (j === 0 ? regularization.bias : regularization.weights));
  const objective = (w: readonly number[]) => {
    let total = 0;
    for (let j = 0; j < d; j++) total += 0.5 * precision[j] * (w[j] - priorMean[j]) ** 2;
    x.forEach((row, index) => {
      const z = row.reduce((sum, value, j) => sum + value * w[j], 0);
      // log(1 + e^z) − y z, computed without overflow.
      total += (z > 0 ? z + Math.log1p(Math.exp(-z)) : Math.log1p(Math.exp(z))) - examples[index].y * z;
    });
    return total;
  };
  let w = [...priorMean];
  let current = objective(w);
  let iterations = 0;
  for (; iterations < 50; iterations++) {
    const gradient = w.map((value, j) => precision[j] * (value - priorMean[j]));
    const hessian = Array.from({ length: d }, (_, i) => Array.from({ length: d }, (_, j) => (i === j ? precision[i] : 0)));
    x.forEach((row, index) => {
      const p = sigmoid(row.reduce((sum, value, j) => sum + value * w[j], 0));
      const residual = p - examples[index].y;
      const weight = Math.max(p * (1 - p), 1e-12);
      for (let i = 0; i < d; i++) {
        gradient[i] += residual * row[i];
        for (let j = 0; j <= i; j++) hessian[i][j] += weight * row[i] * row[j];
      }
    });
    for (let i = 0; i < d; i++) for (let j = 0; j < i; j++) hessian[j][i] = hessian[i][j];
    const step = solve(hessian, gradient);
    let scale = 1;
    let next = w.map((value, j) => value - step[j]);
    let value = objective(next);
    for (let halvings = 0; halvings < 30 && !(value <= current + 1e-12); halvings++) {
      scale /= 2;
      next = w.map((weight, j) => weight - scale * step[j]);
      value = objective(next);
    }
    if (!(value <= current + 1e-12) || !next.every(Number.isFinite)) break;
    const largest = Math.max(...step.map(item => Math.abs(item * scale)));
    w = next;
    current = value;
    if (largest < 1e-8) break;
  }
  return { weights: w, means, sds, n: examples.length, iterations: iterations + 1 };
}

export function predictFitted(model: Fitted, snapshot: Snapshot) {
  const row = features(snapshot);
  let z = 0;
  for (let j = 0; j < row.length; j++) z += model.weights[j] * (j >= unscaled ? (row[j] - model.means[j]) / model.sds[j] : row[j]);
  return sigmoid(z);
}

// --- Evaluation ------------------------------------------------------------------------------------------------

export type Scores = {
  readonly n: number;
  readonly logLoss: number;
  readonly brier: number;
  /** Area under the ROC curve: how well the predictor ranks recalled above forgotten. Null without both outcomes. */
  readonly auc: number | null;
  /** Five equal-width bins of predicted probability: mean prediction and observed rate in each. */
  readonly calibration: readonly { readonly n: number; readonly predicted: number; readonly observed: number }[];
};

export function scores(pairs: readonly { p: number; y: 0 | 1 }[]): Scores {
  const n = pairs.length;
  let logLoss = 0;
  let brier = 0;
  const bins = Array.from({ length: 5 }, () => ({ n: 0, predicted: 0, observed: 0 }));
  for (const { p, y } of pairs) {
    const q = clampP(p);
    logLoss -= y === 1 ? Math.log(q) : Math.log(1 - q);
    brier += (p - y) ** 2;
    const bin = bins[Math.min(4, Math.floor(p * 5))];
    bin.n++;
    bin.predicted += p;
    bin.observed += y;
  }
  const positives = pairs.filter(pair => pair.y === 1).map(pair => pair.p);
  const negatives = pairs.filter(pair => pair.y === 0).map(pair => pair.p);
  let auc: number | null = null;
  if (positives.length > 0 && negatives.length > 0) {
    // Mann–Whitney: the share of (recalled, forgotten) pairs ranked correctly, ties counting half.
    const sorted = [...pairs].sort((a, b) => a.p - b.p);
    let rankSum = 0;
    for (let i = 0; i < sorted.length;) {
      let j = i;
      while (j < sorted.length && sorted[j].p === sorted[i].p) j++;
      const rank = (i + j + 1) / 2;
      for (let k = i; k < j; k++) if (sorted[k].y === 1) rankSum += rank;
      i = j;
    }
    auc = (rankSum - positives.length * (positives.length + 1) / 2) / (positives.length * negatives.length);
  }
  return {
    n,
    logLoss: n > 0 ? logLoss / n : 0,
    brier: n > 0 ? brier / n : 0,
    auc,
    calibration: bins.map(bin => ({ n: bin.n, predicted: bin.n ? bin.predicted / bin.n : 0, observed: bin.n ? bin.observed / bin.n : 0 })),
  };
}

export type Evaluation = {
  readonly modality: Modality;
  /** Outcomes predicted by a model trained only on earlier outcomes. */
  readonly n: number;
  readonly baseline: Scores;
  readonly model: Scores;
  /** FSRS and the baseline on the outcomes where FSRS had a prediction, for a fair comparison. */
  readonly fsrs: Scores | null;
  readonly baselineOnFsrs: Scores | null;
  /** Mean improvement in log loss of the model over the baseline, and its standard error. */
  readonly improvement: number;
  readonly standardError: number;
  readonly active: boolean;
  readonly reason: "too-few" | "not-better" | "better";
};

/**
 * Thresholds for using the learned model. Its first predictions need at least 30 earlier outcomes to learn from. It
 * is used only when, over at least 100 outcomes predicted in time order, its mean log loss is lower than the
 * baseline's by more than two standard errors of the paired difference (roughly a one-sided test at the 2.5% level):
 * a smaller or noisier advantage is not evidence. Refitting every 20 outcomes (or 1/50 of a long history) bounds the
 * cost of the evaluation.
 */
export const evaluationRules = { minTrain: 30, minEvaluated: 100, refitEvery: 20, standardErrors: 2 } as const;

export type PrequentialPrediction = { readonly at: string; readonly y: 0 | 1; readonly baseline: number; readonly model: number; readonly fsrs: number | null };

/**
 * Prequential predictions: walks the outcomes in time order and predicts each one with a model fitted only on the
 * outcomes before it (refitted every `refitEvery` outcomes, or 1/50 of a long history). Repeated outcomes of one word
 * are never split at random between training and testing, so the future cannot leak into a prediction.
 */
export function prequential(modality: Modality, examples: readonly (Example & { readonly at: string })[], rules = evaluationRules): PrequentialPrediction[] {
  const ordered = [...examples].filter(example => example.snapshot.modality === modality).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const predictions: PrequentialPrediction[] = [];
  let fitted: Fitted | undefined;
  let fittedOn = 0;
  // At most about 50 refits, so a long history costs time linear in its length rather than quadratic.
  const every = Math.max(rules.refitEvery, Math.ceil(ordered.length / 50));
  for (let index = 0; index < ordered.length; index++) {
    if (index >= rules.minTrain && (!fitted || index - fittedOn >= every)) {
      fitted = fit(ordered.slice(0, index));
      fittedOn = index;
    }
    if (!fitted) continue;
    const { snapshot, y, at } = ordered[index];
    predictions.push({ at, y, baseline: baselineProbability(snapshot), model: predictFitted(fitted, snapshot), fsrs: snapshot.fsrs });
  }
  return predictions;
}

/** The prequential predictions summarized, with the decision whether the learned model may be used. */
export function evaluate(modality: Modality, examples: readonly (Example & { readonly at: string })[], rules = evaluationRules): Evaluation {
  const predictions = prequential(modality, examples, rules);
  const loss = (p: number, y: 0 | 1) => -(y === 1 ? Math.log(clampP(p)) : Math.log(1 - clampP(p)));
  const differences = predictions.map(item => loss(item.baseline, item.y) - loss(item.model, item.y));
  const withFsrs = predictions.filter(item => item.fsrs !== null);
  const n = differences.length;
  const mean = n > 0 ? differences.reduce((sum, value) => sum + value, 0) / n : 0;
  const variance = n > 1 ? differences.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1) : 0;
  const standardError = n > 1 ? Math.sqrt(variance / n) : 0;
  const reason = n < rules.minEvaluated ? "too-few" : mean - rules.standardErrors * standardError > 0 ? "better" : "not-better";
  return {
    modality,
    n,
    baseline: scores(predictions.map(item => ({ p: item.baseline, y: item.y }))),
    model: scores(predictions.map(item => ({ p: item.model, y: item.y }))),
    fsrs: withFsrs.length > 0 ? scores(withFsrs.map(item => ({ p: item.fsrs as number, y: item.y }))) : null,
    baselineOnFsrs: withFsrs.length > 0 ? scores(withFsrs.map(item => ({ p: item.baseline, y: item.y }))) : null,
    improvement: mean,
    standardError,
    active: reason === "better",
    reason,
  };
}

// --- State -----------------------------------------------------------------------------------------------------

export type ModelState = {
  readonly format: "japanese-listening-familiarity";
  readonly version: 1;
  readonly featureVersion: number;
  readonly trainedAt: string;
  /** Outcomes the state was trained on, to decide when to retrain. */
  readonly outcomes: number;
  readonly models: Partial<Record<Modality, Fitted & { readonly active: boolean }>>;
  readonly evaluations: Partial<Record<Modality, Evaluation>>;
};

/** Outcomes to collect between trainings: training is cheap, but there is no reason to repeat it for every review. */
export const retrainAfter = 10;

export function train(examples: readonly (Example & { readonly at: string })[], now: Date): ModelState {
  const models: Partial<Record<Modality, Fitted & { active: boolean }>> = {};
  const evaluations: Partial<Record<Modality, Evaluation>> = {};
  for (const modality of ["auditory", "orthographic"] as const) {
    const own = examples.filter(example => example.snapshot.modality === modality);
    if (own.length < evaluationRules.minTrain) continue;
    const evaluation = evaluate(modality, own);
    evaluations[modality] = evaluation;
    models[modality] = { ...fit(own), active: evaluation.active };
  }
  return { format: "japanese-listening-familiarity", version: 1, featureVersion, trainedAt: now.toISOString(), outcomes: examples.length, models, evaluations };
}

/** A stored state, or null when it is missing, corrupted or from another feature version: the baseline is used then. */
export function validState(value: unknown): ModelState | null {
  const state = value as ModelState | null;
  if (!state || state.format !== "japanese-listening-familiarity" || state.version !== 1 || state.featureVersion !== featureVersion) return null;
  if (typeof state.models !== "object" || state.models === null) return null;
  for (const model of Object.values(state.models)) {
    if (!model) continue;
    const d = featureNames.length;
    const ok = [model.weights, model.means, model.sds].every(list => Array.isArray(list) && list.length === d && list.every(Number.isFinite));
    if (!ok || model.sds.some(sd => sd <= 0)) return null;
  }
  return state;
}

export type Prediction = {
  readonly p: number;
  /** model: the learned model, active after evaluation. baseline: the transparent baseline. */
  readonly source: "model" | "baseline";
  readonly baseline: number;
  /** The learned model's prediction even when not active (shadow mode), for diagnostics. */
  readonly shadow: number | null;
  /** Whether the learner's own evidence informs it, or only the prior. */
  readonly evidence: boolean;
};

export function predict(snapshot: Snapshot, state: ModelState | null): Prediction {
  const baseline = baselineProbability(snapshot);
  const model = state?.models[snapshot.modality];
  const shadow = model ? predictFitted(model, snapshot) : null;
  const active = !!model?.active && shadow !== null && Number.isFinite(shadow);
  return { p: active ? (shadow as number) : baseline, source: active ? "model" : "baseline", baseline, shadow, evidence: hasEvidence(snapshot) };
}

// --- Words -----------------------------------------------------------------------------------------------------

const han = /\p{Script=Han}/gu;

/** Static properties of a dictionary form, for snapshots. */
export function wordShape(lemma: string, lemmaReading: string) {
  return { morae: Math.max(1, moraCount(lemmaReading)), kanji: (lemma.match(han) ?? []).length };
}
