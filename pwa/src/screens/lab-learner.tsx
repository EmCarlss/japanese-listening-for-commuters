import { useEffect, useState } from "react";
import { type Evaluation, featureNames, type ModelState, type Scores, train } from "../../shared/learner/familiarity.ts";
import { effectiveLevel } from "../../shared/learner/level.ts";
import { rate, retentionByContact } from "../../shared/learner/outcomes.ts";
import { syntheticHistory } from "../../shared/learner/synthetic.ts";
import { all, count, storageEstimate } from "../app/db.ts";
import { getPrefs } from "../app/prefs.ts";
import { type Estimator, loadEstimator, maybeTrain, resetModel, startingLevel, trainingTimings } from "../learner/estimator.ts";
import type { ChallengeState } from "../../shared/learner/challenge.ts";
import type { Lesson } from "../../shared/lesson/model.ts";
import { loadChallenge } from "../learner/story-lesson.ts";

// Developer diagnostics of the familiarity estimator, in the lab rather than in the learning interface: how many
// records there are, whether the learned model is in use and why, its chronological evaluation against the baseline
// and FSRS, calibration, coefficients, and retention by time since the last contact. English only, like the rest of
// the lab. Nothing here is shown to the learner elsewhere.

const percent = (value: number) => `${Math.round(value * 100)}%`;
const fixed = (value: number | null, digits = 3) => (value === null ? "–" : value.toFixed(digits));

function ScoresRow({ name, scores }: { name: string; scores: Scores | null }) {
  if (!scores) return <tr><th scope="row">{name}</th><td colSpan={4}>no predictions</td></tr>;
  return (
    <tr>
      <th scope="row">{name}</th>
      <td>{scores.n}</td>
      <td>{fixed(scores.logLoss)}</td>
      <td>{fixed(scores.brier)}</td>
      <td>{fixed(scores.auc, 2)}</td>
    </tr>
  );
}

function EvaluationView({ evaluation }: { evaluation: Evaluation }) {
  return (
    <>
      <p className="hint">
        {evaluation.n} outcomes predicted in time order. Improvement in log loss over the baseline: {fixed(evaluation.improvement)} ± {fixed(evaluation.standardError)} (SE).{" "}
        {evaluation.reason === "too-few" ? "Too few outcomes to judge: the baseline is used." : evaluation.active ? "Better by more than two standard errors: the learned model is used." : "Not reliably better: the baseline is used (shadow mode)."}
      </p>
      <table className="lab-table">
        <thead><tr><th scope="col">Predictor</th><th scope="col">n</th><th scope="col">Log loss</th><th scope="col">Brier</th><th scope="col">AUC</th></tr></thead>
        <tbody>
          <ScoresRow name="Baseline" scores={evaluation.baseline} />
          <ScoresRow name="Learned model" scores={evaluation.model} />
          <ScoresRow name="FSRS (where reviewed)" scores={evaluation.fsrs} />
          <ScoresRow name="Baseline (same outcomes)" scores={evaluation.baselineOnFsrs} />
        </tbody>
      </table>
      <table className="lab-table">
        <caption>Calibration: mean predicted vs observed, five bins</caption>
        <thead><tr><th scope="col">Bin</th><th scope="col">Baseline</th><th scope="col">Learned model</th></tr></thead>
        <tbody>
          {evaluation.baseline.calibration.map((bin, index) => {
            const model = evaluation.model.calibration[index];
            const show = (cell: typeof bin) => (cell.n ? `${percent(cell.predicted)} → ${percent(cell.observed)} (n=${cell.n})` : "–");
            return <tr key={index}><th scope="row">{index * 20}–{index * 20 + 20}%</th><td>{show(bin)}</td><td>{show(model)}</td></tr>;
          })}
        </tbody>
      </table>
    </>
  );
}

function StateView({ state }: { state: ModelState | null }) {
  if (!state) return <p className="hint">No trained model: every estimate uses the baseline. Training needs at least 30 unaided outcomes in a modality.</p>;
  return (
    <>
      <p className="hint">Trained {new Date(state.trainedAt).toLocaleString()} on {state.outcomes} outcomes.</p>
      {(["auditory", "orthographic"] as const).map(modality => {
        const evaluation = state.evaluations[modality];
        const model = state.models[modality];
        return (
          <details key={modality} className="card lab-details">
            <summary>{modality === "auditory" ? "Heard" : "Written"}: {model ? (model.active ? "learned model in use" : "shadow mode") : "baseline only"}</summary>
            {evaluation ? <EvaluationView evaluation={evaluation} /> : <p className="hint">Too few outcomes in this modality.</p>}
            {model && (
              <table className="lab-table">
                <caption>Coefficients (standardized features from “log encounters” on)</caption>
                <tbody>{featureNames.map((name, index) => <tr key={name}><th scope="row">{name}</th><td>{fixed(model.weights[index])}</td></tr>)}</tbody>
              </table>
            )}
          </details>
        );
      })}
    </>
  );
}

export function LearnerModelLab() {
  const [challenge, setChallenge] = useState<ChallengeState | null>(null);
  const [stories, setStories] = useState<Lesson[]>([]);
  const [estimator, setEstimator] = useState<Estimator | null>(null);
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [storage, setStorage] = useState<number | undefined>();
  const [retention, setRetention] = useState<ReturnType<typeof retentionByContact> | null>(null);
  const [busy, setBusy] = useState(false);
  const [synthetic, setSynthetic] = useState<{ state: ModelState; ms: number; examples: number } | null>(null);

  async function load() {
    const prefs = getPrefs();
    const value = await loadEstimator(startingLevel(prefs.level, prefs.register));
    setEstimator(value);
    const names = ["lexemes", "evidence", "exposures", "examples", "lessons"] as const;
    setCounts(Object.fromEntries(await Promise.all(names.map(async name => [name, await count(name)] as const))));
    setStorage((await storageEstimate()).usage);
    setRetention(retentionByContact((await all("examples")).filter(item => !item.assisted)));
    setChallenge(await loadChallenge());
    setStories((await all("lessons")).filter(lesson => lesson.story).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 8));
  }

  useEffect(() => {
    void load();
  }, []);

  const cell = (value: { n: number; recalled: number }) => {
    const share = rate(value);
    return share === null ? `n=${value.n}` : `${percent(share)} (n=${value.n})`;
  };

  return (
    <section className="lab-learner">
      <h2 className="section-label">Learner model</h2>
      {counts && (
        <p className="hint">
          {counts.lexemes} words with senses · {counts.exposures} words encountered · {counts.evidence} evidence events · {counts.examples} stored outcomes · {counts.lessons} lessons
          {storage !== undefined ? ` · about ${(storage / 1_048_576).toFixed(1)} MB used on this device` : ""}
        </p>
      )}
      {estimator && (
        <p className="hint">
          Level: adaptive value {estimator.levelState.value.toFixed(2)} ({effectiveLevel(estimator.levelState).toUpperCase()}), started at {estimator.level.toUpperCase()}.
          Frequency data: {estimator.frequency.size > 0 ? `${estimator.frequency.size} written forms` : "not loaded (the prior uses the level only)"}.
          {trainingTimings.length > 0 ? ` Last training: ${Math.round(trainingTimings.at(-1) as number)} ms.` : ""}
        </p>
      )}
      {estimator && <StateView state={estimator.model} />}
      <div className="lab-actions">
        <button type="button" className="button quiet" disabled={busy || !estimator} onClick={async () => {
          setBusy(true);
          try {
            await maybeTrain(estimator as Estimator, true);
            await load();
          } finally {
            setBusy(false);
          }
        }}>Retrain now</button>
        <button type="button" className="button quiet" disabled={busy} onClick={async () => {
          await resetModel();
          await load();
        }}>Discard the trained model</button>
        <button type="button" className="button quiet" disabled={busy} onClick={() => {
          const examples = syntheticHistory({ seed: 7, words: 2_000, outcomes: 1_500, level: "n3" });
          const started = performance.now();
          const state = train(examples, new Date());
          setSynthetic({ state, ms: performance.now() - started, examples: examples.length });
        }}>Run on synthetic data</button>
      </div>
      {synthetic && (
        <details className="card lab-details" open>
          <summary>Synthetic learner: {synthetic.examples} outcomes, trained in {Math.round(synthetic.ms)} ms</summary>
          <p className="hint">A simulated learner whose truth this app invented. It checks that training and evaluation work; it says nothing about how well the model predicts you.</p>
          {synthetic.state.evaluations.auditory && <EvaluationView evaluation={synthetic.state.evaluations.auditory} />}
        </details>
      )}
      {challenge && (
        <table className="lab-table">
          <caption>Mini-story lexical target: {percent(challenge.target)} expected familiar words by ear, strain {challenge.strain.toFixed(2)}, {challenge.stories} stories with evidence</caption>
          <tbody>
            {challenge.history.slice(0, 8).map(item => <tr key={item.lessonId}><th scope="row">{item.at.slice(0, 16).replace("T", " ")}</th><td>{percent(item.target)}</td><td>{item.signal}</td><td>{item.reason}</td></tr>)}
          </tbody>
        </table>
      )}
      {stories.length > 0 && (
        <table className="lab-table">
          <caption>Mini-stories: predictions before listening</caption>
          <thead><tr><th scope="col">Story</th><th scope="col">Target</th><th scope="col">By ear</th><th scope="col">Reading</th><th scope="col">Content words</th><th scope="col">Prior only</th><th scope="col">Clusters</th><th scope="col">Revision</th></tr></thead>
          <tbody>
            {stories.map(lesson => {
              const plan = lesson.story;
              const ear = plan?.auditory;
              return (
                <tr key={lesson.id}>
                  <th scope="row">{lesson.title}</th>
                  <td>{plan ? percent(plan.target) : "–"}</td>
                  <td>{ear ? `${percent(ear.expected)} ± ${percent(ear.spread)}` : "–"}</td>
                  <td>{plan?.orthographic ? percent(plan.orthographic.expected) : "–"}</td>
                  <td>{plan?.diagnostics ? percent(plan.diagnostics.contentExpected) : "–"}</td>
                  <td>{ear && ear.counted ? percent(ear.priorOnly / ear.counted) : "–"}</td>
                  <td>{plan?.diagnostics?.clusters.length ?? "–"}</td>
                  <td>{plan?.revision ?? "–"}{plan?.revisionReason && plan.revisionReason !== "none" ? ` (${plan.revisionReason})` : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {retention && (
        <table className="lab-table">
          <caption>Unaided recall by time since the last encounter or attempt (stored outcomes)</caption>
          <tbody>
            <tr><th scope="row">Under a day</th><td>{cell(retention.under1d)}</td></tr>
            <tr><th scope="row">1–6 days</th><td>{cell(retention["1d"])}</td></tr>
            <tr><th scope="row">7–29 days</th><td>{cell(retention["7d"])}</td></tr>
            <tr><th scope="row">30 days or more</th><td>{cell(retention["30d"])}</td></tr>
            <tr><th scope="row">No earlier contact</th><td>{cell(retention.first)}</td></tr>
            <tr><th scope="row">Encounters not tracked yet</th><td>{cell(retention.unknown)}</td></tr>
          </tbody>
        </table>
      )}
    </section>
  );
}
