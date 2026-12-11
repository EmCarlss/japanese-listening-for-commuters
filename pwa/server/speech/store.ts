import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SpeechResult } from "../../shared/api.ts";

// Content-addressed storage of generated audio on the durable data volume. The key is the SHA-256 of everything that
// determines the audio, so a file never needs invalidation: different parameters produce a different key. Files are
// written to a temporary name and renamed, so a crash never leaves a truncated file under a valid key.

const keyPattern = /^[0-9a-f]{64}$/u;

export type StoredSpeech = Omit<SpeechResult, "cached" | "generationMs" | "costUsd"> & { readonly generationMs: number; readonly costUsd: number };

export class SpeechStore {
  readonly #root: string;

  constructor(dataDir: string) {
    this.#root = path.join(dataDir, "audio");
  }

  #paths(key: string) {
    if (!keyPattern.test(key)) throw new Error("Invalid speech key");
    const directory = path.join(this.#root, key.slice(0, 2));
    return { directory, audio: path.join(directory, `${key}.audio`), meta: path.join(directory, `${key}.json`) };
  }

  async meta(key: string): Promise<StoredSpeech | undefined> {
    if (!keyPattern.test(key)) return undefined;
    try {
      return JSON.parse(await readFile(this.#paths(key).meta, "utf8")) as StoredSpeech;
    } catch {
      return undefined;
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
  }

  async usage() {
    let files = 0;
    let bytes = 0;
    try {
      for (const directory of await readdir(this.#root)) {
        for (const file of await readdir(path.join(this.#root, directory))) {
          if (!file.endsWith(".audio")) continue;
          files++;
          bytes += (await stat(path.join(this.#root, directory, file))).size;
        }
      }
    } catch {
      // No audio yet.
    }
    return { files, bytes };
  }
}
