import { describe, expect, test } from "vitest";
import type { ModelInfo } from "../../shared/api.ts";
import { canonicalJson, requestIdentity, type SpeechRequest, speechKey } from "../../shared/audio/speech.ts";
import { locate, sentenceStart } from "../../shared/lesson/model.ts";
import { planFor, prefetchRequests, speedSource } from "../../src/lesson/plan.ts";
import { initialSession, reduceSession } from "../../src/lesson/session.ts";
import { lesson } from "./fixtures.ts";

const voice = { provider: "p", model: "m", voice: "v" };
const timed: ModelInfo = { id: "m", label: "m", generatedSpeeds: ["natural", "slow", "very-slow"], alignment: true, estimatedUsdPer1kChars: 0 };
const untimed: ModelInfo = { ...timed, alignment: false };
const naturalOnly: ModelInfo = { ...timed, generatedSpeeds: ["natural"] };
const prefs = { speed: "slow", slowing: "generated", phraseAudio: "auto" } as const;

describe("speech cache keys", () => {
  const request: SpeechRequest = { text: "議論はまだ続いています。", language: "ja", voice, speed: "slow" };
  test("keys are stable and canonical", async () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 3, c: undefined }] })).toBe('{"a":[2,{"d":3}],"b":1}');
    expect(await speechKey(request, { speed: 0.85 })).toBe(await speechKey({ ...request }, { speed: 0.85 }));
    expect(await speechKey(request, { speed: 0.85 })).toMatch(/^[0-9a-f]{64}$/u);
  });
  test("every generation dimension changes the key", async () => {
    const base = await speechKey(request, { speed: 0.85 });
    const variants = await Promise.all([
      speechKey({ ...request, text: "議論は続いています。" }, { speed: 0.85 }),
      speechKey({ ...request, speed: "very-slow" }, { speed: 0.85 }),
      speechKey({ ...request, voice: { ...voice, voice: "w" } }, { speed: 0.85 }),
      speechKey({ ...request, voice: { ...voice, model: "n" } }, { speed: 0.85 }),
      speechKey({ ...request, language: "sv" }, { speed: 0.85 }),
      speechKey(request, { speed: 0.8 }),
    ]);
    expect(new Set([base, ...variants]).size).toBe(7);
    expect(await requestIdentity(request, "v1")).not.toBe(await requestIdentity(request, "v2"));
  });
});

describe("playback plans", () => {
  const value = lesson(3);
  const multi = value.sentences.findIndex(sentence => sentence.phrases.length > 1);
  const step = sentenceStart(value, multi) + 1;
  const { sentence, phrase } = locate(value, step);

  test("phrase mode cuts the phrase from the sentence recording when the voice gives timing", () => {
    const plan = planFor({ lesson: value, step, mode: "phrase", action: "play", prefs, voice, model: timed });
    expect(plan).toMatchObject({ kind: "japanese", request: { text: sentence.text, speed: "slow", language: "ja" }, cut: 1, rate: 1 });
    expect(plan.fallback?.text).toBe(phrase.text);
  });

  test("without timing, or when asked, phrases are generated separately", () => {
    expect(planFor({ lesson: value, step, mode: "phrase", action: "play", prefs, voice, model: untimed })).toMatchObject({ request: { text: phrase.text }, cut: null });
    expect(planFor({ lesson: value, step, mode: "phrase", action: "play", prefs: { ...prefs, phraseAudio: "separate" }, voice, model: timed })).toMatchObject({ request: { text: phrase.text }, cut: null });
  });

  test("each action selects its unit and speed deterministically", () => {
    expect(planFor({ lesson: value, step, mode: "phrase", action: "very-slow", prefs, voice, model: timed }).request.speed).toBe("very-slow");
    expect(planFor({ lesson: value, step, mode: "phrase", action: "sentence", prefs, voice, model: timed })).toMatchObject({ request: { text: sentence.text }, cut: null });
    expect(planFor({ lesson: value, step, mode: "sentence", action: "natural", prefs, voice, model: timed }).request).toMatchObject({ text: sentence.text, speed: "natural" });
  });

  test("translations speak only the existing translation, in the support language, at natural speed", () => {
    expect(planFor({ lesson: value, step, mode: "phrase", action: "translation", prefs, voice, model: timed })).toMatchObject({
      kind: "translation", request: { text: phrase.translation, language: "en", speed: "natural" }, phrases: null,
    });
    expect(planFor({ lesson: value, step, mode: "sentence", action: "translation", prefs, voice, model: timed }).request.text).toBe(sentence.translation);
  });

  test("generated slowness and pitch-preserving playback rate are distinct", () => {
    expect(speedSource(timed, "slow", "generated")).toEqual({ requestSpeed: "slow", rate: 1 });
    expect(speedSource(timed, "slow", "rate")).toEqual({ requestSpeed: "natural", rate: 0.8 });
    expect(speedSource(naturalOnly, "very-slow", "generated")).toEqual({ requestSpeed: "natural", rate: 0.65 });
  });

  test("prefetching loads the current and next sentence recordings, not the whole lesson", () => {
    const requests = prefetchRequests({ lesson: value, step: 0, mode: "phrase", prefs, voice, model: timed, sentencesAhead: 1 });
    expect(requests.map(request => request.text)).toEqual([value.sentences[0].text, value.sentences[1].text]);
    const separate = prefetchRequests({ lesson: value, step: 0, mode: "phrase", prefs, voice, model: untimed, sentencesAhead: 0 });
    expect(separate.map(request => request.text)).toEqual(value.sentences[0].phrases.map(item => item.text));
  });
});

describe("session state", () => {
  const value = lesson(3);
  test("switching modes keeps the position, clears the selection and hides the translation", () => {
    let state = initialSession(value);
    state = reduceSession(value, state, { type: "move", direction: 1 });
    state = reduceSession(value, state, { type: "translation" });
    state = reduceSession(value, state, { type: "target", wordId: "s1p2w1" });
    const switched = reduceSession(value, state, { type: "mode", mode: "sentence" });
    expect(switched).toMatchObject({ step: 1, mode: "sentence", translationShown: false, selectedWordId: undefined });
  });

  test("navigation clears the selection and stops at the lesson boundaries", () => {
    let state = initialSession(value, { step: 0, mode: "phrase" });
    expect(reduceSession(value, state, { type: "move", direction: -1 })).toBe(state);
    state = reduceSession(value, { ...state, selectedWordId: "x" }, { type: "move", direction: 1 });
    expect(state.selectedWordId).toBeUndefined();
    expect(initialSession(value, { step: 9999, mode: "nonsense" })).toMatchObject({ mode: "phrase" });
  });
});
