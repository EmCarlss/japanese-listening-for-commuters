import { type Dimension, dimensions, type Lexeme, resolveSense, type Sense, type WordEvidence } from "./model.ts";

// What the evidence says, per sense and dimension, as transparent states rather than percentages: nothing here is
// calibrated against real retention, so nothing pretends to measure mastery.
//
// Observations during lessons are uncertain. Asking for help can mean difficulty, curiosity or checking, so a single
// request never makes a word "difficult": it takes two signals, in different occurrences or of different strength.
// Even then the state is only "possible difficulty", a reason to test, not a conclusion. Retrieval attempts in review
// are what confirm a difficulty or show recall, and only for the dimension they tested.
//
// | Observation               | While listening                     | While reading                         |
// | Slow word, Spell          | listening ○ (+ connected ○ for Slow) | pronunciation ○                      |
// | Show the written form     | connected ○                         | –                                     |
// | Reading (furigana)        | pronunciation ○                     | pronunciation ○ (first tap in reading) |
// | Japanese definition       | meaning ○, connected ○              | meaning ○, reading ○ (first tap)      |
// | Meaning (support language) | meaning ●, connected ●              | meaning ●, reading ○                  |
// ○ weak (1), ● moderate (2). In reading, the first tap shows the reading and the definition together, so it counts
// once as a request about the written word.

export type DimensionState = "unknown" | "possible" | "confirmed" | "learning" | "recalled";

export type DimensionView = {
  readonly state: DimensionState;
  /** A review of this dimension is due. Independent of the state. */
  readonly due: boolean;
  /** Distinct occurrences with an observation about this dimension. */
  readonly observed: number;
  /** Strength of the observations: weak counts 1, moderate 2, at most once per occurrence. */
  readonly score: number;
  readonly lapses: number;
  readonly lastReview: string | null;
};

export type Knowledge = Readonly<Record<Dimension, DimensionView>>;

type Signal = readonly [Dimension, 1 | 2];

/** The dimensions an observation says something about, and how strongly. Reviews are handled by their card. */
export function signalsOf(event: Pick<WordEvidence, "kind" | "stage">): readonly Signal[] {
  const listening = event.stage === "listen";
  switch (event.kind) {
    case "listen-word-help":
      return [["listening", 1], ["meaning", 1]];
    case "slow-word":
      return listening ? [["listening", 1], ["connected", 1]] : [["pronunciation", 1]];
    case "spell":
      return listening ? [["listening", 1]] : [["pronunciation", 1]];
    case "reveal-written":
      return listening ? [["connected", 1]] : [];
    case "reading":
      return [["pronunciation", 1]];
    case "definition":
      return listening ? [["meaning", 1], ["connected", 1]] : [["meaning", 1], ["reading", 1]];
    case "translation":
      return listening ? [["meaning", 2], ["connected", 2]] : [["meaning", 2], ["reading", 1]];
    case "review":
      return [];
  }
}

/** Days after a successful unaided retrieval during which a dimension counts as recently recalled. */
export const recalledDays = 7;
/** Observation strength from which a difficulty is possible. */
export const possibleScore = 2;
/** Distinct occurrences with observations, or lapses in review, from which a word counts as repeatedly difficult. */
export const repeatedOccurrences = 3;
export const repeatedLapses = 2;

/**
 * The state of every dimension of one sense, from its review cards and the observations about it. Observations made
 * before the learner removed the sense from the collection are ignored.
 */
export function senseKnowledge(sense: Sense, events: readonly WordEvidence[], now: Date): Knowledge {
  const perOccurrence = new Map<string, Map<Dimension, number>>();
  for (const event of events) {
    if (event.source !== "observed" || (sense.dismissedAt && event.at <= sense.dismissedAt)) continue;
    const key = `${event.lessonId ?? ""}|${event.wordId ?? event.id}`;
    const strengths = perOccurrence.get(key) ?? new Map<Dimension, number>();
    for (const [dimension, weight] of signalsOf(event)) strengths.set(dimension, Math.max(strengths.get(dimension) ?? 0, weight));
    perOccurrence.set(key, strengths);
  }
  const view = {} as Record<Dimension, DimensionView>;
  for (const dimension of dimensions) {
    let score = 0;
    let observed = 0;
    for (const strengths of perOccurrence.values()) {
      const weight = strengths.get(dimension);
      if (weight) {
        score += weight;
        observed++;
      }
    }
    const card = sense.reviews[dimension];
    let state: DimensionState = score >= possibleScore ? "possible" : "unknown";
    if (card?.lastReview) {
      const age = (now.getTime() - Date.parse(card.lastReview)) / 86_400_000;
      if (card.lastRating === "again") state = "confirmed";
      else if ((card.lastRating === "good" || card.lastRating === "easy") && !card.lastAssisted && age <= recalledDays) state = "recalled";
      else state = "learning";
    }
    view[dimension] = {
      state,
      due: !!card && Date.parse(card.due) <= now.getTime(),
      observed,
      score,
      lapses: card?.lapses ?? 0,
      lastReview: card?.lastReview ?? null,
    };
  }
  return view;
}

/** Evidence grouped by surviving sense id, so merged senses keep their history. */
export function evidenceBySense(lexemes: readonly Lexeme[], events: readonly WordEvidence[]) {
  const lexemeById = new Map(lexemes.map(lexeme => [lexeme.id, lexeme]));
  const grouped = new Map<string, WordEvidence[]>();
  for (const event of events) {
    const lexeme = lexemeById.get(event.lexemeId);
    const id = lexeme ? resolveSense(lexeme, event.senseId) : event.senseId;
    const list = grouped.get(id);
    if (list) list.push(event);
    else grouped.set(id, [event]);
  }
  return grouped;
}

export type VocabularyFilter = "difficult" | "listening" | "reading" | "pronunciation" | "meaning" | "due" | "recent" | "repeated";
export const vocabularyFilters = ["difficult", "listening", "reading", "pronunciation", "meaning", "due", "recent", "repeated"] as const satisfies readonly VocabularyFilter[];

const troubled = (view: DimensionView) => view.state === "possible" || view.state === "confirmed";

/** Days within which a word counts as recently encountered. */
export const recentDays = 7;

/**
 * Whether a sense belongs in a filtered list. difficult (the default list): in the collection, or with a possible or
 * confirmed difficulty in any dimension.
 */
export function matchesFilter(filter: VocabularyFilter, sense: Sense, knowledge: Knowledge, lastSeenAt: string, now: Date) {
  switch (filter) {
    case "difficult":
      return sense.marked || dimensions.some(dimension => troubled(knowledge[dimension]));
    case "listening":
      return troubled(knowledge.listening) || troubled(knowledge.connected);
    case "reading":
      return troubled(knowledge.reading);
    case "pronunciation":
      return troubled(knowledge.pronunciation);
    case "meaning":
      return troubled(knowledge.meaning);
    case "due":
      return dimensions.some(dimension => knowledge[dimension].due);
    case "recent":
      return now.getTime() - Date.parse(lastSeenAt) <= recentDays * 86_400_000;
    case "repeated":
      return dimensions.some(dimension => knowledge[dimension].observed >= repeatedOccurrences || knowledge[dimension].lapses >= repeatedLapses);
  }
}
