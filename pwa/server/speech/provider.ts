import type { ModelInfo, ProviderInfo } from "../../shared/api.ts";
import type { SpeechSpeed } from "../../shared/audio/speech.ts";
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
   * The generation parameters that a speed resolves to for a model, part of the audio cache key. Undefined when the
   * model cannot generate that speed, in which case the client must use playback-rate adjustment instead.
   */
  params(model: string, speed: SpeechSpeed): Readonly<Record<string, unknown>> | undefined;
  /** The most the request can cost, reserved before it is sent. */
  estimate(request: SynthesisRequest): number;
  synthesize(request: SynthesisRequest): Promise<Synthesis>;
}

export function findModel(info: ProviderInfo, model: string): ModelInfo | undefined {
  return info.models.find(item => item.id === model);
}

/** Japanese speech rate assumptions used only to bound costs that depend on audio duration, in characters/second. */
export const slowestCharactersPerSecond: Record<SpeechSpeed, number> = { natural: 4, slow: 2.6, "very-slow": 1.6 };

export function decodeBase64(data: string) {
  return new Uint8Array(Buffer.from(data, "base64"));
}
