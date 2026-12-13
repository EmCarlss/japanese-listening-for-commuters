import { applyStory, challengeBudget, type ChallengeState, initialChallenge, type StoryOutcome, validChallenge } from "../../shared/learner/challenge.ts";
import { lexicalFamiliarity } from "../../shared/learner/coverage.ts";
import { lexemeIdentity } from "../../shared/learner/identity.ts";
import { revisionBetter, storyDiagnostics, storyRepairAdvice } from "../../shared/learner/story-coverage.ts";
import { type ProfileCandidate, selectStoryProfile } from "../../shared/learner/story-profile.ts";
import { defaultSupportLanguage } from "../../shared/languages.ts";
import { wordsPerSentence } from "../../shared/lesson/levels.ts";
import type { Lesson, Word } from "../../shared/lesson/model.ts";
import { type LessonSettings, localDate } from "../../shared/lesson/settings.ts";
import type { StoryProposal } from "../../shared/stories/model.ts";
import type { StoryPlan } from "../../shared/stories/plan.ts";
import { all, get, put } from "../app/db.ts";
import { learnerSnapshot } from "../app/learner.ts";
import type { Prefs } from "../app/prefs.ts";
import { estimate, lessonEstimates, loadEstimator, startingLevel } from "./estimator.ts";
import { currentLevel } from "./review-lesson.ts";

// Mini-stories for this learner: the request is prepared when the story is selected, with the current level, the
// current lexical target and a profile computed now from the familiarity estimator (never the profile of the day the
// proposal was made). After writing, the story's predicted familiarity by ear and as reading, its distribution and
// at most one revision are decided on the device. docs/standalone-pwa/stories.md.

const challengeKey = "challenge-state";

export async function loadChallenge(now = new Date()): Promise<ChallengeState> {
  return validChallenge(await get("kv", challengeKey)) ?? initialChallenge(now);
}

const grammatical = new Set(["particle", "auxiliary", "proper-noun"]);

/** Every word the learner has met, with both modality estimates, as profile candidates. */
async function profileCandidates(prefs: Prefs, now: Date) {
  const estimator = await loadEstimator(startingLevel(prefs.level, prefs.register), now);
  const [snapshot, exposures] = await Promise.all([learnerSnapshot(now), all("exposures")]);
  const exposureById = new Map(exposures.map(item => [item.id, item]));
  const language = prefs.supportLanguage ?? defaultSupportLanguage(navigator.language);
  const candidates: ProfileCandidate[] = [];
  for (const view of snapshot.senses) {
    if (grammatical.has(view.lexeme.pos ?? "")) continue;
    const exposure = exposureById.get(view.lexeme.id);
    const facts = { lemma: view.lexeme.lemma, lemmaReading: view.lexeme.lemmaReading, pos: view.lexeme.pos, sense: view.sense, events: view.evidence, exposure };
    const auditory = estimate(estimator, facts, "auditory");
    const orthographic = estimate(estimator, facts, "orthographic");
    candidates.push({
      lemma: view.lexeme.lemma,
      reading: view.lexeme.lemmaReading,
      ...(view.sense.language === language ? { gloss: view.sense.gloss } : {}),
      ...(view.lexeme.pos ? { pos: view.lexeme.pos } : {}),
      ...(estimator.frequency.band(view.lexeme.lemma, view.lexeme.lemmaReading) !== undefined ? { band: estimator.frequency.band(view.lexeme.lemma, view.lexeme.lemmaReading) } : {}),
      auditory: { p: auditory.p, evidence: auditory.evidence },
      orthographic: { p: orthographic.p, evidence: orthographic.evidence },
      difficult: view.sense.marked || Object.values(view.knowledge).some(item => item.state === "confirmed"),
      encountered: (exposure?.heard.n ?? 0) + (exposure?.read.n ?? 0) > 0 || view.sense.occurrences.length > 0,
      lastSeen: view.lexeme.lastSeenAt,
    });
  }
  return { candidates, estimator };
}

/**
 * Words this learner very probably understands by ear, for a news lesson's surrounding language: the same selection as
 * a story's familiar list, without challenge words or a target (facts come first in news).
 */
export async function familiarWords(prefs: Prefs, now = new Date()): Promise<string[]> {
  const { candidates } = await profileCandidates(prefs, now);
  return [...selectStoryProfile(candidates, 0).profile.familiar];
}

/** The settings and the local plan for writing one proposal as a story, now. */
export async function prepareStory(proposal: StoryProposal, prefs: Prefs, now = new Date()): Promise<{ settings: LessonSettings; plan: StoryPlan }> {
  const [{ candidates, estimator }, challenge] = await Promise.all([profileCandidates(prefs, now), loadChallenge(now)]);
  const level = currentLevel(prefs, estimator);
  const sentences = prefs.sentenceCount;
  const budget = challengeBudget(challenge.target, sentences, wordsPerSentence[level], candidates.length);
  const { profile, stats } = selectStoryProfile(candidates, budget.fromProfile);
  const support = prefs.supportLanguage ?? defaultSupportLanguage(navigator.language);
  const title = proposal.titles[support];
  const hasProfile = profile.familiar.length + profile.challenge.length + profile.avoid.length > 0;
  const settings: LessonSettings = {
    source: "story",
    sentenceCount: sentences,
    supportLanguage: support,
    register: level === "n1" ? "natural" : "gentler",
    learnerLevel: prefs.learnerLevel,
    level,
    levelChoice: prefs.level === "adaptive" ? "adaptive" : "manual",
    date: localDate(now),
    story: {
      proposalId: proposal.id,
      ...(title ? { title } : {}),
      spec: proposal.spec,
      premise: proposal.premise,
      plan: proposal.plan,
      resolution: proposal.resolution,
      target: challenge.target,
      newWords: Math.min(12, budget.newWords + Math.max(0, budget.fromProfile - profile.challenge.length)),
      ...(hasProfile ? { profile } : {}),
    },
  };
  const plan: StoryPlan = {
    proposalId: proposal.id,
    spec: proposal.spec,
    createdAt: now.toISOString(),
    target: challenge.target,
    profile: { familiar: profile.familiar.length, challenge: profile.challenge.length, avoid: profile.avoid.length, sparse: stats.sparse },
    challenge: profile.challenge.map(word => word.lemma),
  };
  return { settings, plan };
}

const wordsOf = (lesson: Pick<Lesson, "sentences">) => lesson.sentences.flatMap(sentence => sentence.phrases.flatMap(phrase => phrase.tokens)).filter((token): token is Word => token.kind === "word");

/** The predictions and diagnostics of a written story, before anyone has heard it. */
async function assess(lesson: Lesson, plan: StoryPlan, prefs: Prefs) {
  const estimator = await loadEstimator(startingLevel(prefs.level, prefs.register));
  const challenge = new Set(plan.challenge);
  const challengeIds = new Set(wordsOf(lesson).filter(word => challenge.has(lexemeIdentity(word).lemma)).map(word => word.id));
  const [byEar, byReading] = await Promise.all([lessonEstimates(lesson, "auditory", estimator), lessonEstimates(lesson, "orthographic", estimator)]);
  const auditory = lexicalFamiliarity(lesson, byEar, challengeIds, "auditory", plan.target);
  const orthographic = lexicalFamiliarity(lesson, byReading, challengeIds, "orthographic", plan.target);
  const diagnostics = storyDiagnostics(lesson, byEar, challengeIds, lesson.keySentences ?? []);
  const used = new Set(wordsOf(lesson).filter(word => challengeIds.has(word.id)).map(word => lexemeIdentity(word).lemma)).size;
  return { auditory, orthographic, diagnostics, used, challenge };
}

/**
 * After writing: the story's predictions by ear and as reading, and whether one revision is justified. With an earlier
 * version (this is the revision), the better of the two is kept.
 */
export async function finalizeStory(lesson: Lesson, plan: StoryPlan, settings: LessonSettings, prefs: Prefs, original?: Lesson): Promise<{ lesson: Lesson; revise?: LessonSettings }> {
  const assessed = await assess(lesson, plan, prefs);
  const withPlan = (item: Lesson, revision: StoryPlan["revision"], reason: StoryPlan["revisionReason"], values = assessed): Lesson => ({
    ...item,
    story: { ...plan, auditory: values.auditory, orthographic: values.orthographic, diagnostics: values.diagnostics, revision, revisionReason: reason },
  });
  if (original?.story?.auditory && original.story.diagnostics) {
    const before = { expected: original.story.auditory.expected, clusters: original.story.diagnostics.clusters.length, challengeUsed: original.story.challenge.filter(lemma => wordsOf(original).some(word => lexemeIdentity(word).lemma === lemma)).length };
    const after = { expected: assessed.auditory.expected, clusters: assessed.diagnostics.clusters.length, challengeUsed: assessed.used };
    return revisionBetter(before, after)
      ? { lesson: withPlan(lesson, "revised", original.story.revisionReason) }
      : { lesson: { ...original, story: { ...original.story, revision: "kept" } } };
  }
  const advice = storyRepairAdvice(assessed.auditory, assessed.diagnostics, plan.target, assessed.challenge);
  const assessedLesson = withPlan(lesson, "none", advice.reason);
  if (!advice.advised || !settings.story) return { lesson: assessedLesson };
  return {
    lesson: assessedLesson,
    revise: {
      ...settings,
      story: {
        ...settings.story,
        revise: {
          sentences: lesson.sentences.map(sentence => sentence.text.slice(0, 200)),
          replace: advice.replace.map(word => ({ lemma: word.lemma.slice(0, 40), reading: word.reading.slice(0, 80) })),
          ease: [...advice.ease],
        },
      },
    },
  };
}

/** Records what listening to a story showed, once per story, and moves the challenge target if the evidence justifies it. */
export async function recordStoryOutcome(lesson: Lesson, signals: Omit<StoryOutcome, "lessonId" | "target" | "predicted" | "priorOnlyShare">, now = new Date()) {
  const plan = lesson.story;
  if (!plan?.auditory) return;
  const state = await loadChallenge(now);
  const next = applyStory(state, {
    ...signals,
    lessonId: lesson.id,
    target: plan.target,
    predicted: plan.auditory.expected,
    priorOnlyShare: plan.auditory.counted > 0 ? plan.auditory.priorOnly / plan.auditory.counted : 1,
  }, now);
  if (next !== state) await put("kv", challengeKey, next);
}
