import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildKanjiCourse } from "../../shared/learner/course.ts";
import {
  advanceStudy, initialStudy, localDay, startStudy, studyChoices, studyQueue, usableSession,
  type StudySnapshot, type StudySession,
} from "../../shared/learner/kanji-study.ts";
import { rateCard } from "../../shared/learner/review.ts";
import { exportLearner, parseLearnerExport } from "../../shared/learner/transfer.ts";
import { courseDataUrl } from "../../src/kanji/course.ts";
import { kanjiDataUrl } from "../../src/kanji/source.ts";
import { applyStudy, importStudy, readStudy } from "../../src/kanji/study.ts";

const load = (url: string) => JSON.parse(readFileSync(new URL("../../public" + url, import.meta.url), "utf8"));
const course = buildKanjiCourse(load(kanjiDataUrl), load(courseDataUrl));
const now = new Date(2026, 11, 31, 12);
const yesterday = new Date(2026, 11, 30, 12);
const old = rateCard(undefined, "good", false, yesterday);

describe("reading sessions", () => {
  it("keeps one matching option per pilot item in both directions, including on resume", () => {
    for (const entry of course.study) {
      const word = entry.examples[0];
      for (const kind of ["reading", "form"] as const) {
        const steps = [{ kind, char: entry.char, lexemeId: word.lexemeId, fresh: true }];
        const s: StudySession = { id: "test", steps, index: 0, response: null };
        const choices = studyChoices(course, s);
        expect(new Set(choices.map(w => w.reading)).size).toBe(4);
        expect(new Set(choices.map(w => w.form)).size).toBe(4);
        expect(choices).toContain(word);
        expect(studyChoices(course, structuredClone(s))).toEqual(choices);
      }
    }
  });

  it("reviews oldest first, rotates examples and leaves future cards alone", () => {
    const cards = { 一: old, 二: { ...old, due: yesterday.toISOString() }, 三: rateCard(undefined, "good", false, now) };
    const s = startStudy(course, { ...initialStudy(), limit: 0 }, cards, now, "reviews").session!;
    expect(s.steps.map(x => x.char)).toEqual(["二", "一"]);
    expect(s.steps.every(x => !x.fresh && x.kind === "recall")).toBe(true);
    expect(s.steps[0].lexemeId).toBe(course.study[1].examples[1].lexemeId);
    const many = Object.fromEntries(course.study.map(e => [e.char, old]));
    expect(startStudy(course, initialStudy(), many, now, "many").session!.steps).toHaveLength(15);
  });

  it("applies the daily limit by local calendar day and never replaces a running session", () => {
    const state = { ...initialStudy(), limit: 1, introduced: { 一: localDay(now) } };
    const cards = { 一: rateCard(undefined, "good", false, now) };
    expect(studyQueue(course, state, cards, now).fresh).toEqual([]);
    const midnight = new Date(2027, 0, 1);
    expect(studyQueue(course, state, cards, midnight).fresh.map(e => e.char)).toEqual(["二"]);
    const active = startStudy(course, state, cards, midnight, "start");
    expect(startStudy(course, active, cards, midnight, "again")).toBe(active);
    expect(advanceStudy(course, { state, cards }, { type: "limit", limit: -1 }, now).state).toBe(state);
  });

  it("never schedules a preview or a choice and caps supported recall at Hard", () => {
    let x: StudySnapshot = { state: startStudy(course, { ...initialStudy(), limit: 1 }, {}, now, "one"), cards: {} };
    x = advanceStudy(course, x, { type: "next" }, now);
    for (let i = 0; i < 2; i++) {
      expect(advanceStudy(course, x, { type: "next" }, now)).toBe(x);
      x = advanceStudy(course, x, { type: "pick", index: 1 }, now);
      expect(advanceStudy(course, x, { type: "pick", index: 0 }, now)).toBe(x);
      x = advanceStudy(course, x, { type: "next" }, now);
    }
    expect(x.cards).toEqual({});
    const action = { type: "rate", answer: "knew" } as const;
    expect(advanceStudy(course, x, action, now)).toBe(x);
    x = advanceStudy(course, x, { type: "reveal" }, now);
    const done = advanceStudy(course, x, action, now);
    expect(done.event).toMatchObject({ subject: "kanji", char: "一", assisted: true });
    expect(done.cards.一.due).toBe(rateCard(undefined, "hard", false, now).due);
    expect(done.state.introduced.一).toBe(localDay(now));
    expect(done.state.session).toBeNull();
  });

  it("only considers later attempts independent if no hint was requested", () => {
    const cards = { 一: old };
    const state = startStudy(course, initialStudy(), cards, now, "later");
    for (const hint of [true, false]) {
      const x = hint ? advanceStudy(course, { state, cards }, { type: "hint" }, now) : { state, cards };
      const revealed = advanceStudy(course, x, { type: "reveal" }, now);
      const result = advanceStudy(course, revealed, { type: "rate", answer: "knew" }, now);
      expect(result.cards.一).toEqual(rateCard(old, "good", hint, now));
      expect(result.state.session?.hint).toBe(false);
    }
  });

  it("rejects corrupted cursors and accepts old backups without a course", () => {
    const s = startStudy(course, initialStudy(), {}, now, "cursor").session!;
    expect(usableSession(course, { ...s, index: -1 })).toBeNull();
    expect(usableSession(course, { ...s, response: 0 })).toBeNull();
    expect(usableSession(course, { ...s, steps: [{ ...s.steps[0], lexemeId: "unknown" }] })).toBeNull();
    const backup = parseLearnerExport(exportLearner([], [], now));
    expect(backup.ok && !backup.kanji).toBe(true);
  });

  it("restores a revealed review, ignores invalid cards, stale tabs and older reimports", async () => {
    const cards = { 一: old };
    const state = startStudy(course, { ...initialStudy(), limit: 0 }, cards, now, "portable");
    const step = advanceStudy(course, { state, cards }, { type: "reveal" }, now);
    const backup = parseLearnerExport(exportLearner([], [], now, { kanji: {
      state: step.state, cards: { ...cards, 二: { ...old, due: "bad" } },
    } }));
    if (!backup.ok) throw new Error(backup.reason);
    await importStudy(course, backup.kanji);
    const saved = await readStudy();
    expect(saved.cards).toEqual(cards);
    expect(saved.state.limit).toBe(0);
    expect(saved.state.session?.response).toBe(0);
    const submit = () => applyStudy(course, saved.state, { type: "rate", answer: "knew" }, now);
    await Promise.all([submit(), submit()]);
    await importStudy(course, backup.kanji);
    const result = await readStudy();
    expect(result.state.session).toBeNull();
    expect(result.cards.一.reps).toBe(old.reps + 1);
  });
});
