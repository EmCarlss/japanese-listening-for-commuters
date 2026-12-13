import type { Evidence, Lexeme, UnitEvidence, WordEvidence } from "./model.ts";
import { resolveSense } from "./model.ts";

// Retention measures from the learner's own reviews, as foundations for evaluating the method. Everything here is
// observational: words are not assigned to conditions at random (except the optional image comparison, which assigns
// sentences by a hash), the learner rates themselves, and numbers are small. Nothing here shows that a feature causes
// better retention; it shows what happened. Engagement, immediate comprehension, retention and transfer are kept
// apart: only unaided review outcomes count as retention, and reviews in new contexts are reported as transfer.

export type Cell = { readonly n: number; readonly recalled: number };
export type Interval = "1d" | "7d" | "30d";
export const intervals = ["1d", "7d", "30d"] as const satisfies readonly Interval[];

export type Outcomes = {
  /** Unaided recall in reviews, by time since the sense was first met: 1–6 days, 7–29 days, 30 days or more. */
  readonly byInterval: Readonly<Record<Interval, Cell>>;
  /** Connected-speech reviews in a sentence where no difficulty was observed (transfer) and in a familiar one. */
  readonly novel: Cell;
  readonly familiar: Cell;
  /** Unaided recall of senses first met in a sentence whose image was shown, or withheld by the comparison. */
  readonly withImage: Cell;
  readonly withoutImage: Cell;
  /** How often the support-language meaning was revealed: dependence on translation. */
  readonly translations: number;
  /** Reviews with help visible, excluded from the recall figures. */
  readonly assisted: number;
};

const empty = (): { n: number; recalled: number } => ({ n: 0, recalled: 0 });
const day = 86_400_000;

export function retentionOutcomes(lexemes: readonly Lexeme[], evidence: readonly Evidence[]): Outcomes {
  const firstMet = new Map<string, { at: number; lessonId?: string; sentenceId?: string }>();
  for (const lexeme of lexemes) {
    for (const sense of lexeme.senses) {
      const oldest = [...sense.occurrences].sort((a, b) => (a.at < b.at ? -1 : 1))[0];
      firstMet.set(sense.id, { at: Date.parse(oldest?.at ?? sense.createdAt), lessonId: oldest?.lessonId, sentenceId: oldest?.sentenceId });
    }
  }
  const lexemeById = new Map(lexemes.map(lexeme => [lexeme.id, lexeme]));
  const imageCondition = new Map<string, "shown" | "withheld">();
  for (const event of evidence) {
    if (event.subject !== "unit") continue;
    const unit = event as UnitEvidence;
    if (unit.kind === "image-shown" || unit.kind === "image-withheld") imageCondition.set(`${unit.lessonId}|${unit.unitId}`, unit.kind === "image-shown" ? "shown" : "withheld");
  }
  const byInterval = { "1d": empty(), "7d": empty(), "30d": empty() };
  const novel = empty();
  const familiar = empty();
  const withImage = empty();
  const withoutImage = empty();
  let translations = 0;
  let assisted = 0;
  for (const event of evidence) {
    if (event.subject !== "sense") continue;
    const word = event as WordEvidence;
    if (word.kind === "translation") translations++;
    if (word.kind !== "review" || !word.rating) continue;
    if (word.assisted) {
      assisted++;
      continue;
    }
    const lexeme = lexemeById.get(word.lexemeId);
    const senseId = lexeme ? resolveSense(lexeme, word.senseId) : word.senseId;
    const met = firstMet.get(senseId);
    const recalled = word.rating === "good" || word.rating === "easy" ? 1 : 0;
    if (met) {
      const days = (Date.parse(word.at) - met.at) / day;
      const bucket: Interval | undefined = days >= 30 ? "30d" : days >= 7 ? "7d" : days >= 1 ? "1d" : undefined;
      if (bucket) {
        byInterval[bucket].n++;
        byInterval[bucket].recalled += recalled;
      }
      const condition = met.lessonId && met.sentenceId ? imageCondition.get(`${met.lessonId}|${met.sentenceId}`) : undefined;
      const cell = condition === "shown" ? withImage : condition === "withheld" ? withoutImage : undefined;
      if (cell) {
        cell.n++;
        cell.recalled += recalled;
      }
    }
    if (word.dimension === "connected" && word.novelContext !== undefined) {
      const cell = word.novelContext ? novel : familiar;
      cell.n++;
      cell.recalled += recalled;
    }
  }
  return { byInterval, novel, familiar, withImage, withoutImage, translations, assisted };
}

/** A rate only when there is enough data to say anything at all. */
export function rate(cell: Cell, minimum = 5): number | null {
  return cell.n >= minimum ? cell.recalled / cell.n : null;
}

/**
 * Unaided recall by retention interval: the time between the most recent meaningful contact with the word (an
 * encounter or a retrieval attempt) and the outcome, from the inputs stored with each outcome. Time since first meeting
 * a word overstates retention when the word was heard again yesterday; this does not. Outcomes recorded before
 * encounters were tracked have no known interval and are counted apart, never guessed.
 */
export function retentionByContact(examples: readonly { readonly snapshot: Pick<import("./familiarity.ts").Snapshot, "exposures" | "daysSinceExposure" | "daysSinceAttempt">; readonly y: 0 | 1 }[]) {
  // first: no earlier contact on record, so the outcome says nothing about retention.
  const cells = { under1d: empty(), "1d": empty(), "7d": empty(), "30d": empty(), first: empty(), unknown: empty() };
  for (const { snapshot, y } of examples) {
    const intervals = [snapshot.daysSinceExposure, snapshot.daysSinceAttempt].filter((value): value is number => value !== null);
    const cell = snapshot.exposures === null
      ? cells.unknown
      : intervals.length === 0
      ? cells.first
      : (() => {
        const days = Math.min(...intervals);
        return days >= 30 ? cells["30d"] : days >= 7 ? cells["7d"] : days >= 1 ? cells["1d"] : cells.under1d;
      })();
    cell.n++;
    cell.recalled += y;
  }
  return cells;
}
