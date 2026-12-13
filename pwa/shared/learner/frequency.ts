import { toHiragana } from "../lesson/kana.ts";

// General word frequency as a cold-start signal for vocabulary familiarity: rank bands of 500 words from a newspaper
// word-frequency list, as recorded in JMdict (scripts/build-frequency-data.ts). The interface is a lookup from a
// dictionary form and its reading to an approximate rank, so another resource (for example spoken-language
// frequencies) can replace or complement it without touching the estimator.
//
// Limits, documented in familiarity.md: the counts are from 1990s newspaper text, not speech; they were counted per
// written form, so homographs with different readings (市場 いちば / しじょう) share a band; and some very common words
// rank lower than expected because their inflected forms were counted separately.

export type FrequencyData = {
  readonly format: "japanese-listening-frequency";
  readonly version: 1;
  readonly bandSize: number;
  /** Band → written forms separated by spaces; a form whose reading is its own kana is stored alone, others as form|reading. */
  readonly bands: Readonly<Record<string, string>>;
};

export type FrequencyLookup = {
  /** The rank band (1 = the 500 most frequent words), 0 for common words without a rank, undefined when not listed. */
  band(lemma: string, reading: string): number | undefined;
  readonly size: number;
};

export const emptyFrequency: FrequencyLookup = { band: () => undefined, size: 0 };

export function frequencyLookup(data: FrequencyData): FrequencyLookup {
  const bands = new Map<string, number>();
  for (const [band, forms] of Object.entries(data.bands)) {
    const value = Number(band);
    if (!Number.isInteger(value) || value < 0) continue;
    for (const item of forms.split(" ")) {
      if (!item) continue;
      const key = item.includes("|") ? item : `${item}|${toHiragana(item)}`;
      bands.set(key, value);
    }
  }
  return {
    band: (lemma, reading) => bands.get(`${lemma.normalize("NFC")}|${toHiragana(reading.normalize("NFC"))}`),
    size: bands.size,
  };
}

/**
 * The approximate frequency rank a band stands for: the middle of its 500 ranks. Common words without a rank (band 0)
 * are placed at 4,000, inside the common range but not at its top: a judgment, because the source says only that they
 * are common. Words not listed are placed beyond the list, at 30,000.
 */
export function approximateRank(band: number | undefined, bandSize = 500) {
  if (band === undefined) return 30_000;
  if (band === 0) return 4_000;
  return (band - 0.5) * bandSize;
}
