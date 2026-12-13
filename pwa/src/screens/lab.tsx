import { ChevronLeft, Download, Gauge, Pause, Play, Plus, Shuffle, TriangleAlert, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ModelInfo, ProviderInfo } from "../../shared/api.ts";
import type { SpeechRequest, SpeechSpeed, VoiceRef } from "../../shared/audio/speech.ts";
import { type TimingResult, unitTiming } from "../../shared/audio/timing.ts";
import { labMaterial } from "../../shared/lab/material.ts";
import type { Lesson, Phrase, Sentence } from "../../shared/lesson/model.ts";
import { usePlayback, usePosition, useSpokenIndex } from "../audio/hooks.ts";
import { AudioUnavailableError, type LoadedAudio } from "../audio/library.ts";
import { api, ApiError } from "../app/api.ts";
import { useApp } from "../app/context.tsx";
import { get, put } from "../app/db.ts";
import { goBack } from "../app/router.ts";
import type { AudioPlan } from "../lesson/plan.ts";
import { Segmented } from "../ui/controls.tsx";
import { JapaneseText } from "../ui/japanese-text.tsx";
import { ArticulationLab } from "./lab-articulation.tsx";
import { PunctuationLab } from "./lab-punctuation.tsx";
import { LearnerModelLab } from "./lab-learner.tsx";

// The speech evaluation lab (Milestone A). It compares providers, models, voices and speeds on identical authored
// material; contrasts generated slow speech with pitch-preserving playback-rate adjustment; plays phrases cut from
// sentence recordings or generated separately; shows how provider timing maps to the words; measures latency, cost
// and text fidelity; and runs blinded, randomized listening comparisons whose ratings stay on this device.
//
// Automated measurements cannot say whether a voice sounds natural. Only the listening comparisons can.

type Variant = { id: string; label: string; speed: SpeechSpeed; rate: number };

const variants: readonly Variant[] = [
  { id: "natural", label: "Natural", speed: "natural", rate: 1 },
  { id: "slow", label: "Slow", speed: "slow", rate: 1 },
  { id: "very-slow", label: "Very slow", speed: "very-slow", rate: 1 },
  { id: "rate-0.8", label: "×0.8", speed: "natural", rate: 0.8 },
  { id: "rate-0.65", label: "×0.65", speed: "natural", rate: 0.65 },
];

const slotColors = ["#2f4a8a", "#c4502f", "#2f7a55", "#8a5a2f"];
const slotNames = ["A", "B", "C", "D"];

type Sample = { status: "idle" | "loading" | "ready" | "error"; audio?: LoadedAudio; error?: string; clientMs?: number };

type Rating = {
  id: string;
  at: string;
  sentenceId: string;
  variant: string;
  voice: VoiceRef;
  naturalness: number;
  pronunciation: number;
  intelligibility: number;
  preferred: boolean;
};

const usd = (value: number) => `$${value.toFixed(value < 0.01 ? 4 : 3)}`;

function median(values: number[]) {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function percentile(values: number[], p: number) {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

function voiceLabel(providers: readonly ProviderInfo[], voice: VoiceRef) {
  const provider = providers.find(item => item.id === voice.provider);
  const model = provider?.models.find(item => item.id === voice.model);
  const name = provider?.voices.find(item => item.id === voice.voice);
  return `${provider?.label ?? voice.provider} · ${model?.label ?? voice.model} · ${name?.label ?? voice.voice}`;
}

function modelOf(providers: readonly ProviderInfo[], voice: VoiceRef): ModelInfo | undefined {
  return providers.find(item => item.id === voice.provider)?.models.find(item => item.id === voice.model);
}

function shuffle<T>(items: readonly T[]) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index--) {
    const other = crypto.getRandomValues(new Uint32Array(1))[0] % (index + 1);
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

export function LabScreen() {
  const { catalog, controller, library } = useApp();
  const [lesson, setLesson] = useState<Lesson | null>(null);
  const [error, setError] = useState<string>();
  const [sentenceIndex, setSentenceIndex] = useState(0);
  const [slots, setSlots] = useState<VoiceRef[]>([]);
  const [samples, setSamples] = useState<Record<string, Sample>>({});
  const [active, setActive] = useState<{ slot: number; variant: string } | null>(null);
  const [phraseSource, setPhraseSource] = useState<"cut" | "separate">("cut");
  const [fidelity, setFidelity] = useState<Record<string, string>>({});
  const playback = usePlayback();
  const spokenIndex = useSpokenIndex(playback);
  const position = usePosition(playback);
  const providers = catalog?.providers ?? [];

  useEffect(() => {
    api.labLesson().then(setLesson).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : "The material could not be loaded."));
    void get("kv", "lab:slots").then(stored => {
      if (Array.isArray(stored)) setSlots(stored as VoiceRef[]);
    });
    return () => controller.stop();
  }, [controller]);

  // Start with the server's default voice and up to one voice from each other provider.
  useEffect(() => {
    if (!catalog || slots.length > 0) return;
    const initial: VoiceRef[] = [];
    for (const provider of catalog.providers) {
      const model = provider.models[0];
      const voice = provider.voices.find(item => item.id !== "none");
      if (model && voice && initial.length < 3) initial.push({ provider: provider.id, model: model.id, voice: voice.id });
    }
    setSlots(initial);
  }, [catalog, slots.length]);

  useEffect(() => {
    if (slots.length > 0) void put("kv", "lab:slots", slots);
  }, [slots]);

  const sentence: Sentence | undefined = lesson?.sentences[sentenceIndex];
  const sampleKey = (slot: number, variant: string) => `${sentenceIndex}:${slot}:${JSON.stringify(slots[slot])}:${variant}`;

  const request = (slot: number, variant: Variant, text = sentence?.text ?? ""): SpeechRequest => ({
    text,
    language: "ja",
    voice: slots[slot],
    speed: variant.speed,
  });

  // Show which samples are already on the device without generating anything.
  useEffect(() => {
    if (!sentence) return;
    let cancelled = false;
    void (async () => {
      const found: Record<string, Sample> = {};
      for (const [slot] of slots.entries()) {
        for (const variant of variants) {
          const audio = await library.cached(request(slot, variant));
          if (audio) found[sampleKey(slot, variant.id)] = { status: "ready", audio };
        }
      }
      if (!cancelled) setSamples(current => ({ ...found, ...current }));
    })();
    return () => {
      cancelled = true;
    };
  }, [sentence, slots, library]);

  async function load(slot: number, variant: Variant) {
    const key = sampleKey(slot, variant.id);
    setSamples(current => ({ ...current, [key]: { ...current[key], status: "loading" } }));
    const started = performance.now();
    try {
      const audio = await library.load(request(slot, variant));
      const sample: Sample = { status: "ready", audio, clientMs: performance.now() - started };
      setSamples(current => ({ ...current, [key]: sample }));
      return audio;
    } catch (failure) {
      const message = failure instanceof AudioUnavailableError || failure instanceof ApiError ? failure.message : "Generation failed.";
      setSamples(current => ({ ...current, [key]: { status: "error", error: message } }));
      return undefined;
    }
  }

  function playSample(slot: number, variant: Variant, tapAt = performance.now()) {
    if (!sentence) return;
    const plan: AudioPlan = {
      kind: "japanese",
      request: request(slot, variant),
      phrases: sentence.phrases,
      cut: null,
      fallback: null,
      rate: variant.rate,
      speed: variant.speed,
    };
    setActive({ slot, variant: variant.id });
    // Both share one in-flight load. play() unlocks the engine synchronously, inside the gesture.
    void load(slot, variant);
    void controller.play(plan, tapAt);
  }

  function playPhrase(phraseIndex: number) {
    if (!sentence || !active) return;
    const variant = variants.find(item => item.id === active.variant) as Variant;
    const phrase = sentence.phrases[phraseIndex];
    const cut = phraseSource === "cut";
    const plan: AudioPlan = {
      kind: "japanese",
      request: cut ? request(active.slot, variant) : request(active.slot, variant, phrase.text),
      phrases: cut ? sentence.phrases : [phrase],
      cut: cut ? phraseIndex : null,
      fallback: null,
      rate: variant.rate,
      speed: variant.speed,
    };
    void controller.play(plan);
  }

  const activeSample = active ? samples[sampleKey(active.slot, active.variant)] : undefined;
  const activeTiming: TimingResult | undefined = useMemo(() => {
    if (!sentence || !activeSample?.audio?.meta.alignment) return undefined;
    return unitTiming(sentence.phrases, activeSample.audio.meta.alignment, activeSample.audio.meta.durationSec);
  }, [sentence, activeSample]);

  if (error) return <LabFrame><p className="notice error"><TriangleAlert aria-hidden />{error}</p></LabFrame>;
  if (!lesson || !sentence || !catalog) return <LabFrame><p className="notice">Loading…</p></LabFrame>;

  const playingJapanese = playback.status === "playing" && playback.plan.kind === "japanese";
  const spoken = playingJapanese && playback.tokens ? { order: playback.tokens.map(token => token.tokenId), active: spokenIndex } : null;
  const anyMock = providers.some(provider => provider.mock);
  const anyReal = providers.some(provider => !provider.mock);

  return (
    <LabFrame>
      <p className="subtitle" style={{ marginTop: 4 }}>
        Identical authored sentences for every voice. Measurements show speed, cost and timing; only your ears can judge naturalness.
      </p>
      {anyMock && !anyReal && (
        <p className="notice warning" style={{ marginTop: 14 }}>
          <TriangleAlert aria-hidden />
          Only the mock provider is configured. Its samples are tones with exact timing, not speech. Add ElevenLabs or Gemini keys on the server to compare real voices.
        </p>
      )}

      <h2 className="section-label">Material</h2>
      <div className="lab-sentence-list">
        {lesson.sentences.map((item, index) => (
          <button key={item.id} type="button" className="lab-chip" aria-pressed={index === sentenceIndex} onClick={() => {
            controller.stop();
            setSentenceIndex(index);
            setActive(null);
          }}>
            <strong>{labMaterial[index]?.domain ?? `Sentence ${index + 1}`}</strong>
            <span>{Array.from(item.text).length} characters · {item.phrases.length} phrase{item.phrases.length === 1 ? "" : "s"}</span>
          </button>
        ))}
      </div>
      <div className="card lab-text" style={{ marginTop: 6 }}>
        <JapaneseText
          phrases={sentence.phrases}
          unitPhraseIds={new Set(sentence.phrases.map(item => item.id))}
          visiblePhraseIds={new Set(sentence.phrases.map(item => item.id))}
          assist={{}}
          selectedId={undefined}
          guide="furigana"
          spoken={spoken}
          veil="silhouette"
          onWord={() => undefined}
          wordLabel={(current, total) => `Word ${current} of ${total}`}
          hiddenLabel=""
        />
        <p className="translation">{sentence.translation}</p>
        <p className="lab-challenge">Tests: {labMaterial[sentenceIndex]?.challenge ?? ""}</p>
      </div>

      <h2 className="section-label">Voices</h2>
      <div style={{ display: "grid", gap: 10 }}>
        {slots.map((voice, slot) => (
          <VoiceSlot
            key={slot}
            slot={slot}
            voice={voice}
            providers={providers}
            onChange={next => {
              controller.stop();
              setActive(null);
              setSlots(current => current.map((item, index) => (index === slot ? next : item)));
            }}
            onRemove={slots.length > 1 ? () => setSlots(current => current.filter((_, index) => index !== slot)) : undefined}
          >
            <div className="sample-grid">
              {variants.map(variant => {
                const model = modelOf(providers, voice);
                const generated = variant.rate !== 1 || variant.speed === "natural" || model?.generatedSpeeds.includes(variant.speed);
                const sample = samples[sampleKey(slot, variant.id)];
                const isActive = active?.slot === slot && active.variant === variant.id;
                const meta = sample?.audio?.meta;
                const characters = Array.from(sentence.text).length;
                const duration = meta?.durationSec ?? (meta?.alignment ? meta.alignment.ends.at(-1) : undefined);
                return (
                  <button
                    key={variant.id}
                    type="button"
                    className="sample"
                    disabled={!generated || sample?.status === "loading"}
                    data-playing={isActive && playingJapanese}
                    onPointerDown={event => event.button === 0 && playSample(slot, variant, performance.now())}
                    onKeyDown={event => (event.key === "Enter" || event.key === " ") && playSample(slot, variant)}
                  >
                    <strong>{isActive && playingJapanese ? <Pause aria-hidden /> : <Play aria-hidden />}{variant.label}</strong>
                    {!generated && <span>Not generated by this model</span>}
                    {generated && sample?.status === "loading" && <span>Generating…</span>}
                    {generated && sample?.status === "error" && <span style={{ color: "var(--danger)" }}>{sample.error}</span>}
                    {generated && sample?.status === "ready" && meta && (
                      <span>
                        {duration ? `${(duration / variant.rate).toFixed(1)} s · ${(characters / (duration / variant.rate)).toFixed(1)}/s` : "–"}
                        <br />
                        {meta.cached && meta.generationMs === 0 ? "cached" : `${meta.generationMs} ms`}{meta.costUsd > 0 ? ` · ${usd(meta.costUsd)}` : ""}
                      </span>
                    )}
                    {generated && !sample && variant.rate === 1 && <span>est. {usd(((model?.estimatedUsdPer1kChars ?? 0) * characters) / 1000)}</span>}
                    {generated && !sample && variant.rate !== 1 && <span>Natural slowed, pitch kept</span>}
                  </button>
                );
              })}
            </div>
          </VoiceSlot>
        ))}
        {slots.length < 4 && providers.length > 0 && (
          <button type="button" className="button" onClick={() => setSlots(current => [...current, current[current.length - 1] ?? { provider: providers[0].id, model: providers[0].models[0].id, voice: providers[0].voices[0].id }])}>
            <Plus aria-hidden />Add voice
          </button>
        )}
      </div>

      {active && activeSample?.audio && (
        <>
          <h2 className="section-label">Phrases · {slotNames[active.slot]} · {variants.find(item => item.id === active.variant)?.label}</h2>
          <div className="card voice-slot">
            <Segmented label="Phrase audio" value={phraseSource} onChange={setPhraseSource} options={[{ value: "cut", label: "Cut from sentence" }, { value: "separate", label: "Generated separately" }]} />
            <div className="phrase-chips">
              {sentence.phrases.map((phrase, index) => (
                <button key={phrase.id} type="button" className="phrase-chip" onClick={() => playPhrase(index)} disabled={phraseSource === "cut" && !activeTiming?.ok}>
                  {phrase.text}
                </button>
              ))}
            </div>
            {phraseSource === "cut" && !activeTiming?.ok && (
              <p className="notice"><TriangleAlert aria-hidden />{activeTiming && !activeTiming.ok ? `Timing could not be mapped: ${activeTiming.reason}.` : "This recording has no timing data, so phrases cannot be cut from it."}</p>
            )}
            <p className="lab-challenge">Listen for unnatural endings, clipped consonants and lost intonation at the cut points. Generated phrases cost more but are complete utterances.</p>
          </div>

          <h2 className="section-label">Alignment</h2>
          <AlignmentInspector audio={activeSample.audio} sentence={sentence} timing={activeTiming} position={playingJapanese && playback.plan.request.text === sentence.text ? position : null} onPlayRange={(start, end) => {
            const variant = variants.find(item => item.id === active.variant) as Variant;
            void controller.play({ kind: "japanese", request: request(active.slot, variant), phrases: sentence.phrases, cut: null, fallback: null, rate: variant.rate, speed: variant.speed, range: { start, end } });
          }} />

          <h2 className="section-label">Measurements</h2>
          <Measurements sample={activeSample} sentenceText={sentence.text} fidelity={fidelity[activeSample.audio.key]} onTranscribe={async () => {
            const key = activeSample.audio?.key as string;
            setFidelity(current => ({ ...current, [key]: "Transcribing…" }));
            try {
              const result = await api.transcribe(key);
              setFidelity(current => ({ ...current, [key]: `CER ${(result.characterErrorRate * 100).toFixed(1)}% · ${usd(result.costUsd)} · “${result.text}”` }));
            } catch (failure) {
              setFidelity(current => ({ ...current, [key]: failure instanceof Error ? failure.message : "Transcription failed." }));
            }
          }} />
        </>
      )}

      <ArticulationLab sentence={sentence} voice={slots[active?.slot ?? 0]} providers={providers} />

      <PunctuationLab sentence={sentence} voice={slots[active?.slot ?? 0]} providers={providers} />
      <LearnerModelLab />

      <LatencyPanel />

      <BlindComparison lesson={lesson} sentenceIndex={sentenceIndex} slots={slots} providers={providers} load={load} />
    </LabFrame>
  );
}

function LabFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="screen">
      <div className="topbar">
        <button type="button" className="icon-button" aria-label="Back" onClick={goBack}><ChevronLeft aria-hidden /></button>
        <div className="topbar-title"><h1>Speech lab</h1></div>
        <span />
      </div>
      {children}
    </div>
  );
}

function VoiceSlot({ slot, voice, providers, onChange, onRemove, children }: {
  slot: number;
  voice: VoiceRef;
  providers: readonly ProviderInfo[];
  onChange: (voice: VoiceRef) => void;
  onRemove?: () => void;
  children: React.ReactNode;
}) {
  const provider = providers.find(item => item.id === voice.provider) ?? providers[0];
  const model = provider?.models.find(item => item.id === voice.model);
  return (
    <section className="card voice-slot">
      <div className="voice-slot-header">
        <span className="slot-tag" style={{ background: slotColors[slot] }}>{slotNames[slot]}</span>
        <strong style={{ flex: 1, fontSize: 15 }}>{provider?.label ?? voice.provider}</strong>
        {provider?.mock && <span className="badge mock">Mock</span>}
        {model && <span className="badge">{model.alignment ? "timing" : "no timing"}</span>}
        {onRemove && <button type="button" className="icon-button" aria-label="Remove voice" onClick={onRemove} style={{ width: 36, height: 36 }}><X aria-hidden /></button>}
      </div>
      <div className="voice-selects">
        <select className="field" aria-label="Provider" value={provider?.id} onChange={event => {
          const next = providers.find(item => item.id === event.target.value);
          if (next) onChange({ provider: next.id, model: next.models[0].id, voice: next.voices[0].id });
        }}>
          {providers.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <select className="field" aria-label="Model" value={voice.model} onChange={event => onChange({ ...voice, model: event.target.value })}>
          {provider?.models.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <select className="field" aria-label="Voice" value={voice.voice} onChange={event => onChange({ ...voice, voice: event.target.value })}>
          {provider?.voices.map(item => <option key={item.id} value={item.id} disabled={item.id === "none"}>{item.label}</option>)}
        </select>
      </div>
      {model?.note && <p className="lab-challenge">{model.note}</p>}
      {children}
    </section>
  );
}

function AlignmentInspector({ audio, sentence, timing, position, onPlayRange }: {
  audio: LoadedAudio;
  sentence: Sentence;
  timing: TimingResult | undefined;
  position: number | null;
  onPlayRange: (start: number, end: number) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState<{ min: Float32Array; max: Float32Array; duration: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const context = new OfflineAudioContext(1, 1, 24_000);
    context.decodeAudioData(audio.bytes.slice(0)).then(buffer => {
      if (cancelled) return;
      const data = buffer.getChannelData(0);
      const columns = 600;
      const min = new Float32Array(columns);
      const max = new Float32Array(columns);
      const size = Math.max(1, Math.floor(data.length / columns));
      for (let column = 0; column < columns; column++) {
        let low = 0;
        let high = 0;
        for (let sample = column * size; sample < Math.min(data.length, (column + 1) * size); sample++) {
          low = Math.min(low, data[sample]);
          high = Math.max(high, data[sample]);
        }
        min[column] = low;
        max[column] = high;
      }
      setPeaks({ min, max, duration: buffer.duration });
    }).catch(() => setPeaks(null));
    return () => {
      cancelled = true;
    };
  }, [audio]);

  const words = sentence.phrases.flatMap((phrase: Phrase) => phrase.tokens).filter(token => token.kind === "word");
  const tokenTimes = timing?.ok ? timing.timing.tokens : [];

  useEffect(() => {
    const element = canvas.current;
    if (!element || !peaks) return;
    const ratio = window.devicePixelRatio || 1;
    const width = element.clientWidth;
    const height = element.clientHeight;
    element.width = width * ratio;
    element.height = height * ratio;
    const draw = element.getContext("2d");
    if (!draw) return;
    draw.scale(ratio, ratio);
    const style = getComputedStyle(document.documentElement);
    const ink = style.getPropertyValue("--ink-3").trim();
    const accent = style.getPropertyValue("--accent").trim();
    const spoken = style.getPropertyValue("--spoken").trim();
    const x = (time: number) => (time / peaks.duration) * width;
    if (timing?.ok) {
      draw.fillStyle = accent;
      timing.timing.phrases.forEach((phrase, phraseIndex) => {
        draw.globalAlpha = phraseIndex % 2 === 0 ? 0.08 : 0.16;
        draw.fillRect(x(phrase.cutStart), 0, x(phrase.cutEnd) - x(phrase.cutStart), height);
      });
      draw.globalAlpha = 1;
    }
    draw.fillStyle = ink;
    const middle = height / 2;
    for (let column = 0; column < peaks.min.length; column++) {
      const left = (column / peaks.min.length) * width;
      draw.fillRect(left, middle + peaks.min[column] * middle * 0.9, Math.max(1, width / peaks.min.length - 0.5), Math.max(1, (peaks.max[column] - peaks.min[column]) * middle * 0.9));
    }
    draw.strokeStyle = accent;
    draw.lineWidth = 1;
    for (const token of tokenTimes) {
      draw.beginPath();
      draw.moveTo(x(token.start) + 0.5, 0);
      draw.lineTo(x(token.start) + 0.5, height);
      draw.stroke();
    }
    if (position !== null) {
      draw.strokeStyle = spoken;
      draw.lineWidth = 2;
      draw.beginPath();
      draw.moveTo(x(position), 0);
      draw.lineTo(x(position), height);
      draw.stroke();
    }
  }, [peaks, timing, position, tokenTimes]);

  return (
    <div className="card voice-slot">
      <div className="waveform" onClick={event => {
        if (!peaks) return;
        const box = event.currentTarget.getBoundingClientRect();
        const time = ((event.clientX - box.left) / box.width) * peaks.duration;
        const word = tokenTimes.findLast(token => token.start <= time);
        if (word) onPlayRange(Math.max(0, word.start - 0.03), word.end + 0.05);
        else onPlayRange(Math.max(0, time - 0.2), Math.min(peaks.duration, time + 0.6));
      }}>
        <canvas ref={canvas} aria-label="Waveform with word boundaries" />
      </div>
      {timing?.ok
        ? (
          <>
            <p className="lab-challenge">
              Timing status: <strong>{timing.timing.status}</strong>. Shaded bands are phrase cuts; lines are word starts. The red line is the audio clock during playback.
            </p>
            <table className="results">
              <thead><tr><th>Word</th><th>Start</th><th>End</th></tr></thead>
              <tbody>
                {tokenTimes.slice(0, 40).map(token => {
                  const word = words.find(item => item.id === token.tokenId);
                  return <tr key={token.tokenId}><td lang="ja">{word?.text}</td><td>{token.start.toFixed(2)}</td><td>{token.end.toFixed(2)}</td></tr>;
                })}
              </tbody>
            </table>
          </>
        )
        : <p className="notice"><TriangleAlert aria-hidden />{timing && !timing.ok ? `Timing unavailable: ${timing.reason}.` : "This provider returned no timing data. Highlighting and phrase cuts are unavailable; nothing is estimated."}</p>}
    </div>
  );
}

function Measurements({ sample, sentenceText, fidelity, onTranscribe }: { sample: Sample; sentenceText: string; fidelity?: string; onTranscribe: () => void }) {
  const meta = sample.audio?.meta;
  if (!meta) return null;
  const characters = Array.from(sentenceText).length;
  const duration = meta.durationSec ?? meta.alignment?.ends.at(-1);
  return (
    <div className="card voice-slot">
      <div className="metrics">
        <div className="metric"><span>Server generation</span><strong>{meta.generationMs > 0 ? `${meta.generationMs} ms` : "cached"}</strong></div>
        <div className="metric"><span>Load on this device</span><strong>{sample.clientMs !== undefined ? `${Math.round(sample.clientMs)} ms` : "–"}</strong></div>
        <div className="metric"><span>Duration</span><strong>{duration ? `${duration.toFixed(2)} s` : "–"}</strong></div>
        <div className="metric"><span>Speaking rate</span><strong>{duration ? `${(characters / duration).toFixed(1)} chars/s` : "–"}</strong></div>
        <div className="metric"><span>Cost</span><strong>{usd(meta.costUsd)}</strong></div>
        <div className="metric"><span>Size</span><strong>{(meta.bytes / 1024).toFixed(0)} kB · {meta.mimeType.replace("audio/", "")}</strong></div>
      </div>
      <button type="button" className="button" onClick={onTranscribe}><Gauge aria-hidden />Transcribe to measure text fidelity</button>
      {fidelity && <p className="lab-challenge" lang="ja">{fidelity}</p>}
      <p className="lab-challenge">Transcription costs about $0.0045 per minute and counts kana-for-kanji spellings as errors, so read the rate as an upper bound.</p>
    </div>
  );
}

function LatencyPanel() {
  const { controller, library } = useApp();
  const playback = usePlayback();
  const [, refresh] = useState(0);
  useEffect(() => {
    if (playback.status === "playing") refresh(value => value + 1);
  }, [playback]);
  const samples = controller.latency;
  const cachedStarts = samples.filter(sample => sample.source === "memory" || sample.source === "device").map(sample => sample.tapToStartMs);
  const allStarts = samples.map(sample => sample.tapToStartMs);
  const loads = library.timings;
  const format = (value: number | undefined) => (value === undefined ? "–" : `${Math.round(value)} ms`);
  return (
    <>
      <h2 className="section-label">Responsiveness on this device</h2>
      <div className="card voice-slot">
        <div className="metrics">
          <div className="metric"><span>Tap → audio start, cached (median)</span><strong>{format(median(cachedStarts))}</strong></div>
          <div className="metric"><span>Same, 95th percentile</span><strong>{format(percentile(cachedStarts, 0.95))}</strong></div>
          <div className="metric"><span>Tap → start, all (median)</span><strong>{format(median(allStarts))}</strong></div>
          <div className="metric"><span>Output latency reported</span><strong>{format(samples.at(-1)?.outputLatencyMs)}</strong></div>
          <div className="metric"><span>Loads from memory / device</span><strong>{loads.filter(item => item.source === "memory").length} / {loads.filter(item => item.source === "device").length}</strong></div>
          <div className="metric"><span>Server cache / generated</span><strong>{loads.filter(item => item.source === "server-cache").length} / {loads.filter(item => item.source === "generated").length}</strong></div>
        </div>
        <p className="lab-challenge">
          Measured from the tap to the moment the engine schedules the sound, plus the output latency the browser reports. It excludes Bluetooth and other device latency. {samples.length} plays recorded.
        </p>
      </div>
    </>
  );
}

function BlindComparison({ lesson, sentenceIndex, slots, providers, load }: {
  lesson: Lesson;
  sentenceIndex: number;
  slots: readonly VoiceRef[];
  providers: readonly ProviderInfo[];
  load: (slot: number, variant: Variant) => Promise<LoadedAudio | undefined>;
}) {
  const { controller } = useApp();
  const [variantId, setVariantId] = useState("slow");
  const [round, setRound] = useState<{ order: number[]; ratings: Record<number, Partial<Rating>>; preferred?: number; revealed: boolean } | null>(null);
  const [ratings, setRatings] = useState<Rating[]>([]);
  const [preparing, setPreparing] = useState(false);

  useEffect(() => {
    void get("kv", "lab:ratings").then(stored => {
      if (Array.isArray(stored)) setRatings(stored as Rating[]);
    });
  }, []);

  const variant = variants.find(item => item.id === variantId) as Variant;
  const sentence = lesson.sentences[sentenceIndex];
  const eligible = slots.map((voice, slot) => ({ voice, slot })).filter(({ voice }) => {
    const model = modelOf(providers, voice);
    return variant.rate !== 1 || variant.speed === "natural" || model?.generatedSpeeds.includes(variant.speed);
  });

  async function start() {
    setPreparing(true);
    const loaded = await Promise.all(eligible.map(async ({ slot }) => ((await load(slot, variant)) ? slot : undefined)));
    setPreparing(false);
    const ready = loaded.filter((slot): slot is number => slot !== undefined);
    setRound({ order: shuffle(ready), ratings: {}, revealed: false });
  }

  function play(slot: number) {
    void controller.play({ kind: "japanese", request: { text: sentence.text, language: "ja", voice: slots[slot], speed: variant.speed }, phrases: null, cut: null, fallback: null, rate: variant.rate, speed: variant.speed });
  }

  async function reveal() {
    if (!round) return;
    const at = new Date().toISOString();
    const added: Rating[] = round.order.map(slot => ({
      id: crypto.randomUUID(),
      at,
      sentenceId: `${lesson.id}/${sentence.id}`,
      variant: variant.id,
      voice: slots[slot],
      naturalness: round.ratings[slot]?.naturalness ?? 0,
      pronunciation: round.ratings[slot]?.pronunciation ?? 0,
      intelligibility: round.ratings[slot]?.intelligibility ?? 0,
      preferred: round.preferred === slot,
    }));
    const next = [...ratings, ...added];
    setRatings(next);
    await put("kv", "lab:ratings", next);
    setRound({ ...round, revealed: true });
  }

  const complete = round && round.order.every(slot => ["naturalness", "pronunciation", "intelligibility"].every(key => (round.ratings[slot] as Record<string, number> | undefined)?.[key]));

  const summary = useMemo(() => {
    const groups = new Map<string, { voice: VoiceRef; variant: string; n: number; naturalness: number; pronunciation: number; intelligibility: number; wins: number }>();
    for (const rating of ratings) {
      const key = `${JSON.stringify(rating.voice)}|${rating.variant}`;
      const group = groups.get(key) ?? { voice: rating.voice, variant: rating.variant, n: 0, naturalness: 0, pronunciation: 0, intelligibility: 0, wins: 0 };
      group.n++;
      group.naturalness += rating.naturalness;
      group.pronunciation += rating.pronunciation;
      group.intelligibility += rating.intelligibility;
      group.wins += rating.preferred ? 1 : 0;
      groups.set(key, group);
    }
    return [...groups.values()].sort((a, b) => b.naturalness / b.n - a.naturalness / a.n);
  }, [ratings]);

  return (
    <>
      <h2 className="section-label">Blind comparison</h2>
      <div className="card voice-slot">
        <p className="lab-challenge">The same sentence from every voice in random order, without names. Rate each, choose the one you would rather learn from, then reveal.</p>
        <Segmented label="Speed" value={variantId} onChange={value => {
          setVariantId(value);
          setRound(null);
        }} options={variants.slice(0, 4).map(item => ({ value: item.id, label: item.label }))} />
        {!round && (
          <button type="button" className="button primary" disabled={eligible.length < 2 || preparing} onClick={() => void start()}>
            <Shuffle aria-hidden />{preparing ? "Preparing samples…" : eligible.length < 2 ? "Add at least two voices that support this speed" : "Start a blind round"}
          </button>
        )}
        {round?.order.map((slot, position) => (
          <div key={slot} className="blind-sample" style={{ borderTop: "1px solid var(--line)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <button type="button" className="pill-toggle" onClick={() => play(slot)}><Play aria-hidden />Sample {position + 1}</button>
              {round.revealed && <span className="badge" style={{ background: slotColors[slot], color: "#fff" }}>{slotNames[slot]}</span>}
              {round.revealed && <span style={{ fontSize: 13, color: "var(--ink-2)" }}>{voiceLabel(providers, slots[slot])}</span>}
            </div>
            {(["naturalness", "pronunciation", "intelligibility"] as const).map(criterion => (
              <div key={criterion} className="rating-row">
                <span style={{ textTransform: "capitalize" }}>{criterion}</span>
                <div className="rating" role="group" aria-label={`${criterion}, sample ${position + 1}`}>
                  {[1, 2, 3, 4, 5].map(score => (
                    <button key={score} type="button" disabled={round.revealed} aria-pressed={round.ratings[slot]?.[criterion] === score} onClick={() => setRound({
                      ...round,
                      ratings: { ...round.ratings, [slot]: { ...round.ratings[slot], [criterion]: score } },
                    })}>{score}</button>
                  ))}
                </div>
              </div>
            ))}
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14 }}>
              <input type="radio" name="preferred" disabled={round.revealed} checked={round.preferred === slot} onChange={() => setRound({ ...round, preferred: slot })} />
              I would rather learn from this one
            </label>
          </div>
        ))}
        {round && !round.revealed && <button type="button" className="button primary" disabled={!complete} onClick={() => void reveal()}>Reveal and save</button>}
        {round?.revealed && <button type="button" className="button" onClick={() => setRound(null)}>New round</button>}
      </div>

      {summary.length > 0 && (
        <div className="card voice-slot" style={{ marginTop: 10 }}>
          <table className="results">
            <thead><tr><th>Voice</th><th>Speed</th><th>n</th><th>Nat.</th><th>Pron.</th><th>Intel.</th><th>Pref.</th></tr></thead>
            <tbody>
              {summary.map(group => (
                <tr key={`${JSON.stringify(group.voice)}${group.variant}`}>
                  <td style={{ fontSize: 12 }}>{voiceLabel(providers, group.voice)}</td>
                  <td>{group.variant}</td>
                  <td>{group.n}</td>
                  <td>{(group.naturalness / group.n).toFixed(1)}</td>
                  <td>{(group.pronunciation / group.n).toFixed(1)}</td>
                  <td>{(group.intelligibility / group.n).toFixed(1)}</td>
                  <td>{group.wins}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" className="button" onClick={() => {
            const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), ratings }, null, 2)], { type: "application/json" });
            const link = document.createElement("a");
            link.href = URL.createObjectURL(blob);
            link.download = `speech-ratings-${new Date().toISOString().slice(0, 10)}.json`;
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          }}><Download aria-hidden />Export ratings</button>
        </div>
      )}
    </>
  );
}
