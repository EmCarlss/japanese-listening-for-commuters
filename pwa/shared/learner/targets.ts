import { segmentsText } from "../lesson/annotated.ts";
import type { PracticeKind, PracticeTarget } from "../lesson/settings.ts";
import type { Knowledge } from "./evidence.ts";
import { type Dimension, dimensions, type Lexeme, type Sense } from "./model.ts";
import { recallProbability } from "./review.ts";

// Choosing the review words for personalized practice material: a transparent, deterministic score per sense, so the
// selection can be explained ("why these words") and tested. The language model receives only this bounded set,
// never the learner's whole vocabulary. Grouping the words into a coherent text is left to the model, which may leave
// out words that do not fit naturally.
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
// | Met in the last 12 hours                           | −2: avoid immediate repetition |
// Word frequency is not used: no licensed word-frequency list is bundled.

export const targetLimits: Record<PracticeKind, number> = { sentences: 10, story: 20, listening: 12, reading: 12, mixed: 16 };

export const practiceFocus: Record<PracticeKind, readonly Dimension[]> = {
  sentences: dimensions,
  story: dimensions,
  listening: ["listening", "connected", "meaning"],
  reading: ["reading", "pronunciation", "meaning"],
  mixed: dimensions,
};

export type ScoredTarget = { readonly target: PracticeTarget; readonly score: number };

const round = (value: number) => Math.round(value * 100) / 100;

export function scoreSense(view: { lexeme: Lexeme; sense: Sense; knowledge: Knowledge }, kind: PracticeKind, now: Date): { score: number; reasons: string[] } {
  const { sense, knowledge } = view;
  let score = 0;
  const reasons: string[] = [];
  let relevant = false;
  for (const dimension of practiceFocus[kind]) {
    const state = knowledge[dimension];
    const card = sense.reviews[dimension];
    if (state.state !== "unknown" || card) relevant = true;
    if (state.due && card) {
      const overdue = Math.min(7, Math.max(0, (now.getTime() - Date.parse(card.due)) / 86_400_000));
      score += 3 + overdue * 0.3;
      reasons.push(`due:${dimension}`);
    }
    if (state.state === "confirmed") {
      score += 3;
      reasons.push(`confirmed:${dimension}`);
    } else if (state.state === "possible") {
      score += 1.5 + Math.min(1.5, Math.max(0, state.observed - 1) * 0.5);
      reasons.push(`possible:${dimension}`);
    } else if (state.state === "learning") {
      score += 1;
      reasons.push(`learning:${dimension}`);
    } else if (state.state === "recalled") {
      score -= 2;
    }
    const probability = recallProbability(card, now);
    if (probability !== null && probability < 0.9) {
      score += 2 * (1 - probability);
      reasons.push(`forgetting:${dimension}`);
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
  const lastSeen = sense.occurrences[0]?.at;
  if (lastSeen && now.getTime() - Date.parse(lastSeen) < 12 * 3_600_000) {
    score -= 2;
    reasons.push("just-met");
  }
  return { score: relevant ? round(score) : 0, reasons: [...new Set(reasons)] };
}

/**
 * The review words for a practice lesson: the highest-scoring sense of each word (one sense per word, so a lesson
 * never mixes two meanings of one word without saying so), at most `limit`.
 */
export function selectTargets(views: readonly { lexeme: Lexeme; sense: Sense; knowledge: Knowledge }[], kind: PracticeKind, now: Date, limit = targetLimits[kind]): ScoredTarget[] {
  const best = new Map<string, ScoredTarget & { lastSeen: string }>();
  for (const view of views) {
    const { score, reasons } = scoreSense(view, kind, now);
    if (score <= 0) continue;
    const { lexeme, sense } = view;
    const target: PracticeTarget = {
      id: sense.id,
      lemma: lexeme.lemma,
      lemmaReading: lexeme.lemmaReading,
      gloss: sense.gloss,
      ...(sense.definition ? { definition: segmentsText(sense.definition) } : {}),
      ...(lexeme.pos ? { pos: lexeme.pos } : {}),
      seenIn: [...new Set(sense.occurrences.map(item => item.sentence))].slice(0, 2),
      reasons,
    };
    const lastSeen = sense.occurrences[0]?.at ?? lexeme.lastSeenAt;
    const existing = best.get(lexeme.id);
    if (!existing || score > existing.score) best.set(lexeme.id, { target, score, lastSeen });
  }
  return [...best.values()]
    .sort((a, b) => b.score - a.score || (a.lastSeen < b.lastSeen ? -1 : 1))
    .slice(0, limit)
    .map(({ target, score }) => ({ target, score }));
}
