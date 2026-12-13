import type { ProfileWord, StoryProfile } from "../stories/model.ts";
import { storyLimits } from "../stories/model.ts";

// The compact vocabulary profile sent with a mini-story request, chosen on the device from the familiarity estimator's
// predictions at the moment the story is selected. Modality matters: a story is heard first, so the auditory estimate
// decides what is familiar, and a word known in writing but not by ear is a listening challenge, not a familiar word.
// Only lemmas, readings and a short meaning are sent; never evidence, history or estimates.
//
// | List      | Chosen from (each needs the learner's own evidence)                                                    |
// | familiar  | p(ear) ≥ 0.9, most recently met first: the language to build the story from                            |
// | challenge | reinforce: 0.45 ≤ p(ear) < 0.8, met before; listening: p(read) ≥ 0.8 but p(ear) < 0.65;                 |
// |           | reading: p(ear) ≥ 0.8 but p(read) < 0.6 (at most two: the story is heard first). Common words first.    |
// | avoid     | repeated difficulties (marked or confirmed difficult) with p(ear) < 0.45 that are not challenge words   |
// Grammatical words and proper nouns are never listed. Words resting on the prior alone are never in any list: the
// prior is not knowledge of this learner. With little evidence the profile is small or empty, and the level decides.

export type ProfileCandidate = {
  readonly lemma: string;
  readonly reading: string;
  readonly gloss?: string;
  readonly pos?: string;
  /** Frequency band (smaller is more common), when known. */
  readonly band?: number;
  readonly auditory: { readonly p: number; readonly evidence: boolean };
  readonly orthographic: { readonly p: number; readonly evidence: boolean };
  /** Marked or confirmed difficult in the learner model. */
  readonly difficult: boolean;
  /** Encountered at least once (heard or read). */
  readonly encountered: boolean;
  readonly lastSeen: string;
};

export type ProfileStats = { readonly candidates: number; readonly withEvidence: number; readonly sparse: boolean };

const excluded = new Set(["particle", "auxiliary", "proper-noun"]);
/** Fewer words with evidence than this: the profile is sparse and the generation relies on the level. */
export const sparseBelow = 30;

export function selectStoryProfile(candidates: readonly ProfileCandidate[], challengeCount: number): { profile: StoryProfile; stats: ProfileStats } {
  const words = candidates.filter(item => !excluded.has(item.pos ?? "") && item.lemma.trim());
  const withEvidence = words.filter(item => item.auditory.evidence || item.orthographic.evidence);
  const byRecency = (a: ProfileCandidate, b: ProfileCandidate) => (a.lastSeen < b.lastSeen ? 1 : a.lastSeen > b.lastSeen ? -1 : 0);
  const byUsefulness = (a: ProfileCandidate, b: ProfileCandidate) => (a.band ?? 99) - (b.band ?? 99) || byRecency(a, b);
  const familiar = withEvidence.filter(item => item.auditory.evidence && item.auditory.p >= 0.9).sort(byRecency);
  const word = (item: ProfileCandidate, why: ProfileWord["why"]): ProfileWord => ({ lemma: item.lemma, reading: item.reading, ...(item.gloss ? { gloss: item.gloss.slice(0, 120) } : {}), why });
  const listening = withEvidence.filter(item => item.orthographic.evidence && item.orthographic.p >= 0.8 && item.auditory.p < 0.65).sort(byUsefulness);
  const reinforce = withEvidence.filter(item => item.auditory.evidence && item.encountered && item.auditory.p >= 0.45 && item.auditory.p < 0.8).sort(byUsefulness);
  const reading = withEvidence.filter(item => item.orthographic.evidence && item.auditory.p >= 0.8 && item.orthographic.p < 0.6).sort(byUsefulness).slice(0, 2);
  // Interleave the kinds so a short list still mixes them; listening gaps first, since the story is heard.
  const challenge: ProfileWord[] = [];
  const seen = new Set<string>();
  const queues: [ProfileCandidate[], ProfileWord["why"]][] = [[listening, "listening"], [reinforce, "reinforce"], [reading, "reading"]];
  while (challenge.length < Math.min(challengeCount, storyLimits.challenge) && queues.some(([queue]) => queue.length > 0)) {
    for (const [queue, why] of queues) {
      const next = queue.shift();
      if (!next || seen.has(next.lemma) || challenge.length >= Math.min(challengeCount, storyLimits.challenge)) continue;
      seen.add(next.lemma);
      challenge.push(word(next, why));
    }
  }
  const avoid = withEvidence.filter(item => item.difficult && item.auditory.p < 0.45 && !seen.has(item.lemma)).sort(byUsefulness).map(item => item.lemma);
  return {
    profile: {
      familiar: [...new Set(familiar.map(item => item.lemma).filter(lemma => !seen.has(lemma)))].slice(0, storyLimits.familiar),
      challenge,
      avoid: [...new Set(avoid)].slice(0, storyLimits.avoid),
    },
    stats: { candidates: words.length, withEvidence: withEvidence.length, sparse: withEvidence.length < sparseBelow },
  };
}
