// Read-only, offline editorial check. Suggested pairs are never published automatically.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { buildKanjiCourse, coreSize, type CourseData } from "../shared/learner/course.ts";
import { type FrequencyData, frequencyLookup } from "../shared/learner/frequency.ts";
import { kanjiIn, type KanjiData } from "../shared/learner/kanji.ts";
import { courseDataUrl } from "../src/kanji/course.ts";
import { kanjiDataUrl } from "../src/kanji/source.ts";
import { frequencyDataUrl, frequencyDataVersion } from "../src/learner/frequency-source.ts";

const read = (url: string) => readFileSync(new URL("../public" + url, import.meta.url), "utf8");
const file = read(courseDataUrl);
const hash = createHash("sha256").update(file).digest("hex").slice(0, 12);
if (courseDataUrl !== `/data/reading-course-${hash}.json`) throw new Error(`Rename course to reading-course-${hash}.json and update src/kanji/course.ts.`);
const data: CourseData = JSON.parse(file);
const kanji: KanjiData = JSON.parse(read(kanjiDataUrl));
const frequency: FrequencyData = JSON.parse(read(frequencyDataUrl));
const lookup = frequencyLookup(frequency);
const { entries, study } = buildKanjiCourse(kanji, data);

const candidates = new Map<string, string[]>();
const readings = new Map<string, Set<string>>();
for (const [band, forms] of Object.entries(frequency.bands).sort(([a], [b]) => (Number(a) || Infinity) - (Number(b) || Infinity))) {
  for (const pair of forms.split(" ")) {
    const [form, reading] = pair.split("|");
    if (!reading) continue;
    const variants = readings.get(form) ?? new Set<string>();
    variants.add(reading);
    readings.set(form, variants);
    for (const char of kanjiIn(form)) {
      const list = candidates.get(char) ?? [];
      list.push(`${pair} (${band === "0" ? "common" : "nf" + band})`);
      candidates.set(char, list);
    }
  }
}
const words = study.flatMap(entry => entry.examples);
for (const { form, reading } of words) {
  if (lookup.band(form, reading) === undefined) throw new Error(`Check missing pair: ${form} / ${reading}`);
}
const multiple = words.filter(word => (readings.get(word.form)?.size ?? 0) > 1);
console.log(`${entries.length} characters, ${study.length} in pilot, ${words.length} example pairs verified against JMdict ${frequencyDataVersion}.`);
console.log(`${multiple.length} pilot examples have other listed readings. All prompts need context or self-assessment.`);
for (const group of [entries.slice(0, coreSize), entries.slice(coreSize)]) {
  const missing = group.filter(entry => !candidates.has(entry.char));
  console.log(`${group.length - missing.length}/${group.length} with candidates. ${missing.length} require other sources.`);
}
for (const char of process.argv.slice(2).flatMap(arg => Array.from(arg))) {
  const entry = entries.find(item => item.char === char);
  if (!entry) throw new Error(`Not in course: ${char}`);
  console.log(`#${entry.position} ${char}: ${candidates.get(char)?.slice(0, 8).join(", ") ?? "no candidates"}`);
}
