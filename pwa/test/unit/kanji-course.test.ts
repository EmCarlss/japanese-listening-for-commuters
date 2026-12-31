import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildKanjiCourse, courseGloss, courseReadingPrompt, type CourseData } from "../../shared/learner/course.ts";
import { frequencyLookup } from "../../shared/learner/frequency.ts";
import { lexemeIdentity } from "../../shared/learner/identity.ts";
import type { KanjiData } from "../../shared/learner/kanji.ts";
import { courseDataUrl, loadKanjiCourse } from "../../src/kanji/course.ts";
import { kanjiDataUrl } from "../../src/kanji/source.ts";
import { frequencyDataUrl } from "../../src/learner/frequency-source.ts";

const read = (url: string) => readFileSync(new URL("../../public" + url, import.meta.url), "utf8");
const raw = read(courseDataUrl);
const data: CourseData = JSON.parse(raw);
const kanji: KanjiData = JSON.parse(read(kanjiDataUrl));
const course = buildKanjiCourse(kanji, data);
const words = course.study.flatMap(item => item.examples);
const market = words.find(word => word.form === "市場")!;

describe("standalone kanji course", () => {
  it("covers the reference exactly, with all jōyō before the optional extension", () => {
    const { entries } = course;
    expect(entries.map(e => e.char).sort()).toEqual(Object.keys(kanji.entries).sort());
    expect(entries.every((e, i) => e.position === i + 1 && (kanji.entries[e.char].g <= 8) === (i < 2136))).toBe(true);
    expect([1,2,3,4,5,6,7].map(stage => entries.filter(e => e.stage === stage).length)).toEqual([100,200,300,400,500,636,863]);
    expect(entries.find(e => e.char === "𠮟")?.stage).toBe(6);
  });
  it("orders independently of dictionary insertion order, placing missing ranks last within each track", () => {
    const reversed = { ...kanji, entries: Object.fromEntries(Object.entries(kanji.entries).reverse()) };
    expect(buildKanjiCourse(reversed, data).entries.map(e => e.char)).toEqual(course.entries.map(e => e.char));
    for (const group of [course.entries.slice(100, 2136), course.entries.slice(2136)]) {
      const ranks = group.map(e => kanji.entries[e.char].f ?? Infinity);
      expect(ranks).toEqual([...ranks].sort((a,b) => a-b));
    }
  });
  it("only offers the authored pilot for study, with genuine written form and reading pairs", () => {
    const lookup = frequencyLookup(JSON.parse(read(frequencyDataUrl)));
    expect(course.study).toEqual(course.entries.slice(0, 100));
    expect(course.study.every(e => e.examples.length >= 2)).toBe(true);
    expect(words).toHaveLength(209);
    expect(words.filter(w => lookup.band(w.form, w.reading) === undefined)).toEqual([]);
    expect(words.every(w => w.definition && w.gloss.sv && w.gloss.en)).toBe(true);
    expect(new Set(words.map(w => w.lexemeId)).size).toBe(words.length);
  });
  it("retains the lesson's lexical identity without merging homographs or inventing sense IDs", () => {
    const same = lexemeIdentity({ text: "市場", lemma: "市場", lemmaReading: "シジョウ" });
    const other = lexemeIdentity({ text: "市場", lemma: "市場", lemmaReading: "いちば" });
    expect(market.lexemeId).toBe(same.id);
    expect(market.lexemeId).not.toBe(other.id);
    expect(market).not.toHaveProperty("senseId");
  });
  it("keeps the contextual cue separate from the example answer and uses no default translation", () => {
    const { prompt, reveal } = courseReadingPrompt(market);
    expect(prompt).toEqual({ text: "市場", definition: market.definition });
    expect(reveal).toEqual({ exampleReading: "しじょう", assessment: "self" });
    expect(courseGloss(market, "sv-SE")).toBe("marknad (ekonomisk)");
    expect(courseGloss(market, "en-GB")).toBe("market (economic)");
    expect(courseGloss(market, "fr")).toBeUndefined();
    expect(courseGloss(market, "constructor")).toBeUndefined();
  });
  it("rejects duplicates, incomplete stages, off-target words and invalid readings", () => {
    const [[char, first, second], ...rest] = data.rows;
    const bad = (rows: CourseData["rows"]) => () => buildKanjiCourse(kanji, { ...data, rows });
    expect(bad(rest)).toThrow(/Incomplete/);
    expect(bad([data.rows[1], ...rest])).toThrow(/duplicate/);
    expect(bad([[char, first, first], ...rest])).toThrow(/Duplicate form/);
    expect(bad([[char, market, second], ...rest])).toThrow(/Invalid course/);
    expect(bad([[char, { ...first, reading: "ichi" }, second], ...rest])).toThrow(/Invalid course/);
  });
  it("ties offline cache invalidation to the content and retains credit", () => {
    const digest = createHash("sha256").update(raw).digest("hex").slice(0, 12);
    expect(courseDataUrl).toBe(`/data/reading-course-${digest}.json`);
    expect(course.source.attribution).toContain("JMdict");
    expect(course.reference.attribution).toContain("KANJIDIC2");
  });
  afterEach(() => vi.unstubAllGlobals());
  it("retries a failed load, shares concurrent work and uses only the two same-origin data files", async () => {
    let fail = true;
    const fetcher = vi.fn(async (path: string) => {
      if (path === courseDataUrl && fail) return new Response("", { status: 503 });
      return new Response(read(path));
    });
    vi.stubGlobal("fetch", fetcher);
    await expect(loadKanjiCourse()).rejects.toThrow(/503/);
    fail = false;
    const [a,b] = await Promise.all([loadKanjiCourse(), loadKanjiCourse()]);
    expect(a).toBe(b);
    expect(a.study).toHaveLength(100);
    expect(fetcher.mock.calls.map(([path]) => path)).toEqual([kanjiDataUrl, courseDataUrl, courseDataUrl]);
  });
});
