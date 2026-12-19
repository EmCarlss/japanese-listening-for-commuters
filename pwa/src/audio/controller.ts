import type { SpeechRequest } from "../../shared/audio/speech.ts";
import { characterTimes, leadIn, type TokenTiming, unitTiming } from "../../shared/audio/timing.ts";
import type { ArticulationPart, ArticulationPlan, BeatSpan } from "../lesson/articulation.ts";
import type { AudioPlan } from "../lesson/plan.ts";
import { type AudioEngine, type PlaybackHandle, SupersededError } from "./engines.ts";
import { type AudioLibrary, AudioUnavailableError, type LoadedAudio } from "./library.ts";

// Executes playback plans: loads the recording, maps its timing to the lesson's words, cuts a phrase out of a
// sentence recording when timing allows, and starts the right engine. Word articulation plans are sequences of
// recordings and silences, played one after another through the same engines. Only the most recent request plays:
// every new request, of either kind, supersedes the previous one, so sentence audio and word audio never overlap.

export type TimingStatus = "exact" | "mapped" | "none" | "unavailable";

/** When each beat of an articulation starts, in the playing recording's time. */
export type BeatTiming = { readonly beat: number; readonly start: number };

export type PlaybackState =
  /** completed: the last Japanese recording played to its end (not stopped or superseded). */
  | { readonly status: "idle"; readonly completed?: boolean }
  | { readonly status: "waiting"; readonly plan: AudioPlan; readonly iteration: number }
  | { readonly status: "loading"; readonly plan: AudioPlan | ArticulationPlan }
  | {
    readonly status: "articulating";
    readonly plan: ArticulationPlan;
    /** Index of the part being played. */
    readonly part: number;
    /** Null during a silence. */
    readonly handle: PlaybackHandle | null;
    /** Beat starts within the current recording when its timing is known; null otherwise. */
    readonly beatTimes: readonly BeatTiming[] | null;
    /** Beats the current part sounds as a whole: a single-unit recording or a silent beat. */
    readonly wholeBeats: readonly number[];
    readonly role: "slow" | "natural" | "pause";
  }
  | {
    readonly status: "playing";
    readonly iteration: number;
    readonly plan: AudioPlan;
    readonly handle: PlaybackHandle;
    /** Word timings in recording time, matching handle.position(). Null when timing is unavailable. */
    readonly tokens: readonly TokenTiming[] | null;
    readonly timing: TimingStatus;
    readonly timingReason?: string;
    readonly audio: LoadedAudio;
    readonly segment: { readonly start: number; readonly end: number } | null;
  }
  | { readonly status: "error"; readonly plan: AudioPlan | ArticulationPlan; readonly reason: "offline" | "failed"; readonly message: string };

export type LatencySample = { readonly tapToStartMs: number; readonly outputLatencyMs: number; readonly source: string; readonly engine: string };

export class PlaybackController {
  readonly #library: AudioLibrary;
  readonly #engines: { readonly webaudio: AudioEngine; readonly media: AudioEngine };
  readonly #preferred: () => "webaudio" | "media";
  #intent = 0;
  #cancelPause: (() => void) | undefined;
  #state: PlaybackState = { status: "idle" };
  readonly #listeners = new Set<(state: PlaybackState) => void>();
  readonly latency: LatencySample[] = [];

  constructor(library: AudioLibrary, engines: { webaudio: AudioEngine; media: AudioEngine }, preferred: () => "webaudio" | "media") {
    this.#library = library;
    this.#engines = engines;
    this.#preferred = preferred;
  }

  get state() {
    return this.#state;
  }

  get library() {
    return this.#library;
  }

  subscribe(listener: (state: PlaybackState) => void) {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #set(state: PlaybackState) {
    this.#state = state;
    for (const listener of this.#listeners) listener(state);
  }

  #engineFor(plan: AudioPlan) {
    return plan.rate !== 1 || this.#preferred() === "media" ? this.#engines.media : this.#engines.webaudio;
  }

  #interrupt() {
    this.#cancelPause?.();
    return ++this.#intent;
  }

  #pause(seconds: number) {
    return new Promise<void>(resolve => {
      const finish = () => {
        clearTimeout(timer);
        this.#cancelPause = undefined;
        resolve();
      };
      const timer = setTimeout(finish, seconds * 1000);
      this.#cancelPause = finish;
    });
  }

  stop() {
    this.#interrupt();
    this.#engines.webaudio.stop();
    this.#engines.media.stop();
    if (this.#state.status !== "idle") this.#set({ status: "idle" });
  }

  /**
   * Plays a plan. Call it directly from the tap handler: the engine is unlocked synchronously, inside the gesture,
   * before anything asynchronous happens.
   */
  async play(plan: AudioPlan, tapAt = performance.now(), repeat?: { playCount: number; pauseSeconds: number }) {
    const intent = this.#interrupt();
    const engine = this.#engineFor(plan);
    engine.unlock();
    this.#engines.webaudio.stop();
    this.#engines.media.stop();
    this.#set({ status: "loading", plan });
    const current = () => intent === this.#intent;
    try {
      let audio = await this.#library.load(plan.request);
      if (!current()) return;
      let phrases = plan.phrases;
      let cut = plan.cut;
      let timing: TimingStatus = "none";
      let timingReason: string | undefined;
      let tokens: TokenTiming[] | null = null;
      let segment: { start: number; end: number } | null = null;

      const mapped = async () => {
        if (!phrases || !audio.meta.alignment) return undefined;
        const duration = audio.meta.durationSec ?? (await engine.duration(audio));
        return unitTiming(phrases, audio.meta.alignment, duration);
      };

      let result = await mapped();
      if (cut !== null && (!result || !result.ok)) {
        // The phrase cannot be cut from this recording, so play a separately generated phrase instead.
        timingReason = result && !result.ok ? result.reason : undefined;
        if (!plan.fallback) throw new AudioUnavailableError("failed", "NO_PHRASE_AUDIO", "The phrase could not be cut from the sentence.");
        const phrase = phrases?.[cut];
        audio = await this.#library.load(plan.fallback);
        if (!current()) return;
        phrases = phrase ? [phrase] : null;
        cut = null;
        result = await mapped();
      }
      if (result?.ok) {
        timing = result.timing.status;
        if (cut !== null) {
          const span = result.timing.phrases[cut];
          const ids = new Set(phrases?.[cut]?.tokens.map(token => token.id));
          segment = { start: span.cutStart, end: span.cutEnd };
          tokens = result.timing.tokens.filter(token => ids.has(token.tokenId));
        } else {
          tokens = [...result.timing.tokens];
        }
      } else if (result && !result.ok) {
        timing = "unavailable";
        timingReason = result.reason;
      }
      if (plan.range) segment = { start: plan.range.start, end: plan.range.end };
      // Continue from a word, after the learner interrupted the unit to hear that word slowly.
      if (plan.startAtToken && tokens) {
        const from = tokens.find(token => token.tokenId === plan.startAtToken);
        if (from) segment = { start: Math.max(segment?.start ?? 0, from.start - leadIn), end: segment?.end ?? (audio.meta.durationSec ?? (await engine.duration(audio)) ?? from.end + 30) };
      }
      if (!current()) return;
      // Resolve and cut once. No new request, position change or learner action between plays.
      const count = plan.kind === "japanese" ? repeat?.playCount ?? 1 : 1;
      for (let iteration = 1; current(); iteration++) {
        const handle = await engine.play(audio, {
          offset: segment?.start ?? 0,
          ...(segment ? { duration: segment.end - segment.start } : {}),
          rate: plan.rate,
        });
        if (!current()) return;
        if (iteration === 1) {
          this.latency.push({
            tapToStartMs: handle.startedAt - tapAt,
            outputLatencyMs: handle.outputLatencyMs,
            source: this.#library.timings.at(-1)?.source ?? "unknown",
            engine: engine.kind,
          });
          if (this.latency.length > 100) this.latency.shift();
        }
        this.#set({ status: "playing", iteration, plan, handle, tokens, timing, ...(timingReason ? { timingReason } : {}), audio, segment });
        const reason = await handle.done;
        if (!current() || reason !== "ended") return;
        if (count !== 0 && iteration >= count) {
          this.#set({ status: "idle", completed: true });
          return;
        }
        this.#set({ status: "waiting", plan, iteration });
        if (current()) await this.#pause(repeat?.pauseSeconds ?? 2);
      }
    } catch (error) {
      if (error instanceof SupersededError || !current()) return;
      if (error instanceof AudioUnavailableError) {
        this.#set({ status: "error", plan, reason: error.reason, message: error.message });
        return;
      }
      this.#set({ status: "error", plan, reason: "failed", message: error instanceof Error ? error.message : "Playback failed." });
    }
  }

  /**
   * Plays a word articulation: the slow part, a pause and the natural word. Every recording is loaded (at most two
   * at a time, within the server's concurrency limit) and decoded before the first sound, so the pauses are the
   * plan's own and not loading delays.
   */
  async articulate(plan: ArticulationPlan, tapAt = performance.now()) {
    const intent = this.#interrupt();
    const stretched = plan.parts.some(part => (part.kind === "clip" && part.rate !== 1) || (part.kind === "cut" && (part.rate !== 1 || part.fallbackRate !== 1)));
    const engine = stretched || this.#preferred() === "media" ? this.#engines.media : this.#engines.webaudio;
    engine.unlock();
    this.#engines.webaudio.stop();
    this.#engines.media.stop();
    this.#set({ status: "loading", plan });
    const current = () => intent === this.#intent;
    try {
      const requests = uniqueRequests(plan.parts);
      const loaded = new Map<string, LoadedAudio>();
      await eachLimited(requests, 2, async request => {
        loaded.set(requestKey(request), await this.#library.load(request));
      });
      if (!current()) return;

      type Step =
        | { kind: "gap"; ms: number; beats: readonly number[] }
        | { kind: "sound"; role: "slow" | "natural"; audio: LoadedAudio; segment: { start: number; end: number } | null; rate: number; beatTimes: BeatTiming[] | null; wholeBeats: number[] };
      const steps: Step[] = [];
      for (const part of plan.parts) {
        if (part.kind === "gap") {
          steps.push({ kind: "gap", ms: part.ms, beats: part.beats });
          continue;
        }
        if (part.kind === "clip") {
          const audio = loaded.get(requestKey(part.request)) as LoadedAudio;
          steps.push({ kind: "sound", role: part.role, audio, segment: part.trim ? spokenSpan(audio) : null, rate: part.rate, ...beatsFor(part, audio) });
          continue;
        }
        const sentence = loaded.get(requestKey(part.sentence)) as LoadedAudio;
        const span = await this.#wordSpan(part, sentence, engine);
        if (!current()) return;
        if (span) {
          steps.push({ kind: "sound", role: part.role, audio: sentence, segment: span, rate: part.rate, beatTimes: null, wholeBeats: [] });
        } else {
          // The word cannot be located in the sentence recording, so the separately generated word is played.
          const audio = await this.#library.load(part.fallback);
          if (!current()) return;
          steps.push({ kind: "sound", role: part.role, audio, segment: spokenSpan(audio), rate: part.fallbackRate, beatTimes: null, wholeBeats: [] });
        }
      }
      await Promise.all(steps.flatMap(step => (step.kind === "sound" ? [engine.warm(step.audio)] : [])));
      if (!current()) return;

      let first = true;
      for (const [index, step] of steps.entries()) {
        if (step.kind === "gap") {
          this.#set({ status: "articulating", plan, part: index, handle: null, beatTimes: null, wholeBeats: step.beats, role: "pause" });
          await new Promise(resolve => setTimeout(resolve, step.ms));
          if (!current()) return;
          continue;
        }
        const handle = await engine.play(step.audio, {
          offset: step.segment?.start ?? 0,
          ...(step.segment ? { duration: step.segment.end - step.segment.start } : {}),
          rate: step.rate,
        });
        if (!current()) return;
        if (first) {
          first = false;
          this.latency.push({ tapToStartMs: handle.startedAt - tapAt, outputLatencyMs: handle.outputLatencyMs, source: this.#library.timings.at(-1)?.source ?? "unknown", engine: `${engine.kind}:articulation` });
          if (this.latency.length > 100) this.latency.shift();
        }
        this.#set({ status: "articulating", plan, part: index, handle, beatTimes: step.beatTimes, wholeBeats: step.wholeBeats, role: step.role });
        const reason = await handle.done;
        if (!current() || reason !== "ended") return;
      }
      if (current()) this.#set({ status: "idle" });
    } catch (error) {
      if (error instanceof SupersededError || !current()) return;
      if (error instanceof AudioUnavailableError) {
        this.#set({ status: "error", plan, reason: error.reason, message: error.message });
        return;
      }
      this.#set({ status: "error", plan, reason: "failed", message: error instanceof Error ? error.message : "Playback failed." });
    }
  }

  /** The word's span in a sentence recording, with a little air on both sides, or null when timing cannot place it. */
  async #wordSpan(part: Extract<ArticulationPart, { kind: "cut" }>, audio: LoadedAudio, engine: AudioEngine) {
    if (!audio.meta.alignment) return null;
    const duration = audio.meta.durationSec ?? (await engine.duration(audio));
    const result = unitTiming(part.phrases, audio.meta.alignment, duration);
    if (!result.ok) return null;
    const index = result.timing.tokens.findIndex(token => token.tokenId === part.tokenId);
    if (index === -1) return null;
    const token = result.timing.tokens[index];
    const previous = result.timing.tokens[index - 1];
    const next = result.timing.tokens[index + 1];
    // Never reach into the neighbouring words: stop halfway into the gap to them.
    const start = Math.max(previous ? (previous.end + token.start) / 2 : 0, token.start - 0.06);
    const end = Math.min(next ? (token.end + next.start) / 2 : result.timing.duration, token.end + 0.14);
    return end > start ? { start, end } : null;
  }
}

function requestKey(request: SpeechRequest) {
  return JSON.stringify([request.text, request.language, request.voice.provider, request.voice.model, request.voice.voice, request.speed, request.form ?? null, request.utterance ?? null]);
}

function uniqueRequests(parts: readonly ArticulationPart[]) {
  const seen = new Map<string, SpeechRequest>();
  for (const part of parts) {
    const request = part.kind === "clip" ? part.request : part.kind === "cut" ? part.sentence : undefined;
    if (request && !seen.has(requestKey(request))) seen.set(requestKey(request), request);
  }
  return [...seen.values()];
}

/** Runs work over items with at most `limit` running at once. */
async function eachLimited<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>) {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await work(items[next++]);
  });
  await Promise.all(runners);
}

/** The spoken part of a short recording, from its own timing: the provider's leading and trailing silence removed. */
function spokenSpan(audio: LoadedAudio): { start: number; end: number } | null {
  const alignment = audio.meta.alignment;
  if (!alignment || alignment.starts.length === 0) return null;
  const start = Math.max(0, alignment.starts[0] - 0.04);
  const end = Math.max(...alignment.ends) + 0.12;
  const limit = audio.meta.durationSec;
  return { start, end: limit !== undefined ? Math.min(limit, end) : end };
}

function beatsFor(part: Extract<ArticulationPart, { kind: "clip" }>, audio: LoadedAudio): { beatTimes: BeatTiming[] | null; wholeBeats: number[] } {
  const whole = part.beats.filter(beat => beat.from === -1).map(beat => beat.beat);
  const spans = part.beats.filter((beat): beat is BeatSpan => beat.from !== -1);
  if (spans.length === 0 || !audio.meta.alignment) return { beatTimes: null, wholeBeats: whole };
  const mapped = characterTimes(part.request.text, audio.meta.alignment);
  if (!mapped.ok) return { beatTimes: null, wholeBeats: whole };
  const times: BeatTiming[] = [];
  for (const span of spans) {
    const known = mapped.times.slice(span.from, span.to).filter((time): time is { start: number; end: number } => time !== undefined);
    if (known.length === 0) return { beatTimes: null, wholeBeats: whole };
    times.push({ beat: span.beat, start: Math.min(...known.map(time => time.start)) });
  }
  return { beatTimes: times.sort((a, b) => a.start - b.start), wholeBeats: whole };
}
