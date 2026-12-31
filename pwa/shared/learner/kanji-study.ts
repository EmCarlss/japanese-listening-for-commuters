import type { CourseEntry, CourseWord, KanjiCourse } from "./course.ts";
import type { KanjiEvidence, ReviewCard } from "./model.ts";
import { type Answer, answerRating, answers, rateCard } from "./review.ts";

export type KanjiCards = Record<string, ReviewCard>;
type Kind = "intro" | "reading" | "form" | "recall";
export type StudyStep = { char: string; lexemeId: string; kind: Kind; fresh: boolean };
export type StudySession = {
  id: string;
  steps: StudyStep[];
  index: number;
  // Selection or reveal survives refresh. Never store words or translations in progress.
  response: number | null;
  hint?: boolean;
};
export type StudyState = {
  limit: number;
  introduced: Record<string, string>;
  session: StudySession | null;
};
export const initialStudy = (): StudyState => ({ limit: 5, introduced: {}, session: null });

export function localDay(now: Date) {
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
}

export function studyQueue(course: KanjiCourse, state: StudyState, cards: KanjiCards, now: Date) {
  const due = course.study.filter(e => cards[e.char] && Date.parse(cards[e.char].due) <= now.getTime())
    .sort((a, b) => Date.parse(cards[a.char].due) - Date.parse(cards[b.char].due));
  const today = localDay(now);
  const used = Object.values(state.introduced).filter(day => day === today).length;
  const fresh = course.study.filter(e => !cards[e.char]).slice(0, Math.max(0, state.limit - used));
  return { due, fresh };
}

// Oldest due first. Interleave new characters within each activity, so the last thing seen
// is not normally the answer. A reading is always for a whole word, never a guessed split.
export function startStudy(course: KanjiCourse, state: StudyState, cards: KanjiCards, now: Date, id: string): StudyState {
  if (state.session) return state;
  const { due, fresh } = studyQueue(course, state, cards, now);
  const steps: StudyStep[] = [];
  const add = (e: CourseEntry, kind: Kind, isNew: boolean) => {
    const word = e.examples[(cards[e.char]?.reps ?? 0) % e.examples.length];
    steps.push({ char: e.char, lexemeId: word.lexemeId, kind, fresh: isNew });
  };
  for (const item of due.slice(0, 15)) add(item, "recall", false);
  const batch = fresh.slice(0, 15 - steps.length);
  for (const kind of ["intro", "reading", "form", "recall"] as const) {
    const round = kind === "intro" ? batch : shuffle([...batch], id + kind);
    if (round.length > 1 && round[0].char === steps.at(-1)?.char) round.push(round.shift()!);
    for (const item of round) add(item, kind, true);
  }
  return steps.length ? { ...state, session: { id, steps, index: 0, response: null } } : state;
}

export function studyWord(course: KanjiCourse, step: StudyStep) {
  const entry = course.study.find(e => e.char === step.char);
  const word = entry?.examples.find(w => w.lexemeId === step.lexemeId);
  if (!entry || !word) throw new Error("Unavailable study item");
  return { entry, word };
}

// Four neighbouring foundation entries form a pool. Only their first, checked examples
// are used for recognition. Same seed on resume, independent shuffles in both directions.
export function studyChoices(course: KanjiCourse, session: StudySession): CourseWord[] {
  const step = session.steps[session.index];
  if (step.kind !== "reading" && step.kind !== "form") return [];
  const { entry, word } = studyWord(course, step);
  const start = Math.floor((entry.position - 1) / 4) * 4;
  const pool = course.study.slice(start, start + 4).map(e => e.examples[0])
    .filter(w => w.form !== word.form && w.reading !== word.reading);
  return shuffle([word, ...pool], session.id + step.char + step.kind);
}

function shuffle<T>(choices: T[], key: string) {
  let seed = 2166136261;
  for (const c of key) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
  for (let i = choices.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = Math.floor((seed / 2 ** 32) * (i + 1));
    [choices[i], choices[j]] = [choices[j], choices[i]];
  }
  return choices;
}

export type StudyAction =
  | { type: "start"; id: string }
  | { type: "limit"; limit: number }
  | { type: "next" | "reveal" | "hint" }
  | { type: "pick"; index: number }
  | { type: "rate"; answer: Answer };

export type StudySnapshot = { state: StudyState; cards: KanjiCards };
export type StudyChange = StudySnapshot & { event?: KanjiEvidence };

export function advanceStudy(course: KanjiCourse, current: StudySnapshot, action: StudyAction, now: Date): StudyChange {
  const { state, cards } = current;
  if (action.type === "limit") {
    if (!Number.isInteger(action.limit) || action.limit < 0 || action.limit > 10) return current;
    return { state: { ...state, limit: action.limit }, cards };
  }
  if (action.type === "start") return { state: startStudy(course, state, cards, now, action.id), cards };
  const s = state.session;
  if (!s) return current;
  const step = s.steps[s.index];
  const { char, kind } = step;
  const respond = (response: number) => ({ state: { ...state, session: { ...s, response } }, cards });
  if (action.type === "pick" && s.response === null && studyChoices(course, s)[action.index]) return respond(action.index);
  if (action.type === "hint" && kind === "recall" && s.response === null) {
    return { state: { ...state, session: { ...s, hint: true } }, cards };
  }
  if (action.type === "reveal" && kind === "recall" && s.response === null) return respond(0);
  const session = s.index + 1 < s.steps.length ? { ...s, index: s.index + 1, response: null, hint: false } : null;
  if (action.type === "next" && (kind === "intro" || (kind !== "recall" && s.response !== null))) {
    return { state: { ...state, session }, cards };
  }
  if (action.type !== "rate" || kind !== "recall" || s.response === null || !answers.includes(action.answer)) return current;
  const rating = answerRating[action.answer];
  // A just-taught example is supported practice. Only a later, independent retrieval can earn Good.
  const assisted = step.fresh || !!s.hint;
  const event: KanjiEvidence = {
    id: `kanji-study:${s.id}:${s.index}`, at: now.toISOString(), subject: "kanji", char, kind: "review",
    source: "self-assessed", lexemeId: step.lexemeId, rating, assisted,
  };
  const introduced = step.fresh ? { ...state.introduced, [char]: localDay(now) } : state.introduced;
  return { state: { ...state, session, introduced }, cards: { ...cards, [char]: rateCard(cards[char], rating, assisted, now) }, event };
}

/** Resolve the saved items against the bundled pilot before rendering or importing a session.
 * Never trust content, answer keys, or timing state from an imported session. */
export function usableSession(course: KanjiCourse, value: unknown): StudySession | null {
  const s = value as StudySession | null;
  if (!s || typeof s.id !== "string" || !/^[a-zA-Z0-9-]{1,64}$/u.test(s.id) ||
      !Array.isArray(s.steps) || !s.steps.length || s.steps.length > 60 ||
      !Number.isInteger(s.index) || s.index < 0 || s.index >= s.steps.length) return null;
  const seen = new Set<string>();
  for (const step of s.steps) {
    if (!step || typeof step.fresh !== "boolean" || !["intro", "reading", "form", "recall"].includes(step.kind) ||
        (!step.fresh && step.kind !== "recall") || seen.has(step.kind + step.char)) return null;
    const entry = course.study.find(e => e.char === step.char);
    if (!entry?.examples.some(w => w.lexemeId === step.lexemeId) || (step.fresh && entry.examples[0].lexemeId !== step.lexemeId)) return null;
    seen.add(step.kind + step.char);
  }
  if (s.response !== null) {
    const kind = s.steps[s.index].kind;
    if (kind === "intro" || !Number.isInteger(s.response) ||
        (kind === "recall" ? s.response !== 0 : !studyChoices(course, s)[s.response])) return null;
  }
  return {
    id: s.id, index: s.index, response: s.response, hint: s.hint === true,
    steps: s.steps.map(({ char, lexemeId, kind, fresh }) => ({ char, lexemeId, kind, fresh })),
  };
}
