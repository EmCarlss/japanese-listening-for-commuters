import { type TokenTiming, unitTiming } from "../../shared/audio/timing.ts";
import type { AudioPlan } from "../lesson/plan.ts";
import { type AudioEngine, type PlaybackHandle, SupersededError } from "./engines.ts";
import { type AudioLibrary, AudioUnavailableError, type LoadedAudio } from "./library.ts";

// Executes playback plans: loads the recording, maps its timing to the lesson's words, cuts a phrase out of a
// sentence recording when timing allows, and starts the right engine. Only the most recent request plays.

export type TimingStatus = "exact" | "mapped" | "none" | "unavailable";

export type PlaybackState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly plan: AudioPlan }
  | {
    readonly status: "playing";
    readonly plan: AudioPlan;
    readonly handle: PlaybackHandle;
    /** Word timings in recording time, matching handle.position(). Null when timing is unavailable. */
    readonly tokens: readonly TokenTiming[] | null;
    readonly timing: TimingStatus;
    readonly timingReason?: string;
    readonly audio: LoadedAudio;
    readonly segment: { readonly start: number; readonly end: number } | null;
  }
  | { readonly status: "error"; readonly plan: AudioPlan; readonly reason: "offline" | "failed"; readonly message: string };

export type LatencySample = { readonly tapToStartMs: number; readonly outputLatencyMs: number; readonly source: string; readonly engine: string };

export class PlaybackController {
  readonly #library: AudioLibrary;
  readonly #engines: { readonly webaudio: AudioEngine; readonly media: AudioEngine };
  readonly #preferred: () => "webaudio" | "media";
  #intent = 0;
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

  stop() {
    this.#intent++;
    this.#engines.webaudio.stop();
    this.#engines.media.stop();
    if (this.#state.status !== "idle") this.#set({ status: "idle" });
  }

  /**
   * Plays a plan. Call it directly from the tap handler: the engine is unlocked synchronously, inside the gesture,
   * before anything asynchronous happens.
   */
  async play(plan: AudioPlan, tapAt = performance.now()) {
    const intent = ++this.#intent;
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
      if (!current()) return;
      const handle = await engine.play(audio, {
        offset: segment?.start ?? 0,
        ...(segment ? { duration: segment.end - segment.start } : {}),
        rate: plan.rate,
      });
      if (!current()) return;
      this.latency.push({
        tapToStartMs: handle.startedAt - tapAt,
        outputLatencyMs: handle.outputLatencyMs,
        source: this.#library.timings.at(-1)?.source ?? "unknown",
        engine: engine.kind,
      });
      if (this.latency.length > 100) this.latency.shift();
      this.#set({ status: "playing", plan, handle, tokens, timing, ...(timingReason ? { timingReason } : {}), audio, segment });
      const reason = await handle.done;
      if (current() && reason === "ended") this.#set({ status: "idle" });
    } catch (error) {
      if (error instanceof SupersededError || !current()) return;
      if (error instanceof AudioUnavailableError) {
        this.#set({ status: "error", plan, reason: error.reason, message: error.message });
        return;
      }
      this.#set({ status: "error", plan, reason: "failed", message: error instanceof Error ? error.message : "Playback failed." });
    }
  }
}
