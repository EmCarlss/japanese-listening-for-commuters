import type { ProposalRequest, ProposalResult } from "../../shared/stories/model.ts";
import { genres, regions } from "../../shared/stories/taxonomy.ts";
import type { OpenAiClient, ResponseResult } from "../ai/openai.ts";
import { ProviderError } from "../ai/provider-error.ts";
import type { JobOutcome, JobStage } from "../jobs.ts";
import { openaiReservationCost, openaiTextCost, type Pricing } from "../usage/pricing.ts";
import { proposalInput, proposalInstructions, proposalSchema, storyPromptVersion, storyTitleInstructions, storyTitleSchema } from "./prompts.ts";
import { acceptProposals } from "./validate.ts";
import { checkTitle } from "../news/validate.ts";
import { languageName } from "../../shared/languages.ts";

// Story proposals: one bounded request, no tools, for a batch of specifications sampled on the device. It returns
// titles, display metadata and an internal premise and plan for each, never a story: the story is written only when
// the learner selects it. Proposals that fail validation are left out and counted; the batch is still usable.

export type ProposalContext = { readonly now: Date; readonly onStage: (stage: JobStage) => void };

export interface StoryWriter {
  readonly id: string;
  readonly mock: boolean;
  estimate(request: ProposalRequest): number;
  proposals(request: ProposalRequest, context: ProposalContext): Promise<JobOutcome<ProposalResult>>;
  titlesEstimate(count: number): number;
  titles(language: string, items: readonly { id: string; title: string; premise: string }[]): Promise<{ titles: Record<string, string>; costUsd: number }>;
}

const outputPerProposal = 420;
const inputPerSpec = 320;

function parseJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/u, "").replace(/\s*```$/u, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

export type OpenAiStoryOptions = { readonly client: OpenAiClient; readonly pricing: Pricing; readonly model: string; readonly effort: string };

export class OpenAiStoryWriter implements StoryWriter {
  readonly id = "openai";
  readonly mock = false;
  readonly #options: OpenAiStoryOptions;

  constructor(options: OpenAiStoryOptions) {
    this.#options = options;
  }

  #maxOutput(count: number) {
    return 1_500 + count * outputPerProposal * 2;
  }

  estimate(request: ProposalRequest) {
    return openaiReservationCost(this.#options.pricing, this.#options.model, {
      inputTokens: 2_500 + request.specs.length * inputPerSpec + 600,
      outputTokens: this.#maxOutput(request.specs.length),
      searchCalls: 0,
    });
  }

  async proposals(request: ProposalRequest, context: ProposalContext): Promise<JobOutcome<ProposalResult>> {
    const { client, pricing, model, effort } = this.#options;
    context.onStage("writing");
    let response: ResponseResult;
    try {
      response = await client.respond({
        model,
        instructions: proposalInstructions,
        input: proposalInput(request),
        effort,
        maxOutputTokens: this.#maxOutput(request.specs.length),
        schema: { name: "story_proposals", schema: proposalSchema },
      });
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      const meta = error as Partial<Pick<ResponseResult, "usage">>;
      const cost = meta.usage ? openaiTextCost(pricing, model, { ...meta.usage, searchCalls: 0 }) : error.charge === "none" ? 0 : null;
      return { ok: false, code: error.code, message: error.message, costUsd: cost };
    }
    const cost = openaiTextCost(pricing, model, { ...response.usage, searchCalls: 0 });
    context.onStage("validating");
    const accepted = acceptProposals(parseJson(response.text), request);
    if (accepted.proposals.length === 0) return { ok: false, code: "PROPOSALS_INVALID", message: "No usable story suggestions came back. Try again.", costUsd: cost };
    return {
      ok: true,
      costUsd: cost,
      detail: `story proposals, ${accepted.proposals.length} of ${request.specs.length}`,
      result: { language: request.language, createdAt: context.now.toISOString(), proposals: accepted.proposals, dropped: accepted.dropped, model: `${response.model}/${storyPromptVersion}`, mock: false },
    };
  }

  titlesEstimate(count: number) {
    return openaiReservationCost(this.#options.pricing, this.#options.model, { inputTokens: 800 + count * 160, outputTokens: 400 + count * 80, searchCalls: 0 });
  }

  async titles(language: string, items: readonly { id: string; title: string; premise: string }[]) {
    const { client, pricing, model, effort } = this.#options;
    const response = await client.respond({
      model,
      instructions: storyTitleInstructions,
      input: `Language: ${languageName(language, "en")} (${language}).\n<stories>${JSON.stringify(items)}</stories>`,
      effort,
      maxOutputTokens: 400 + items.length * 80,
      schema: { name: "story_titles", schema: storyTitleSchema },
    });
    const parsed = parseJson(response.text) as { titles?: { id?: unknown; title?: unknown }[] } | undefined;
    const titles: Record<string, string> = {};
    for (const item of parsed?.titles ?? []) {
      const id = typeof item.id === "string" ? item.id : "";
      const title = typeof item.title === "string" ? checkTitle(item.title, "support", [], 6) : undefined;
      if (title && items.some(entry => entry.id === id)) titles[id] = title;
    }
    return { titles, costUsd: openaiTextCost(pricing, model, { ...response.usage, searchCalls: 0 }) };
  }
}

/**
 * Proposals from the specifications without any request or cost, for development and tests: titles built from the
 * specification and labelled mock. A language containing "x-fail" in the request's recent titles fails, to exercise
 * the failure path.
 */
export class MockStoryWriter implements StoryWriter {
  readonly id = "mock";
  readonly mock = true;
  readonly #delayMs: number;

  constructor(delayMs = 0) {
    this.#delayMs = delayMs;
  }

  estimate() {
    return 0;
  }

  titlesEstimate() {
    return 0;
  }

  async proposals(request: ProposalRequest, context: ProposalContext): Promise<JobOutcome<ProposalResult>> {
    context.onStage("writing");
    if (this.#delayMs > 0) await new Promise(resolve => setTimeout(resolve, this.#delayMs));
    if (request.recentTitles.some(title => title.includes("mock-fail"))) return { ok: false, code: "PROVIDER_UNAVAILABLE", message: "The mock writer failed, as asked.", costUsd: 0 };
    const places: Partial<Record<string, string>> = { japan: "Kyoto", scandinavia: "Uppsala", "british-isles": "Cambridge", "southern-europe": "Lisbon", "fictional-island": "Isle of Varn", "fictional-city": "Ostrava Nova", "fictional-realm": "The Salt Kingdom", mars: "Jezero Settlement", "orbital-station": "Station Kepler", "open-sea": "Aboard the Aurora" };
    const years: Record<string, string> = { ancient: "Year 120", medieval: "1350", "early-modern": "1750", c19: "1880s", "early-c20": "1932", "mid-c20": "1962", "late-c20": "1987", present: "Present day", "near-future": "2061", "far-future": "2190", timeless: "Timeless" };
    const output = {
      proposals: request.specs.map((spec, index) => {
        const genre = genres[spec.genre].description.split(":")[0];
        const place = places[spec.region] ?? regions[spec.region].description.replace(/^the /u, "");
        const role = spec.protagonist.role.replace(/-/gu, " ");
        const serial = request.recentTitles.length + index + 1;
        return {
          id: spec.id,
          title: `The ${role} and the ${spec.institution.replace(/-/gu, " ")} (mock ${serial})`,
          title_ja: `${index + 1}番目の物語（試作）`,
          place: place.charAt(0).toUpperCase() + place.slice(1),
          time: years[spec.era],
          // Built from the specification itself, so premises of one batch differ as their specifications do.
          premise: `Mock premise: ${spec.protagonist.temperament} ${role}, ${spec.institution.replace(/-/gu, " ")}, ${place}; ${spec.conflict}; ${spec.opening}; ${spec.themes.join(" and ")}; ${genre}.`,
          plan: ["Mock beat: the opening.", "Mock beat: the complication.", "Mock beat: the turning point.", "Mock beat: the ending."],
          resolution: `Mock resolution: ${spec.ending}.`,
        };
      }),
    };
    const accepted = acceptProposals(output, request);
    return {
      ok: true,
      costUsd: 0,
      detail: "mock story proposals",
      result: { language: request.language, createdAt: context.now.toISOString(), proposals: accepted.proposals, dropped: accepted.dropped, model: "mock", mock: true },
    };
  }

  async titles(language: string, items: readonly { id: string; title: string; premise: string }[]) {
    return { titles: Object.fromEntries(items.map(item => [item.id, `[${language}] ${item.title}`])), costUsd: 0 };
  }
}
