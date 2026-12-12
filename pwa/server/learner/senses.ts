import { assessment, isPartition, type SenseAssessmentRequest, type SenseAssessmentResult } from "../../shared/learner/senses.ts";
import { glossKey } from "../../shared/learner/identity.ts";
import type { OpenAiClient } from "../ai/openai.ts";
import { ProviderError } from "../ai/provider-error.ts";
import { openaiReservationCost, openaiTextCost, type Pricing } from "../usage/pricing.ts";

// Sense assessment on the server: validation of the client's bounded request, one strict-schema language-model call,
// and validation of the answer (every lexeme's senses partitioned exactly). The mock, used in tests and development,
// says only what is literally true (identical meanings are one sense) and is labelled as a mock.

export type SenseAssessor = {
  readonly id: string;
  readonly mock: boolean;
  estimate(request: SenseAssessmentRequest): number;
  assess(request: SenseAssessmentRequest): Promise<Omit<SenseAssessmentResult, "mock">>;
};

const isText = (value: unknown, max: number = assessment.maxTextLength) => typeof value === "string" && Array.from(value).length <= max;

/** Checks a client request against the limits. */
export function parseAssessmentRequest(body: unknown): { ok: true; request: SenseAssessmentRequest } | { ok: false; message: string } {
  const input = body as SenseAssessmentRequest | null;
  if (!input || !Array.isArray(input.lexemes) || input.lexemes.length < 1 || input.lexemes.length > assessment.maxLexemes) {
    return { ok: false, message: `lexemes must list 1–${assessment.maxLexemes} words.` };
  }
  let senses = 0;
  for (const lexeme of input.lexemes) {
    if (!lexeme || !isText(lexeme.lexemeId, 200) || !isText(lexeme.lemma, 60) || !isText(lexeme.lemmaReading, 60) || !Array.isArray(lexeme.senses) || lexeme.senses.length < 2) {
      return { ok: false, message: "Each word needs an id, lemma, reading and at least two senses." };
    }
    for (const sense of lexeme.senses as SenseAssessmentRequest["lexemes"][number]["senses"]) {
      if (!sense || !isText(sense.id, 240) || !sense.id.startsWith(`${lexeme.lexemeId}#`) || !isText(sense.gloss) || !isText(sense.language, 20) || !isText(sense.example) || (sense.definition !== undefined && !isText(sense.definition))) {
        return { ok: false, message: "A sense is malformed or too long." };
      }
    }
    if (new Set(lexeme.senses.map((sense: { id: string }) => sense.id)).size !== lexeme.senses.length) return { ok: false, message: "Sense ids must be unique." };
    senses += lexeme.senses.length;
  }
  if (senses > assessment.maxSenses) return { ok: false, message: `At most ${assessment.maxSenses} senses per request.` };
  return { ok: true, request: input };
}

/** Whether an answer partitions every requested lexeme's senses exactly. */
export function validAnswer(request: SenseAssessmentRequest, lexemes: readonly { lexemeId: string; groups: readonly (readonly string[])[] }[]) {
  return request.lexemes.every(lexeme => {
    const answer = lexemes.find(item => item.lexemeId === lexeme.lexemeId);
    return !!answer && isPartition(answer.groups, lexeme.senses.map(sense => sense.id));
  });
}

export class MockSenseAssessor implements SenseAssessor {
  readonly id = "mock";
  readonly mock = true;
  estimate() {
    return 0;
  }
  async assess(request: SenseAssessmentRequest) {
    return {
      lexemes: request.lexemes.map(lexeme => {
        const groups = new Map<string, string[]>();
        for (const sense of lexeme.senses as SenseAssessmentRequest["lexemes"][number]["senses"]) {
          const key = glossKey(sense.gloss, sense.language);
          groups.set(key, [...(groups.get(key) ?? []), sense.id]);
        }
        return { lexemeId: lexeme.lexemeId, groups: [...groups.values()] };
      }),
      model: "mock",
      costUsd: 0,
    };
  }
}

const instructions = `You compare meanings of Japanese words for a language learner's vocabulary records.
For each word you receive its dictionary form, its reading and several recorded senses. Each sense has a contextual meaning in the learner's support language, sometimes a simple Japanese definition, and an example sentence.
Group the senses that express the same meaning of the word (the same dictionary sense, even if translated with different words or in different contexts). Put senses with different meanings in different groups.
Be conservative: if two senses might be different meanings, keep them in separate groups. Never merge senses only because they are the same word.
Return every sense id exactly once.`;

const schema = {
  type: "object",
  additionalProperties: false,
  required: ["lexemes"],
  properties: {
    lexemes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["lexeme_id", "groups"],
        properties: {
          lexeme_id: { type: "string" },
          groups: { type: "array", items: { type: "array", items: { type: "string" } } },
        },
      },
    },
  },
};

export class OpenAiSenseAssessor implements SenseAssessor {
  readonly id: string;
  readonly mock = false;
  readonly #client: OpenAiClient;
  readonly #pricing: Pricing;
  readonly #model: string;
  readonly #effort: string;

  constructor(options: { client: OpenAiClient; pricing: Pricing; model: string; effort?: string }) {
    this.#client = options.client;
    this.#pricing = options.pricing;
    this.#model = options.model;
    this.#effort = options.effort ?? "low";
    this.id = `openai:${options.model}`;
  }

  #maxOutputTokens(request: SenseAssessmentRequest) {
    return 400 + request.lexemes.reduce((sum, lexeme) => sum + lexeme.senses.length, 0) * 60;
  }

  estimate(request: SenseAssessmentRequest) {
    const inputTokens = 600 + Array.from(JSON.stringify(request)).length;
    return openaiReservationCost(this.#pricing, this.#model, { inputTokens, outputTokens: this.#maxOutputTokens(request), searchCalls: 0 });
  }

  async assess(request: SenseAssessmentRequest) {
    const response = await this.#client.respond({
      model: this.#model,
      instructions,
      input: JSON.stringify({ words: request.lexemes.map(lexeme => ({ lexeme_id: lexeme.lexemeId, lemma: lexeme.lemma, reading: lexeme.lemmaReading, senses: lexeme.senses })) }),
      effort: this.#effort,
      maxOutputTokens: this.#maxOutputTokens(request),
      schema: { name: "sense_groups", schema },
    });
    let parsed: { lexemes?: { lexeme_id?: unknown; groups?: unknown }[] };
    try {
      parsed = JSON.parse(response.text);
    } catch {
      throw new ProviderError("OpenAI", "PROVIDER_FORMAT", "The sense assessment was not valid JSON.", { charge: "unknown" });
    }
    const lexemes = (parsed.lexemes ?? []).map(item => ({
      lexemeId: String(item.lexeme_id ?? ""),
      groups: Array.isArray(item.groups) ? item.groups.filter(Array.isArray).map(group => group.map(String)) : [],
    }));
    const costUsd = openaiTextCost(this.#pricing, this.#model, { ...response.usage, searchCalls: 0 });
    if (!validAnswer(request, lexemes)) {
      throw new ProviderError("OpenAI", "PROVIDER_FORMAT", "The sense assessment did not group every sense exactly once; nothing was changed.", { charge: "unknown" });
    }
    return { lexemes, model: response.model, costUsd };
  }
}
