import { randomUUID } from "node:crypto";
import type { NewEntry, NewsRefreshRequest, NewsRefreshResult, NewsReport } from "../../shared/news/model.ts";
import type { OpenAiClient, ResponseResult } from "../ai/openai.ts";
import { ProviderError } from "../ai/provider-error.ts";
import type { JobOutcome, JobStage } from "../jobs.ts";
import { openaiReservationCost, openaiTextCost, type Pricing } from "../usage/pricing.ts";
import { mockRefresh, mockTitles } from "./mock.ts";
import { newsPromptVersion, researchInput, researchInstructions, researchSchema, titleInput, titleInstructions, titleSchema } from "./prompts.ts";
import type { ReportSigner } from "./signing.ts";
import { checkTitle, eventIdFor, type GroundedStory, groundResearch, researchOutput, titleOutput } from "./validate.ts";

// News catalogue refresh: one bounded research request with web search for one area, deterministic grounding, and one
// title request for the events that are new. Known events found again gain a report, never a new title. A refresh
// returns fewer stories rather than unverified ones, and says what it dropped.

export type RefreshContext = { readonly now: Date; readonly onStage: (stage: JobStage) => void };

export interface NewsResearcher {
  readonly id: string;
  readonly mock: boolean;
  /** The most one refresh can cost, reserved before it starts. */
  estimate(request: NewsRefreshRequest): number;
  refresh(request: NewsRefreshRequest, context: RefreshContext): Promise<JobOutcome<NewsRefreshResult>>;
  /** The most a title request for this many events can cost. */
  titlesEstimate(count: number): number;
  titles(language: string, items: readonly { id: string; reports: readonly NewsReport[] }[]): Promise<{ titles: Record<string, string>; costUsd: number }>;
}

export type OpenAiNewsOptions = {
  readonly client: OpenAiClient;
  readonly pricing: Pricing;
  readonly signer: ReportSigner;
  readonly researchModel: string;
  readonly researchEffort: string;
  readonly researchFormat: "json" | "text";
  readonly maxSearchCalls: number;
  readonly titleModel: string;
  readonly titleEffort: string;
};

const promptTokens = 3_000;
const knownTokens = 2_500;
const searchContentTokensPerCall = 12_000;
const researchOutputTokens = 12_000;
const titleTokensPerEvent = { input: 350, output: 220 };

function parseJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/u, "").replace(/\s*```$/u, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

/** Titles for grounded events: support language and, for new events, Japanese. Invalid titles are left out. */
export function acceptTitles(output: unknown, events: readonly { sourceTitles: readonly string[] }[], japanese: boolean) {
  const parsed = titleOutput.safeParse(output);
  const result = new Map<number, { title: string; ja?: string }>();
  if (!parsed.success) return result;
  for (const item of parsed.data.titles) {
    const event = events[item.index];
    if (!event || result.has(item.index)) continue;
    const title = checkTitle(item.title, "support", event.sourceTitles);
    const ja = japanese ? checkTitle(item.title_ja, "ja", event.sourceTitles) : undefined;
    if (!title || (japanese && !ja)) continue;
    result.set(item.index, { title, ...(ja ? { ja } : {}) });
  }
  return result;
}

/** The signed reports and new entries of a grounded refresh. */
export function assemble(request: NewsRefreshRequest, stories: readonly GroundedStory[], titles: ReadonlyMap<number, { title: string; ja?: string }>, signer: ReportSigner, model: string, now: Date) {
  const retrievedAt = now.toISOString();
  const entries: NewEntry[] = [];
  const updates: { id: string; report: NewsReport }[] = [];
  let untitled = 0;
  const fresh = stories.filter(story => !story.continues);
  for (const story of stories) {
    const eventId = story.continues ?? eventIdFor(story.urls);
    const report = signer.sign({ id: randomUUID(), eventId, scopeId: request.scope.id, retrievedAt, model, ...story.report });
    if (story.continues) {
      updates.push({ id: story.continues, report });
      continue;
    }
    const title = titles.get(fresh.indexOf(story));
    if (!title?.ja) {
      untitled++;
      continue;
    }
    entries.push({ id: eventId, category: story.report.category, titles: { [request.language]: title.title, ja: title.ja }, report });
  }
  return { entries, updates, untitled };
}

export class OpenAiNewsResearcher implements NewsResearcher {
  readonly id = "openai";
  readonly mock = false;
  readonly #options: OpenAiNewsOptions;

  constructor(options: OpenAiNewsOptions) {
    this.#options = options;
  }

  #researchCost() {
    const { pricing, researchModel, maxSearchCalls } = this.#options;
    return openaiReservationCost(pricing, researchModel, {
      inputTokens: promptTokens + knownTokens + maxSearchCalls * searchContentTokensPerCall,
      outputTokens: researchOutputTokens,
      searchCalls: maxSearchCalls,
    });
  }

  titlesEstimate(count: number) {
    return openaiReservationCost(this.#options.pricing, this.#options.titleModel, {
      inputTokens: 1_200 + count * titleTokensPerEvent.input,
      outputTokens: 400 + count * titleTokensPerEvent.output,
      searchCalls: 0,
    });
  }

  estimate() {
    return this.#researchCost() + this.titlesEstimate(12);
  }

  async refresh(request: NewsRefreshRequest, context: RefreshContext): Promise<JobOutcome<NewsRefreshResult>> {
    const options = this.#options;
    let cost = 0;
    let inFlightMax = 0;
    const call = async (body: Parameters<OpenAiClient["respond"]>[0], maxCost: number): Promise<ResponseResult> => {
      inFlightMax = maxCost;
      try {
        const result = await options.client.respond(body);
        cost += openaiTextCost(options.pricing, body.model, { ...result.usage, searchCalls: result.searchCalls });
        inFlightMax = 0;
        return result;
      } catch (error) {
        const meta = error as Partial<Pick<ResponseResult, "usage" | "searchCalls">>;
        if (meta.usage) {
          cost += openaiTextCost(options.pricing, body.model, { ...meta.usage, searchCalls: meta.searchCalls ?? 0 });
          inFlightMax = 0;
        }
        throw error;
      }
    };
    try {
      context.onStage("researching");
      const scope = request.scope;
      const research = await call({
        model: options.researchModel,
        instructions: options.researchFormat === "json"
          ? researchInstructions
          : `${researchInstructions}\n\nReturn only a JSON object matching this JSON Schema, without code fences:\n${JSON.stringify(researchSchema)}`,
        input: researchInput(request),
        effort: options.researchEffort,
        maxOutputTokens: researchOutputTokens,
        ...(options.researchFormat === "json" ? { schema: { name: "news_catalogue", schema: researchSchema } } : {}),
        webSearch: {
          maxCalls: options.maxSearchCalls,
          // Only the coarse area the learner chose: never more precise than a town.
          location: scope.kind === "global" ? undefined : {
            country: scope.country,
            ...(scope.kind !== "country" && scope.region ? { region: scope.region } : {}),
            ...(scope.kind === "locality" ? { city: scope.locality ?? scope.municipality } : {}),
            ...(request.timeZone ? { timezone: request.timeZone } : {}),
          },
        },
      }, this.#researchCost());
      context.onStage("validating");
      const parsed = researchOutput.safeParse(parseJson(research.text));
      if (!parsed.success) return { ok: false, code: "RESEARCH_FORMAT", message: "The news search did not return a usable result.", costUsd: cost };
      const grounding = groundResearch(parsed.data, request, [...research.consulted, ...research.citations.map(item => item.url)], context.now);
      const fresh = grounding.stories.filter(story => !story.continues);
      let titles = new Map<number, { title: string; ja?: string }>();
      if (fresh.length > 0) {
        context.onStage("writing");
        const events = fresh.map((story, index) => ({ index, summary: story.report.summary, facts: story.report.facts.slice(0, 4), category: story.report.category }));
        const response = await call({
          model: options.titleModel,
          instructions: titleInstructions,
          input: titleInput(request.language, events, true),
          effort: options.titleEffort,
          maxOutputTokens: 400 + fresh.length * titleTokensPerEvent.output,
          schema: { name: "news_titles", schema: titleSchema },
        }, this.titlesEstimate(fresh.length));
        titles = acceptTitles(parseJson(response.text), fresh.map(story => ({ sourceTitles: story.report.sources.map(source => source.title) })), true);
      }
      const assembled = assemble(request, grounding.stories, titles, options.signer, `${options.researchModel}/${newsPromptVersion}`, context.now);
      return {
        ok: true,
        costUsd: cost,
        detail: `news ${request.scope.kind}, ${assembled.entries.length} new, ${assembled.updates.length} updated`,
        result: {
          scopeId: request.scope.id,
          language: request.language,
          retrievedAt: context.now.toISOString(),
          entries: assembled.entries,
          updates: assembled.updates,
          dropped: { ...grounding.dropped, titles: assembled.untitled },
          searchCalls: research.searchCalls,
          mock: false,
        },
      };
    } catch (error) {
      if (error instanceof ProviderError) {
        return { ok: false, code: error.code, message: error.message, costUsd: error.charge === "none" ? cost : cost + inFlightMax };
      }
      throw error;
    }
  }

  async titles(language: string, items: readonly { id: string; reports: readonly NewsReport[] }[]) {
    const options = this.#options;
    const events = items.map((item, index) => {
      const report = item.reports[0];
      return { index, summary: report.summary, facts: report.facts.slice(0, 4), category: report.category };
    });
    const model = options.titleModel;
    // A provider error propagates to the caller's reservation, which records it conservatively (server/app.ts).
    const response = await options.client.respond({
      model,
      instructions: titleInstructions,
      input: titleInput(language, events, false),
      effort: options.titleEffort,
      maxOutputTokens: 400 + items.length * titleTokensPerEvent.output,
      schema: { name: "news_titles", schema: titleSchema },
    });
    const accepted = acceptTitles(parseJson(response.text), items.map(item => ({ sourceTitles: item.reports.flatMap(report => report.sources.map(source => source.title)) })), false);
    const titles: Record<string, string> = {};
    for (const [index, value] of accepted) titles[items[index].id] = value.title;
    return { titles, costUsd: openaiTextCost(options.pricing, model, { ...response.usage, searchCalls: 0 }) };
  }
}

/**
 * Fictional catalogue entries from fixtures, without any network request or cost, for development and tests. Every
 * entry is labelled mock. Areas named with "mock-fail" fail and "mock-empty" find nothing.
 */
export class MockNewsResearcher implements NewsResearcher {
  readonly id = "mock";
  readonly mock = true;
  readonly #signer: ReportSigner;
  readonly #delayMs: number;

  constructor(signer: ReportSigner, delayMs = 0) {
    this.#signer = signer;
    this.#delayMs = delayMs;
  }

  estimate() {
    return 0;
  }

  titlesEstimate() {
    return 0;
  }

  async refresh(request: NewsRefreshRequest, context: RefreshContext): Promise<JobOutcome<NewsRefreshResult>> {
    context.onStage("researching");
    if (this.#delayMs > 0) await new Promise(resolve => setTimeout(resolve, this.#delayMs));
    const text = JSON.stringify(request.scope).toLowerCase();
    if (text.includes("mock-fail")) return { ok: false, code: "PROVIDER_UNAVAILABLE", message: "The mock search failed, as asked.", costUsd: 0 };
    context.onStage("validating");
    const { stories, retrieved, dropped } = mockRefresh(request, context.now);
    const grounding = groundResearch({ suitable: true, stories }, request, retrieved, context.now);
    const fresh = grounding.stories.filter(story => !story.continues);
    context.onStage("writing");
    const titles = mockTitles(fresh, request.language);
    const assembled = assemble(request, grounding.stories, titles, this.#signer, "mock", context.now);
    return {
      ok: true,
      costUsd: 0,
      detail: `mock news ${request.scope.kind}`,
      result: {
        scopeId: request.scope.id,
        language: request.language,
        retrievedAt: context.now.toISOString(),
        entries: assembled.entries,
        updates: assembled.updates,
        dropped: { stories: grounding.dropped.stories + dropped, sources: grounding.dropped.sources, titles: assembled.untitled },
        searchCalls: 0,
        mock: true,
      },
    };
  }

  async titles(language: string, items: readonly { id: string; reports: readonly NewsReport[] }[]) {
    const titles: Record<string, string> = {};
    for (const item of items) titles[item.id] = `[${language}] ${mockTitles([{ report: item.reports[0] }], "en").get(0)?.title ?? "Mock news"}`;
    return { titles, costUsd: 0 };
  }
}
