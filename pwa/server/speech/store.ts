import { mkdir, readdir, readFile, rename, stat, unlink, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SpeechResult } from "../../shared/api.ts";

// Content-addressed storage of generated audio on the durable data volume. The key is the SHA-256 of everything that
// determines the audio, so a file never needs invalidation: different parameters produce a different key. Files are
// written to a temporary name and renamed, so a crash never leaves a truncated file under a valid key.
//
// The cache is bounded. When a write takes it over its size limit, the least recently used recordings are removed
// until it is back under 90% of the limit. Use is recorded as the metadata file's modification time, so the order
// survives restarts. Eviction runs only after a write: there is no background timer, so the server can sleep. An
// evicted recording costs a new generation if it is ever requested again; devices keep their own copies.

const keyPattern = /^[0-9a-f]{64}$/u;

export type StoredSpeech = Omit<SpeechResult, "cached" | "generationMs" | "costUsd"> & { readonly generationMs: number; readonly costUsd: number };

type Entry = { bytes: number; usedAt: number };

export class SpeechStore {
  readonly #root: string;
  readonly #maxBytes: number;
  #index?: Promise<Map<string, Entry>>;
  #evicting: Promise<void> = Promise.resolve();
  readonly #clock: () => number;

  /** maxBytes: the cache's size limit; Infinity for none. */
  constructor(dataDir: string, options: { maxBytes?: number; clock?: () => number } = {}) {
    this.#root = path.join(dataDir, "audio");
    this.#maxBytes = options.maxBytes ?? Number.POSITIVE_INFINITY;
    this.#clock = options.clock ?? Date.now;
  }

  #paths(key: string) {
    if (!keyPattern.test(key)) throw new Error("Invalid speech key");
    const directory = path.join(this.#root, key.slice(0, 2));
    return { directory, audio: path.join(directory, `${key}.audio`), meta: path.join(directory, `${key}.json`) };
  }

  /** The size and last use of every stored recording, read from disk once and then kept current. */
  #entries() {
    this.#index ??= (async () => {
      const index = new Map<string, Entry>();
      let directories: string[] = [];
      try {
        directories = await readdir(this.#root);
      } catch {
        return index;
      }
      for (const directory of directories) {
        let files: string[] = [];
        try {
          files = await readdir(path.join(this.#root, directory));
        } catch {
          continue;
        }
        for (const file of files) {
          if (!file.endsWith(".json")) continue;
          const key = file.slice(0, -5);
          if (!keyPattern.test(key)) continue;
          try {
            const [audio, meta] = await Promise.all([stat(path.join(this.#root, directory, `${key}.audio`)), stat(path.join(this.#root, directory, file))]);
            index.set(key, { bytes: audio.size, usedAt: meta.mtimeMs });
          } catch {
            // Metadata without audio: not a usable entry.
          }
        }
      }
      return index;
    })();
    return this.#index;
  }

  async meta(key: string): Promise<StoredSpeech | undefined> {
    if (!keyPattern.test(key)) return undefined;
    let meta: StoredSpeech;
    try {
      meta = JSON.parse(await readFile(this.#paths(key).meta, "utf8")) as StoredSpeech;
    } catch {
      return undefined;
    }
    void this.#touch(key);
    return meta;
  }

  async #touch(key: string) {
    const now = this.#clock();
    const entry = (await this.#entries()).get(key);
    if (entry) entry.usedAt = now;
    try {
      const time = new Date(now);
      await utimes(this.#paths(key).meta, time, time);
    } catch {
      // Removed meanwhile, or the volume does not allow it; the in-memory order still applies.
    }
  }

  async audio(key: string): Promise<{ bytes: Uint8Array; mimeType: string } | undefined> {
    const meta = await this.meta(key);
    if (!meta) return undefined;
    try {
      return { bytes: new Uint8Array(await readFile(this.#paths(key).audio)), mimeType: meta.mimeType };
    } catch {
      return undefined;
    }
  }

  async put(meta: StoredSpeech, audio: Uint8Array) {
    const paths = this.#paths(meta.key);
    await mkdir(paths.directory, { recursive: true });
    const suffix = `.${process.pid}.${Date.now()}.tmp`;
    await writeFile(paths.audio + suffix, audio);
    await rename(paths.audio + suffix, paths.audio);
    // The metadata is written last: its presence means the audio is complete.
    await writeFile(paths.meta + suffix, JSON.stringify(meta));
    await rename(paths.meta + suffix, paths.meta);
    const now = this.#clock();
    await utimes(paths.meta, new Date(now), new Date(now)).catch(() => undefined);
    (await this.#entries()).set(meta.key, { bytes: audio.byteLength, usedAt: now });
    await this.#evict(meta.key);
  }

  /** Removes least recently used recordings while the cache is over its limit, never the one just written. */
  #evict(keep: string) {
    this.#evicting = this.#evicting.then(async () => {
      const index = await this.#entries();
      let total = 0;
      for (const entry of index.values()) total += entry.bytes;
      if (total <= this.#maxBytes) return;
      const target = this.#maxBytes * 0.9;
      const oldest = [...index.entries()].filter(([key]) => key !== keep).sort((a, b) => a[1].usedAt - b[1].usedAt);
      for (const [key, entry] of oldest) {
        if (total <= target) break;
        const paths = this.#paths(key);
        // Metadata first: without it the recording is absent to every reader, even while the audio is being removed.
        await unlink(paths.meta).catch(() => undefined);
        await unlink(paths.audio).catch(() => undefined);
        index.delete(key);
        total -= entry.bytes;
      }
    }).catch(() => undefined);
    return this.#evicting;
  }

  async usage() {
    const index = await this.#entries();
    let bytes = 0;
    for (const entry of index.values()) bytes += entry.bytes;
    return { files: index.size, bytes, ...(Number.isFinite(this.#maxBytes) ? { maxBytes: this.#maxBytes } : {}) };
  }
}
