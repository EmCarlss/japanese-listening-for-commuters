import { emptyFrequency, type FrequencyData, frequencyLookup, type FrequencyLookup } from "../../shared/learner/frequency.ts";
import { frequencyDataUrl } from "./frequency-source.ts";

// The bundled word-frequency bands, loaded once on first use. Precached by the service worker, so they work offline
// after the first visit; never fetched from a third party. When they cannot be loaded, every word is treated as
// unlisted (the prior then rests on the level alone), and the caller can see that from `size`.

let loading: Promise<FrequencyLookup> | undefined;

export function loadFrequency(): Promise<FrequencyLookup> {
  loading ??= fetch(frequencyDataUrl).then(async response => {
    if (!response.ok) throw new Error(`Frequency data unavailable (${response.status}).`);
    return frequencyLookup(await response.json() as FrequencyData);
  }).catch(() => {
    loading = undefined;
    return emptyFrequency;
  });
  return loading;
}
