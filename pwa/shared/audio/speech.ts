// Speech request identity, shared by the client and the server. Audio is content-addressed: the same text, language,
// voice, speed and generation parameters always produce the same key, so identical audio is generated once and
// reused, in the browser and on the server.

/**
 * Speaking speed. natural is normal native speech. slow and very-slow are generated as deliberately slower speech
 * by the provider, which is different from playing natural speech at a lower playback rate.
 */
export type SpeechSpeed = "natural" | "slow" | "very-slow";
export const speechSpeeds = ["natural", "slow", "very-slow"] as const satisfies readonly SpeechSpeed[];

/** A voice: provider, model and the provider's voice identifier. */
export type VoiceRef = { readonly provider: string; readonly model: string; readonly voice: string };

export type SpeechRequest = {
  readonly text: string;
  /** BCP 47 code of the spoken language, ja for lesson Japanese. */
  readonly language: string;
  readonly voice: VoiceRef;
  readonly speed: SpeechSpeed;
};

/** Version of the key derivation. Changing how keys are formed must change this. */
export const speechKeyVersion = 1;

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
  }));
}

export function sameVoice(a: VoiceRef | undefined, b: VoiceRef | undefined) {
  return !!a && !!b && a.provider === b.provider && a.model === b.model && a.voice === b.voice;
}
