// Builds the bundled word-frequency bands from the EDRDG dictionary file JMdict.
//
//   npm run frequency-data -- [JMdict_e(.gz)]
//
// Without an argument it downloads the current file from the EDRDG. The output is public/data/frequency-<date>.json
// (precached by the service worker) and src/learner/frequency-source.ts, which names that file.
//
// JMdict is © James William Breen and the Electronic Dictionary Research and Development Group, used under the
// Creative Commons Attribution-ShareAlike 4.0 licence (https://www.edrdg.org/edrdg/licence.html). The derived JSON is
// distributed under the same licence. Like the kanji data, it must be refreshed regularly: run this script at least
// monthly and commit the result (docs/standalone-pwa/familiarity.md).
//
// What is kept, from the priority fields (ke_pri, re_pri) that JMdict documents in its DTD:
// - nfXX: the entry's rank band in the "wordfreq" file compiled from the Mainichi Shimbun newspaper: band XX holds
//   ranks (XX − 1) × 500 + 1 to XX × 500, so 1–48 cover the first 24,000 words.
// - news1, ichi1, spec1, gai1 without an nf band: "common" without a rank. Stored as band 0.
// Second-tier markers alone (news2, ichi2, spec2, gai2) and unmarked entries are left out: they are treated like any
// word without data. The source is written newspaper Japanese from the 1990s, not speech: see familiarity.md.

import { readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { toHiragana } from "../shared/lesson/kana.ts";

const jmdictUrl = "http://ftp.edrdg.org/pub/Nihongo/JMdict_e.gz";

async function load(path: string | undefined): Promise<Uint8Array> {
  if (path) return new Uint8Array(readFileSync(path));
  const response = await fetch(jmdictUrl);
  if (!response.ok) throw new Error(`Download failed: ${jmdictUrl} (${response.status})`);
  return new Uint8Array(await response.arrayBuffer());
}

const unzip = (bytes: Uint8Array) => (bytes[0] === 0x1f && bytes[1] === 0x8b ? new Uint8Array(gunzipSync(bytes)) : bytes);

/** The band for a set of priority codes: the nf rank band, 0 for common without a rank, undefined otherwise. */
export function bandOf(codes: readonly string[]): number | undefined {
  let best: number | undefined;
  for (const code of codes) {
    const nf = /^nf(\d\d)$/u.exec(code);
    if (nf) best = Math.min(best ?? Infinity, Number(nf[1]));
  }
  if (best !== undefined) return best;
  return codes.some(code => ["news1", "ichi1", "spec1", "gai1"].includes(code)) ? 0 : undefined;
}

/** Groups entries by band, compactly: see the bands field. */
export function packBands(entries: Readonly<Record<string, number>>) {
  const bands: Record<string, string[]> = {};
  for (const [key, band] of Object.entries(entries)) {
    const [form, reading] = key.split("|");
    (bands[band] ??= []).push(toHiragana(form) === reading ? form : key);
  }
  return Object.fromEntries(Object.entries(bands).map(([band, forms]) => [band, forms.sort().join(" ")]));
}

async function main() {
  const xml = new TextDecoder("utf-8").decode(unzip(await load(process.argv[2])));
  const created = /<!-- JMdict created: (\d{4}-\d{2}-\d{2}) -->/u.exec(xml)?.[1] ?? "unknown";
  const entries: Record<string, number> = {};
  const set = (key: string, band: number) => {
    const existing = entries[key];
    // 0 (common, no rank) loses to any real rank band.
    if (existing === undefined || (existing === 0 && band > 0) || (band > 0 && band < existing)) entries[key] = band;
  };
  for (const match of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gu)) {
    const block = match[1];
    const kanji = [...block.matchAll(/<k_ele>([\s\S]*?)<\/k_ele>/gu)].map(item => ({
      text: /<keb>([^<]+)<\/keb>/u.exec(item[1])?.[1] ?? "",
      band: bandOf([...item[1].matchAll(/<ke_pri>([^<]+)<\/ke_pri>/gu)].map(code => code[1])),
    }));
    const readings = [...block.matchAll(/<r_ele>([\s\S]*?)<\/r_ele>/gu)].map(item => ({
      text: /<reb>([^<]+)<\/reb>/u.exec(item[1])?.[1] ?? "",
      band: bandOf([...item[1].matchAll(/<re_pri>([^<]+)<\/re_pri>/gu)].map(code => code[1])),
      noKanji: item[1].includes("<re_nokanji"),
      restrictedTo: [...item[1].matchAll(/<re_restr>([^<]+)<\/re_restr>/gu)].map(code => code[1]),
    }));
    for (const reading of readings) {
      const hiragana = toHiragana(reading.text);
      // The word written in kana: its reading's own priority.
      if (reading.band !== undefined && (kanji.length === 0 || reading.noKanji || kanji.every(item => item.band === undefined))) set(`${reading.text}|${hiragana}`, reading.band);
      for (const written of kanji) {
        if (reading.noKanji || (reading.restrictedTo.length > 0 && !reading.restrictedTo.includes(written.text))) continue;
        // A kanji form with this reading: the kanji form's priority, which JMdict records per written form.
        if (written.band !== undefined) set(`${written.text}|${hiragana}`, written.band);
      }
    }
  }
  const version = created.replaceAll("-", "");
  const file = `frequency-${version}.json`;
  const data = {
    format: "japanese-listening-frequency",
    version: 1,
    source: {
      jmdict: { created },
      corpus: "Mainichi Shimbun word-frequency file (A. Girardi), as recorded in JMdict priority fields",
      licence: "CC BY-SA 4.0",
      attribution: "JMdict, © James William Breen and the Electronic Dictionary Research and Development Group, used under CC BY-SA 4.0.",
      licenceUrl: "https://www.edrdg.org/edrdg/licence.html",
      projectUrl: "https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project",
    },
    bandSize: 500,
    count: Object.keys(entries).length,
    // Band → written forms separated by spaces. A form whose reading is its own kana (たべる, コンピューター) is
    // stored alone; any other as form|reading.
    bands: packBands(entries),
  };
  const directory = new URL("../public/data/", import.meta.url);
  for (const existing of readdirSync(directory)) if (/^frequency-.*\.json$/u.test(existing) && existing !== file) unlinkSync(new URL(existing, directory));
  writeFileSync(new URL(file, directory), JSON.stringify(data));
  writeFileSync(new URL("../src/learner/frequency-source.ts", import.meta.url), `// Generated by scripts/build-frequency-data.ts. Do not edit.
export const frequencyDataUrl = "/data/${file}";
export const frequencyDataVersion = ${JSON.stringify(created)};
`);
  const ranked = Object.values(entries).filter(band => band > 0).length;
  console.log(`${data.count} written forms from JMdict ${created} (${ranked} with a rank band) → public/data/${file}`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
