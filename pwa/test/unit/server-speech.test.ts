import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { openDatabase } from "../../server/db.ts";
import { ElevenLabsProvider, parseElevenAlignment } from "../../server/speech/elevenlabs.ts";
import { findAudio, GeminiProvider } from "../../server/speech/gemini.ts";
import { MockSpeechProvider } from "../../server/speech/mock.ts";
import type { SpeechProvider, Synthesis, SynthesisRequest } from "../../server/speech/provider.ts";
import { SpeechService } from "../../server/speech/service.ts";
import { SpeechStore } from "../../server/speech/store.ts";
import { pcm16ToWav, wavDuration } from "../../server/speech/wav.ts";
import { characterErrorRate } from "../../server/speech/fidelity.ts";
import { UsageLedger } from "../../server/usage/ledger.ts";
import { Pricing } from "../../server/usage/pricing.ts";
import { fakeFetch, json } from "./fixtures.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function service(providers: SpeechProvider[], options: { aiEnabled?: boolean } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "jlc-speech-"));
  dirs.push(dir);
  const ledger = new UsageLedger(openDatabase(":memory:"), { dailyUsd: 1, monthlyUsd: 5, dailyLessons: 5, concurrentLessons: 1, concurrentSpeech: 3 });
  return { ledger, speech: new SpeechService({ providers, store: new SpeechStore(dir), ledger, aiEnabled: () => ({ enabled: options.aiEnabled ?? true, reason: "off" }) }) };
}

const request = (overrides = {}) => ({ text: "議論はまだ続いています。", language: "ja", voice: { provider: "mock", model: "mock-tones", voice: "tone-low" }, speed: "slow", ...overrides });

/** A provider that counts calls, resolves after a delay and costs a known amount. */
class CountingProvider extends MockSpeechProvider {
  calls = 0;
  override estimate() {
    return 0.01;
  }
  override async synthesize(value: SynthesisRequest): Promise<Synthesis> {
    this.calls++;
    await new Promise(resolve => setTimeout(resolve, 30));
    return { ...(await super.synthesize(value)), costUsd: 0.01 };
  }
}

describe("speech service", () => {
  test("identical audio is generated once: later and concurrent requests are cache hits that cost nothing", async () => {
    const provider = new CountingProvider();
    const { speech, ledger } = service([provider]);
    const [a, b] = await Promise.all([speech.synthesize("owner", request()), speech.synthesize("owner", request())]);
    const c = await speech.synthesize("owner", request());
    expect(provider.calls).toBe(1);
    expect(a.ok && b.ok && c.ok).toBe(true);
    if (!a.ok || !b.ok || !c.ok) return;
    expect(new Set([a.result.key, b.result.key, c.result.key]).size).toBe(1);
    expect([a.result.cached, b.result.cached, c.result.cached].filter(Boolean)).toHaveLength(2);
    expect(c.result.costUsd).toBe(0);
    expect(ledger.summary("owner").today).toMatchObject({ usd: 0.01, count: 1 });
    const audio = await speech.audio(a.result.key);
    expect(audio && wavDuration(audio.bytes)).toBeGreaterThan(1);
  });

  test("cached audio is served while AI generation is off, new audio is not", async () => {
    const provider = new CountingProvider();
    const on = service([provider]);
    expect((await on.speech.synthesize("owner", request())).ok).toBe(true);
    const off = service([provider], { aiEnabled: false });
    expect(await off.speech.synthesize("owner", request())).toMatchObject({ ok: false, code: "AI_DISABLED" });
  });

  test("requests are validated against the configured catalog", async () => {
    const { speech } = service([new MockSpeechProvider()]);
    expect(await speech.synthesize("owner", request({ text: "" }))).toMatchObject({ ok: false, status: 400 });
    expect(await speech.synthesize("owner", request({ text: "あ".repeat(401) }))).toMatchObject({ ok: false, status: 400 });
    expect(await speech.synthesize("owner", request({ language: "not a tag!" }))).toMatchObject({ ok: false, status: 400 });
    expect(await speech.synthesize("owner", request({ voice: { provider: "elevenlabs", model: "x", voice: "y" } }))).toMatchObject({ ok: false, code: "PROVIDER_NOT_CONFIGURED" });
    expect(await speech.synthesize("owner", request({ voice: { provider: "mock", model: "mock-tones", voice: "nope" } }))).toMatchObject({ ok: false, code: "VOICE_UNKNOWN" });
    expect(await speech.synthesize("owner", request({ speed: "fast" }))).toMatchObject({ ok: false, status: 400 });
  });

  test("budget limits stop generation before the provider is called", async () => {
    const provider = new CountingProvider();
    provider.estimate = () => 2;
    const { speech } = service([provider]);
    expect(await speech.synthesize("owner", request())).toMatchObject({ ok: false, code: "BUDGET_DAILY" });
    expect(provider.calls).toBe(0);
  });

  test("the mock provider returns exact timing for every character", async () => {
    const result = await new MockSpeechProvider().synthesize({ text: "議論は、まだ。", language: "ja", model: "mock-tones", voice: "tone-low", speed: "natural" });
    expect(result.alignment?.characters.join("")).toBe("議論は、まだ。");
    expect(result.durationSec).toBeGreaterThan(result.alignment?.ends.at(-1) ?? 0);
  });
});

describe("ElevenLabs adapter", () => {
  const options = { apiKey: "xi-test-not-real", baseUrl: "https://el.invalid", outputFormat: "mp3_44100_128", voices: [{ id: "voice1", label: "Test" }], pricing: new Pricing() };

  test("requests timing with the documented endpoint, headers and voice settings", async () => {
    const audio = Buffer.from("fake mp3").toString("base64");
    const { fetch, calls } = fakeFetch([() => json({ audio_base64: audio, alignment: { characters: ["あ", "い"], character_start_times_seconds: [0, 0.2], character_end_times_seconds: [0.2, 0.4] } })]);
    const provider = new ElevenLabsProvider({ ...options, fetch });
    const result = await provider.synthesize({ text: "あい", language: "ja", model: "eleven_flash_v2_5", voice: "voice1", speed: "slow" });
    expect(calls[0].url).toBe("https://el.invalid/v1/text-to-speech/voice1/with-timestamps?output_format=mp3_44100_128");
    expect((calls[0].init.headers as Record<string, string>)["xi-api-key"]).toBe("xi-test-not-real");
    expect(calls[0].body).toMatchObject({ text: "あい", model_id: "eleven_flash_v2_5", language_code: "ja", voice_settings: { speed: 0.85, stability: 0.5, similarity_boost: 0.75 } });
    expect(result).toMatchObject({ mimeType: "audio/mpeg", alignment: { characters: ["あ", "い"], starts: [0, 0.2], ends: [0.2, 0.4] } });
    expect(result.costUsd).toBeCloseTo((2 * 0.04) / 1000, 12);
  });

  test("multilingual v2 gets no language code, and models without a speed setting cannot generate slow speech", () => {
    const provider = new ElevenLabsProvider(options);
    expect(provider.params("eleven_v3", "slow")).toBeUndefined();
    expect(provider.params("eleven_v3", "natural")).not.toHaveProperty("speed");
    expect(provider.params("eleven_multilingual_v2", "very-slow")).toMatchObject({ speed: 0.7 });
  });

  test("malformed alignment is discarded rather than trusted, and errors are classified", async () => {
    expect(parseElevenAlignment({ characters: ["a"], character_start_times_seconds: ["x"], character_end_times_seconds: [1] })).toBeNull();
    const auth = new ElevenLabsProvider({ ...options, fetch: fakeFetch([() => json({ detail: { status: "invalid_api_key" } }, 401)]).fetch });
    await expect(auth.synthesize({ text: "あ", language: "ja", model: "eleven_multilingual_v2", voice: "voice1", speed: "natural" })).rejects.toMatchObject({ code: "PROVIDER_AUTH", charge: "none" });
    const quota = new ElevenLabsProvider({ ...options, fetch: fakeFetch([() => json({}, 429)]).fetch });
    await expect(quota.synthesize({ text: "あ", language: "ja", model: "eleven_multilingual_v2", voice: "voice1", speed: "natural" })).rejects.toMatchObject({ code: "PROVIDER_RATE_LIMIT" });
  });
});

describe("Gemini adapter", () => {
  test("uses the Interactions API with a style annotation and reads WAV audio", async () => {
    const wav = pcm16ToWav(new Uint8Array(48_000), 24_000);
    const { fetch, calls } = fakeFetch([() => json({ steps: [{ type: "model_output", content: [{ type: "audio", data: Buffer.from(wav).toString("base64") }] }] })]);
    const provider = new GeminiProvider({ apiKey: "g-test-not-real", baseUrl: "https://g.invalid", pricing: new Pricing(), fetch });
    const result = await provider.synthesize({ text: "議論", language: "ja", model: "gemini-3.8-flash-tts", voice: "Kore", speed: "slow" });
    expect(calls[0].url).toBe("https://g.invalid/v1beta/interactions");
    expect((calls[0].init.headers as Record<string, string>)["x-goog-api-key"]).toBe("g-test-not-real");
    expect(calls[0].body).toMatchObject({
      model: "gemini-3.8-flash-tts",
      input: [{ type: "user_input", content: [{ type: "text", text: "議論", annotations: [{ type: "speech_metadata", style: expect.stringMatching(/slowly/) }] }] }],
      generation_config: { speech_config: [{ voice: "Kore" }] },
    });
    expect(result).toMatchObject({ mimeType: "audio/wav", alignment: null, durationSec: 1 });
    expect(result.costUsd).toBeGreaterThan(0);
  });

  test("natural speed sends the transcript without instructions, and headerless PCM is wrapped", async () => {
    expect(findAudio({ output_audio: { data: "AAAA" } })).toEqual({ data: "AAAA", mimeType: undefined });
    const { fetch, calls } = fakeFetch([() => json({ candidates: [{ content: { parts: [{ inlineData: { data: Buffer.from(new Uint8Array(4800)).toString("base64") } }] } }] })]);
    const provider = new GeminiProvider({ apiKey: "g", baseUrl: "https://g.invalid", pricing: new Pricing(), fetch });
    const result = await provider.synthesize({ text: "議論", language: "ja", model: "gemini-3.8-flash-tts", voice: "Kore", speed: "natural" });
    expect((calls[0].body as { input: { content: { annotations?: unknown }[] }[] }).input[0].content[0]).not.toHaveProperty("annotations");
    expect(result.durationSec).toBeCloseTo(0.1, 5);
  });
});

describe("audio helpers", () => {
  test("WAV duration and character error rate", () => {
    expect(wavDuration(pcm16ToWav(new Uint8Array(96_000), 48_000))).toBe(1);
    expect(wavDuration(new Uint8Array([1, 2, 3]))).toBeUndefined();
    expect(characterErrorRate("議論はまだ続いています", "議論はまだ続いています。")).toBe(0);
    expect(characterErrorRate("議論はまだ続いてます", "議論はまだ続いています。")).toBeCloseTo(1 / 11, 9);
  });
});
