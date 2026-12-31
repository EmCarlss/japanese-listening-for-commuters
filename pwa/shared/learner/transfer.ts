import type { StudySnapshot } from "./kanji-study.ts";
import { type LessonPosition, validOrigin } from "../catalog/state.ts";
import { isLesson, type Lesson, type PartOfSpeech, type Segment } from "../lesson/model.ts";
import { newsCategories, type NewsEntry } from "../news/model.ts";
import type { StoryProposal } from "../stories/model.ts";
import { type StoryHistory, validHistory } from "../stories/sampler.ts";
import { type ChallengeState, validChallenge } from "./challenge.ts";
import { type Exposure, validExposure } from "./exposure.ts";
import { glossKey, maxOccurrences, randomId, sameOccurrence } from "./identity.ts";
import { type LevelState, validLevelState } from "./level.ts";
import { type Dimension, dimensions, type Evidence, type Lexeme, type Occurrence, type ReviewCard, type Sense } from "./model.ts";

// Moving learner data between versions and devices: the migration from version 1 of the difficult-word collection,
// export and import. Nothing here invents history: version 1 recorded totals without dates, so they are kept as
// legacy totals and never turned into evidence events.

/** A record of version 1 of the collection (before senses, dimensions and evidence events). */
export type VocabularyItemV1 = {
  readonly id: string;
  readonly basis: "lemma" | "surface";
  readonly lemma: string;
  readonly lemmaReading: string;
  readonly pos?: PartOfSpeech;
  readonly difficult: boolean;
  readonly markedAt: string | null;
  readonly firstSeenAt: string;
  readonly lastSeenAt: string;
  readonly encounters: number;
  readonly counts: { readonly pronunciation: number; readonly definition: number; readonly translation: number };
  readonly contexts: readonly (Omit<Occurrence, "lessonKind"> & { definition?: readonly Segment[] })[];
};

/**
 * A version 1 record as a lexeme. Its occurrences are grouped into senses by literally identical meaning; when there
 * is more than one group, every sense is provisional until assessed. Version 1 could not say which occurrence had its
 * meaning revealed, so a word in the collection has all its senses marked; the learner can remove any of them.
 */
export function lexemeFromV1(item: VocabularyItemV1, makeId: () => string = randomId): Lexeme {
  const groups = new Map<string, Occurrence[]>();
  for (const context of item.contexts) {
    const key = glossKey(context.translation, context.language);
    groups.set(key, [...(groups.get(key) ?? []), context]);
  }
  const senses: Sense[] = [...groups.values()].map(occurrences => {
    const sorted = [...occurrences].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    const oldest = sorted.at(-1) as Occurrence;
    return {
      id: `${item.id}#${makeId()}`,
      gloss: oldest.translation,
      language: oldest.language,
      ...(oldest.definition ? { definition: oldest.definition } : {}),
      status: groups.size === 1 ? "single" : "provisional",
      createdAt: oldest.at,
      occurrences: sorted.slice(0, maxOccurrences),
      encounters: sorted.length,
      marked: item.difficult,
      markedAt: item.difficult ? item.markedAt : null,
      reviews: {},
    };
  });
  return {
    id: item.id,
    version: 2,
    basis: item.basis,
    lemma: item.lemma,
    lemmaReading: item.lemmaReading,
    ...(item.pos ? { pos: item.pos } : {}),
    firstSeenAt: item.firstSeenAt,
    lastSeenAt: item.lastSeenAt,
    senses,
    legacy: { counts: { ...item.counts }, encounters: item.encounters },
  };
}

const later = (a: string | null, b: string | null) => (a === null ? b : b === null ? a : a > b ? a : b);

/** The card with more information: the more recent review, or more repetitions. */
function laterCard(a: ReviewCard | undefined, b: ReviewCard | undefined) {
  if (!a) return b;
  if (!b) return a;
  if ((a.lastReview ?? "") !== (b.lastReview ?? "")) return (a.lastReview ?? "") > (b.lastReview ?? "") ? a : b;
  return a.reps >= b.reps ? a : b;
}

function mergeSense(a: Sense, b: Sense, id: string): Sense {
  const occurrences = [...a.occurrences, ...b.occurrences]
    .filter((item, index, all) => all.findIndex(other => sameOccurrence(other, item)) === index)
    .sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0));
  const reviews: Partial<Record<Dimension, ReviewCard>> = {};
  for (const dimension of dimensions) {
    const card = laterCard(a.reviews[dimension], b.reviews[dimension]);
    if (card) reviews[dimension] = card;
  }
  const { dismissedAt: _dismissed, ...first } = a.createdAt <= b.createdAt ? a : b;
  return {
    ...first,
    id,
    status: a.status === "assessed" || b.status === "assessed" ? "assessed" : a.status === "single" && b.status === "single" ? "single" : "provisional",
    occurrences: occurrences.slice(0, maxOccurrences),
    encounters: Math.max(a.encounters, b.encounters, occurrences.length),
    marked: a.marked || b.marked,
    markedAt: a.marked || b.marked ? later(a.marked ? a.markedAt : null, b.marked ? b.markedAt : null) : null,
    ...(!(a.marked || b.marked) && (a.dismissedAt || b.dismissedAt) ? { dismissedAt: later(a.dismissedAt ?? null, b.dismissedAt ?? null) as string } : {}),
    reviews,
  };
}

/**
 * Two records of one lexeme as one, for import. Idempotent and order-independent. Senses with the same id merge;
 * senses with literally the same meaning merge too (as they would have when recorded on one device), the surviving id
 * being the smaller, and the other kept as an alias so its evidence still resolves.
 */
export function mergeLexemes(a: Lexeme, b: Lexeme): Lexeme {
  if (a.id !== b.id) throw new Error("Only records of the same lexeme can be merged.");
  const aliases: Record<string, string> = { ...(a.aliases ?? {}), ...(b.aliases ?? {}) };
  const byId = new Map<string, Sense>();
  for (const sense of [...a.senses, ...b.senses]) {
    const existing = byId.get(sense.id);
    byId.set(sense.id, existing ? mergeSense(existing, sense, sense.id) : sense);
  }
  const byGloss = new Map<string, Sense>();
  for (const sense of [...byId.values()].sort((x, y) => (x.id < y.id ? -1 : 1))) {
    if (aliases[sense.id]) continue;
    const key = glossKey(sense.gloss, sense.language);
    const kept = byGloss.get(key);
    if (kept) {
      aliases[sense.id] = kept.id;
      byGloss.set(key, mergeSense(kept, sense, kept.id));
    } else {
      byGloss.set(key, sense);
    }
  }
  const senses = [...byGloss.values()];
  const legacy = a.legacy && b.legacy
    ? {
      counts: {
        pronunciation: Math.max(a.legacy.counts.pronunciation, b.legacy.counts.pronunciation),
        definition: Math.max(a.legacy.counts.definition, b.legacy.counts.definition),
        translation: Math.max(a.legacy.counts.translation, b.legacy.counts.translation),
      },
      encounters: Math.max(a.legacy.encounters, b.legacy.encounters),
    }
    : a.legacy ?? b.legacy;
  return {
    ...a,
    ...(a.pos ?? b.pos ? { pos: a.pos ?? b.pos } : {}),
    firstSeenAt: a.firstSeenAt < b.firstSeenAt ? a.firstSeenAt : b.firstSeenAt,
    lastSeenAt: a.lastSeenAt > b.lastSeenAt ? a.lastSeenAt : b.lastSeenAt,
    senses: senses.length === 1 && senses[0].status === "provisional" ? [{ ...senses[0], status: "single" }] : senses,
    ...(Object.keys(aliases).length > 0 ? { aliases } : {}),
    ...(legacy ? { legacy } : {}),
  };
}

/**
 * Version 3 adds encounters (words heard and read), the stored review examples of the familiarity estimator and the
 * adaptive level. The trained model itself is not exported: it is rebuilt from the examples. Version 4 adds the saved
 * lessons with their positions (including when each was started and completed), the news catalogue entries that
 * lessons were made from (with their signed reports, so the link and the provenance survive) and the news
 * preferences. Catalogue entries without a lesson are transient and not exported; nor is audio, which is generated
 * again on demand. Version 5 adds the mini-story proposals lessons were made from, the variation history (values
 * offered and chosen) and the lexical challenge state. Proposals without a lesson are transient and not exported.
 */
export type LearnerExport = {
  readonly format: "japanese-listening-learner";
  readonly version: 5;
  readonly kanji?: StudySnapshot;
  readonly exportedAt: string;
  readonly lexemes: readonly Lexeme[];
  readonly evidence: readonly Evidence[];
  readonly exposures: readonly Exposure[];
  readonly examples: readonly unknown[];
  readonly level?: LevelState;
  readonly lessons: readonly Lesson[];
  readonly positions: Readonly<Record<string, LessonPosition>>;
  readonly news: { readonly entries: readonly NewsEntry[]; readonly prefs?: unknown };
  readonly stories: { readonly proposals: readonly StoryProposal[]; readonly history?: StoryHistory; readonly challenge?: ChallengeState };
};

export type ExportExtra = {
  kanji?: StudySnapshot;
  exposures?: readonly Exposure[];
  examples?: readonly unknown[];
  level?: LevelState | null;
  lessons?: readonly Lesson[];
  positions?: Readonly<Record<string, LessonPosition>>;
  newsEntries?: readonly NewsEntry[];
  newsPrefs?: unknown;
  proposals?: readonly StoryProposal[];
  storyHistory?: StoryHistory | null;
  challenge?: ChallengeState | null;
};

export function exportLearner(lexemes: readonly Lexeme[], evidence: readonly Evidence[], now: Date, extra: ExportExtra = {}): LearnerExport {
  const lessons = (extra.lessons ?? []).map(lesson => {
    const { savedAt: _savedAt, ...rest } = lesson as Lesson & { savedAt?: number };
    return rest;
  });
  const linked = new Set(lessons.flatMap(lesson => (lesson.origin ? [lesson.origin.entryId] : [])));
  return {
    format: "japanese-listening-learner",
    version: 5,
    ...(extra.kanji ? { kanji: extra.kanji } : {}),
    exportedAt: now.toISOString(),
    lexemes,
    evidence,
    exposures: extra.exposures ?? [],
    examples: extra.examples ?? [],
    ...(extra.level ? { level: extra.level } : {}),
    lessons,
    positions: Object.fromEntries(Object.entries(extra.positions ?? {}).filter(([id]) => lessons.some(lesson => lesson.id === id))),
    news: { entries: (extra.newsEntries ?? []).filter(entry => linked.has(entry.id)), ...(extra.newsPrefs !== undefined ? { prefs: extra.newsPrefs } : {}) },
    stories: {
      proposals: (extra.proposals ?? []).filter(item => linked.has(item.id)),
      ...(extra.storyHistory ? { history: extra.storyHistory } : {}),
      ...(extra.challenge ? { challenge: extra.challenge } : {}),
    },
  };
}

function validProposal(value: unknown): value is StoryProposal {
  const item = value as StoryProposal | null;
  return !!item && typeof item.id === "string" && item.kind === "story" && !!item.spec && typeof item.spec === "object" && typeof item.spec.version === "string" &&
    !!item.titles && typeof item.titles === "object" && Object.values(item.titles).every(title => typeof title === "string") &&
    typeof item.premise === "string" && Array.isArray(item.plan) && typeof item.createdAt === "string";
}

function validPosition(value: unknown): value is LessonPosition {
  const position = value as LessonPosition | null;
  return !!position && typeof position.step === "number" && Number.isInteger(position.step) && position.step >= 0 &&
    (position.startedAt === undefined || typeof position.startedAt === "string") && (position.completedAt === undefined || typeof position.completedAt === "string");
}

function validNewsEntry(value: unknown): value is NewsEntry {
  const entry = value as NewsEntry | null;
  return !!entry && typeof entry.id === "string" && entry.kind === "news" && (newsCategories as readonly string[]).includes(entry.category) &&
    !!entry.titles && typeof entry.titles === "object" && Object.values(entry.titles).every(title => typeof title === "string") &&
    Array.isArray(entry.reports) && entry.reports.length > 0 && entry.reports.every(report => typeof report?.signature === "string" && Array.isArray(report.sources)) &&
    !!entry.scopes && typeof entry.scopes === "object" && typeof entry.firstSeenAt === "string";
}

/** A lesson read from a file: structurally valid, with an origin only when it is well-formed. */
function importedLesson(value: unknown): Lesson | undefined {
  if (!isLesson(value)) return undefined;
  const { savedAt: _savedAt, origin, ...rest } = value as Lesson & { savedAt?: unknown };
  return { ...rest, ...(validOrigin(origin) ? { origin } : {}) };
}

/**
 * Two records of one lesson position as one: the position on this device wins, and the earliest start and completion
 * of either are kept, so importing never undoes a completion.
 */
export function mergePositions(local: LessonPosition | undefined, imported: LessonPosition): LessonPosition {
  if (!local) return imported;
  const earliest = (a?: string, b?: string) => (a && b ? (a < b ? a : b) : a ?? b);
  const startedAt = earliest(local.startedAt, imported.startedAt);
  const completedAt = earliest(local.completedAt, imported.completedAt);
  return { ...local, ...(startedAt ? { startedAt } : {}), ...(completedAt ? { completedAt } : {}) };
}

/** Two records of one catalogue entry as one: identity and category from this device; titles, reports and views of both. */
export function mergeNewsEntries(local: NewsEntry | undefined, imported: NewsEntry): NewsEntry {
  if (!local) return imported;
  const reports = [...local.reports, ...imported.reports.filter(report => !local.reports.some(item => item.id === report.id))];
  return { ...local, titles: { ...imported.titles, ...local.titles }, reports, scopes: { ...imported.scopes, ...local.scopes } };
}

const isString = (value: unknown): value is string => typeof value === "string";

function validSense(value: unknown): value is Sense {
  const sense = value as Sense | null;
  return !!sense && isString(sense.id) && isString(sense.gloss) && isString(sense.language) && Array.isArray(sense.occurrences) &&
    typeof sense.marked === "boolean" && typeof sense.encounters === "number" && !!sense.reviews && typeof sense.reviews === "object";
}

function validLexeme(value: unknown): value is Lexeme {
  const lexeme = value as Lexeme | null;
  return !!lexeme && isString(lexeme.id) && /^(lemma|surface):/u.test(lexeme.id) && isString(lexeme.lemma) && isString(lexeme.lemmaReading) &&
    isString(lexeme.firstSeenAt) && isString(lexeme.lastSeenAt) && Array.isArray(lexeme.senses) && lexeme.senses.every(validSense) &&
    lexeme.senses.every(sense => sense.id.startsWith(`${lexeme.id}#`));
}

function validEvidence(value: unknown): value is Evidence {
  const event = value as Evidence | null;
  if (!event || !isString(event.id) || !isString(event.at) || !isString(event.kind)) return false;
  if (event.subject === "sense") return isString(event.lexemeId) && isString(event.senseId);
  if (event.subject === "unit") return isString(event.lessonId) && isString(event.unitId);
  if (event.subject === "kanji") return isString(event.char);
  return false;
}

/**
 * Reads an export of this version or a difficult-word export of version 1, keeping only structurally valid records.
 * Version 1 files are converted as the database migration converts them.
 */
export type ParsedExport = {
  kanji?: unknown;
  ok: true;
  lexemes: Lexeme[];
  evidence: Evidence[];
  exposures: Exposure[];
  examples: StoredExampleShape[];
  level: LevelState | null;
  lessons: Lesson[];
  positions: Record<string, LessonPosition>;
  newsEntries: NewsEntry[];
  newsPrefs: unknown;
  proposals: StoryProposal[];
  storyHistory: StoryHistory | null;
  challenge: ChallengeState | null;
  from: 1 | 2 | 3 | 4 | 5;
};

/** The structural minimum of a stored example; its inputs are validated again before training. */
export type StoredExampleShape = { readonly id: string; readonly at: string; readonly y: 0 | 1; readonly snapshot: object };

function validExample(value: unknown): value is StoredExampleShape {
  const item = value as StoredExampleShape | null;
  return !!item && isString(item.id) && isString(item.at) && (item.y === 0 || item.y === 1) && !!item.snapshot && typeof item.snapshot === "object";
}

export function parseLearnerExport(value: unknown): ParsedExport | { ok: false; reason: string } {
  const data = value as { kanji?: unknown; format?: unknown; version?: unknown; items?: unknown; lexemes?: unknown; evidence?: unknown; exposures?: unknown; examples?: unknown; level?: unknown; lessons?: unknown; positions?: unknown; news?: { entries?: unknown; prefs?: unknown }; stories?: { proposals?: unknown; history?: unknown; challenge?: unknown } } | null;
  const empty = { lessons: [], positions: {}, newsEntries: [], newsPrefs: undefined, proposals: [], storyHistory: null, challenge: null };
  if (data?.format === "japanese-listening-vocabulary" && data.version === 1 && Array.isArray(data.items)) {
    const items = data.items.filter((item): item is VocabularyItemV1 =>
      !!item && isString(item.id) && /^(lemma|surface):/u.test(item.id) && isString(item.lemma) && isString(item.lemmaReading) &&
      typeof item.difficult === "boolean" && Array.isArray(item.contexts) && typeof item.counts?.translation === "number" &&
      isString(item.firstSeenAt) && isString(item.lastSeenAt)
    );
    return { ok: true, lexemes: items.map(item => lexemeFromV1(item)), evidence: [], exposures: [], examples: [], level: null, ...empty, from: 1 };
  }
  if (data?.format === "japanese-listening-learner" && (data.version === 2 || data.version === 3 || data.version === 4 || data.version === 5) && Array.isArray(data.lexemes) && Array.isArray(data.evidence)) {
    const withLessons = data.version === 4 || data.version === 5;
    const lessons = withLessons && Array.isArray(data.lessons) ? data.lessons.map(importedLesson).filter((lesson): lesson is Lesson => !!lesson) : [];
    const positions = withLessons && data.positions && typeof data.positions === "object"
      ? Object.fromEntries(Object.entries(data.positions as Record<string, unknown>).filter((entry): entry is [string, LessonPosition] => lessons.some(lesson => lesson.id === entry[0]) && validPosition(entry[1])))
      : {};
    return {
      ok: true,
      lexemes: data.lexemes.filter(validLexeme),
      evidence: data.evidence.filter(validEvidence),
      exposures: Array.isArray(data.exposures) ? data.exposures.filter(validExposure) : [],
      examples: Array.isArray(data.examples) ? data.examples.filter(validExample) : [],
      level: validLevelState(data.level),
      lessons,
      positions,
      newsEntries: withLessons && Array.isArray(data.news?.entries) ? data.news.entries.filter(validNewsEntry) : [],
      newsPrefs: withLessons ? data.news?.prefs : undefined,
      proposals: data.version === 5 && Array.isArray(data.stories?.proposals) ? data.stories.proposals.filter(validProposal) : [],
      storyHistory: data.version === 5 ? validHistory(data.stories?.history) : null,
      challenge: data.version === 5 ? validChallenge(data.stories?.challenge) : null,
      ...(data.version === 5 && data.kanji ? { kanji: data.kanji } : {}),
      from: data.version,
    };
  }
  return { ok: false, reason: "This is not a Japanese Listening learner-data or vocabulary export." };
}
