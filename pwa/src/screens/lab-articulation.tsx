import { Download, Eye, EyeOff, Play, Shuffle, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { ProviderInfo } from "../../shared/api.ts";
import { type ArticulationSettings, type ArticulationTechnique, articulationUnits, defaultArticulation, type UnitPolicy } from "../../shared/audio/articulation.ts";
import type { VoiceRef } from "../../shared/audio/speech.ts";
import { morae } from "../../shared/lesson/kana.ts";
import type { Sentence, Word } from "../../shared/lesson/model.ts";
import { useActiveBeats, usePlayback } from "../audio/hooks.ts";
import { useApp } from "../app/context.tsx";
import { get, put } from "../app/db.ts";
import { getPrefs, setPrefs, usePrefs } from "../app/prefs.ts";
import { type ArticulationPlan, articulationPlan, articulationRequests } from "../lesson/articulation.ts";
import { Segmented } from "../ui/controls.tsx";
import { Beats } from "../ui/learning.tsx";

// Word articulation experiments: the same word through every technique and unit policy, for one voice, with the
// pauses adjustable. The lab shows what the techniques rest on (the pronunciation and its morae) because judging them
// needs it; the learner's player never shows kana while listening. Ratings stay on this device and export as JSON.
//
// Automated checks can verify the plans; only listening, ideally by a native speaker, can say which technique is
// correct and helpful. None is approved for production by this page.

type Variant = { id: string; technique: ArticulationTechnique; units: UnitPolicy; label: string };

const variants: readonly Variant[] = [
  { id: "clips-mora", technique: "mora-clips", units: "mora", label: "Mora clips · morae" },
  { id: "clips-syllable", technique: "mora-clips", units: "syllable", label: "Mora clips · syllables" },
  { id: "chant-mora", technique: "mora-chant", units: "mora", label: "Mora chant · morae" },
  { id: "chant-syllable", technique: "mora-chant", units: "syllable", label: "Mora chant · syllables" },
  { id: "slow-word", technique: "slow-word", units: "mora", label: "Slow word" },
  { id: "slow-word-stretched", technique: "slow-word-stretched", units: "mora", label: "Slow word, stretched" },
];

type Rating = {
  id: string;
  at: string;
  word: string;
  pronunciation: string;
  voice: VoiceRef;
  variant: string;
  settings: Pick<ArticulationSettings, "unitPauseMs" | "naturalPauseMs" | "natural">;
  correctness: number;
  naturalness: number;
  helpfulness: number;
  nativeSpeaker: boolean;
};

const ratingsKey = "lab:articulation-ratings";

export function ArticulationLab({ sentence, voice, providers }: { sentence: Sentence; voice: VoiceRef | undefined; providers: readonly ProviderInfo[] }) {
  const { controller } = useApp();
  const prefs = usePrefs();
  const playback = usePlayback();
  const activeBeats = useActiveBeats(playback);
  const words = useMemo(() => sentence.phrases.flatMap(phrase => phrase.tokens.filter((token): token is Word => token.kind === "word")), [sentence]);
  const [wordId, setWordId] = useState<string>();
  const [unitPauseMs, setUnitPauseMs] = useState(defaultArticulation.unitPauseMs);
  const [naturalPauseMs, setNaturalPauseMs] = useState(defaultArticulation.naturalPauseMs);
  const [natural, setNatural] = useState<"cut" | "generated">("cut");
  const [blind, setBlind] = useState<{ order: string[]; revealed: boolean } | null>(null);
  const [ratings, setRatings] = useState<Rating[]>([]);
  const [draft, setDraft] = useState<Record<string, Partial<Rating>>>({});
  const [native, setNative] = useState(false);
  const [timings, setTimings] = useState<Record<string, string>>({});
  const word = words.find(item => item.id === wordId) ?? words.find(item => item.lemma && item.pronunciation && morae(item.pronunciation).length >= 4) ?? words[0];
  const model = voice ? providers.find(item => item.id === voice.provider)?.models.find(item => item.id === voice.model) : undefined;

  useEffect(() => {
    void get("kv", ratingsKey).then(stored => Array.isArray(stored) && setRatings(stored as Rating[]));
  }, []);

  useEffect(() => {
    setWordId(undefined);
    setDraft({});
  }, [sentence]);

  const settings = (variant: Variant): ArticulationSettings => ({ technique: "mora-clips", slowWord: "generated", units: variant.units, unitPauseMs, naturalPauseMs, natural });
  const planOf = (variant: Variant) => (voice && word ? articulationPlan({ word, sentence, voice, model, settings: settings(variant), prefs: getPrefs(), technique: variant.technique }) : undefined);
  const shown = blind ? blind.order.map(id => variants.find(item => item.id === id) as Variant) : variants;
  const nameOf = (variant: Variant, index: number) => (blind && !blind.revealed ? `Sample ${String.fromCharCode(65 + index)}` : variant.label);

  async function play(variant: Variant) {
    const outcome = planOf(variant);
    if (!outcome?.ok) return;
    const started = performance.now();
    const unsubscribe = controller.subscribe(state => {
      if (state.status === "articulating") {
        setTimings(current => ({ ...current, [variant.id]: `${Math.round(performance.now() - started)} ms to first sound` }));
        unsubscribe();
      } else if (state.status === "error") {
        setTimings(current => ({ ...current, [variant.id]: state.message }));
        unsubscribe();
      }
    });
    void controller.articulate(outcome.plan, started);
  }

  async function save() {
    if (!voice || !word?.pronunciation) return;
    const at = new Date().toISOString();
    const fresh: Rating[] = Object.entries(draft)
      .filter(([, value]) => value.correctness && value.naturalness && value.helpfulness)
      .map(([variant, value]) => ({
        id: crypto.randomUUID(),
        at,
        word: word.text,
        pronunciation: word.pronunciation as string,
        voice,
        variant,
        settings: { unitPauseMs, naturalPauseMs, natural },
        correctness: value.correctness as number,
        naturalness: value.naturalness as number,
        helpfulness: value.helpfulness as number,
        nativeSpeaker: native,
      }));
    if (fresh.length === 0) return;
    const next = [...ratings, ...fresh];
    setRatings(next);
    await put("kv", ratingsKey, next);
    setDraft({});
    if (blind) setBlind({ ...blind, revealed: true });
  }

  if (!word) return null;
  const pronunciation = word.pronunciation;

  return (
    <>
      <h2 className="section-label">Word articulation</h2>
      <div className="card voice-slot articulation-lab">
        <p className="lab-challenge">
          Extremely slow articulation of one word: its units slowly and separately, a pause, then the whole word. Provisional: each technique needs a
          listening evaluation, ideally by a native speaker, before one is approved for lessons.
        </p>
        <div className="phrase-chips">
          {words.map(item => (
            <button key={item.id} type="button" className="phrase-chip" aria-pressed={item.id === word.id} onClick={() => setWordId(item.id)} lang="ja">{item.text}</button>
          ))}
        </div>
        <dl className="articulation-facts">
          <dt>Reading</dt><dd lang="ja">{word.reading ?? word.text}</dd>
          <dt>Pronunciation</dt><dd lang="ja">{pronunciation ?? "– (older lesson: continuous slow word only)"}</dd>
          {pronunciation && (
            <>
              <dt>Morae</dt><dd lang="ja">{morae(pronunciation).join("・")}</dd>
              <dt>Mora units</dt><dd lang="ja">{articulationUnits(pronunciation, "mora").map(unit => (unit.silent ? "（無音）" : unit.spoken)).join("・")}</dd>
              <dt>Syllable units</dt><dd lang="ja">{articulationUnits(pronunciation, "syllable").map(unit => unit.spoken).join("・")}</dd>
            </>
          )}
        </dl>
        <div className="articulation-controls">
          <span className="field-label">Pause between units</span>
          <Segmented label="Pause between units" value={String(unitPauseMs)} onChange={value => setUnitPauseMs(Number(value))} options={[{ value: "160", label: "160 ms" }, { value: "260", label: "260 ms" }, { value: "400", label: "400 ms" }]} />
          <span className="field-label">Pause before the whole word</span>
          <Segmented label="Pause before the whole word" value={String(naturalPauseMs)} onChange={value => setNaturalPauseMs(Number(value))} options={[{ value: "450", label: "450 ms" }, { value: "700", label: "700 ms" }, { value: "1000", label: "1 s" }]} />
          <span className="field-label">Whole word</span>
          <Segmented label="Whole word" value={natural} onChange={setNatural} options={[{ value: "cut", label: "Cut from sentence" }, { value: "generated", label: "Generated alone" }]} />
        </div>
        <div className="beats-slot">
          {playback.status === "articulating" && playback.plan.wordId === word.id && <Beats count={playback.plan.beats} active={activeBeats ?? []} label="Beats" />}
        </div>
        <div className="sample-grid articulation-grid">
          {shown.map((variant, index) => {
            const outcome = planOf(variant);
            const plan: ArticulationPlan | undefined = outcome?.ok ? outcome.plan : undefined;
            const unavailable = outcome && !outcome.ok ? (outcome.reason === "FORM_UNSUPPORTED" ? "This model cannot pause between units" : "No kana for this word") : undefined;
            const requests = plan ? articulationRequests(plan).length : 0;
            const current = playback.status === "articulating" && playback.plan === plan;
            const spelled = variant.technique === "mora-clips" || variant.technique === "mora-chant";
            const isCurrent = spelled
              ? prefs.articulation.technique === variant.technique && prefs.articulation.units === variant.units
              : variant.technique === "slow-word" && prefs.articulation.slowWord === "generated";
            return (
              <div key={variant.id} className="articulation-sample">
                <button type="button" className="sample" disabled={!plan} data-playing={current} onPointerDown={event => event.button === 0 && void play(variant)} onKeyDown={event => (event.key === "Enter" || event.key === " ") && void play(variant)}>
                  <strong><Play aria-hidden />{nameOf(variant, index)}</strong>
                  {unavailable && <span>{unavailable}</span>}
                  {plan && <span>{requests} recording{requests === 1 ? "" : "s"}{plan.basis === "reading" ? " · from reading" : ""}{timings[variant.id] ? ` · ${timings[variant.id]}` : ""}</span>}
                </button>
                {plan && (
                  <div className="articulation-rating">
                    {(["correctness", "naturalness", "helpfulness"] as const).map(criterion => (
                      <div key={criterion} role="group" aria-label={`${criterion}, ${nameOf(variant, index)}`} className="rating-row">
                        <span>{criterion}</span>
                        {[1, 2, 3, 4, 5].map(score => (
                          <button key={score} type="button" aria-pressed={draft[variant.id]?.[criterion] === score} onClick={() => setDraft(current => ({ ...current, [variant.id]: { ...current[variant.id], [criterion]: score } }))}>{score}</button>
                        ))}
                      </div>
                    ))}
                    {(!blind || blind.revealed) && variant.technique !== "slow-word-stretched" && (
                      <button type="button" className="button quiet" disabled={isCurrent} onClick={() => setPrefs({ articulation: useVariant(prefs.articulation, variant) })}>
                        {isCurrent ? "Used in lessons" : "Use in lessons"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <label className="native-check"><input type="checkbox" checked={native} onChange={event => setNative(event.target.checked)} />Rated by a native speaker of Japanese</label>
        <div className="lab-actions">
          <button type="button" className="button" onClick={() => setBlind({ order: shuffle(variants.map(item => item.id)), revealed: false })}><Shuffle aria-hidden />Blind order</button>
          {blind && <button type="button" className="button quiet" onClick={() => setBlind(blind.revealed ? null : { ...blind, revealed: true })}>{blind.revealed ? <EyeOff aria-hidden /> : <Eye aria-hidden />}{blind.revealed ? "Normal order" : "Reveal"}</button>}
          <button type="button" className="button primary" onClick={() => void save()}>Save ratings</button>
          <button type="button" className="button quiet" disabled={ratings.length === 0} onClick={() => {
            const link = document.createElement("a");
            link.href = URL.createObjectURL(new Blob([JSON.stringify(ratings, null, 2)], { type: "application/json" }));
            link.download = "articulation-ratings.json";
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          }}><Download aria-hidden />Export ({ratings.length})</button>
        </div>
        {model && !model.alignment && <p className="notice"><TriangleAlert aria-hidden />This model gives no timing: units cannot be trimmed, beats are not timed and the whole word is generated alone.</p>}
        {ratings.length > 0 && <ArticulationResults ratings={ratings} />}
      </div>
    </>
  );
}

function ArticulationResults({ ratings }: { ratings: readonly Rating[] }) {
  const rows = variants.map(variant => {
    const items = ratings.filter(rating => rating.variant === variant.id);
    const mean = (key: "correctness" | "naturalness" | "helpfulness") => (items.length ? (items.reduce((sum, item) => sum + item[key], 0) / items.length).toFixed(1) : "–");
    return { variant, n: items.length, native: items.filter(item => item.nativeSpeaker).length, correctness: mean("correctness"), naturalness: mean("naturalness"), helpfulness: mean("helpfulness") };
  }).filter(row => row.n > 0);
  return (
    <table className="results">
      <thead><tr><th>Technique</th><th>n</th><th>Native</th><th>Correct</th><th>Natural</th><th>Helpful</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.variant.id}><td>{row.variant.label}</td><td>{row.n}</td><td>{row.native}</td><td>{row.correctness}</td><td>{row.naturalness}</td><td>{row.helpfulness}</td></tr>)}</tbody>
    </table>
  );
}

function shuffle<T>(items: readonly T[]) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index--) {
    const other = crypto.getRandomValues(new Uint32Array(1))[0] % (index + 1);
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

/** The lesson settings after choosing a variant: a mora technique for Spell, a slow-word technique for Slow word. */
function useVariant(current: ArticulationSettings, variant: Variant): ArticulationSettings {
  if (variant.technique === "mora-clips" || variant.technique === "mora-chant") return { ...current, technique: variant.technique, units: variant.units };
  return { ...current, slowWord: "generated" };
}
