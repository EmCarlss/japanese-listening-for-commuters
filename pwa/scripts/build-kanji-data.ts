// Builds the bundled kanji reference data from the EDRDG files KANJIDIC2 and KRADFILE.
//
//   npm run kanji-data -- [kanjidic2.xml(.gz)] [kradfile(.gz)]
//
// Without arguments it downloads the current files from the EDRDG. The output is public/data/kanji-<version>.json
// (precached by the service worker, so it works offline) and src/kanji/source.ts, which names that file.
//
// The data is © James William Breen and the Electronic Dictionary Research and Development Group, used under the
// Creative Commons Attribution-ShareAlike 4.0 licence (https://www.edrdg.org/edrdg/licence.html). The derived JSON
// file is distributed under the same licence. The licence requires a procedure for regular updating: run this script
// at least monthly and commit the result (docs/standalone-pwa/kanji.md).
//
// Only the jōyō kanji (grades 1–8) and the jinmeiyō kanji (grades 9–10) are kept, with their English meanings, common
// readings, classical radical, stroke count, grade, JLPT level, newspaper frequency rank and visible components.

import { readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const kanjidicUrl = "http://www.edrdg.org/kanjidic/kanjidic2.xml.gz";
const kradfileUrl = "http://ftp.edrdg.org/pub/Nihongo/kradfile.gz";

async function load(path: string | undefined, url: string): Promise<Uint8Array> {
  if (path) return new Uint8Array(readFileSync(path));
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed: ${url} (${response.status})`);
  return new Uint8Array(await response.arrayBuffer());
}

const unzip = (bytes: Uint8Array) => (bytes[0] === 0x1f && bytes[1] === 0x8b ? new Uint8Array(gunzipSync(bytes)) : bytes);
const decodeXml = (text: string) => text.replace(/&lt;/gu, "<").replace(/&gt;/gu, ">").replace(/&quot;/gu, "\"").replace(/&apos;/gu, "'").replace(/&amp;/gu, "&");
const all = (block: string, pattern: RegExp) => [...block.matchAll(pattern)].map(match => decodeXml(match[1]));
const first = (block: string, pattern: RegExp) => {
  const match = block.match(pattern);
  return match ? decodeXml(match[1]) : undefined;
};

export type KanjiEntry = {
  /** English meanings, most common first (at most 5). */
  m: string[];
  /** On readings in katakana (at most 5). */
  on: string[];
  /** Kun readings in hiragana, with okurigana after a dot (at most 6). */
  kun: string[];
  /** Classical (Kangxi) radical number, 1–214. */
  r: number;
  /** Stroke count. */
  s: number;
  /** School grade: 1–6 kyōiku, 8 other jōyō, 9–10 jinmeiyō. */
  g: number;
  /** Former JLPT level (1–4), when listed. */
  j?: number;
  /** Rank among the 2,500 most frequent kanji in newspapers, when listed. */
  f?: number;
  /** Visible components from KRADFILE, when listed. Not an etymology. */
  c?: string[];
};

async function main() {
  const [kanjidicPath, kradfilePath] = process.argv.slice(2);
  const xml = new TextDecoder("utf-8").decode(unzip(await load(kanjidicPath, kanjidicUrl)));
  const krad = new TextDecoder("euc-jp").decode(unzip(await load(kradfilePath, kradfileUrl)));
  const databaseVersion = first(xml, /<database_version>([^<]+)<\/database_version>/u) ?? "unknown";
  const created = first(xml, /<date_of_creation>([^<]+)<\/date_of_creation>/u) ?? "unknown";

  // KRADFILE draws elements from JIS X 0208, so some are shown by a stand-in kanji that contains them (艾 for the
  // grass element). Its header maps each stand-in to the proper Unicode radical form; those forms are used here.
  const standIns = new Map<string, string>();
  for (const match of krad.matchAll(/^# (\S) U\+([0-9A-F]{4,5})\s*$/gmu)) standIns.set(match[1], String.fromCodePoint(Number.parseInt(match[2], 16)));
  const components = new Map<string, string[]>();
  for (const line of krad.split("\n")) {
    if (line.startsWith("#") || !line.includes(" : ")) continue;
    const [kanji, rest] = line.split(" : ");
    components.set(kanji.trim(), rest.trim().split(/\s+/u).map(part => standIns.get(part) ?? part));
  }

  const entries: Record<string, KanjiEntry> = {};
  for (const match of xml.matchAll(/<character>([\s\S]*?)<\/character>/gu)) {
    const block = match[1];
    const literal = first(block, /<literal>([^<]+)<\/literal>/u);
    const grade = Number(first(block, /<grade>(\d+)<\/grade>/u));
    if (!literal || !Number.isInteger(grade) || grade < 1 || grade > 10) continue;
    const radical = Number(first(block, /<rad_value rad_type="classical">(\d+)<\/rad_value>/u));
    const strokes = Number(first(block, /<stroke_count>(\d+)<\/stroke_count>/u));
    const jlpt = Number(first(block, /<jlpt>(\d+)<\/jlpt>/u));
    const frequency = Number(first(block, /<freq>(\d+)<\/freq>/u));
    // English meanings carry no m_lang attribute.
    const meanings = all(block, /<meaning>([^<]+)<\/meaning>/gu).slice(0, 5);
    const on = all(block, /<reading r_type="ja_on">([^<]+)<\/reading>/gu).slice(0, 5);
    const kun = all(block, /<reading r_type="ja_kun">([^<]+)<\/reading>/gu).slice(0, 6);
    const parts = components.get(literal)?.filter(part => part !== literal);
    entries[literal] = {
      m: meanings,
      on,
      kun,
      r: radical,
      s: strokes,
      g: grade,
      ...(Number.isInteger(jlpt) && jlpt > 0 ? { j: jlpt } : {}),
      ...(Number.isInteger(frequency) && frequency > 0 ? { f: frequency } : {}),
      ...(parts && parts.length > 0 ? { c: parts } : {}),
    };
  }

  const file = `kanji-${databaseVersion}.json`;
  const data = {
    format: "japanese-listening-kanji",
    version: 1,
    source: {
      kanjidic2: { databaseVersion, created },
      kradfile: "KRADFILE (EDRDG)",
      licence: "CC BY-SA 4.0",
      attribution: "KANJIDIC2 and KRADFILE, © James William Breen and the Electronic Dictionary Research and Development Group, used under CC BY-SA 4.0.",
      licenceUrl: "https://www.edrdg.org/edrdg/licence.html",
      projectUrl: "https://www.edrdg.org/wiki/index.php/KANJIDIC_Project",
    },
    count: Object.keys(entries).length,
    entries,
  };
  const directory = new URL("../public/data/", import.meta.url);
  for (const existing of readdirSync(directory)) if (/^kanji-.*\.json$/u.test(existing) && existing !== file) unlinkSync(new URL(existing, directory));
  writeFileSync(new URL(file, directory), JSON.stringify(data));
  writeFileSync(new URL("../src/kanji/source.ts", import.meta.url), `// Generated by scripts/build-kanji-data.ts. Do not edit.
export const kanjiDataUrl = "/data/${file}";
export const kanjiDataVersion = ${JSON.stringify(databaseVersion)};
`);
  console.log(`${data.count} kanji from KANJIDIC2 ${databaseVersion} → public/data/${file}; ${standIns.size} KRADFILE stand-ins mapped`);
}

await main();
