import type { KanjiData } from "../../shared/learner/kanji.ts";
import { kanjiDataUrl } from "./source.ts";

// The bundled kanji data, loaded once on first use. The file is precached by the service worker, so it is available
// offline after the first visit. It is never fetched from a third party at runtime.

let loading: Promise<KanjiData> | undefined;

export function loadKanjiData(): Promise<KanjiData> {
  loading ??= fetch(kanjiDataUrl).then(async response => {
    if (!response.ok) throw new Error(`Kanji data unavailable (${response.status}).`);
    return await response.json() as KanjiData;
  }).catch(error => {
    loading = undefined;
    throw error;
  });
  return loading;
}
