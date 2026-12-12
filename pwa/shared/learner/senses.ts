import { segmentsText } from "../lesson/annotated.ts";
import type { Lexeme, Sense } from "./model.ts";

// Semantic sense assessment: whether a lexeme's provisional senses are one meaning or several. That is a semantic
// judgment, so a language model makes it, on the learner's explicit request and within the spending limits. This
// module builds the bounded request and applies a validated answer deterministically: senses judged to be one meaning
// merge into the oldest of them (the others become aliases, so their evidence still resolves); the rest are marked as
// assessed and distinct.

export const assessment = { maxLexemes: 8, maxSenses: 24, maxTextLength: 300 } as const;

export type SenseAssessmentRequest = {
  readonly lexemes: readonly {
    readonly lexemeId: string;
    readonly lemma: string;
    readonly lemmaReading: string;
    readonly senses: readonly { readonly id: string; readonly gloss: string; readonly language: string; readonly definition?: string; readonly example: string }[];
  }[];
};

export type SenseAssessmentResult = {
  /** For each lexeme, its senses partitioned into groups that share one meaning. */
  readonly lexemes: readonly { readonly lexemeId: string; readonly groups: readonly (readonly string[])[] }[];
  readonly model: string;
  readonly mock: boolean;
  readonly costUsd: number;
};

const clip = (text: string) => Array.from(text).slice(0, assessment.maxTextLength).join("");

/** Lexemes with senses not yet compared, as a bounded request; null when there is nothing to assess. */
export function assessmentRequest(lexemes: readonly Lexeme[]): SenseAssessmentRequest | null {
  const chosen: SenseAssessmentRequest["lexemes"][number][] = [];
  let senses = 0;
  for (const lexeme of lexemes) {
    if (!lexeme.senses.some(sense => sense.status === "provisional") || lexeme.senses.length < 2) continue;
    if (chosen.length >= assessment.maxLexemes || senses + lexeme.senses.length > assessment.maxSenses) continue;
    senses += lexeme.senses.length;
    chosen.push({
      lexemeId: lexeme.id,
      lemma: lexeme.lemma,
      lemmaReading: lexeme.lemmaReading,
      senses: lexeme.senses.map(sense => ({
        id: sense.id,
        gloss: clip(sense.gloss),
        language: sense.language,
        ...(sense.definition ? { definition: clip(segmentsText(sense.definition)) } : {}),
        example: clip(sense.occurrences[0]?.sentence ?? ""),
      })),
    });
  }
  return chosen.length > 0 ? { lexemes: chosen } : null;
}

/** Whether groups partition exactly the given ids, each once. */
export function isPartition(groups: readonly (readonly string[])[], ids: readonly string[]) {
  const seen = groups.flat();
  return seen.length === ids.length && new Set(seen).size === ids.length && ids.every(id => seen.includes(id)) && groups.every(group => group.length > 0);
}

/**
 * The lexeme after an assessment of the senses it had when the request was built. If its senses changed meanwhile, or
 * the groups do not partition them exactly, nothing is applied: a partial or mismatched answer is never guessed at.
 */
export function applyAssessment(lexeme: Lexeme, assessedIds: readonly string[], groups: readonly (readonly string[])[], assessedBy: string): Lexeme {
  const current = lexeme.senses.map(sense => sense.id);
  if (current.length !== assessedIds.length || !assessedIds.every(id => current.includes(id)) || !isPartition(groups, assessedIds)) return lexeme;
  const byId = new Map(lexeme.senses.map(sense => [sense.id, sense]));
  const aliases: Record<string, string> = { ...(lexeme.aliases ?? {}) };
  const senses: Sense[] = groups.map(group => {
    const members = group.map(id => byId.get(id) as Sense).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
    const [survivor, ...merged] = members;
    for (const sense of merged) aliases[sense.id] = survivor.id;
    const occurrences = members.flatMap(sense => sense.occurrences).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 12);
    const reviews = { ...survivor.reviews };
    for (const sense of merged) {
      for (const [dimension, card] of Object.entries(sense.reviews)) {
        const kept = reviews[dimension as keyof typeof reviews];
        // The more conservative state survives: the earlier due date.
        if (card && (!kept || card.due < kept.due)) reviews[dimension as keyof typeof reviews] = card;
      }
    }
    return {
      ...survivor,
      status: groups.length === 1 ? "single" : "assessed",
      assessedBy,
      occurrences,
      encounters: members.reduce((sum, sense) => sum + sense.encounters, 0),
      marked: members.some(sense => sense.marked),
      markedAt: members.map(sense => sense.markedAt).filter((value): value is string => !!value).sort()[0] ?? null,
      reviews,
    } as Sense;
  });
  return { ...lexeme, senses, ...(Object.keys(aliases).length > 0 ? { aliases } : {}) };
}
