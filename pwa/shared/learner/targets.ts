import { segmentsText } from "../lesson/annotated.ts";
import { type JlptLevel, wordsPerSentence } from "../lesson/levels.ts";
import type { PartOfSpeech } from "../lesson/model.ts";
import type { PracticeFocus, PracticeKind, PracticeTarget } from "../lesson/settings.ts";
import { familiarityGoal } from "./coverage.ts";
import type { Knowledge } from "./evidence.ts";
import { shortHash } from "./exposure.ts";
import type { FrequencyLookup } from "./frequency.ts";
import { type Dimension, dimensions, type Lexeme, type Sense } from "./model.ts";
import { recallProbability } from "./review.ts";

// Choosing the review words for personalized review material: a transparent, deterministic score per sense, so the
// selection can be explained and tested. The language model receives only this bounded set, never the learner's whole
// vocabulary. Grouping the words into a coherent text is left to the model, which may leave out words that do not fit.
//
// | Signal (in the dimensions the material practises) | Points |
// | A review is due                                   | 3, plus 0.3 per overdue day (at most 7) |
// | Confirmed difficulty (last retrieval failed)       | 3 |
// | Possible difficulty                                | 1.5, plus 0.5 per further sentence (at most 1.5) |
// | Learning                                           | 1 |
// | Recalled recently                                  | −2 |
// | Forgetting risk                                    | 2 × (1 − recall probability), when known |
// | Lapses                                             | 0.5 each, at most 2 |
// | In the difficult-word collection                   | 1 |
// | Met fewer than 3 times                             | 0.5: it needs new contexts |
// | Among the 5,000 most frequent words                | 0.5: more useful to know (when frequency data is loaded) |
// | Met in the last 12 hours                           | −2: avoid immediate repetition |
//
// Then: grammatical words (particles, auxiliaries) are left to word exercises, since practising them in a new text is
// grammar, which this model does not track; and words whose last review failed take at most half the places, so that
// a few very hard words cannot crowd out every other due word.

export const targetLimits: Record<PracticeKind, number> = { sentences: 10, story: 20, listening: 12, reading: 12, mixed: 16 };

export const practiceFocus: Record<PracticeKind | PracticeFocus, readonly Dimension[]> = {
  sentences: dimensions,
  story: dimensions,
  listening: ["listening", "connected", "meaning"],
  reading: ["reading", "pronunciation", "meaning"],
  mixed: dimensions,
  balanced: dimensions,
};

export type ScoredTarget = {
  readonly target: PracticeTarget;
  readonly score: number;
  readonly lexemeId: string;
  /** The dimensions due, difficult or learning: the cards a successful check in the lesson can update. */
  readonly dimensions: readonly Dimension[];
};

const round = (value: number) => Math.round(value * 100) / 100;
const grammatical = new Set<PartOfSpeech>(["particle", "auxiliary"]);

export type ScoreOptions = { readonly frequency?: FrequencyLookup };

export function scoreSense(view: { lexeme: Lexeme; sense: Sense; knowledge: Knowledge }, kind: PracticeKind | PracticeFocus, now: Date, options: ScoreOptions = {}): { score: number; reasons: string[]; dimensions: Dimension[] } {
  const { lexeme, sense, knowledge } = view;
  let score = 0;
  const reasons: string[] = [];
  const chosen = new Set<Dimension>();
  let relevant = false;
  for (const dimension of practiceFocus[kind]) {
    const state = knowledge[dimension];
    const card = sense.reviews[dimension];
    if (state.state !== "unknown" || card) relevant = true;
    if (state.due && card) {
      const overdue = Math.min(7, Math.max(0, (now.getTime() - Date.parse(card.due)) / 86_400_000));
      score += 3 + overdue * 0.3;
      reasons.push(`due:${dimension}`);
      chosen.add(dimension);
    }
    if (state.state === "confirmed") {
      score += 3;
      reasons.push(`confirmed:${dimension}`);
      chosen.add(dimension);
    } else if (state.state === "possible") {
      score += 1.5 + Math.min(1.5, Math.max(0, state.observed - 1) * 0.5);
      reasons.push(`possible:${dimension}`);
      chosen.add(dimension);
    } else if (state.state === "learning") {
      score += 1;
      reasons.push(`learning:${dimension}`);
      chosen.add(dimension);
    } else if (state.state === "recalled") {
      score -= 2;
    }
    const probability = recallProbability(card, now);
    if (probability !== null && probability < 0.9) {
      score += 2 * (1 - probability);
      reasons.push(`forgetting:${dimension}`);
      chosen.add(dimension);
    }
    score += Math.min(2, (state.lapses ?? 0) * 0.5);
  }
  if (sense.marked) {
    score += 1;
    reasons.push("marked");
    relevant = true;
  }
  if (sense.encounters < 3) {
    score += 0.5;
    reasons.push("few-contexts");
  }
  const band = options.frequency?.band(lexeme.lemma, lexeme.lemmaReading);
  if (band !== undefined && band >= 1 && band <= 10) {
    score += 0.5;
    reasons.push("frequent");
  }
  const lastSeen = sense.occurrences[0]?.at;
  if (lastSeen && now.getTime() - Date.parse(lastSeen) < 12 * 3_600_000) {
    score -= 2;
    reasons.push("just-met");
  }
  return { score: relevant ? round(score) : 0, reasons: [...new Set(reasons)], dimensions: [...chosen] };
}

function practiceTarget(lexeme: Lexeme, sense: Sense, reasons: readonly string[], support: boolean): PracticeTarget {
  return {
    id: sense.id,
    lemma: lexeme.lemma,
    lemmaReading: lexeme.lemmaReading,
    gloss: sense.gloss,
    ...(sense.definition ? { definition: segmentsText(sense.definition) } : {}),
    ...(lexeme.pos ? { pos: lexeme.pos } : {}),
    seenIn: [...new Set(sense.occurrences.map(item => item.sentence))].slice(0, 2),
    reasons: reasons.slice(0, 12),
    ...(support ? { support: "high" as const } : {}),
  };
}

/**
 * The review words for review material: the highest-scoring sense of each word (one sense per word, so a lesson never
 * mixes two meanings of one word without saying so), at most `limit`, with failed words limited to half the places.
 */
export function selectTargets(
  views: readonly { lexeme: Lexeme; sense: Sense; knowledge: Knowledge }[],
  kind: PracticeKind | PracticeFocus,
  now: Date,
  limit = kind in targetLimits ? targetLimits[kind as PracticeKind] : 12,
  options: ScoreOptions & { readonly forLesson?: boolean } = {},
): ScoredTarget[] {
  const best = new Map<string, ScoredTarget & { lastSeen: string; failed: boolean }>();
  for (const view of views) {
    const { lexeme, sense, knowledge } = view;
    if (options.forLesson && lexeme.pos && grammatical.has(lexeme.pos)) continue;
    const { score, reasons, dimensions: chosen } = scoreSense(view, kind, now, options);
    if (score <= 0) continue;
    const failed = reasons.some(reason => reason.startsWith("confirmed:"));
    const lapses = Math.max(0, ...Object.values(sense.reviews).map(card => card?.lapses ?? 0));
    const target = practiceTarget(lexeme, sense, reasons, failed && lapses >= 2);
    const lastSeen = sense.occurrences[0]?.at ?? lexeme.lastSeenAt;
    const existing = best.get(lexeme.id);
    if (!existing || score > existing.score) best.set(lexeme.id, { target, score, lexemeId: lexeme.id, dimensions: chosen, lastSeen, failed });
  }
  const ranked = [...best.values()].sort((a, b) => b.score - a.score || (a.lastSeen < b.lastSeen ? -1 : 1));
  const maxFailed = Math.max(1, Math.ceil(limit / 2));
  const chosen: typeof ranked = [];
  let failed = 0;
  for (const item of ranked) {
    if (chosen.length >= limit) break;
    if (item.failed && failed >= maxFailed) continue;
    if (item.failed) failed++;
    chosen.push(item);
  }
  return chosen.map(({ lastSeen: _lastSeen, failed: _failed, ...item }) => item);
}

// --- Sizing ----------------------------------------------------------------------------------------------------

/**
 * How many review words fit in a review lesson of this length while about 95% of its running words stay familiar:
 * sentences × typical words per sentence at the level × 5%, between 1 and 12. Ten sentences at N3 give 6.
 */
export function reviewTargetCount(sentences: number, level: JlptLevel, goal = familiarityGoal) {
  return Math.min(12, Math.max(1, Math.round(sentences * wordsPerSentence[level] * (1 - goal))));
}

/** A shorter lesson when few words are waiting: enough sentences for the available words, at least three. */
export function reviewSentenceCount(available: number, desired: number, level: JlptLevel, goal = familiarityGoal) {
  const perSentence = wordsPerSentence[level] * (1 - goal);
  return Math.min(desired, Math.max(3, Math.ceil(available / perSentence)));
}

// --- Calibration ------------------------------------------------------------------------------------------------

export type CalibrationStratum = "familiar" | "moderate" | "uncertain";

export type CalibrationCandidate = {
  readonly lexemeId: string;
  readonly senseId?: string;
  readonly lemma: string;
  readonly lemmaReading: string;
  readonly gloss: string;
  readonly pos?: PartOfSpeech;
  readonly definition?: string;
  readonly seenIn?: string;
  /** The current estimate of understanding it without help, and whether the learner's evidence informs it. */
  readonly p: number;
  readonly evidence: boolean;
};

export function stratumOf(candidate: Pick<CalibrationCandidate, "p" | "evidence">): CalibrationStratum {
  if (!candidate.evidence || candidate.p < 0.5) return "uncertain";
  return candidate.p >= 0.8 ? "familiar" : "moderate";
}

/**
 * A few words that are not review words, checked like review words, so that outcomes are not only about words the
 * learner found hard (which would bias every estimate downwards). One per lesson, two in lessons with eight or more
 * review words, rotating between familiar, moderate and uncertain words by day. Deterministic for a given seed. The
 * reason is recorded with each.
 */
export function selectCalibration(candidates: readonly CalibrationCandidate[], reviewCount: number, seed: string): { target: PracticeTarget; lexemeId: string; senseId?: string; stratum: CalibrationStratum; p: number }[] {
  const count = reviewCount >= 8 ? 2 : 1;
  const strata: CalibrationStratum[] = ["familiar", "moderate", "uncertain"];
  const offset = Number.parseInt(shortHash(seed), 36) % 3;
  const order = [...strata.slice(offset), ...strata.slice(0, offset)];
  const eligible = candidates.filter(item => !(item.pos && (grammatical.has(item.pos) || item.pos === "proper-noun")) && item.gloss.trim());
  const chosen: ReturnType<typeof selectCalibration> = [];
  for (const stratum of order) {
    if (chosen.length >= count) break;
    const pool = eligible
      .filter(item => stratumOf(item) === stratum && !chosen.some(entry => entry.lexemeId === item.lexemeId))
      .sort((a, b) => (shortHash(`${seed}|${a.lexemeId}`) < shortHash(`${seed}|${b.lexemeId}`) ? -1 : 1));
    const pick = pool[0];
    if (!pick) continue;
    chosen.push({
      lexemeId: pick.lexemeId,
      ...(pick.senseId ? { senseId: pick.senseId } : {}),
      stratum,
      p: pick.p,
      target: {
        id: pick.senseId ?? `calibration:${pick.lexemeId}`,
        lemma: pick.lemma,
        lemmaReading: pick.lemmaReading,
        gloss: pick.gloss,
        ...(pick.definition ? { definition: pick.definition } : {}),
        ...(pick.pos ? { pos: pick.pos } : {}),
        seenIn: pick.seenIn ? [pick.seenIn] : [],
        reasons: [`calibration:${stratum}`],
      },
    });
  }
  return chosen;
}
