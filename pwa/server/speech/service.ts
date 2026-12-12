import type { ProviderInfo, SpeechResult } from "../../shared/api.ts";
import { normalizationVersion, speechInput } from "../../shared/audio/normalize.ts";
import { canonicalJson, sha256Hex, type SpeechForm, type SpeechRequest, speechKey, speechSpeeds, unitForm, type Utterance, utterances } from "../../shared/audio/speech.ts";
import { kanaOnly } from "../../shared/lesson/kana.ts";
import { ProviderError } from "../ai/provider-error.ts";
import { canonicalLanguage } from "../lesson/validate.ts";
import type { UsageLedger } from "../usage/ledger.ts";
import { UnknownPriceError } from "../usage/pricing.ts";
import { findModel, type SpeechProvider } from "./provider.ts";
import type { SpeechStore } from "./store.ts";

// Speech requests from the client: validation against the configured catalog, the audio cache, de-duplication of
// identical concurrent requests, cost reservation and provider errors. Cached audio is served even when AI generation
// is disabled, because replaying it costs nothing.

export const maxSpeechCharacters = 400;
const control = /[\u0000-\u001f\u007f]/u;

export type SpeechOutcome =
  | { ok: true; result: SpeechResult }
  | { ok: false; status: number; code: string; message: string };

export class SpeechService {
  readonly #providers: ReadonlyMap<string, SpeechProvider>;
  readonly #store: SpeechStore;
  readonly #ledger: UsageLedger;
  readonly #aiEnabled: () => { enabled: boolean; reason?: string };
  readonly #inFlight = new Map<string, Promise<SpeechOutcome>>();
  readonly #clock: () => number;

  constructor(options: {
    providers: readonly SpeechProvider[];
    store: SpeechStore;
    ledger: UsageLedger;
    aiEnabled: () => { enabled: boolean; reason?: string };
    clock?: () => number;
  }) {
    this.#providers = new Map(options.providers.map(provider => [provider.info.id, provider]));
    this.#store = options.store;
    this.#ledger = options.ledger;
    this.#aiEnabled = options.aiEnabled;
    this.#clock = options.clock ?? Date.now;
  }

  providers(): ProviderInfo[] {
    return [...this.#providers.values()].map(provider => provider.info);
  }

  /**
   * A version that changes whenever any provider's speed presets change, so clients re-resolve cached identities.
   * Unit-form presets (the mora-chant articulation) are deliberately not part of it: adding them would have changed
   * the version for every installed client and hidden their offline audio until reconnecting. Whoever changes a
   * unit-form preset must change this version too, for example by adding the unit presets here at that time.
   */
  async catalogVersion() {
    const presets = [...this.#providers.values()].map(provider => ({
      id: provider.info.id,
      models: provider.info.models.map(model => ({ id: model.id, speeds: speechSpeeds.map(speed => provider.params(model.id, speed) ?? null) })),
    }));
    return (await sha256Hex(canonicalJson(presets))).slice(0, 16);
  }

  /** Checks a client request against the catalog. Returns the normalized request or a reason. */
  parse(body: unknown): { ok: true; request: SpeechRequest; provider: SpeechProvider; params: Readonly<Record<string, unknown>> } | { ok: false; status: number; code: string; message: string } {
    const input = body as Partial<SpeechRequest> | undefined;
    const bad = (message: string, code = "BAD_REQUEST", status = 400) => ({ ok: false as const, status, code, message });
    if (!input || typeof input !== "object") return bad("Expected a speech request.");
    if (typeof input.text !== "string") return bad("text is required.");
    const text = input.text.normalize("NFC").trim();
    if (text.length === 0 || Array.from(text).length > maxSpeechCharacters) return bad(`text must have 1–${maxSpeechCharacters} characters.`);
    if (control.test(text)) return bad("text must not contain control characters.");
    const language = typeof input.language === "string" ? canonicalLanguage(input.language) : undefined;
    if (!language) return bad("language must be a BCP 47 language tag.");
    const voice = input.voice;
    if (!voice || typeof voice.provider !== "string" || typeof voice.model !== "string" || typeof voice.voice !== "string") {
      return bad("voice must name a provider, model and voice.");
    }
    if (!speechSpeeds.includes(input.speed as never)) return bad("speed must be natural, slow or very-slow.");
    let form: SpeechForm | undefined;
    if (input.form !== undefined) {
      const candidate = input.form as Partial<SpeechForm> | null;
      if (!candidate || candidate.kind !== "units" || !Array.isArray(candidate.units)) return bad("form must be a units form.");
      const units = candidate.units;
      if (units.length < 1 || units.length > unitForm.maxUnits) return bad(`form.units must have 1–${unitForm.maxUnits} units.`);
      if (!units.every(unit => typeof unit === "string" && kanaOnly.test(unit) && Array.from(unit).length <= unitForm.maxUnitLength)) {
        return bad(`form.units must be kana units of at most ${unitForm.maxUnitLength} characters.`);
      }
      const pauseMs = candidate.pauseMs;
      if (typeof pauseMs !== "number" || !Number.isInteger(pauseMs) || pauseMs < unitForm.minPauseMs || pauseMs > unitForm.maxPauseMs) {
        return bad(`form.pauseMs must be an integer from ${unitForm.minPauseMs} to ${unitForm.maxPauseMs}.`);
      }
      if (units.join("") !== text) return bad("text must equal the units joined.");
      form = { kind: "units", units: [...units], pauseMs };
    }
    if (input.utterance !== undefined && !utterances.includes(input.utterance as Utterance)) return bad("utterance must be sentence, phrase, word or verbatim.");
    const utterance = input.utterance === "sentence" ? undefined : input.utterance as Utterance | undefined;
    if (speechInput(text, language, utterance).text.length === 0) return bad("text has nothing to speak.");
    const provider = this.#providers.get(voice.provider);
    if (!provider) return bad(`The speech provider ${JSON.stringify(voice.provider)} is not configured.`, "PROVIDER_NOT_CONFIGURED");
    if (!findModel(provider.info, voice.model)) return bad(`Unknown model ${JSON.stringify(voice.model)}.`, "MODEL_UNKNOWN");
    if (!provider.info.voices.some(item => item.id === voice.voice) || voice.voice === "none") {
      return bad(`The voice ${JSON.stringify(voice.voice)} is not configured for ${provider.info.label}.`, "VOICE_UNKNOWN");
    }
    const request: SpeechRequest = {
      text,
      language,
      voice: { provider: voice.provider, model: voice.model, voice: voice.voice },
      speed: input.speed as SpeechRequest["speed"],
      ...(form ? { form } : {}),
      ...(utterance ? { utterance } : {}),
    };
    const params = provider.params(voice.model, request.speed, form);
    if (!params) {
      if (form) return bad("This model cannot speak separate units with pauses. Use another articulation technique.", "FORM_UNSUPPORTED");
      return bad("This model cannot generate that speed. Use playback-rate adjustment of natural speech instead.", "SPEED_UNSUPPORTED");
    }
    return { ok: true, request, provider, params };
  }

  async synthesize(owner: string, body: unknown): Promise<SpeechOutcome> {
    const parsed = this.parse(body);
    if (!parsed.ok) return parsed;
    const key = await speechKey(parsed.request, parsed.params);
    const stored = await this.#store.meta(key);
    if (stored) return { ok: true, result: { ...stored, cached: true, generationMs: 0, costUsd: 0 } };
    const running = this.#inFlight.get(key);
    if (running) {
      const outcome = await running;
      return outcome.ok ? { ok: true, result: { ...outcome.result, cached: true, costUsd: 0 } } : outcome;
    }
    const work = this.#generate(owner, key, parsed.request, parsed.provider).finally(() => this.#inFlight.delete(key));
    this.#inFlight.set(key, work);
    return work;
  }

  async #generate(owner: string, key: string, request: SpeechRequest, provider: SpeechProvider): Promise<SpeechOutcome> {
    const ai = this.#aiEnabled();
    if (!ai.enabled) return { ok: false, status: 403, code: "AI_DISABLED", message: ai.reason ?? "AI generation is disabled." };
    // The provider speaks the normalized text; the lesson text in the request is kept as it is.
    const input = speechInput(request.text, request.language, request.utterance);
    const synthesis = {
      text: input.text,
      language: request.language,
      model: request.voice.model,
      voice: request.voice.voice,
      speed: request.speed,
      ...(request.form ? { form: request.form } : {}),
    };
    let estimate: number;
    try {
      estimate = provider.estimate(synthesis);
    } catch (error) {
      if (error instanceof UnknownPriceError) return { ok: false, status: 503, code: "PRICE_UNKNOWN", message: error.message };
      throw error;
    }
    const reservation = this.#ledger.reserve({
      owner,
      kind: "speech",
      provider: provider.info.id,
      model: request.voice.model,
      estimateUsd: estimate,
      detail: `${Array.from(input.text).length} chars, ${request.speed}, ${request.language}${request.form ? `, ${request.form.units.length} units` : ""}`,
    });
    if (!reservation.ok) return { ok: false, status: reservation.code === "BUSY" ? 409 : 429, code: reservation.code, message: reservation.message };
    const started = performance.now();
    try {
      const result = await provider.synthesize(synthesis);
      const generationMs = Math.round(performance.now() - started);
      const meta = {
        key,
        mimeType: result.mimeType,
        bytes: result.audio.byteLength,
        ...(result.durationSec !== undefined ? { durationSec: result.durationSec } : {}),
        alignment: result.alignment,
        request,
        ...(input.changed ? { input: { text: input.text, normalization: normalizationVersion } } : {}),
        createdAt: new Date(this.#clock()).toISOString(),
        generationMs,
        costUsd: result.costUsd,
      };
      await this.#store.put(meta, result.audio);
      this.#ledger.settle(reservation.id, result.costUsd);
      return { ok: true, result: { ...meta, cached: false } };
    } catch (error) {
      if (error instanceof ProviderError) {
        this.#ledger.fail(reservation.id, error.charge === "none" ? 0 : null, error.code);
        return { ok: false, status: error.code === "PROVIDER_RATE_LIMIT" ? 429 : 502, code: error.code, message: error.message };
      }
      this.#ledger.fail(reservation.id, null, "INTERNAL");
      throw error;
    }
  }

  audio(key: string) {
    return this.#store.audio(key);
  }

  meta(key: string) {
    return this.#store.meta(key);
  }

  usage() {
    return this.#store.usage();
  }
}
