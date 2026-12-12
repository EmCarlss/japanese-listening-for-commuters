import type { LoadedAudio } from "./library.ts";

// Two playback engines behind one interface.
//
// WebAudioEngine decodes audio once into memory and starts it on the audio clock: sample-accurate cuts of a
// sentence recording into phrases, near-zero start latency for decoded audio, and AudioContext time as the
// authoritative clock for word highlighting. Its playbackRate changes pitch, so it only plays at rate 1.
//
// MediaElementEngine plays through a single HTML audio element. It is the only way to slow natural speech while
// preserving pitch (preservesPitch), and on iOS it is the candidate for playback with the screen locked. Its seeking
// and stopping are less precise.
//
// Every play() supersedes the previous one: the old sound stops at once, and a play() whose audio is still decoding
// when a newer one starts never begins. Rapid taps therefore cannot overlap.

export type PlayOptions = {
  /** Start position in the recording, in seconds. */
  readonly offset: number;
  /** Length to play, in seconds; to the end when omitted. */
  readonly duration?: number;
  readonly rate: number;
};

export type PlaybackHandle = {
  /** Current position in the recording, in seconds, corrected for output latency where the browser reports it. */
  position(): number;
  readonly done: Promise<"ended" | "stopped">;
  /** performance.now() when the sound was scheduled to start. */
  readonly startedAt: number;
  /** Output latency reported by the browser, in milliseconds. */
  readonly outputLatencyMs: number;
};

export interface AudioEngine {
  readonly kind: "webaudio" | "media";
  readonly pitchPreservingRate: boolean;
  /** Must be called inside a user gesture before the first play, for iOS and autoplay policies. */
  unlock(): void;
  play(audio: LoadedAudio, options: PlayOptions): Promise<PlaybackHandle>;
  stop(): void;
  /** Decodes ahead of time where the engine benefits from it. */
  warm(audio: LoadedAudio): Promise<void>;
  /** Duration of the audio in seconds once decoded or loaded. */
  duration(audio: LoadedAudio): Promise<number | undefined>;
}

export class SupersededError extends Error {
  constructor() {
    super("superseded");
    this.name = "SupersededError";
  }
}

type AudioSessionNavigator = Navigator & { audioSession?: { type: string } };

/** iOS 17+ plays Web Audio through the ringer channel unless the session is "playback", which the mute switch silences. */
function preferPlaybackSession() {
  const session = (navigator as AudioSessionNavigator).audioSession;
  if (session && session.type !== "playback") {
    try {
      session.type = "playback";
    } catch {
      // Not supported.
    }
  }
}

const fade = 0.008;

export class WebAudioEngine implements AudioEngine {
  readonly kind = "webaudio" as const;
  readonly pitchPreservingRate = false;
  #context?: AudioContext;
  readonly #buffers = new Map<string, AudioBuffer>();
  readonly #decoding = new Map<string, Promise<AudioBuffer>>();
  #bufferSeconds = 0;
  #generation = 0;
  #current?: { source: AudioBufferSourceNode; gain: GainNode; stop: () => void };

  #ensureContext() {
    if (!this.#context) {
      preferPlaybackSession();
      this.#context = new AudioContext({ latencyHint: "interactive" });
    }
    return this.#context;
  }

  unlock() {
    const context = this.#ensureContext();
    if (context.state !== "running") void context.resume();
    // Playing a silent buffer inside the gesture unlocks output on older iOS versions.
    const source = context.createBufferSource();
    source.buffer = context.createBuffer(1, 1, context.sampleRate);
    source.connect(context.destination);
    source.start();
  }

  async #decode(audio: LoadedAudio) {
    const cached = this.#buffers.get(audio.key);
    if (cached) {
      this.#buffers.delete(audio.key);
      this.#buffers.set(audio.key, cached);
      return cached;
    }
    let decoding = this.#decoding.get(audio.key);
    if (!decoding) {
      const context = this.#ensureContext();
      decoding = context.decodeAudioData(audio.bytes.slice(0)).then(buffer => {
        this.#buffers.set(audio.key, buffer);
        this.#bufferSeconds += buffer.duration;
        // Decoded audio is large (32-bit samples at the device rate), so keep about four minutes in memory.
        for (const [key, item] of this.#buffers) {
          if (this.#bufferSeconds <= 240 || key === audio.key) break;
          this.#buffers.delete(key);
          this.#bufferSeconds -= item.duration;
        }
        return buffer;
      }).finally(() => this.#decoding.delete(audio.key));
      this.#decoding.set(audio.key, decoding);
    }
    return decoding;
  }

  async warm(audio: LoadedAudio) {
    await this.#decode(audio);
  }

  async duration(audio: LoadedAudio) {
    return (await this.#decode(audio)).duration;
  }

  async play(audio: LoadedAudio, options: PlayOptions): Promise<PlaybackHandle> {
    this.stop();
    const generation = this.#generation;
    if (options.rate !== 1) throw new Error("Web Audio cannot change rate without changing pitch; use the media engine.");
    const context = this.#ensureContext();
    const buffer = await this.#decode(audio);
    if (context.state !== "running") await context.resume();
    if (generation !== this.#generation) throw new SupersededError();

    const offset = Math.max(0, Math.min(options.offset, buffer.duration));
    const duration = options.duration === undefined ? buffer.duration - offset : Math.max(0, Math.min(options.duration, buffer.duration - offset));
    const source = context.createBufferSource();
    source.buffer = buffer;
    const gain = context.createGain();
    source.connect(gain).connect(context.destination);
    const when = context.currentTime;
    // Short fades keep cuts inside a recording free of clicks.
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(1, when + fade);
    gain.gain.setValueAtTime(1, Math.max(when + fade, when + duration - fade));
    gain.gain.linearRampToValueAtTime(0, when + duration);
    source.start(when, offset, duration);
    const startedAt = performance.now();
    const latency = (context as AudioContext & { outputLatency?: number }).outputLatency || context.baseLatency || 0;

    let stopped = false;
    const done = new Promise<"ended" | "stopped">(resolve => {
      source.onended = () => {
        if (this.#current?.source === source) this.#current = undefined;
        resolve(stopped ? "stopped" : "ended");
      };
    });
    const stop = () => {
      stopped = true;
      const now = context.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0, now + fade);
      try {
        source.stop(now + fade + 0.002);
      } catch {
        // Already stopped.
      }
    };
    this.#current = { source, gain, stop };
    return {
      position: () => offset + Math.min(duration, Math.max(0, context.currentTime - when - latency)),
      done,
      startedAt,
      outputLatencyMs: latency * 1000,
    };
  }

  stop() {
    this.#generation++;
    this.#current?.stop();
    this.#current = undefined;
  }

  /** Whether a sound is playing and not stopping, for diagnostics. */
  active() {
    return this.#current !== undefined;
  }
}

function silentWavUrl() {
  const bytes = new Uint8Array(46);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 38, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 16000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, 2, true);
  return URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
}

export class MediaElementEngine implements AudioEngine {
  readonly kind = "media" as const;
  readonly pitchPreservingRate = true;
  #element?: HTMLAudioElement;
  readonly #urls = new Map<string, string>();
  #generation = 0;
  #finish?: (reason: "ended" | "stopped") => void;
  #frame = 0;

  #ensureElement() {
    if (!this.#element) {
      const element = new Audio();
      element.preload = "auto";
      (element as HTMLAudioElement & { preservesPitch: boolean; webkitPreservesPitch?: boolean }).preservesPitch = true;
      (element as HTMLAudioElement & { webkitPreservesPitch?: boolean }).webkitPreservesPitch = true;
      this.#element = element;
    }
    return this.#element;
  }

  #url(audio: LoadedAudio) {
    let url = this.#urls.get(audio.key);
    if (!url) {
      url = URL.createObjectURL(new Blob([audio.bytes], { type: audio.meta.mimeType }));
      this.#urls.set(audio.key, url);
      if (this.#urls.size > 24) {
        const [oldest, oldUrl] = this.#urls.entries().next().value as [string, string];
        if (oldest !== audio.key && this.#element?.src !== oldUrl) {
          URL.revokeObjectURL(oldUrl);
          this.#urls.delete(oldest);
        }
      }
    }
    return url;
  }

  unlock() {
    preferPlaybackSession();
    const element = this.#ensureElement();
    if (!element.src) {
      element.src = silentWavUrl();
      void element.play().then(() => element.pause()).catch(() => undefined);
    }
  }

  async warm() {
    // The element loads on demand; nothing to prepare.
  }

  async duration(audio: LoadedAudio) {
    return audio.meta.durationSec;
  }

  async play(audio: LoadedAudio, options: PlayOptions): Promise<PlaybackHandle> {
    this.stop();
    const generation = this.#generation;
    const element = this.#ensureElement();
    const url = this.#url(audio);
    if (element.src !== url) {
      element.src = url;
      await new Promise<void>((resolve, reject) => {
        element.addEventListener("loadedmetadata", () => resolve(), { once: true });
        element.addEventListener("error", () => reject(new Error("The audio could not be loaded.")), { once: true });
        element.load();
      });
    }
    if (generation !== this.#generation) throw new SupersededError();
    element.currentTime = options.offset;
    element.playbackRate = options.rate;
    const end = options.duration === undefined ? Number.POSITIVE_INFINITY : options.offset + options.duration;
    await element.play();
    const startedAt = performance.now();
    if (generation !== this.#generation) {
      element.pause();
      throw new SupersededError();
    }
    const done = new Promise<"ended" | "stopped">(resolve => {
      const finish = (reason: "ended" | "stopped") => {
        cancelAnimationFrame(this.#frame);
        element.removeEventListener("ended", onEnded);
        element.removeEventListener("timeupdate", onTime);
        if (this.#finish === finish) this.#finish = undefined;
        resolve(reason);
      };
      const reachedEnd = () => element.currentTime >= end - 0.015;
      const onEnded = () => finish("ended");
      // Animation frames stop while the screen is locked or the app is in the background; timeupdate still fires,
      // at a coarser interval, so a cut still ends there, if later.
      const onTime = () => {
        if (reachedEnd()) {
          element.pause();
          finish("ended");
        }
      };
      element.addEventListener("ended", onEnded);
      this.#finish = finish;
      const watch = () => {
        if (reachedEnd()) {
          element.pause();
          finish("ended");
          return;
        }
        this.#frame = requestAnimationFrame(watch);
      };
      if (Number.isFinite(end)) {
        element.addEventListener("timeupdate", onTime);
        this.#frame = requestAnimationFrame(watch);
      }
    });
    return { position: () => element.currentTime, done, startedAt, outputLatencyMs: 0 };
  }

  stop() {
    this.#generation++;
    if (this.#element && !this.#element.paused) this.#element.pause();
    this.#finish?.("stopped");
  }

  /** Whether the element is playing a recording (not the silent unlock sound), for diagnostics. */
  active() {
    return !!this.#element && !this.#element.paused && this.#finish !== undefined;
  }
}
