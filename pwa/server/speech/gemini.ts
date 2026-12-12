import type { ProviderInfo } from "../../shared/api.ts";
import type { SpeechForm, SpeechSpeed } from "../../shared/audio/speech.ts";
import { httpError, networkError, ProviderError } from "../ai/provider-error.ts";
import type { Pricing } from "../usage/pricing.ts";
import { decodeBase64, slowestCharactersPerSecond, type SpeechProvider, type Synthesis, type SynthesisRequest } from "./provider.ts";
import { isWav, pcm16ToWav, wavDuration } from "./wav.ts";

// Gemini speech generation through the Interactions API (POST /v1beta/interactions), as documented on 2026-12-11.
// The text field is treated as a verbatim transcript; delivery is steered with a speech_metadata style annotation,
// which keeps instructions from being read aloud. Unary responses are WAV, 24 kHz mono 16-bit. Gemini returns no
// timing metadata, so word highlighting and phrase extraction are unavailable for this provider until a forced
// aligner is added; that limitation is reported, never estimated.

const styles: Record<SpeechSpeed, string | null> = {
  natural: null,
  slow: "speaking slowly and clearly, with careful articulation and natural Japanese intonation",
  "very-slow": "speaking very slowly and very clearly, articulating each word carefully while keeping natural Japanese pitch accent and long vowels",
};

// Units are sent separated by the Japanese comma, with a style asking for each to be spoken on its own. Whether
// Gemini then pronounces them correctly, rather than reading the commas or merging units, is for the lab to find out.
const unitStyle = "saying each of these Japanese syllables separately, very slowly and clearly, with a short pause after each one, without joining them into a word";

const voices = [
  ["Kore", "Firm"], ["Charon", "Informative"], ["Aoede", "Breezy"], ["Leda", "Youthful"], ["Puck", "Upbeat"],
  ["Iapetus", "Clear"], ["Erinome", "Clear"], ["Sulafat", "Warm"], ["Vindemiatrix", "Gentle"], ["Achernar", "Soft"],
  ["Schedar", "Even"], ["Gacrux", "Mature"], ["Rasalgethi", "Informative"], ["Despina", "Smooth"], ["Algieba", "Smooth"],
  ["Sadaltager", "Knowledgeable"], ["Achird", "Friendly"], ["Zephyr", "Bright"], ["Autonoe", "Bright"], ["Orus", "Firm"],
  ["Alnilam", "Firm"], ["Callirrhoe", "Easy-going"], ["Umbriel", "Easy-going"], ["Enceladus", "Breathy"], ["Fenrir", "Excitable"],
  ["Algenib", "Gravelly"], ["Laomedeia", "Upbeat"], ["Pulcherrima", "Forward"], ["Zubenelgenubi", "Casual"], ["Sadachbia", "Lively"],
] as const;

const modelIds = ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"] as const;

type Json = Record<string, unknown>;

/** Finds the base64 audio in an Interactions response, tolerating the SDK-style and legacy shapes. */
export function findAudio(body: Json): { data: string; mimeType?: string } | undefined {
  const steps = Array.isArray(body.steps) ? body.steps as Json[] : [];
  const fromSteps = steps
    .filter(step => step.type === undefined || step.type === "model_output")
    .flatMap(step => (Array.isArray(step.content) ? step.content as Json[] : []))
    .filter(part => part.type === "audio" && typeof part.data === "string");
  const last = fromSteps.at(-1);
  if (last) return { data: last.data as string, mimeType: typeof last.mime_type === "string" ? last.mime_type : undefined };
  const output = body.output_audio as Json | undefined;
  if (output && typeof output.data === "string") return { data: output.data, mimeType: typeof output.mime_type === "string" ? output.mime_type : undefined };
  const candidates = Array.isArray(body.candidates) ? body.candidates as Json[] : [];
  for (const candidate of candidates) {
    const parts = ((candidate.content as Json | undefined)?.parts as Json[] | undefined) ?? [];
    for (const part of parts) {
      const inline = part.inlineData as Json | undefined;
      if (inline && typeof inline.data === "string") return { data: inline.data, mimeType: typeof inline.mimeType === "string" ? inline.mimeType : undefined };
    }
  }
  return undefined;
}

export type GeminiOptions = { apiKey: string; baseUrl: string; pricing: Pricing; fetch?: typeof fetch; timeoutMs?: number };

export class GeminiProvider implements SpeechProvider {
  readonly info: ProviderInfo;
  readonly #options: GeminiOptions;

  constructor(options: GeminiOptions) {
    this.#options = options;
    this.info = {
      id: "gemini",
      label: "Google Gemini",
      mock: false,
      models: modelIds.map(id => ({
        id,
        label: id === "gemini-3.8-flash-tts" ? "Gemini 3.8 Flash TTS" : "Gemini 3.8 Flash-Lite TTS",
        generatedSpeeds: ["natural", "slow", "very-slow"],
        alignment: false,
        unitPauses: true,
        estimatedUsdPer1kChars: this.#perThousand(id),
        note: "Speaking style is directed in natural language. No timing data: no word highlighting or phrase extraction.",
      })),
      voices: voices.map(([id, character]) => ({ id, label: `${id} (${character})` })),
    };
  }

  #perThousand(model: string) {
    const seconds = 1000 / slowestCharactersPerSecond.slow;
    const pricing = this.#options.pricing;
    const audio = pricing.price(`gemini:${model}:audio_output`) ?? 0;
    const tokensPerSecond = pricing.price("gemini:audio_tokens_per_second") ?? 25;
    return Number(((seconds * tokensPerSecond * audio) / 1_000_000).toFixed(4));
  }

  params(model: string, speed: SpeechSpeed, form?: SpeechForm) {
    if (!(modelIds as readonly string[]).includes(model)) return undefined;
    if (form) return { style: unitStyle, mimeType: "audio/wav", separator: "、" };
    return { style: styles[speed], mimeType: "audio/wav" };
  }

  #cost(model: string, inputChars: number, seconds: number) {
    const pricing = this.#options.pricing;
    const audioTokens = seconds * pricing.require("gemini:audio_tokens_per_second");
    // Japanese text is close to one token per character; style text adds a little. This bounds input cost.
    const inputTokens = inputChars * 1.5 + 60;
    return (inputTokens * pricing.require(`gemini:${model}:input`) + audioTokens * pricing.require(`gemini:${model}:audio_output`)) / 1_000_000;
  }

  estimate(request: SynthesisRequest) {
    const characters = Array.from(request.text).length;
    return this.#cost(request.model, characters, characters / slowestCharactersPerSecond[request.speed] + 2);
  }

  async synthesize(request: SynthesisRequest): Promise<Synthesis> {
    const params = this.params(request.model, request.speed, request.form);
    if (!params) throw new ProviderError("Gemini", "MODEL_UNKNOWN", "Unknown Gemini speech model.", { charge: "none" });
    const text: Json = { type: "text", text: request.form ? request.form.units.join("、") : request.text };
    if (params.style) text.annotations = [{ type: "speech_metadata", style: params.style }];
    const body = {
      model: request.model,
      input: [{ type: "user_input", content: [text] }],
      response_format: { type: "audio", mime_type: params.mimeType },
      generation_config: { speech_config: [{ voice: request.voice }] },
    };
    const timeout = AbortSignal.timeout(this.#options.timeoutMs ?? 90_000);
    let response: Response;
    try {
      response = await (this.#options.fetch ?? fetch)(`${this.#options.baseUrl}/v1beta/interactions`, {
        method: "POST",
        headers: { "x-goog-api-key": this.#options.apiKey, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: request.signal ? AbortSignal.any([request.signal, timeout]) : timeout,
      });
    } catch (error) {
      throw networkError("Gemini", error);
    }
    if (!response.ok) throw await httpError("Gemini", response);
    const found = findAudio(await response.json() as Json);
    if (!found) throw new ProviderError("Gemini", "PROVIDER_FORMAT", "Gemini returned no audio.", { charge: "unknown" });
    let audio: Uint8Array = decodeBase64(found.data);
    // Earlier TTS models returned headerless 24 kHz PCM; wrap it so browsers can decode it.
    if (!isWav(audio)) audio = pcm16ToWav(audio, 24_000);
    const durationSec = wavDuration(audio);
    const costUsd = durationSec !== undefined ? this.#cost(request.model, Array.from(request.text).length, durationSec) : this.estimate(request);
    return { audio, mimeType: "audio/wav", alignment: null, durationSec, costUsd };
  }
}
