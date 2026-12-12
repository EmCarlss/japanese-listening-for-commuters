import { Download, Play, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { ProviderInfo } from "../../shared/api.ts";
import { speechInput } from "../../shared/audio/normalize.ts";
import type { SpeechRequest, Utterance, VoiceRef } from "../../shared/audio/speech.ts";
import type { Sentence } from "../../shared/lesson/model.ts";
import { usePlayback } from "../audio/hooks.ts";
import { useApp } from "../app/context.tsx";
import { get, put } from "../app/db.ts";
import type { AudioPlan } from "../lesson/plan.ts";

// Punctuation experiments: does a provider read punctuation aloud, and does normalization or cutting from the
// sentence recording prevent it? Each item can be heard as written (verbatim, exactly what earlier versions sent),
// normalized as the app now sends it, and, for phrases of the current material sentence, cut from the recording of
// the whole sentence. Results are kept per provider and model, because providers differ. A successful request says
// nothing about what was heard: only the listener's answer counts.

type Category = "sentence" | "phrase" | "word" | "number" | "quotation" | "question" | "ending" | "brackets";
type Item = { readonly id: string; readonly category: Category; readonly text: string; readonly utterance: Utterance; readonly phraseIndex?: number };
type Variant = "verbatim" | "normalized" | "cut";

/** Authored items covering the punctuation the normalization rules handle. */
const fixed: readonly Item[] = [
  { id: "s-commas", category: "sentence", text: "日本銀行は、政策金利を0.5%に引き上げると発表した。", utterance: "sentence" },
  { id: "q-quote", category: "quotation", text: "総裁は「慎重に判断する」と述べた。", utterance: "sentence" },
  { id: "q-term", category: "quotation", text: "「生成AI」の利用が広がっている。", utterance: "sentence" },
  { id: "q-western", category: "quotation", text: "“AI”という言葉が広まった。", utterance: "sentence" },
  { id: "x-question", category: "question", text: "金利はどこまで上がるのか？", utterance: "sentence" },
  { id: "x-ascii", category: "question", text: "本当にそうでしょうか?", utterance: "sentence" },
  { id: "x-phrase", category: "question", text: "続くのか？", utterance: "phrase" },
  { id: "n-date", category: "number", text: "2026年12月12日、午前10:30に発表された。", utterance: "sentence" },
  { id: "n-percent", category: "number", text: "成長率は1.2%、失業率は2.5%だった。", utterance: "sentence" },
  { id: "n-range", category: "number", text: "U.S.の物価は3〜4%上昇した。", utterance: "sentence" },
  { id: "e-ellipsis", category: "ending", text: "物価は上がり続けている……。", utterance: "sentence" },
  { id: "e-dash", category: "ending", text: "結論――利上げは続く。", utterance: "sentence" },
  { id: "e-comma", category: "ending", text: "しかし、", utterance: "phrase" },
  { id: "b-paren", category: "brackets", text: "日本銀行（日銀）は会合を開いた。", utterance: "sentence" },
  { id: "b-dot", category: "brackets", text: "米・中・日の首脳が会談した。", utterance: "sentence" },
  { id: "w-comma", category: "word", text: "日銀、", utterance: "word" },
  { id: "w-quote", category: "word", text: "「緩和」", utterance: "word" },
];

type Rating = {
  readonly id: string;
  readonly at: string;
  readonly item: string;
  readonly text: string;
  readonly input: string;
  readonly variant: Variant;
  readonly voice: VoiceRef;
  /** Whether a punctuation mark was read aloud by name or as a sound. */
  readonly punctuationSpoken: boolean;
  readonly naturalness: number;
};

const ratingsKey = "lab:punctuation-ratings";

export function PunctuationLab({ sentence, voice, providers }: { sentence: Sentence; voice: VoiceRef | undefined; providers: readonly ProviderInfo[] }) {
  const { controller } = useApp();
  const playback = usePlayback();
  const [ratings, setRatings] = useState<Rating[]>([]);
  const [draft, setDraft] = useState<Record<string, { spoken?: boolean; naturalness?: number }>>({});
  const model = voice ? providers.find(item => item.id === voice.provider)?.models.find(item => item.id === voice.model) : undefined;
  const items = useMemo<Item[]>(() => [
    ...sentence.phrases.map((phrase, index): Item => ({ id: `p-${sentence.id}-${index}`, category: "phrase", text: phrase.text, utterance: "phrase", phraseIndex: index })),
    ...fixed,
  ], [sentence]);

  useEffect(() => {
    void get("kv", ratingsKey).then(stored => Array.isArray(stored) && setRatings(stored as Rating[]));
  }, []);

  const request = (item: Item, variant: Variant): SpeechRequest | undefined =>
    voice ? { text: item.text, language: "ja", voice, speed: "natural", ...(variant === "verbatim" ? { utterance: "verbatim" as const } : item.utterance !== "sentence" ? { utterance: item.utterance } : {}) } : undefined;

  function play(item: Item, variant: Variant) {
    if (!voice) return;
    if (variant === "cut" && item.phraseIndex !== undefined) {
      // Cut from the whole sentence. No fallback: if timing cannot place the phrase, the lab says so instead.
      const plan: AudioPlan = { kind: "japanese", request: { text: sentence.text, language: "ja", voice, speed: "natural" }, phrases: sentence.phrases, cut: item.phraseIndex, fallback: null, rate: 1, speed: "natural" };
      void controller.play(plan);
      return;
    }
    const value = request(item, variant);
    if (value) void controller.play({ kind: "japanese", request: value, phrases: null, cut: null, fallback: null, rate: 1, speed: "natural" });
  }

  async function save() {
    if (!voice) return;
    const fresh: Rating[] = Object.entries(draft)
      .filter(([, value]) => value.spoken !== undefined && value.naturalness !== undefined)
      .map(([key, value]) => {
        const [itemId, variant] = key.split("|") as [string, Variant];
        const item = items.find(entry => entry.id === itemId) as Item;
        return {
          id: crypto.randomUUID(),
          at: new Date().toISOString(),
          item: item.id,
          text: item.text,
          input: variant === "verbatim" ? item.text : speechInput(item.text, "ja", item.utterance).text,
          variant,
          voice,
          punctuationSpoken: value.spoken as boolean,
          naturalness: value.naturalness as number,
        };
      });
    if (fresh.length === 0) return;
    const next = [...ratings, ...fresh];
    setRatings(next);
    await put("kv", ratingsKey, next);
    setDraft({});
  }

  const errorFor = (item: Item, variant: Variant) =>
    playback.status === "error" && playback.plan.kind === "japanese" && (variant === "cut" ? playback.plan.cut === item.phraseIndex && playback.plan.request.text === sentence.text : playback.plan.request.text === item.text)
      ? playback.message
      : undefined;

  return (
    <>
      <h2 className="section-label">Punctuation</h2>
      <div className="card voice-slot punctuation-lab">
        <p className="lab-challenge">
          Does this voice read punctuation aloud? Hear each text as written, as the app now sends it, and (for phrases) cut from the whole sentence.
          Mark whether any punctuation was spoken. Results are kept per provider and model.
        </p>
        {model && !model.alignment && <p className="notice"><TriangleAlert aria-hidden />This model gives no timing, so phrases cannot be cut from the sentence.</p>}
        <ul className="punctuation-items">
          {items.map(item => {
            const input = speechInput(item.text, "ja", item.utterance);
            const variants: Variant[] = item.phraseIndex !== undefined ? ["verbatim", "normalized", "cut"] : ["verbatim", "normalized"];
            return (
              <li key={item.id} className="punctuation-item">
                <div className="punctuation-texts">
                  <span className="field-label">{item.category} · {item.utterance}</span>
                  <span lang="ja" className="punctuation-original">{item.text}</span>
                  <span className="punctuation-input">{input.changed ? <>sent as <span lang="ja">{input.text}</span></> : "sent unchanged"}</span>
                </div>
                <div className="punctuation-variants">
                  {variants.map(variant => {
                    const key = `${item.id}|${variant}`;
                    const value = draft[key] ?? {};
                    const error = errorFor(item, variant);
                    return (
                      <div key={variant} className="punctuation-variant">
                        <button type="button" className="button quiet" disabled={!voice} onClick={() => play(item, variant)}>
                          <Play aria-hidden />{variant === "verbatim" ? "As written" : variant === "normalized" ? "Normalized" : "Cut from sentence"}
                        </button>
                        <div className="rating-row compact" role="group" aria-label={`Punctuation spoken, ${item.text}, ${variant}`}>
                          <span>Spoken?</span>
                          <button type="button" aria-pressed={value.spoken === true} onClick={() => setDraft(current => ({ ...current, [key]: { ...current[key], spoken: true } }))}>Yes</button>
                          <button type="button" aria-pressed={value.spoken === false} onClick={() => setDraft(current => ({ ...current, [key]: { ...current[key], spoken: false } }))}>No</button>
                        </div>
                        <div className="rating-row" role="group" aria-label={`Naturalness, ${item.text}, ${variant}`}>
                          <span>Natural</span>
                          {[1, 2, 3, 4, 5].map(score => (
                            <button key={score} type="button" aria-pressed={value.naturalness === score} onClick={() => setDraft(current => ({ ...current, [key]: { ...current[key], naturalness: score } }))}>{score}</button>
                          ))}
                        </div>
                        {error && <p className="notice"><TriangleAlert aria-hidden />{error}</p>}
                      </div>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="lab-actions">
          <button type="button" className="button primary" disabled={!voice} onClick={() => void save()}>Save ratings</button>
          <button type="button" className="button quiet" disabled={ratings.length === 0} onClick={() => {
            const link = document.createElement("a");
            link.href = URL.createObjectURL(new Blob([JSON.stringify(ratings, null, 2)], { type: "application/json" }));
            link.download = "punctuation-ratings.json";
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          }}><Download aria-hidden />Export ({ratings.length})</button>
        </div>
        {ratings.length > 0 && <PunctuationResults ratings={ratings} />}
      </div>
    </>
  );
}

/** Results per provider and model, never pooled across them. */
function PunctuationResults({ ratings }: { ratings: readonly Rating[] }) {
  const groups = new Map<string, Rating[]>();
  for (const rating of ratings) {
    const key = `${rating.voice.provider} · ${rating.voice.model}`;
    groups.set(key, [...(groups.get(key) ?? []), rating]);
  }
  return (
    <table className="results">
      <thead><tr><th>Provider · model</th><th>Variant</th><th>n</th><th>Punctuation spoken</th><th>Natural</th></tr></thead>
      <tbody>
        {[...groups.entries()].flatMap(([group, items]) =>
          (["verbatim", "normalized", "cut"] as const).map(variant => {
            const rows = items.filter(item => item.variant === variant);
            if (rows.length === 0) return null;
            const mean = (rows.reduce((sum, item) => sum + item.naturalness, 0) / rows.length).toFixed(1);
            return <tr key={`${group}|${variant}`}><td>{group}</td><td>{variant}</td><td>{rows.length}</td><td>{rows.filter(item => item.punctuationSpoken).length}</td><td>{mean}</td></tr>;
          })
        )}
      </tbody>
    </table>
  );
}
