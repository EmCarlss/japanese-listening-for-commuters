// The link between catalogue entries and lessons, shared by every kind of catalogue (news now; mini-stories next).
//
// A lesson made from an entry records the entry in its own `origin`. That record is the only association: there is no
// separate link table that could point to a deleted lesson. An entry's state is derived from the lessons that exist
// and from the learner's saved position in them, never from the last navigation:
//
// | State        | When                                                                        |
// | new          | no lesson exists for the entry                                              |
// | generating   | a lesson for it is being written (temporary)                                |
// | failed       | the last attempt failed; it can be tried again (temporary)                  |
// | unavailable  | no lesson exists and one cannot be made now: offline, or AI switched off    |
// | ready        | a lesson exists and the learner has not started it                          |
// | in-progress  | the learner started it: played its audio, read or moved on                  |
// | completed    | the learner heard the last unit of the lesson to its end at least once      |
//
// With several lessons for one entry (another level), the newest decides. Completion is never undone by replaying.

export type CatalogKind = "news" | "story";

/** Recorded on a lesson made from a catalogue entry. */
export type LessonOrigin = {
  readonly kind: CatalogKind;
  readonly entryId: string;
  /** The geographical view (news) or shelf the learner chose it from, for returning there. */
  readonly scopeId?: string;
  /**
   * The spoiler-free title that was available when the lesson was requested, and its language. It records topic
   * context only: it does not mean the learner read it, and it is never vocabulary evidence.
   */
  readonly headline?: { readonly language: string; readonly text: string };
};

/** A lesson's saved position, as the player keeps it (kv position:<lessonId>). */
export type LessonPosition = {
  readonly step: number;
  readonly mode?: string;
  readonly updatedAt?: number;
  readonly total?: number;
  /** When the learner first played, read or moved in the lesson. Opening it is not starting it. */
  readonly startedAt?: string;
  /** When the learner first heard the lesson's last unit to its end. Kept when the lesson is replayed. */
  readonly completedAt?: string;
};

/** What the catalogue needs to know about one lesson. */
export type LessonSummary = {
  readonly id: string;
  readonly createdAt: string;
  readonly origin?: LessonOrigin;
  readonly sentences: number;
  /** The 1-based sentence of the saved position. */
  readonly sentence?: number;
  readonly position?: LessonPosition;
};

export type EntryState =
  | { readonly kind: "new" }
  | { readonly kind: "generating" }
  | { readonly kind: "failed"; readonly message: string; readonly retryable: boolean }
  | { readonly kind: "unavailable"; readonly reason: "offline" | "disabled" }
  | { readonly kind: "ready"; readonly lessonId: string }
  | { readonly kind: "in-progress"; readonly lessonId: string; readonly sentence: number; readonly total: number }
  | { readonly kind: "completed"; readonly lessonId: string };

/**
 * Whether the learner has started a lesson: recorded since the catalogue existed, or, for positions saved before
 * that, a position beyond the start, which only moving in the lesson produces. No start time is invented for those.
 */
export function started(position: LessonPosition | undefined) {
  return !!position && (!!position.startedAt || position.step > 0);
}

/** The lessons made from each entry, newest first. */
export function lessonsByEntry(lessons: readonly LessonSummary[], kind: CatalogKind) {
  const result = new Map<string, LessonSummary[]>();
  for (const lesson of lessons) {
    if (lesson.origin?.kind !== kind) continue;
    const list = result.get(lesson.origin.entryId) ?? [];
    list.push(lesson);
    result.set(lesson.origin.entryId, list);
  }
  for (const list of result.values()) list.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  return result;
}

export type CreationView =
  | { readonly status: "running"; readonly entryId: string }
  | { readonly status: "failed"; readonly entryId: string; readonly message: string; readonly retryable: boolean };

/**
 * The state of one entry. A lesson in progress being written for it takes precedence, then a failure of the latest
 * attempt, then the newest existing lesson; without a lesson, an entry that cannot be generated now is unavailable.
 */
export function entryState(entryId: string, lessons: readonly LessonSummary[] | undefined, creation: CreationView | undefined, canGenerate: { readonly online: boolean; readonly enabled: boolean }): EntryState {
  if (creation?.entryId === entryId && creation.status === "running") return { kind: "generating" };
  const lesson = lessons?.[0];
  if (lesson) {
    const position = lesson.position;
    if (position?.completedAt) return { kind: "completed", lessonId: lesson.id };
    if (started(position)) return { kind: "in-progress", lessonId: lesson.id, sentence: Math.max(1, lesson.sentence ?? 1), total: lesson.sentences };
    return { kind: "ready", lessonId: lesson.id };
  }
  if (creation?.entryId === entryId && creation.status === "failed") return { kind: "failed", message: creation.message, retryable: creation.retryable };
  if (!canGenerate.online) return { kind: "unavailable", reason: "offline" };
  if (!canGenerate.enabled) return { kind: "unavailable", reason: "disabled" };
  return { kind: "new" };
}

/** Whether a saved value is a lesson origin. */
export function validOrigin(value: unknown): value is LessonOrigin {
  const origin = value as LessonOrigin | null;
  return !!origin && (origin.kind === "news" || origin.kind === "story") && typeof origin.entryId === "string" && origin.entryId.length > 0 && origin.entryId.length <= 80;
}
