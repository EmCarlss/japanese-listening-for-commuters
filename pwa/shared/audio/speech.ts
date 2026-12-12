// Speech request identity, shared by the client and the server. Audio is content-addressed: the same text, language,
// voice, speed and generation parameters always produce the same key, so identical audio is generated once and
// reused, in the browser and on the server.

import { normalizationVersion, speechInput } from "./normalize.ts";

/**
 * Speaking speed. natural is normal native speech. slow and very-slow are generated as deliberately slower speech
 * by the provider, which is different from playing natural speech at a lower playback rate.
 */
export type SpeechSpeed = "natural" | "slow" | "very-slow";
export const speechSpeeds = ["natural", "slow", "very-slow"] as const satisfies readonly SpeechSpeed[];

/** A voice: provider, model and the provider's voice identifier. */
export type VoiceRef = { readonly provider: string; readonly model: string; readonly voice: string };

/**
 * A structured utterance instead of plain text. units: kana units spoken separately with a pause between them, for
 * the mora-chant articulation technique. The server, not the client, turns units into the provider's own pause markup,
 * so no client text is ever passed to a provider as markup. The request's text must equal the units joined.
 */
export type SpeechForm = { readonly kind: "units"; readonly units: readonly string[]; readonly pauseMs: number };

/**
 * What a recording is, which decides how its text is normalized for the provider (shared/audio/normalize.ts):
 * a complete sentence (the default), a phrase generated on its own, or an isolated word. verbatim sends the text
 * exactly as written, for comparisons in the speech lab.
 */
export type Utterance = "sentence" | "phrase" | "word" | "verbatim";
export const utterances = ["sentence", "phrase", "word", "verbatim"] as const satisfies readonly Utterance[];

export type SpeechRequest = {
  readonly text: string;
  /** BCP 47 code of the spoken language, ja for lesson Japanese. */
  readonly language: string;
  readonly voice: VoiceRef;
  readonly speed: SpeechSpeed;
  /** Absent for ordinary text. Part of the cache key when present; absent keys are unchanged from before. */
  readonly form?: SpeechForm;
  /** Absent for a complete sentence. */
  readonly utterance?: Utterance;
};

export const unitForm = { maxUnits: 40, maxUnitLength: 4, minPauseMs: 100, maxPauseMs: 2000 } as const;

/** Version of the key derivation. Changing how keys are formed must change this. */
export const speechKeyVersion = 1;

/**
 * The normalized provider text, part of the key only when normalization changed the text. A recording whose text
 * normalization leaves alone keeps the key it always had, so audio already on devices and on the server stays valid.
 * A recording whose text it changes gets a new key, so audio generated from the unnormalized text (possibly with
 * punctuation read aloud) is never served for it again.
 */
function inputIdentity(request: SpeechRequest) {
  const input = speechInput(request.text.normalize("NFC"), request.language, request.utterance);
  return input.changed ? { text: input.text, normalization: normalizationVersion } : undefined;
}

/** JSON with object keys in sorted order, so that equal values always serialize identically. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
}

export async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The cache key of generated audio. `params` are the provider parameters the server resolved for the speed and
 * voice (for example a numeric speed, a style instruction or an output format), so that changing any of them
 * produces new audio instead of reusing the old.
 */
export function speechKey(request: SpeechRequest, params: Readonly<Record<string, unknown>>) {
  return sha256Hex(canonicalJson({
    v: speechKeyVersion,
    text: request.text.normalize("NFC"),
    language: request.language,
    provider: request.voice.provider,
    model: request.voice.model,
    voice: request.voice.voice,
    speed: request.speed,
    form: request.form,
    input: inputIdentity(request),
    params,
  }));
}

/**
 * The client's lookup identity for a request under one catalog version. It lets previously generated audio be found
 * offline without asking the server for the resolved parameters. A new catalog version, issued when the server's
 * presets change, makes the client ask again.
 */
export function requestIdentity(request: SpeechRequest, catalogVersion: string) {
  return sha256Hex(canonicalJson({
    v: speechKeyVersion,
    catalog: catalogVersion,
    text: request.text.normalize("NFC"),
    language: request.language,
    voice: request.voice,
    speed: request.speed,
    form: request.form,
    input: inputIdentity(request),
  }));
}

export function sameVoice(a: VoiceRef | undefined, b: VoiceRef | undefined) {
  return !!a && !!b && a.provider === b.provider && a.model === b.model && a.voice === b.voice;
}
