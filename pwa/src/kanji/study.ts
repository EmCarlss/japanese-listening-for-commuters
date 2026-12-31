import type { KanjiCourse } from "../../shared/learner/course.ts";
import { advanceStudy, initialStudy, type KanjiCards, type StudyAction, type StudySnapshot, type StudyState, usableSession } from "../../shared/learner/kanji-study.ts";
import { ratings, type ReviewCard } from "../../shared/learner/model.ts";
import { changeKanji } from "../app/db.ts";

export async function readStudy(): Promise<StudySnapshot> {
  return changeKanji((progress, cards) => ({
    result: { state: (progress as StudyState | undefined) ?? initialStudy(), cards: (cards ?? {}) as KanjiCards }, writes: [],
  }));
}

export async function applyStudy(course: KanjiCourse, expected: StudyState, action: StudyAction, now = new Date()) {
  return changeKanji<StudySnapshot>((progress, stored) => {
    const state = (progress as StudyState | undefined) ?? initialStudy();
    const cards = (stored ?? {}) as KanjiCards;
    const s = state.session;
    const current = { state, cards };
    if (s?.id !== expected.session?.id || s?.index !== expected.session?.index || s?.response !== expected.session?.response) {
      return { result: current, writes: [] };
    }
    const next = advanceStudy(course, current, action, now);
    const { event } = next;
    return { result: { state: next.state, cards: next.cards }, writes: [
      { store: "kv", key: "kanji-study", value: next.state },
      ...(event ? [
        { store: "kv" as const, key: "kanji-cards", value: next.cards },
        { store: "evidence" as const, key: event.id, value: event },
      ] : []),
    ] };
  });
}

const iso = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

function validCard(card: ReviewCard) {
  return card && iso(card.due) && iso(card.lastReview) && ratings.includes(card.lastRating!) &&
    typeof card.lastAssisted === "boolean" && [1, 2, 3].includes(card.state) &&
    [card.elapsedDays, card.scheduledDays, card.learningSteps, card.reps, card.lapses].every(n => Number.isSafeInteger(n) && n >= 0) &&
    card.reps > 0 && Number.isFinite(card.difficulty) && card.difficulty >= 1 && card.difficulty <= 10 &&
    Number.isFinite(card.stability) && card.stability > 0;
}

/** Older backups have no course. Only restore the cursor and preferences to a clean device.
 * Re-importing an old file must never reopen a finished session or rewind a local card. */
export async function importStudy(course: KanjiCourse, value: unknown) {
  const incoming = value as StudySnapshot | null;
  if (!incoming?.cards || typeof incoming.cards !== "object" || !incoming.state) return;
  return changeKanji((progress, stored) => {
    const cards = { ...(stored as KanjiCards | undefined) };
    const state = (progress as StudyState | undefined) ?? initialStudy();
    const introduced = { ...state.introduced };
    let count = 0;
    for (const [char, card] of Object.entries(incoming.cards)) {
      if (!/^\p{Script=Han}$/u.test(char) || !validCard(card)) continue;
      count++;
      const old = cards[char];
      if (!old || (card.lastReview ?? "") > (old.lastReview ?? "")) cards[char] = card;
      const day = incoming.state.introduced?.[char];
      if (!introduced[char] && typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(day)) introduced[char] = day;
    }
    const limit = incoming.state.limit;
    const restored: StudyState = {
      introduced,
      limit: !progress && Number.isInteger(limit) && limit >= 0 && limit <= 10 ? limit : state.limit,
      session: !progress && !stored ? usableSession(course, incoming.state.session) : state.session,
    };
    return { result: count, writes: [
      { store: "kv", key: "kanji-study", value: restored },
      { store: "kv", key: "kanji-cards", value: cards },
    ] };
  });
}
