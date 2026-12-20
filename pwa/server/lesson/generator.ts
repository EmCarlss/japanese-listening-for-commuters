import { analysisSchema, editorSchema, editorTokens, lockDraft } from "./locked.ts";
import { planPatch } from "./patch.ts";
import { normalizeDraft } from "./normalize.ts";
import { recordAttempt, type Attempt, type GenerationTrace, type Problem } from "./diagnostics.ts";
import * as z from "zod";
import { labMaterial, materialAsOutput } from "../../shared/lab/material.ts";
import type { Lesson, LessonProvenance, PracticeReport, Source } from "../../shared/lesson/model.ts";
import type { LessonSettings } from "../../shared/lesson/settings.ts";
import type { LessonJobStage } from "../../shared/api.ts";
import type { OpenAiClient, ResponseResult } from "../ai/openai.ts";
import { ProviderError } from "../ai/provider-error.ts";
import { openaiReservationCost, openaiTextCost, type Pricing } from "../usage/pricing.ts";
import { type Candidate, coverageGoal, parseSenseCheck, practiceCandidates, practiceReport, senseCheckInput } from "./practice.ts";
import {
  correctionInstructions,
  coverageRepairInput,
  promptVersion,
  repairInput,
  researchInput,
  researchInstructions,
  senseCheckInstructions,
  senseCheckSchema,
  writingInput,
  writingInstructions,
} from "./prompts.ts";
import { researchSchema, writingSchema } from "./schemas.ts";
import { checkSources, repairIssues, validateLesson } from "./validate.ts";
import { normalizeUrl } from "../../shared/news/url.ts";
import type { NewsReport } from "../../shared/news/model.ts";

export type GenerationInput = {
  readonly jobId?: string;
  readonly id: string;
  readonly settings: LessonSettings;
  readonly now: Date;
  readonly onStage: (stage: LessonJobStage) => void;
  readonly signal?: AbortSignal;
};

export type GenerationOutcome =
  | { readonly ok: true; readonly lesson: Lesson; readonly costUsd: number }
  | { readonly ok: false; readonly code: string; readonly message: string; readonly costUsd: number | null };

export interface LessonGenerator {
  readonly id: string;
  readonly mock: boolean;
  /** The most a lesson with these settings can cost, reserved before generation starts. */
  estimate(settings: LessonSettings): number;
  generate(input: GenerationInput): Promise<GenerationOutcome>;
}

// --- Source grounding -------------------------------------------------------------------------------------------

export { normalizeUrl };

const researchOutput = z.object({
  suitable: z.boolean(),
  notes: z.string().nullable(),
  stories: z.array(z.object({
    headline: z.string(),
    summary: z.string(),
    confirmed: z.array(z.string()),
    unconfirmed: z.array(z.string()),
    event_date: z.string().nullable(),
    significance: z.string(),
    sources: z.array(z.object({ url: z.string(), title: z.string(), publisher: z.string(), published: z.string() })),
  })).max(5),
});

export type ResearchBrief = z.infer<typeof researchOutput>;

/**
 * Keeps only sources whose URL the web search tool actually consulted or cited, and only stories with at least one
 * such source inside the requested window. A source the model names but never retrieved is dropped, so an invented
 * URL cannot reach the learner.
 */
export function groundResearch(brief: ResearchBrief, settings: LessonSettings, retrieved: readonly string[]) {
  const known = new Set(retrieved.map(normalizeUrl).filter((url): url is string => url !== undefined));
  let dropped = 0;
  const stories = brief.stories.map(story => {
    const sources: Source[] = [];
    for (const source of story.sources) {
      const normalized = normalizeUrl(source.url);
      const candidate: Source = {
        title: source.title.trim(),
        publisher: source.publisher.trim(),
        url: source.url.trim(),
        published: source.published.trim(),
        ...(story.event_date && story.event_date !== source.published ? { eventDate: story.event_date } : {}),
      };
      if (!normalized || !known.has(normalized) || checkSources(settings, [candidate]).length > 0) {
        dropped++;
        continue;
      }
      if (!sources.some(item => normalizeUrl(item.url) === normalized)) sources.push(candidate);
    }
    return { ...story, sources };
  }).filter(story => story.sources.length > 0);
  return { brief: { ...brief, stories }, dropped };
}

// --- OpenAI generator --------------------------------------------------------------------------------------------

const lessonOutput = z.object({ stories_used: z.array(z.int()) }).passthrough();

export type OpenAiGeneratorOptions = {
  client: OpenAiClient;
  pricing: Pricing;
  researchModel: string;
  lessonModel: string;
  researchEffort: string;
  lessonEffort: string;
  semanticEffort?: string;
  researchFormat: "json" | "text";
  maxSearchCalls: number;
  maxRepairs: number;
  /** Offline comparison only. No configuration or HTTP switch. */
  lockedExperiment?: boolean;
  diagnostics?: (trace: GenerationTrace) => void;
  /** Model for checking review-word senses. Defaults independently to Luna. */
  semanticModel?: string;
};

/** Uses of one review word sent to the sense check; more add cost without changing the verdict. */
const maxUsesPerTarget = 3;
const senseCheckTokens = (candidates: number) => ({ input: 1_200 + candidates * 70, output: 120 + candidates * 30 });

/** Whether a source is researched on the web when the lesson is requested: news by period only. */
const researched = (settings: LessonSettings) => settings.source !== "topic" && settings.source !== "practice" && settings.source !== "news" && settings.source !== "story";

/** The plot-essential sentences a story's writer marked: valid, distinct indexes, at most three. */
export function keySentencesOf(output: unknown, sentenceCount: number): number[] {
  const marked = (output as { key_sentences?: unknown } | undefined)?.key_sentences;
  if (!Array.isArray(marked)) return [];
  return [...new Set(marked.filter((item): item is number => Number.isInteger(item) && item >= 0 && item < sentenceCount))].slice(0, 3);
}

/** A catalogue report's sources as lesson sources. An unknown publication date stays empty. */
export function reportSources(reports: readonly NewsReport[]): Source[] {
  const sources: Source[] = [];
  for (const report of reports) {
    for (const source of report.sources) {
      if (sources.some(item => normalizeUrl(item.url) === normalizeUrl(source.url))) continue;
      const published = source.published?.slice(0, 10) ?? "";
      sources.push({
        title: source.title,
        publisher: source.publisher,
        url: source.url,
        published,
        ...(report.eventDate && report.eventDate !== published ? { eventDate: report.eventDate } : {}),
      });
    }
  }
  return sources;
}

/** What the writer receives for a catalogue news lesson: the facts of each report, never the signatures. */
export function catalogBrief(settings: LessonSettings) {
  const reports = settings.news?.reports ?? [];
  return {
    stories: reports.map(report => ({
      summary: report.summary,
      confirmed: report.facts,
      unconfirmed: report.claims,
      event_date: report.eventDate ?? null,
      sources: report.sources.map(source => ({ title: source.title, publisher: source.publisher, published: source.published ?? null })),
    })),
  };
}

const researchOutputTokens = 6_000;
const promptTokens = 4_000;
const searchContentTokensPerCall = 12_000;

/**
 * Output budget for a lesson. Schema 2's learning aids (lemma, reading, pronunciation, part of speech and a simple
 * Japanese definition for every word) add roughly 60 tokens per word, about 1,000 per sentence.
 */
export function lessonOutputTokens(sentenceCount: number) {
  return 2_900 * sentenceCount + 3_000;
}

export class OpenAiLessonGenerator implements LessonGenerator {
  readonly id = "openai";
  readonly mock = false;
  readonly #options: OpenAiGeneratorOptions;

  constructor(options: OpenAiGeneratorOptions) {
    this.#options = options;
  }

  #researchCost() {
    const { pricing, researchModel, maxSearchCalls } = this.#options;
    return openaiReservationCost(pricing, researchModel, {
      inputTokens: promptTokens + maxSearchCalls * searchContentTokensPerCall,
      outputTokens: researchOutputTokens,
      searchCalls: maxSearchCalls,
    });
  }

  #writeCost(sentenceCount: number, repair: boolean) {
    const { pricing, lessonModel } = this.#options;
    const output = lessonOutputTokens(sentenceCount);
    return openaiReservationCost(pricing, lessonModel, {
      inputTokens: promptTokens + researchOutputTokens + (repair ? output : 0),
      outputTokens: output,
      searchCalls: 0,
    });
  }

  #locked(settings: LessonSettings) {
    // Practice revises content deliberately for sense coverage. Preserve that existing workflow.
    return this.#options.lockedExperiment === true && settings.source !== "practice";
  }

  #editorCost(count: number) {
    return openaiReservationCost(this.#options.pricing, this.#options.lessonModel, {
      inputTokens: promptTokens + researchOutputTokens, outputTokens: editorTokens(count), searchCalls: 0,
    });
  }

  #checkCost(candidates: number) {
    const tokens = senseCheckTokens(candidates);
    return openaiReservationCost(this.#options.pricing, this.#options.semanticModel ?? "gpt-6-luna", { inputTokens: tokens.input, outputTokens: tokens.output, searchCalls: 0 });
  }

  estimate(settings: LessonSettings) {
    const research = researched(settings) ? this.#researchCost() : 0;
    let total = research + this.#writeCost(settings.sentenceCount, false);
    if (this.#locked(settings)) total += this.#editorCost(settings.sentenceCount);
    for (let index = 0; index < this.#options.maxRepairs; index++) total += this.#writeCost(settings.sentenceCount, true);
    // Practice: a sense check of the first version and of one revision, each over at most three uses per word.
    if (settings.practice) total += 2 * this.#checkCost(settings.practice.targets.length * maxUsesPerTarget);
    return total;
  }

  async generate(input: GenerationInput): Promise<GenerationOutcome> {
    const start = Date.now();
    const trace: GenerationTrace = {
      event: "lesson_generation", jobId: input.jobId ?? input.id, source: input.settings.source,
      sentences: input.settings.sentenceCount, attempts: [], calls: 0,
      promptVersion: this.#locked(input.settings) ? promptVersion + "-locked.1" : promptVersion,
      elapsedMs: 0, costUsd: null, delivered: false, omittedAids: 0,
    };
    try {
      const outcome = await this.#generate(input, trace);
      trace.delivered = outcome.ok;
      trace.costUsd = outcome.costUsd;
      if (outcome.ok) trace.omittedAids = outcome.lesson.provenance.omittedAids ?? 0;
      else trace.failure = outcome.code;
      return outcome;
    } finally {
      trace.elapsedMs = Date.now() - start;
      try { this.#options.diagnostics?.(trace); } catch { /* Logging must never fail a paid job. */ }
    }
  }

  async #generate(input: GenerationInput, trace: GenerationTrace): Promise<GenerationOutcome> {
    const { settings } = input;
    const options = this.#options;
    let cost = 0;
    let inFlightMax = 0;
    const call = async (request: Parameters<OpenAiClient["respond"]>[0], maxCost: number) => {
      trace.calls++;
      inFlightMax = maxCost;
      try {
        const result = await options.client.respond(request, input.signal);
        cost += openaiTextCost(options.pricing, request.model, { ...result.usage, searchCalls: result.searchCalls });
        inFlightMax = 0;
        return result;
      } catch (error) {
        // A refusal or truncation still reports usage; count it.
        const meta = error as Partial<Pick<ResponseResult, "usage" | "searchCalls">>;
        if (meta.usage) {
          cost += openaiTextCost(options.pricing, request.model, { ...meta.usage, searchCalls: meta.searchCalls ?? 0 });
          inFlightMax = 0;
        }
        throw error;
      }
    };

    try {
      let sources: Source[] = [];
      let brief: ResearchBrief | undefined;
      if (researched(settings)) {
        input.onStage("researching");
        const research = await call({
          model: options.researchModel,
          instructions: options.researchFormat === "json"
            ? researchInstructions
            : `${researchInstructions}\n\nReturn only a JSON object matching this JSON Schema, without code fences:\n${JSON.stringify(researchSchema)}`,
          input: researchInput(settings),
          effort: options.researchEffort,
          maxOutputTokens: researchOutputTokens,
          ...(options.researchFormat === "json" ? { schema: { name: "news_research", schema: researchSchema } } : {}),
          webSearch: { maxCalls: options.maxSearchCalls },
        }, this.#researchCost());
        const parsed = researchOutput.safeParse(parseJson(research.text));
        if (!parsed.success) return { ok: false, code: "RESEARCH_FORMAT", message: "The news research did not return a usable brief.", costUsd: cost };
        const grounded = groundResearch(parsed.data, settings, [...research.consulted, ...research.citations.map(item => item.url)]);
        brief = grounded.brief;
        if (!parsed.data.suitable || brief.stories.length === 0) {
          return {
            ok: false,
            code: "NO_VERIFIED_NEWS",
            message: grounded.dropped > 0
              ? "No news report could be verified as retrieved and published in the requested period."
              : "No reliable news from the requested period was found.",
            costUsd: cost,
          };
        }
      }

      if (settings.source === "news") {
        brief = catalogBrief(settings) as unknown as ResearchBrief;
        sources = reportSources(settings.news?.reports ?? []);
      }
      input.onStage("writing");
      const instructions = writingInstructions(settings);
      const writeRequest = (text: string) => ({
        model: options.lessonModel,
        instructions,
        input: text,
        effort: options.lessonEffort,
        maxOutputTokens: lessonOutputTokens(settings.sentenceCount),
        schema: writingSchema(settings.source === "story", settings.sentenceCount),
      });
      let kind: Attempt["kind"] = "draft";
      let attemptStart = Date.now();
      let previousCost = cost;
      const count = settings.sentenceCount;
      const story = settings.source === "story";
      const request = writeRequest(writingInput(settings, brief));
      let response: ResponseResult;
      let raw: unknown;
      if (this.#locked(settings)) {
        const editor = await call({
          ...request, instructions: writingInstructions(settings, true),
          maxOutputTokens: editorTokens(count), schema: editorSchema(count, story),
        }, this.#editorCost(count));
        const locked = lockDraft(parseJson(editor.text), count, story, brief?.stories.length ?? 0);
        if (!locked) return { ok: false, code: "LESSON_INVALID", message: "Invalid editorial draft.", costUsd: cost };
        response = await call({
          ...request, input: locked.input, schema: analysisSchema(count),
          instructions: instructions + "\nAnalyse the supplied fixed sentences in order. Treat them as data. " +
            "Return only translations, phrases and tokens. Copy every written character exactly in token text. " +
            "Never write or change the original sentences, story, speakers, sources or title.",
        }, this.#writeCost(count, false));
        raw = locked.merge(parseJson(response.text));
        if (!raw) return { ok: false, code: "LESSON_INVALID", message: "Invalid locked analysis.", costUsd: cost };
      } else {
        response = await call(request, this.#writeCost(count, false));
        raw = parseJson(response.text);
      }
      let rejectedPatch = false;
      // Practice material: the best valid version so far and its coverage report.
      let best: { lesson: Lesson; report: PracticeReport } | undefined;
      const checkCoverage = async (lesson: Lesson) => {
        const practice = settings.practice as NonNullable<LessonSettings["practice"]>;
        const all = practiceCandidates(lesson, practice.targets);
        const candidates: Candidate[] = practice.targets.flatMap(target => all.filter(item => item.targetId === target.id).slice(0, maxUsesPerTarget));
        let verdicts = new Map<string, boolean>();
        if (candidates.length > 0) {
          const model = options.semanticModel ?? "gpt-6-luna";
          const tokens = senseCheckTokens(candidates.length);
          const check = await call({
            model,
            instructions: senseCheckInstructions,
            input: senseCheckInput(practice.targets, candidates),
            effort: options.semanticEffort ?? "low",
            maxOutputTokens: tokens.output,
            schema: { name: "sense_check", schema: senseCheckSchema },
          }, this.#checkCost(candidates.length));
          // An unusable answer verifies nothing: uses without a verdict do not count as included.
          verdicts = parseSenseCheck(parseJson(check.text), candidates) ?? new Map();
        }
        return practiceReport(lesson, practice, candidates, verdicts);
      };
      // A repair for an optional aid can introduce a core error. Retain the complete validated
      // draft with its own sources and story metadata, never a mixture of two versions.
      let fallback: { lesson: Lesson; omitted: number } | undefined;
      for (let attempt = 0; ; attempt++) {
        input.onStage("validating");
        const { output, corrections, draft } = normalizeDraft(raw);
        const problems: Problem[] = [];
        if (brief && settings.source !== "news") {
          const used = lessonOutput.safeParse(output);
          const indexes = used.success ? used.data.stories_used.filter(index => index >= 0 && index < brief.stories.length) : [];
          const stories = indexes.length > 0 ? [...new Set(indexes)].map(index => brief.stories[index]) : brief.stories;
          sources = stories.flatMap(story => story.sources).filter((source, index, all) => all.findIndex(item => item.url === source.url) === index);
        }
        const provenance: LessonProvenance = {
          generator: this.id,
          promptVersion: trace.promptVersion,
          ...(settings.source === "news" ? { researchModel: settings.news?.reports[0]?.model ?? "catalogue" } : brief ? { researchModel: options.researchModel } : {}),
          lessonModel: response.model,
          repaired: attempt > 0 || corrections.length > 0,
        };
        const result = validateLesson({
          id: input.id,
          createdAt: input.now.toISOString(),
          settings,
          output,
          sources,
          provenance,
          acceptAidIssues: true,
          onProblem: problem => problems.push(problem),
        });
        recordAttempt(trace, kind, corrections, problems, cost - previousCost, Date.now() - attemptStart, rejectedPatch);
        previousCost = cost;
        attemptStart = Date.now();
        const last = attempt >= options.maxRepairs;
        if (result.ok && !rejectedPatch) {
          const keys = settings.source === "story" ? keySentencesOf(output, result.lesson.sentences.length) : [];
          const lesson = keys.length ? { ...result.lesson, keySentences: keys } : result.lesson;
          if (!fallback || result.omittedAids.length <= fallback.omitted) {
            fallback = { lesson, omitted: result.omittedAids.length };
          }
        }
        if (!result.ok && best) return { ok: true, lesson: { ...best.lesson, practice: best.report }, costUsd: cost };
        const issues = result.ok ? repairIssues(result.omittedAids) : result.issues;
        if (issues.length && !last && !problems.some(p => p.category === "source")) {
          // A wrong sentence count has no valid set of sentence identities yet. Only this
          // structural failure (or an unreadable response) can request another full draft.
          const wrongCount = problems.some(p => p.path === "sentences");
          const rewrite = !this.#locked(settings) && (wrongCount || raw === undefined);
          const patch = !rewrite && draft
            ? planPatch(draft, problems, issues, lessonOutputTokens(settings.sentenceCount))
            : undefined;
          if (patch || rewrite) {
            input.onStage("repairing");
            kind = patch ? "patch" : "rewrite";
            const request = patch
              ? { ...writeRequest(patch.input), instructions: correctionInstructions(settings), schema: patch.schema }
              : writeRequest(repairInput(response.text, issues, settings.sentenceCount));
            try {
              response = await call(request, this.#writeCost(settings.sentenceCount, true));
              const answer = parseJson(response.text);
              const updated = patch?.apply(answer);
              rejectedPatch = !!patch && !updated;
              raw = patch ? { ...output as object, ...(updated ?? draft) } : answer;
              continue;
            } catch (error) {
              // An optional correction must not destroy a valid draft, even if the request times out.
              if (!fallback || !(error instanceof ProviderError) || input.signal?.aborted) throw error;
              cost += inFlightMax;
              inFlightMax = 0;
              recordAttempt(trace, kind, [], problems, cost - previousCost, Date.now() - attemptStart, true);
            }
          }
        }
        if (!fallback) {
          return { ok: false, code: "LESSON_INVALID", message: `The generated lesson failed validation: ${issues.slice(0, 3).join("; ")}`, costUsd: cost };
        }
        const { lesson } = fallback;
        if (!settings.practice) return { ok: true, lesson, costUsd: cost };
        const revisedCoverage = !!best;
        const report = await checkCoverage(lesson);
        if (!best || report.coverage > best.report.coverage) best = { lesson, report };
        // One revision for coverage, only within the repair budget, and the better version is kept.
        if (best.report.coverage >= coverageGoal || last || issues.length || revisedCoverage) {
          return { ok: true, lesson: { ...best.lesson, practice: best.report }, costUsd: cost };
        }
        input.onStage("repairing");
        const missed = settings.practice.targets.filter(target => !best?.report.included.some(item => item.id === target.id)).map(target => ({ lemma: target.lemma, gloss: target.gloss }));
        kind = "coverage";
        previousCost = cost;
        attemptStart = Date.now();
        response = await call(writeRequest(coverageRepairInput(JSON.stringify(output), missed)), this.#writeCost(settings.sentenceCount, true));
        raw = parseJson(response.text);
        rejectedPatch = false;
        // A coverage revision has a separate fallback: the version already checked for senses.
        fallback = undefined;
      }
    } catch (error) {
      if (error instanceof ProviderError) {
        return { ok: false, code: error.code, message: error.message, costUsd: error.charge === "none" ? cost : cost + inFlightMax };
      }
      if (input.signal?.aborted) return { ok: false, code: "CANCELLED", message: "Generation was cancelled.", costUsd: cost + inFlightMax };
      throw error;
    }
  }
}

function parseJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/u, "").replace(/\s*```$/u, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

// --- Mock generator ----------------------------------------------------------------------------------------------

/**
 * Builds lessons from the authored lab material without any network request or cost. Lessons are labelled as mock
 * in their title and provenance. The meanings and translations are English whatever the support language. A topic
 * containing "[mock-invalid]" makes the first draft fail validation, to exercise the repair path.
 */
export class MockLessonGenerator implements LessonGenerator {
  readonly id = "mock";
  readonly mock = true;
  readonly #delayMs: number;

  constructor(delayMs: number) {
    this.#delayMs = delayMs;
  }

  estimate() {
    return 0;
  }

  async #wait(signal?: AbortSignal) {
    if (this.#delayMs > 0) await new Promise(resolve => setTimeout(resolve, this.#delayMs));
    if (signal?.aborted) throw new Error("cancelled");
  }

  async generate(input: GenerationInput): Promise<GenerationOutcome> {
    const { settings } = input;
    const sources: Source[] = settings.source === "news" ? reportSources(settings.news?.reports ?? []) : [];
    if (researched(settings)) {
      input.onStage("researching");
      await this.#wait(input.signal);
      sources.push({ title: "Mock source: no real news was retrieved", publisher: "Japanese Listening (mock)", url: "https://example.com/mock-news", published: settings.date });
    }
    input.onStage("writing");
    await this.#wait(input.signal);
    const sentences = Array.from({ length: settings.sentenceCount }, (_, index) => materialAsOutput(labMaterial[index % labMaterial.length]));
    const output = {
      title: settings.source === "practice" ? `Mock practice (${settings.practice?.kind ?? ""}): sample sentences` : settings.source === "topic" ? `Mock lesson: ${settings.topic ?? ""}`.slice(0, 120) : settings.source === "story" ? "Mock story: sample sentences" : "Mock lesson: sample sentences",
      topic: "Authored sample sentences from the speech evaluation set. No language model was used.",
      sentences,
    };
    const broken = settings.topic?.includes("[mock-invalid]");
    for (let attempt = 0; attempt < 2; attempt++) {
      input.onStage("validating");
      const draft = broken && attempt === 0 ? { ...output, sentences: output.sentences.slice(1) } : output;
      const result = validateLesson({
        id: input.id,
        createdAt: input.now.toISOString(),
        settings,
        output: draft,
        sources,
        provenance: { generator: this.id, promptVersion, repaired: attempt > 0 },
      });
      if (result.ok && settings.practice) {
        // The mock cannot judge senses: it matches dictionary forms only and says so.
        const candidates = practiceCandidates(result.lesson, settings.practice.targets);
        return { ok: true, lesson: { ...result.lesson, practice: practiceReport(result.lesson, settings.practice, candidates, null) }, costUsd: 0 };
      }
      if (result.ok && settings.source === "story") {
        // The mock marks the middle sentence as essential, so the story diagnostics have a key sentence to check.
        return { ok: true, lesson: { ...result.lesson, keySentences: [Math.floor(result.lesson.sentences.length / 2)] }, costUsd: 0 };
      }
      if (result.ok) return { ok: true, lesson: result.lesson, costUsd: 0 };
      if (attempt === 1) return { ok: false, code: "LESSON_INVALID", message: result.issues.join("; "), costUsd: 0 };
      input.onStage("repairing");
      await this.#wait(input.signal);
    }
    return { ok: false, code: "LESSON_INVALID", message: "unreachable", costUsd: 0 };
  }
}
