import type { SpeechResult } from "../../shared/api.ts";
import { requestIdentity, type SpeechRequest } from "../../shared/audio/speech.ts";
import { api, ApiError } from "../app/api.ts";
import { get, put, type StoredAudio } from "../app/db.ts";

// Where audio comes from, fastest first: memory, IndexedDB on the device, then the server, which returns cached
// audio or generates it once. Identical concurrent loads share one request. Prefetches run one at a time and never
// compete with audio the learner asked for.

export type LoadedAudio = { readonly key: string; readonly meta: SpeechResult; readonly bytes: ArrayBuffer };

export class AudioUnavailableError extends Error {
  readonly reason: "offline" | "failed";
  readonly code: string;
  constructor(reason: "offline" | "failed", code: string, message: string) {
    super(message);
    this.reason = reason;
    this.code = code;
  }
}

const memoryBudgetBytes = 48 * 1024 * 1024;

export type LoadTiming = { source: "memory" | "device" | "server-cache" | "generated"; ms: number };

export class AudioLibrary {
  readonly #catalogVersion: () => string;
  readonly #memory = new Map<string, LoadedAudio>();
  readonly #identities = new Map<string, string>();
  readonly #inFlight = new Map<string, Promise<LoadedAudio>>();
  #memoryBytes = 0;
  #queue: SpeechRequest[] = [];
  #prefetching = false;
  readonly timings: LoadTiming[] = [];

  constructor(catalogVersion: () => string) {
    this.#catalogVersion = catalogVersion;
  }

  #remember(audio: LoadedAudio) {
    if (this.#memory.has(audio.key)) {
      this.#memory.delete(audio.key);
      this.#memory.set(audio.key, audio);
      return;
    }
    this.#memory.set(audio.key, audio);
    this.#memoryBytes += audio.bytes.byteLength;
    for (const [key, item] of this.#memory) {
      if (this.#memoryBytes <= memoryBudgetBytes || key === audio.key) break;
      this.#memory.delete(key);
      this.#memoryBytes -= item.bytes.byteLength;
    }
  }

  #record(timing: LoadTiming) {
    this.timings.push(timing);
    if (this.timings.length > 200) this.timings.shift();
  }

  /** Audio already on the device, without any network request. */
  async cached(request: SpeechRequest): Promise<LoadedAudio | undefined> {
    const identity = await requestIdentity(request, this.#catalogVersion());
    const key = this.#identities.get(identity) ?? (await get("audioIndex", identity));
    if (!key) return undefined;
    const inMemory = this.#memory.get(key);
    if (inMemory) {
      this.#remember(inMemory);
      return inMemory;
    }
    const stored = await get("audio", key);
    if (!stored) return undefined;
    const audio = { key, meta: stored.meta, bytes: stored.bytes };
    this.#identities.set(identity, key);
    this.#remember(audio);
    return audio;
  }

  /** Loads audio for immediate playback. */
  load(request: SpeechRequest): Promise<LoadedAudio> {
    return this.#load(request);
  }

  async #load(request: SpeechRequest): Promise<LoadedAudio> {
    const identity = await requestIdentity(request, this.#catalogVersion());
    const running = this.#inFlight.get(identity);
    if (running) return running;
    const work = (async () => {
      const started = performance.now();
      const key = this.#identities.get(identity);
      const inMemory = key ? this.#memory.get(key) : undefined;
      if (inMemory) {
        this.#record({ source: "memory", ms: performance.now() - started });
        return inMemory;
      }
      const local = await this.cached(request);
      if (local) {
        this.#record({ source: "device", ms: performance.now() - started });
        return local;
      }
      let meta: SpeechResult;
      let bytes: ArrayBuffer;
      try {
        meta = await api.speech(request);
        bytes = await api.speechAudio(meta.key);
      } catch (error) {
        if (error instanceof ApiError) {
          throw new AudioUnavailableError(error.offline ? "offline" : "failed", error.code, error.message);
        }
        throw error;
      }
      const stored: StoredAudio = { meta: { ...meta, cached: true }, bytes, storedAt: Date.now() };
      await put("audio", meta.key, stored);
      await put("audioIndex", identity, meta.key);
      this.#identities.set(identity, meta.key);
      const audio = { key: meta.key, meta, bytes };
      this.#remember(audio);
      this.#record({ source: meta.cached ? "server-cache" : "generated", ms: performance.now() - started });
      return audio;
    })().finally(() => this.#inFlight.delete(identity));
    this.#inFlight.set(identity, work);
    return work;
  }

  /**
   * Replaces the prefetch queue. Requests are loaded one at a time in order; a request already being loaded
   * finishes, since its cost may already be incurred.
   */
  prefetch(requests: readonly SpeechRequest[]) {
    this.#queue = [...requests];
    void this.#drain();
  }

  async #drain() {
    if (this.#prefetching) return;
    this.#prefetching = true;
    try {
      while (this.#queue.length > 0) {
        const next = this.#queue.shift() as SpeechRequest;
        try {
          await this.#load(next);
        } catch (error) {
          // Stop prefetching when offline or when limits are reached; playback reports errors itself.
          if (error instanceof AudioUnavailableError) {
            this.#queue = [];
            break;
          }
        }
      }
    } finally {
      this.#prefetching = false;
    }
  }
}
