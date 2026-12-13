import type { PartOfSpeech, Segment } from "../lesson/model.ts";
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
 * adaptive level. The trained model itself is not exported: it is rebuilt from the examples.
 */
export type LearnerExport = {
  readonly format: "japanese-listening-learner";
  readonly version: 3;
  readonly exportedAt: string;
  readonly lexemes: readonly Lexeme[];
  readonly evidence: readonly Evidence[];
  readonly exposures: readonly Exposure[];
  readonly examples: readonly unknown[];
  readonly level?: LevelState;
};

export function exportLearner(lexemes: readonly Lexeme[], evidence: readonly Evidence[], now: Date, extra: { exposures?: readonly Exposure[]; examples?: readonly unknown[]; level?: LevelState | null } = {}): LearnerExport {
  return {
    format: "japanese-listening-learner",
    version: 3,
    exportedAt: now.toISOString(),
    lexemes,
    evidence,
    exposures: extra.exposures ?? [],
    examples: extra.examples ?? [],
    ...(extra.level ? { level: extra.level } : {}),
  };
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
export type ParsedExport = { ok: true; lexemes: Lexeme[]; evidence: Evidence[]; exposures: Exposure[]; examples: StoredExampleShape[]; level: LevelState | null; from: 1 | 2 | 3 };

/** The structural minimum of a stored example; its inputs are validated again before training. */
export type StoredExampleShape = { readonly id: string; readonly at: string; readonly y: 0 | 1; readonly snapshot: object };

function validExample(value: unknown): value is StoredExampleShape {
  const item = value as StoredExampleShape | null;
  return !!item && isString(item.id) && isString(item.at) && (item.y === 0 || item.y === 1) && !!item.snapshot && typeof item.snapshot === "object";
}

export function parseLearnerExport(value: unknown): ParsedExport | { ok: false; reason: string } {
  const data = value as { format?: unknown; version?: unknown; items?: unknown; lexemes?: unknown; evidence?: unknown; exposures?: unknown; examples?: unknown; level?: unknown } | null;
  if (data?.format === "japanese-listening-vocabulary" && data.version === 1 && Array.isArray(data.items)) {
    const items = data.items.filter((item): item is VocabularyItemV1 =>
      !!item && isString(item.id) && /^(lemma|surface):/u.test(item.id) && isString(item.lemma) && isString(item.lemmaReading) &&
      typeof item.difficult === "boolean" && Array.isArray(item.contexts) && typeof item.counts?.translation === "number" &&
      isString(item.firstSeenAt) && isString(item.lastSeenAt)
    );
    return { ok: true, lexemes: items.map(item => lexemeFromV1(item)), evidence: [], exposures: [], examples: [], level: null, from: 1 };
  }
  if (data?.format === "japanese-listening-learner" && (data.version === 2 || data.version === 3) && Array.isArray(data.lexemes) && Array.isArray(data.evidence)) {
    return {
      ok: true,
      lexemes: data.lexemes.filter(validLexeme),
      evidence: data.evidence.filter(validEvidence),
      exposures: Array.isArray(data.exposures) ? data.exposures.filter(validExposure) : [],
      examples: Array.isArray(data.examples) ? data.examples.filter(validExample) : [],
      level: validLevelState(data.level),
      from: data.version,
    };
  }
  return { ok: false, reason: "This is not a Japanese Listening learner-data or vocabulary export." };
}
