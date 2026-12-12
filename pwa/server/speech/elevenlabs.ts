import type { ModelInfo, ProviderInfo } from "../../shared/api.ts";
import type { SpeechForm, SpeechSpeed } from "../../shared/audio/speech.ts";
import type { CharAlignment } from "../../shared/audio/timing.ts";
import { httpError, networkError, ProviderError } from "../ai/provider-error.ts";
import type { Pricing } from "../usage/pricing.ts";
import { alignmentWithoutInsertions, decodeBase64, findModel, type SpeechProvider, type Synthesis, type SynthesisRequest } from "./provider.ts";
import { pcm16ToWav, wavDuration } from "./wav.ts";

// ElevenLabs text to speech with character timing: POST /v1/text-to-speech/{voice_id}/with-timestamps. The response
// carries the audio as base64 and an alignment whose characters are the original input text, which maps directly to
// the lesson's tokens. Request and response shapes follow the official API reference as read on 2026-12-11.
//
// Capability notes: the speed voice setting is documented in general but the product guide says it is unavailable
// for Eleven v3, and no page lists timestamp support per model. Models are therefore marked accordingly and the actual
// response decides whether alignment is present; nothing is assumed silently.

const speeds: Record<SpeechSpeed, number> = { natural: 1, slow: 0.85, "very-slow": 0.7 };

// breaks: whether the model is documented to honour <break time="…s" /> tags, used for units spoken with pauses.
// The ElevenLabs prompting guide lists break tags for the v2-generation models and not for Eleven v3, which uses audio
// tags instead; for v4 Turbo nothing is documented, so it is not assumed.
const models: readonly (ModelInfo & { speed: boolean; languageCode: boolean; breaks: boolean })[] = [
  {
    id: "eleven_multilingual_v2",
    label: "Multilingual v2",
    generatedSpeeds: ["natural", "slow", "very-slow"],
    alignment: true,
    estimatedUsdPer1kChars: 0.08,
    speed: true,
    languageCode: false,
    breaks: true,
    note: "Supports Japanese and the speed setting (0.7–1.2).",
  },
  {
    id: "eleven_flash_v2_5",
    label: "Flash v2.5",
    generatedSpeeds: ["natural", "slow", "very-slow"],
    alignment: true,
    estimatedUsdPer1kChars: 0.04,
    speed: true,
    languageCode: true,
    breaks: true,
    note: "Low latency and half price. Speed support on this model is not stated in the documentation; verify by listening.",
  },
  {
    id: "eleven_v3",
    label: "Eleven v3",
    generatedSpeeds: ["natural"],
    alignment: true,
    estimatedUsdPer1kChars: 0.08,
    speed: false,
    languageCode: true,
    breaks: false,
    note: "Most expressive. The speed setting is not available, so slower variants use playback-rate adjustment. Timestamp support unverified.",
  },
  {
    id: "eleven_v4_turbo",
    label: "Eleven v4 Turbo",
    generatedSpeeds: ["natural"],
    alignment: true,
    estimatedUsdPer1kChars: 0.04,
    speed: false,
    languageCode: true,
    breaks: false,
    note: "Newest low-latency model. Speed and timestamp support are not documented; verify before relying on them.",
  },
];

/** The ISO 639-1 language code ElevenLabs expects, from a BCP 47 tag. */
function languageCode(tag: string) {
  try {
    return new Intl.Locale(tag).language;
  } catch {
    return undefined;
  }
}

function mimeFor(format: string) {
  if (format.startsWith("mp3_")) return "audio/mpeg";
  if (format.startsWith("wav_")) return "audio/wav";
  if (format.startsWith("pcm_")) return "audio/wav";
  if (format.startsWith("opus_")) return "audio/ogg";
  return "application/octet-stream";
}

type TimestampResponse = {
  audio_base64?: unknown;
  alignment?: { characters?: unknown; character_start_times_seconds?: unknown; character_end_times_seconds?: unknown } | null;
};

/** Converts the ElevenLabs alignment object, rejecting malformed data rather than trusting it. */
export function parseElevenAlignment(value: TimestampResponse["alignment"]): CharAlignment | null {
  if (!value) return null;
  const { characters, character_start_times_seconds: starts, character_end_times_seconds: ends } = value;
  if (!Array.isArray(characters) || !Array.isArray(starts) || !Array.isArray(ends)) return null;
  if (!characters.every(item => typeof item === "string") || !starts.every(Number.isFinite) || !ends.every(Number.isFinite)) return null;
  return { characters: characters as string[], starts: starts as number[], ends: ends as number[] };
}

export type ElevenLabsOptions = {
  apiKey: string;
  baseUrl: string;
  outputFormat: string;
  voices: readonly { id: string; label: string }[];
  pricing: Pricing;
  fetch?: typeof fetch;
  timeoutMs?: number;
};

export class ElevenLabsProvider implements SpeechProvider {
  readonly info: ProviderInfo;
  readonly #options: ElevenLabsOptions;

  constructor(options: ElevenLabsOptions) {
    this.#options = options;
    this.info = {
      id: "elevenlabs",
      label: "ElevenLabs",
      mock: false,
      models: models.map(({ speed: _speed, languageCode: _code, breaks, ...model }) => ({
        ...model,
        unitPauses: breaks,
        estimatedUsdPer1kChars: options.pricing.price(`elevenlabs:${model.id}:1k_chars`) ?? model.estimatedUsdPer1kChars,
      })),
      voices: options.voices.length > 0
        ? options.voices
        : [{ id: "none", label: "No voices configured", note: "Set ELEVENLABS_VOICES to id:Label pairs of Japanese voices from your account." }],
    };
  }

  params(model: string, speed: SpeechSpeed, form?: SpeechForm) {
    const entry = models.find(item => item.id === model);
    if (!entry || !entry.generatedSpeeds.includes(speed)) return undefined;
    if (form && !entry.breaks) return undefined;
    return {
      ...(form ? { pauses: "break-tags" } : {}),
      outputFormat: this.#options.outputFormat,
      stability: 0.5,
      similarityBoost: 0.75,
      style: 0,
      speakerBoost: true,
      textNormalization: "auto",
      ...(entry.speed ? { speed: speeds[speed] } : {}),
    };
  }

  /**
   * The text sent to ElevenLabs: plain text, or units separated by break tags built here from validated kana. Angle
   * brackets in plain text become their full-width forms, so lesson text can never be read as control markup
   * (ElevenLabs interprets tags such as <break> in the text). Both are symbols, which timing ignores.
   */
  static input(request: Pick<SynthesisRequest, "text" | "form">) {
    if (!request.form) return { text: request.text.replaceAll("<", "＜").replaceAll(">", "＞"), separator: "" };
    const separator = `<break time="${(request.form.pauseMs / 1000).toFixed(2)}s" />`;
    return { text: request.form.units.join(separator), separator };
  }

  estimate(request: SynthesisRequest) {
    // Characters sent, including any break tags, so the reservation is never below what could be billed.
    return (Array.from(ElevenLabsProvider.input(request).text).length * this.#options.pricing.require(`elevenlabs:${request.model}:1k_chars`)) / 1000;
  }

  async synthesize(request: SynthesisRequest): Promise<Synthesis> {
    const entry = models.find(item => item.id === request.model);
    const params = this.params(request.model, request.speed, request.form);
    if (!entry || !params || !findModel(this.info, request.model)) {
      throw new ProviderError("ElevenLabs", "SPEED_UNSUPPORTED", "This model cannot generate that speed or form.", { charge: "none" });
    }
    const code = languageCode(request.language);
    const input = ElevenLabsProvider.input(request);
    const body = {
      text: input.text,
      model_id: request.model,
      ...(entry.languageCode && code ? { language_code: code } : {}),
      apply_text_normalization: "auto",
      voice_settings: {
        stability: params.stability,
        similarity_boost: params.similarityBoost,
        style: params.style,
        use_speaker_boost: params.speakerBoost,
        ...(entry.speed ? { speed: params.speed } : {}),
      },
    };
    const url = `${this.#options.baseUrl}/v1/text-to-speech/${encodeURIComponent(request.voice)}/with-timestamps?output_format=${encodeURIComponent(this.#options.outputFormat)}`;
    const timeout = AbortSignal.timeout(this.#options.timeoutMs ?? 60_000);
    let response: Response;
    try {
      response = await (this.#options.fetch ?? fetch)(url, {
        method: "POST",
        headers: { "xi-api-key": this.#options.apiKey, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
        signal: request.signal ? AbortSignal.any([request.signal, timeout]) : timeout,
      });
    } catch (error) {
      throw networkError("ElevenLabs", error);
    }
    if (!response.ok) throw await httpError("ElevenLabs", response);
    const data = await response.json() as TimestampResponse;
    if (typeof data.audio_base64 !== "string" || data.audio_base64.length === 0) {
      throw new ProviderError("ElevenLabs", "PROVIDER_FORMAT", "ElevenLabs returned no audio.", { charge: "unknown" });
    }
    let audio: Uint8Array = decodeBase64(data.audio_base64);
    const format = this.#options.outputFormat;
    if (format.startsWith("pcm_")) audio = pcm16ToWav(audio, Number(format.slice(4)) || 24_000);
    const parsed = parseElevenAlignment(data.alignment);
    const alignment = request.form ? alignmentWithoutInsertions(parsed, request.form.units, input.separator) : parsed;
    const mimeType = mimeFor(format);
    const durationSec = mimeType === "audio/wav" ? wavDuration(audio) : undefined;
    return { audio, mimeType, alignment, durationSec, costUsd: this.estimate(request) };
  }
}
