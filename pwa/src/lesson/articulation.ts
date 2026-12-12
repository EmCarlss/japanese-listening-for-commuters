import type { ModelInfo } from "../../shared/api.ts";
import {
  type ArticulationSettings,
  type ArticulationTechnique,
  articulationUnits,
  moraRanges,
  speechKana,
  stretchRate,
} from "../../shared/audio/articulation.ts";
import type { SpeechRequest, VoiceRef } from "../../shared/audio/speech.ts";
import { kanaOnly, morae, toKatakana } from "../../shared/lesson/kana.ts";
import type { Phrase, Sentence, Word } from "../../shared/lesson/model.ts";
import { type PlanPreferences, speedSource } from "./plan.ts";

// What to play when the learner asks to hear one word extremely slowly: a deterministic sequence of recordings and
// silences built from the word's established pronunciation. Every recording is an ordinary cached speech request, so
// a mora or a word is generated once and reused. The four techniques are experiments compared in the speech lab;
// none is approved for production until a human listening evaluation says so.
//
// | Technique            | Slow part                                                         | Engine        |
// | mora-clips           | each unit generated alone, scheduled with exact pauses; ッ silent | Web Audio     |
// | mora-chant           | all units in one request, the provider inserts the pauses         | Web Audio     |
// | slow-word            | the whole word in kana at the slowest generated speed             | Web Audio     |
// | slow-word-stretched  | slow-word, further slowed with pitch-preserving playback rate     | HTML audio    |
//
// Then a pause and the whole word at natural pronunciation: cut from the sentence recording the learner heard when
// the provider's timing allows, otherwise generated from the pronunciation.

/** One beat of the word, and the characters of a recording's text that sound it. from/to -1: the whole recording. */
export type BeatSpan = { readonly beat: number; readonly from: number; readonly to: number };

export type ArticulationPart =
  | {
    readonly kind: "clip";
    readonly role: "slow" | "natural";
    readonly request: SpeechRequest;
    readonly rate: number;
    readonly beats: readonly BeatSpan[];
    /** Play only the spoken span of the recording, from its timing, when it has timing. */
    readonly trim: boolean;
  }
  | {
    readonly kind: "cut";
    readonly role: "natural";
    /** The sentence recording to cut the word from, and the phrases it contains. */
    readonly sentence: SpeechRequest;
    readonly phrases: readonly Phrase[];
    readonly tokenId: string;
    /** Played instead when the recording's timing cannot locate the word. */
    readonly fallback: SpeechRequest;
  }
  | { readonly kind: "gap"; readonly ms: number; readonly beats: readonly number[] };

export type ArticulationPlan = {
  readonly kind: "articulation";
  readonly wordId: string;
  readonly technique: ArticulationTechnique;
  /** Number of morae, shown as beats. */
  readonly beats: number;
  readonly parts: readonly ArticulationPart[];
  /** pronunciation: built from the lesson's contextual pronunciation. reading: an older lesson without one. */
  readonly basis: "pronunciation" | "reading";
};

export type ArticulationOutcome = { readonly ok: true; readonly plan: ArticulationPlan } | { readonly ok: false; readonly reason: "FORM_UNSUPPORTED" | "NO_KANA" };

/** Length of a silent beat (the geminate closure in the mora policy), in milliseconds. */
export const silentBeatMs = 320;

export function articulationPlan(options: {
  word: Word;
  sentence: Sentence;
  voice: VoiceRef;
  model: ModelInfo | undefined;
  settings: ArticulationSettings;
  prefs: PlanPreferences;
  /** Overrides the settings' technique, for the lab. */
  technique?: ArticulationTechnique;
}): ArticulationOutcome {
  const { word, sentence, voice, model, settings, prefs } = options;
  const ja = (text: string, speed: SpeechRequest["speed"]): SpeechRequest => ({ text, language: "ja", voice, speed });

  // Older lessons have no contextual pronunciation. Their reading is orthographic (は is written は, not ワ), so only
  // the continuous slow word is honest: splitting it into morae would assert a pronunciation the lesson never gave.
  const written = word.reading ?? (kanaOnly.test(word.text) ? word.text : undefined);
  const basis = word.pronunciation ? "pronunciation" : "reading";
  const pronunciation = word.pronunciation ?? (written ? toKatakana(written) : undefined);
  if (!pronunciation) return { ok: false, reason: "NO_KANA" };
  const technique: ArticulationTechnique = basis === "reading" ? "slow-word" : options.technique ?? settings.technique;
  const beatCount = morae(pronunciation).length;
  const kana = basis === "reading" ? (written as string) : speechKana(pronunciation, word.text);

  // Units are spoken carefully: slow where the voice generates slow speech itself, never by changing the rate of a
  // single mora.
  const unitSpeed = speedSource(model, "slow", "generated").rate === 1 ? speedSource(model, "slow", "generated").requestSpeed : "natural";
  const parts: ArticulationPart[] = [];

  if (technique === "mora-clips") {
    const units = articulationUnits(pronunciation, settings.units);
    let beat = 0;
    units.forEach((unit, index) => {
      const beats = unit.morae.map(() => beat++);
      if (unit.silent) {
        parts.push({ kind: "gap", ms: silentBeatMs, beats });
      } else {
        parts.push({ kind: "clip", role: "slow", request: ja(speechKana(unit.spoken), unitSpeed), rate: 1, beats: beats.map(item => ({ beat: item, from: -1, to: -1 })), trim: true });
      }
      if (index < units.length - 1) parts.push({ kind: "gap", ms: settings.unitPauseMs, beats: [] });
    });
  } else if (technique === "mora-chant") {
    if (!model?.unitPauses) return { ok: false, reason: "FORM_UNSUPPORTED" };
    // A provider pause cannot be silent for one beat only, so a geminate joins the unit before it here.
    const units = articulationUnits(pronunciation, settings.units);
    const spoken: { text: string; beats: number[] }[] = [];
    let beat = 0;
    for (const unit of units) {
      const beats = unit.morae.map(() => beat++);
      const last = spoken.at(-1);
      if (unit.silent && last) {
        last.text += unit.morae[0] === "ッ" ? "っ" : "ー";
        last.beats.push(...beats);
      } else if (!unit.silent) {
        spoken.push({ text: speechKana(unit.spoken), beats });
      }
    }
    const text = spoken.map(unit => unit.text).join("");
    let offset = 0;
    const spans: BeatSpan[] = [];
    for (const unit of spoken) {
      const length = Array.from(unit.text).length;
      for (const item of unit.beats) spans.push({ beat: item, from: offset, to: offset + length });
      offset += length;
    }
    parts.push({
      kind: "clip",
      role: "slow",
      request: { ...ja(text, unitSpeed), form: { kind: "units", units: spoken.map(unit => unit.text), pauseMs: settings.unitPauseMs } },
      rate: 1,
      beats: spans,
      trim: true,
    });
  } else {
    const slowest = speedSource(model, "very-slow", prefs.slowing);
    const rate = technique === "slow-word-stretched" ? slowest.rate * stretchRate : slowest.rate;
    const spans = moraRanges(kana).map((range, index) => ({ beat: index, ...range }));
    parts.push({ kind: "clip", role: "slow", request: ja(kana, slowest.requestSpeed), rate, beats: spans, trim: true });
  }

  parts.push({ kind: "gap", ms: settings.naturalPauseMs, beats: [] });
  const naturalWord = ja(kana, "natural");
  if (settings.natural === "cut" && model?.alignment) {
    // The recording the learner hears for this sentence at their chosen speed, which is usually already on the device.
    const { requestSpeed } = speedSource(model, prefs.speed, prefs.slowing);
    parts.push({ kind: "cut", role: "natural", sentence: ja(sentence.text, requestSpeed), phrases: sentence.phrases, tokenId: word.id, fallback: naturalWord });
  } else {
    parts.push({ kind: "clip", role: "natural", request: naturalWord, rate: 1, beats: [], trim: true });
  }
  return { ok: true, plan: { kind: "articulation", wordId: word.id, technique, beats: beatCount, parts, basis } };
}

/** The recordings a plan needs, for prefetching and bounded-concurrency loading. */
export function articulationRequests(plan: ArticulationPlan): SpeechRequest[] {
  return plan.parts.flatMap(part => (part.kind === "clip" ? [part.request] : part.kind === "cut" ? [part.sentence] : []));
}
