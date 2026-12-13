import * as z from "zod";
import { jlptLevels } from "../../shared/lesson/levels.ts";
import { sentenceCounts } from "../../shared/lesson/settings.ts";
import { flatten, violations } from "../../shared/stories/compatibility.ts";
import { repeatedPremiseAt, textSimilarity } from "../../shared/stories/diversity.ts";
import { type ProposalOutput, type ProposalRequest, type StorySpec, storyLimits } from "../../shared/stories/model.ts";
import { normalizeTitle } from "../../shared/stories/sampler.ts";
import {
  agencies,
  ageGroups,
  competences,
  conflicts,
  endings,
  environments,
  type Era,
  eraYears,
  eras,
  formIds,
  genreIds,
  goals,
  institutions,
  morals,
  motivations,
  openings,
  paces,
  perspectives,
  regionIds,
  relationships,
  roles,
  seasons,
  structures,
  taxonomyVersion,
  techniques,
  temperaments,
  themes,
  times,
  tones,
  transformations,
} from "../../shared/stories/taxonomy.ts";
import { checkTitle, supportLanguage } from "../news/validate.ts";

// Validation of story requests from the device and of the writer's proposals. A specification must use the current
// taxonomy and satisfy its compatibility rules; the server never trusts the device to have checked. Proposals are
// matched to specifications by the ids the device assigned, never by ids the model invents.

const keys = <T extends object>(record: T) => Object.keys(record) as [keyof T & string, ...(keyof T & string)[]];
const list = <T extends string>(values: readonly T[]) => values as unknown as [T, ...T[]];

export const specSchema = z.object({
  version: z.literal(taxonomyVersion),
  genre: z.enum(list(genreIds)),
  realism: z.enum(["realistic", "speculative", "fantasy", "surreal"]),
  era: z.enum(eras),
  region: z.enum(list(regionIds)),
  environment: z.enum(keys(environments)),
  institution: z.enum(keys(institutions)),
  protagonist: z.object({
    role: z.enum(keys(roles)),
    age: z.enum(keys(ageGroups)),
    competence: z.enum(keys(competences)),
    temperament: z.enum(temperaments),
    goal: z.enum(goals),
    moral: z.enum(morals),
    agency: z.enum(agencies),
    transformation: z.enum(transformations),
  }).strict(),
  cast: z.int().min(1).max(4),
  relationship: z.enum(relationships),
  form: z.enum(list(formIds)),
  perspective: z.enum(keys(perspectives)),
  conflict: z.enum(conflicts),
  motivation: z.enum(motivations),
  structure: z.enum(keys(structures)),
  ending: z.enum(keys(endings)),
  tone: z.enum(tones),
  opening: z.enum(openings),
  techniques: z.array(z.enum(keys(techniques))).min(1).max(2),
  themes: z.array(z.enum(themes)).min(1).max(2),
  pace: z.enum(keys(paces)),
  season: z.enum(seasons),
  time: z.enum(times),
}).strict();

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

const requestSchema = z.object({
  idempotencyKey: z.string(),
  language: z.string().min(2).max(35),
  level: z.enum(jlptLevels),
  sentences: z.int().min(sentenceCounts.min).max(sentenceCounts.max),
  specs: z.array(specSchema.extend({ id: z.string().regex(uuid) })).min(1).max(storyLimits.maxBatch),
  recentTitles: z.array(z.string().max(storyLimits.title)).max(storyLimits.recentTitles * 2),
}).strict();

const issuesOf = (error: z.ZodError) => error.issues.slice(0, 12).map(issue => `${issue.path.join(".") || "request"}: ${issue.message}`);

/** Problems with a specification beyond its shape: compatibility with its context. */
export function specProblems(spec: StorySpec, sentences: number, level: ProposalRequest["level"]) {
  return violations(flatten(spec), { sentences, level });
}

export function parseProposalRequest(body: unknown): { ok: true; request: ProposalRequest } | { ok: false; issues: string[] } {
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return { ok: false, issues: issuesOf(parsed.error) };
  const request = parsed.data;
  const issues: string[] = [];
  const language = supportLanguage(request.language);
  if (!language) issues.push("language: must be a valid language tag other than Japanese");
  if (new Set(request.specs.map(spec => spec.id)).size !== request.specs.length) issues.push("specs: ids must be unique");
  request.specs.forEach((spec, index) => {
    const problems = specProblems(spec, request.sentences, request.level);
    if (problems.length > 0) issues.push(`specs[${index}]: incompatible (${problems.join(", ")})`);
  });
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, request: { ...request, language: language as string } };
}

export const proposalOutput = z.object({
  proposals: z.array(z.object({
    id: z.string(),
    title: z.string(),
    title_ja: z.string(),
    place: z.string(),
    time: z.string(),
    premise: z.string(),
    plan: z.array(z.string()),
    resolution: z.string(),
  })),
});

const clip = (value: string, max: number) => value.trim().replace(/\s+/gu, " ").slice(0, max);

/** Whether a displayed time fits the era: a year must fall inside it; words ("Present day", "Edo period") pass. */
export function timeFits(time: string, era: Era) {
  const years = [...time.matchAll(/(\d{3,4})(?:s|年代)?/gu)].map(match => Number(match[1]));
  const range = eraYears[era];
  if (years.length === 0 || !range) return true;
  return years.every(year => year >= range[0] && year <= range[1]);
}

/**
 * The proposals to keep, by the ids the device assigned. A proposal is left out when a field is missing or too long,
 * a title fails the title checks or repeats a recent one, the time contradicts the era, or the premise nearly repeats
 * another proposal of the batch.
 */
export function acceptProposals(output: unknown, request: ProposalRequest): { proposals: ProposalOutput[]; dropped: number } {
  const parsed = proposalOutput.safeParse(output);
  if (!parsed.success) return { proposals: [], dropped: request.specs.length };
  const specs = new Map(request.specs.map(spec => [spec.id, spec]));
  const recent = new Set(request.recentTitles.map(normalizeTitle));
  const accepted: ProposalOutput[] = [];
  for (const item of parsed.data.proposals) {
    const spec = specs.get(item.id);
    if (!spec || accepted.some(other => other.id === item.id)) continue;
    // Story titles may be short ("The Final Patient", 京都の古書店): lower minimums than news titles.
    const title = checkTitle(item.title, "support", [], 6);
    const titleJa = checkTitle(item.title_ja, "ja", [], 4);
    const place = clip(item.place, storyLimits.place);
    const time = clip(item.time, storyLimits.time);
    const premise = clip(item.premise, storyLimits.premise);
    const resolution = clip(item.resolution, storyLimits.resolution);
    const plan = item.plan.map(beat => clip(beat, storyLimits.beat)).filter(Boolean).slice(0, storyLimits.beats);
    if (!title || !titleJa || !place || !time || premise.length < 40 || plan.length < 3 || !resolution) continue;
    if (Array.from(title).length > storyLimits.title || recent.has(normalizeTitle(title))) continue;
    if (!timeFits(time, spec.era)) continue;
    if (accepted.some(other => textSimilarity(other.premise, premise) >= repeatedPremiseAt || normalizeTitle(other.title) === normalizeTitle(title))) continue;
    accepted.push({ id: item.id, title, titleJa, place, time, premise, plan, resolution });
  }
  return { proposals: accepted, dropped: request.specs.length - accepted.length };
}

// --- Lessons from a proposal ---------------------------------------------------------------------------------------

const text = (max: number) => z.string().trim().min(1).max(max);
const lemma = z.string().trim().min(1).max(40);

export const storyLessonSchema = z.object({
  proposalId: z.string().regex(uuid),
  title: text(storyLimits.title).optional(),
  spec: specSchema,
  premise: text(storyLimits.premise),
  plan: z.array(text(storyLimits.beat)).min(1).max(storyLimits.beats),
  resolution: text(storyLimits.resolution),
  target: z.number().min(0.9).max(0.99),
  newWords: z.int().min(0).max(12),
  profile: z.object({
    familiar: z.array(lemma).max(storyLimits.familiar),
    challenge: z.array(z.object({
      lemma,
      reading: z.string().trim().min(1).max(80),
      gloss: z.string().trim().max(120).optional(),
      why: z.enum(["reinforce", "listening", "reading", "useful"]).optional(),
    }).strict()).max(storyLimits.challenge),
    avoid: z.array(lemma).max(storyLimits.avoid),
  }).strict().optional(),
  revise: z.object({
    sentences: z.array(z.string().trim().min(1).max(200)).min(1).max(sentenceCounts.max),
    replace: z.array(z.object({ lemma, reading: z.string().trim().min(1).max(80) }).strict()).max(12),
    ease: z.array(z.int().min(0).max(sentenceCounts.max)).max(sentenceCounts.max),
  }).strict().optional(),
}).strict();
