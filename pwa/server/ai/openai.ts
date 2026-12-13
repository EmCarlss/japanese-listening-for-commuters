import { httpError, networkError, ProviderError } from "./provider-error.ts";

// A minimal client for the OpenAI Responses API and the transcription endpoint, using fetch. Requests are not stored
// by OpenAI (store: false). Web search is enabled only for news research.

export type OpenAiOptions = { apiKey: string; baseUrl: string; fetch?: typeof fetch; timeoutMs?: number };

export type ResponseRequest = {
  model: string;
  instructions: string;
  input: string;
  effort?: string;
  maxOutputTokens: number;
  schema?: { name: string; schema: object };
  webSearch?: {
    maxCalls: number;
    contextSize?: "low" | "medium" | "high";
    /**
     * Approximate location for the search, from the area the learner chose: a country code, region and town names and
     * a time zone. OpenAI documents that it refines results by geography; it does not guarantee local results.
     */
    location?: { country?: string; region?: string; city?: string; timezone?: string };
  };
};

export type Citation = { url: string; title: string };

export type ResponseResult = {
  text: string;
  /** Pages the model cited in its answer (url_citation annotations). */
  citations: Citation[];
  /** Every URL the web search tool reported consulting. */
  consulted: string[];
  searchCalls: number;
  usage: { inputTokens: number; cachedInputTokens: number; cacheWrite30mTokens: number; cacheWrite12hTokens: number; outputTokens: number; reasoningTokens: number };
  model: string;
};

type OutputItem = {
  type?: string;
  action?: { type?: string; sources?: { url?: unknown }[] };
  content?: { type?: string; text?: unknown; refusal?: unknown; annotations?: { type?: string; url?: unknown; title?: unknown }[] }[];
};

type ResponseBody = {
  status?: string;
  model?: unknown;
  output?: OutputItem[];
  usage?: { input_tokens?: unknown; input_tokens_details?: { cached_tokens?: unknown; cache_write_tokens?: unknown; cache_write_tokens_details?: { ttl_30m_tokens?: unknown; ttl_12h_tokens?: unknown } }; output_tokens?: unknown; output_tokens_details?: { reasoning_tokens?: unknown } };
  incomplete_details?: { reason?: unknown };
  error?: { code?: unknown } | null;
};

const asCount = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0);

/** Extracts the answer, citations, consulted URLs, search calls and token usage from a Responses API body. */
export function parseResponse(body: ResponseBody, requestedModel: string): ResponseResult {
  const details = body.usage?.input_tokens_details;
  const write30 = asCount(details?.cache_write_tokens_details?.ttl_30m_tokens);
  const write12 = asCount(details?.cache_write_tokens_details?.ttl_12h_tokens);
  const usage = {
    inputTokens: asCount(body.usage?.input_tokens),
    cachedInputTokens: asCount(details?.cached_tokens),
    cacheWrite30mTokens: write30 + write12 > 0 ? write30 : asCount(details?.cache_write_tokens),
    cacheWrite12hTokens: write12,
    outputTokens: asCount(body.usage?.output_tokens),
    reasoningTokens: asCount(body.usage?.output_tokens_details?.reasoning_tokens),
  };
  const output = Array.isArray(body.output) ? body.output : [];
  const searchCalls = output.filter(item => item.type === "web_search_call").length;
  const consulted = output.flatMap(item =>
    item.type === "web_search_call" ? (item.action?.sources ?? []).map(source => source.url).filter((url): url is string => typeof url === "string") : []
  );
  const parts = output.filter(item => item.type === "message").flatMap(item => item.content ?? []);
  const refusal = parts.find(part => part.type === "refusal");
  const model = typeof body.model === "string" ? body.model : requestedModel;
  const meta = { usage, searchCalls };
  if (refusal) {
    throw Object.assign(new ProviderError("OpenAI", "MODEL_REFUSED", "The model declined to write this lesson.", { charge: "unknown" }), meta);
  }
  if (body.status && body.status !== "completed") {
    const reason = typeof body.incomplete_details?.reason === "string" ? body.incomplete_details.reason : body.status;
    throw Object.assign(new ProviderError("OpenAI", "MODEL_INCOMPLETE", `The model stopped before finishing (${reason}).`, { charge: "unknown" }), meta);
  }
  if (!body.usage || typeof body.usage.input_tokens !== "number" || typeof body.usage.output_tokens !== "number") {
    throw Object.assign(new ProviderError("OpenAI", "PROVIDER_FORMAT", "OpenAI returned no usable token usage; the request may have been charged.", { charge: "unknown" }), { searchCalls });
  }
  const text = parts.filter(part => part.type === "output_text" && typeof part.text === "string").map(part => part.text as string).join("");
  if (!text.trim()) throw Object.assign(new ProviderError("OpenAI", "PROVIDER_FORMAT", "OpenAI returned no answer text.", { charge: "unknown" }), meta);
  const citations = parts.flatMap(part => part.annotations ?? [])
    .filter(annotation => annotation.type === "url_citation" && typeof annotation.url === "string")
    .map(annotation => ({ url: annotation.url as string, title: typeof annotation.title === "string" ? annotation.title : "" }));
  return { text, citations, consulted, searchCalls, usage, model };
}

export class OpenAiClient {
  readonly #options: OpenAiOptions;
  constructor(options: OpenAiOptions) {
    this.#options = options;
  }

  async respond(request: ResponseRequest, signal?: AbortSignal): Promise<ResponseResult> {
    const body: Record<string, unknown> = {
      model: request.model,
      instructions: request.instructions,
      input: request.input,
      max_output_tokens: request.maxOutputTokens,
      store: false,
    };
    if (request.effort) body.reasoning = { effort: request.effort };
    if (request.schema) body.text = { format: { type: "json_schema", name: request.schema.name, schema: request.schema.schema, strict: true } };
    if (request.webSearch) {
      const location = request.webSearch.location;
      const userLocation = location && Object.values(location).some(Boolean)
        ? { type: "approximate", ...Object.fromEntries(Object.entries(location).filter(([, value]) => !!value)) }
        : undefined;
      body.tools = [{ type: "web_search", search_context_size: request.webSearch.contextSize ?? "medium", ...(userLocation ? { user_location: userLocation } : {}) }];
      body.tool_choice = "required";
      body.max_tool_calls = request.webSearch.maxCalls;
      body.include = ["web_search_call.action.sources"];
    }
    const response = await this.#post("/responses", JSON.stringify(body), { "content-type": "application/json" }, signal);
    return parseResponse(await response.json() as ResponseBody, request.model);
  }

  /** Transcribes Japanese audio, for measuring the text fidelity of synthesized speech. */
  async transcribe(audio: Uint8Array, mimeType: string, model: string, signal?: AbortSignal) {
    const form = new FormData();
    const extension = mimeType.includes("wav") ? "wav" : mimeType.includes("mpeg") ? "mp3" : "audio";
    form.append("file", new Blob([audio as BlobPart], { type: mimeType }), `speech.${extension}`);
    form.append("model", model);
    form.append("language", "ja");
    form.append("response_format", "json");
    const response = await this.#post("/audio/transcriptions", form, {}, signal);
    const body = await response.json() as { text?: unknown };
    if (typeof body.text !== "string") throw new ProviderError("OpenAI", "PROVIDER_FORMAT", "The transcription had no text.", { charge: "unknown" });
    return body.text;
  }

  async #post(path: string, body: BodyInit, headers: Record<string, string>, signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(this.#options.timeoutMs ?? 180_000);
    let response: Response;
    try {
      response = await (this.#options.fetch ?? fetch)(`${this.#options.baseUrl}${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${this.#options.apiKey}`, ...headers },
        body,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (error) {
      throw networkError("OpenAI", error);
    }
    if (!response.ok) throw await httpError("OpenAI", response);
    return response;
  }
}
