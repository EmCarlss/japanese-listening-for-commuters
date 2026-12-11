import { describe, expect, test } from "vitest";
import type { SpeechResult } from "../../shared/api.ts";
import type { SpeechRequest } from "../../shared/audio/speech.ts";
import { PlaybackController, type PlaybackState } from "../../src/audio/controller.ts";
import type { AudioEngine, PlaybackHandle, PlayOptions } from "../../src/audio/engines.ts";
import { AudioUnavailableError, type AudioLibrary, type LoadedAudio } from "../../src/audio/library.ts";
import type { AudioPlan } from "../../src/lesson/plan.ts";
import { lesson } from "./fixtures.ts";

// The controller's guarantees, with fake engines and a fake library: only the latest request plays, nothing
// overlaps, phrases are cut from sentence recordings when timing maps and generated separately when it does not.

class FakeEngine implements AudioEngine {
  readonly kind: "webaudio" | "media";
  readonly pitchPreservingRate: boolean;
  readonly played: { key: string; options: PlayOptions }[] = [];
  stops = 0;
  unlocks = 0;
  #end?: (reason: "ended" | "stopped") => void;
  constructor(kind: "webaudio" | "media") {
    this.kind = kind;
    this.pitchPreservingRate = kind === "media";
  }
  unlock() {
    this.unlocks++;
  }
  async warm() {}
  async duration(audio: LoadedAudio) {
    return audio.meta.durationSec;
  }
  async play(audio: LoadedAudio, options: PlayOptions): Promise<PlaybackHandle> {
    this.played.push({ key: audio.key, options });
    return { position: () => options.offset, done: new Promise(resolve => (this.#end = resolve)), startedAt: performance.now(), outputLatencyMs: 0 };
  }
  stop() {
    this.stops++;
    this.#end?.("stopped");
  }
  finish() {
    this.#end?.("ended");
  }
}

function audioFor(request: SpeechRequest, alignment: boolean): LoadedAudio {
  const characters = Array.from(request.text);
  const meta: SpeechResult = {
    key: request.text,
    mimeType: "audio/wav",
    bytes: 1,
    durationSec: characters.length * 0.1 + 0.5,
    alignment: alignment ? { characters, starts: characters.map((_, index) => 0.2 + index * 0.1), ends: characters.map((_, index) => 0.3 + index * 0.1) } : null,
    request,
    cached: true,
    generationMs: 0,
    costUsd: 0,
    createdAt: "",
  };
  return { key: request.text, meta, bytes: new ArrayBuffer(1) };
}

function setup(options: { delays?: Record<string, number>; alignment?: boolean; fail?: string } = {}) {
  const loads: string[] = [];
  const library = {
    timings: [],
    async load(request: SpeechRequest) {
      loads.push(request.text);
      await new Promise(resolve => setTimeout(resolve, options.delays?.[request.text] ?? 0));
      if (options.fail === request.text) throw new AudioUnavailableError("offline", "OFFLINE", "offline");
      return audioFor(request, options.alignment ?? true);
    },
  } as unknown as AudioLibrary;
  const webaudio = new FakeEngine("webaudio");
  const media = new FakeEngine("media");
  const controller = new PlaybackController(library, { webaudio, media }, () => "webaudio");
  const states: PlaybackState["status"][] = [];
  controller.subscribe(state => states.push(state.status));
  return { controller, webaudio, media, loads, states };
}

const value = lesson(3);
const sentence = value.sentences[0];
const voice = { provider: "p", model: "m", voice: "v" };
const plan = (text: string, overrides: Partial<AudioPlan> = {}): AudioPlan => ({
  kind: "japanese",
  request: { text, language: "ja", voice, speed: "slow" },
  phrases: null,
  cut: null,
  fallback: null,
  rate: 1,
  speed: "slow",
  ...overrides,
});
const settle = () => new Promise(resolve => setTimeout(resolve, 40));

describe("playback controller", () => {
  test("rapid requests play only the most recent one, even when earlier audio arrives later", async () => {
    const { controller, webaudio } = setup({ delays: { first: 30, second: 10, third: 0 } });
    void controller.play(plan("first"));
    void controller.play(plan("second"));
    void controller.play(plan("third"));
    await settle();
    expect(webaudio.played.map(item => item.key)).toEqual(["third"]);
  });

  test("every request unlocks the engine synchronously and stops what is playing", async () => {
    const { controller, webaudio } = setup();
    void controller.play(plan("a"));
    expect(webaudio.unlocks).toBe(1);
    await settle();
    const stopsBefore = webaudio.stops;
    void controller.play(plan("b"));
    expect(webaudio.stops).toBeGreaterThan(stopsBefore);
  });

  test("stop during loading cancels playback", async () => {
    const { controller, webaudio } = setup({ delays: { slow: 30 } });
    void controller.play(plan("slow"));
    controller.stop();
    await settle();
    expect(webaudio.played).toHaveLength(0);
    expect(controller.state.status).toBe("idle");
  });

  test("a phrase is cut from the sentence recording at the computed boundaries, with its words timed", async () => {
    const { controller, webaudio } = setup();
    void controller.play(plan(sentence.text, { phrases: sentence.phrases, cut: 1, fallback: { text: sentence.phrases[1].text, language: "ja", voice, speed: "slow" } }));
    await settle();
    const [played] = webaudio.played;
    expect(played.key).toBe(sentence.text);
    expect(played.options.offset).toBeGreaterThan(0);
    expect(played.options.duration).toBeGreaterThan(0);
    const state = controller.state;
    expect(state.status === "playing" && state.tokens?.map(token => token.tokenId)).toEqual(sentence.phrases[1].tokens.filter(token => token.kind === "word").map(token => token.id));
  });

  test("without timing the separately generated phrase plays instead, and timing is reported as missing", async () => {
    const { controller, webaudio } = setup({ alignment: false });
    const phrase = sentence.phrases[1];
    void controller.play(plan(sentence.text, { phrases: sentence.phrases, cut: 1, fallback: { text: phrase.text, language: "ja", voice, speed: "slow" } }));
    await settle();
    expect(webaudio.played.map(item => item.key)).toEqual([phrase.text]);
    expect(webaudio.played[0].options.offset).toBe(0);
    const state = controller.state;
    expect(state.status === "playing" && state.tokens).toBeNull();
  });

  test("slowed playback uses the pitch-preserving media engine", async () => {
    const { controller, webaudio, media } = setup();
    void controller.play(plan("slowed", { rate: 0.8 }));
    await settle();
    expect(media.played).toHaveLength(1);
    expect(media.played[0].options.rate).toBe(0.8);
    expect(webaudio.played).toHaveLength(0);
  });

  test("audio that is not on the device while offline is reported, not skipped", async () => {
    const { controller } = setup({ fail: "missing" });
    void controller.play(plan("missing"));
    await settle();
    expect(controller.state).toMatchObject({ status: "error", reason: "offline" });
  });

  test("playback returns to idle when the audio ends and records start latency", async () => {
    const { controller, webaudio, states } = setup();
    void controller.play(plan("done"));
    await settle();
    webaudio.finish();
    await settle();
    expect(states).toEqual(["loading", "playing", "idle"]);
    expect(controller.latency).toHaveLength(1);
  });
});
