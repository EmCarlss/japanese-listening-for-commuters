import type { ModelInfo, ProviderInfo } from "../../shared/api.ts";
import type { SpeechForm, SpeechSpeed } from "../../shared/audio/speech.ts";
import type { CharAlignment } from "../../shared/audio/timing.ts";

// The provider-independent speech interface. The lesson interface, navigation and audio cache depend only on this:
// a provider turns text, a language, a model, a voice and a speed into audio, optionally with character timing.
// Adding a provider means implementing this interface and registering it; nothing else changes.

export type SynthesisRequest = {
  readonly text: string;
  readonly language: string;
  readonly model: string;
  readonly voice: string;
  readonly speed: SpeechSpeed;
  /** A structured utterance (kana units with pauses). Providers that cannot express it refuse it in params(). */
  readonly form?: SpeechForm;
  readonly signal?: AbortSignal;
};

export type Synthesis = {
  readonly audio: Uint8Array;
  readonly mimeType: string;
  /** Character timing for the request text, or null when the provider gave none. */
  readonly alignment: CharAlignment | null;
  readonly durationSec?: number;
  readonly costUsd: number;
};

export interface SpeechProvider {
  readonly info: ProviderInfo;
  /**
   * The generation parameters that a speed (and form, when given) resolves to for a model, part of the audio cache
   * key. Undefined when the model cannot generate that speed or form, in which case the request is refused rather
   * than approximated.
   */
  params(model: string, speed: SpeechSpeed, form?: SpeechForm): Readonly<Record<string, unknown>> | undefined;
  /** The most the request can cost, reserved before it is sent. */
  estimate(request: SynthesisRequest): number;
  synthesize(request: SynthesisRequest): Promise<Synthesis>;
}

export function findModel(info: ProviderInfo, model: string): ModelInfo | undefined {
  return info.models.find(item => item.id === model);
}

/** Japanese speech rate assumptions used only to bound costs that depend on audio duration, in characters/second. */
export const slowestCharactersPerSecond: Record<SpeechSpeed, number> = { natural: 4, slow: 2.6, "very-slow": 1.6 };

/**
 * Removes the markup a provider adapter inserted between units from a character alignment, so that timing refers to
 * the units' own characters. Returns null when the provider's characters are neither the sent text nor the units
 * alone: timing is then reported as unavailable rather than guessed.
 */
export function alignmentWithoutInsertions(alignment: CharAlignment | null, units: readonly string[], separator: string): CharAlignment | null {
  if (!alignment) return null;
  const sent = units.join(separator);
  const joined = alignment.characters.join("");
  if (joined === units.join("")) return alignment;
  if (joined !== sent) return null;
  // Expand to one entry per code point, then keep the characters that belong to units.
  const characters: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  const expanded = alignment.characters.flatMap((entry, index) => Array.from(entry).map(char => ({ char, start: alignment.starts[index], end: alignment.ends[index] })));
  let offset = 0;
  const separatorLength = Array.from(separator).length;
  units.forEach((unit, index) => {
    for (const _ of Array.from(unit)) {
      const item = expanded[offset++];
      characters.push(item.char);
      starts.push(item.start);
      ends.push(item.end);
    }
    if (index < units.length - 1) offset += separatorLength;
  });
  return { characters, starts, ends };
}

export function decodeBase64(data: string) {
  return new Uint8Array(Buffer.from(data, "base64"));
}
