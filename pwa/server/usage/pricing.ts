// Provider prices in USD, used to reserve worst-case cost before a request and to record its actual cost afterwards.
// Values come from the providers' official pricing pages as read on 2026-12-11 (see
// docs/standalone-pwa/provider-research.md). They change, so every value can be overridden with PRICING_OVERRIDES,
// a JSON object of these keys to numbers. Estimates are for cost control, not invoices.

export type PriceTable = Readonly<Record<string, number>>;

const basePrices: PriceTable = {
  // OpenAI text models, per 1M tokens.
  "openai:gpt-6.2-astra:input": 8,
  "openai:gpt-6.2-astra:output": 40,
  "openai:gpt-6.2-sol:input": 2,
  "openai:gpt-6.2-sol:output": 10,
  "openai:gpt-6.1-terra:input": 1,
  "openai:gpt-6.1-terra:output": 5,
  "openai:gpt-6-luna:input": 0.1,
  "openai:gpt-6-luna:output": 0.5,
  // Web search tool calls, per call ($10 per 1,000 calls; search content tokens are billed as input tokens).
  "openai:web_search:call": 0.01,
  // Transcription, per minute of audio.
  "openai:gpt-transcribe:minute": 0.0045,
  "openai:whisper-1:minute": 0.006,
  // ElevenLabs, per 1,000 characters on API pricing.
  "elevenlabs:eleven_v4:1k_chars": 0.08,
  "elevenlabs:eleven_v4_turbo:1k_chars": 0.04,
  "elevenlabs:eleven_v3:1k_chars": 0.08,
  "elevenlabs:eleven_v3_conversational:1k_chars": 0.04,
  "elevenlabs:eleven_multilingual_v2:1k_chars": 0.08,
  "elevenlabs:eleven_flash_v2_5:1k_chars": 0.04,
  // Gemini TTS, per 1M tokens, through 2026-12-31. Audio output is 25 tokens per second.
  "gemini:gemini-3.8-flash-tts:input": 0.5,
  "gemini:gemini-3.8-flash-tts:audio_output": 9,
  "gemini:gemini-3.8-flash-lite-tts:input": 0.5,
  "gemini:gemini-3.8-flash-lite-tts:audio_output": 6,
  "gemini:audio_tokens_per_second": 25,
};

// Google documents that its 3.8 TTS prices double on 2027-01-01.
const scheduled: readonly { from: string; prices: PriceTable }[] = [
  {
    from: "2027-01-01",
    prices: {
      "gemini:gemini-3.8-flash-tts:input": 1,
      "gemini:gemini-3.8-flash-tts:audio_output": 18,
      "gemini:gemini-3.8-flash-lite-tts:input": 1,
      "gemini:gemini-3.8-flash-lite-tts:audio_output": 12,
    },
  },
];

export class Pricing {
  readonly #overrides: PriceTable;
  constructor(overrides: PriceTable = {}) {
    this.#overrides = overrides;
  }

  /** The price for a key on a date, or undefined when unknown. Unknown prices block paid requests. */
  price(key: string, now = new Date()): number | undefined {
    if (key in this.#overrides) return this.#overrides[key];
    const day = now.toISOString().slice(0, 10);
    for (const step of [...scheduled].reverse()) {
      if (day >= step.from && key in step.prices) return step.prices[key];
    }
    return basePrices[key];
  }

  require(key: string, now = new Date()): number {
    const value = this.price(key, now);
    if (value === undefined) throw new UnknownPriceError(key);
    return value;
  }
}

export class UnknownPriceError extends Error {
  readonly key: string;
  constructor(key: string) {
    super(`No price is configured for ${key}. Add it to PRICING_OVERRIDES before using this model.`);
    this.key = key;
  }
}

/** Cost of a Responses API call from its reported usage. */
export function openaiTextCost(pricing: Pricing, model: string, usage: { inputTokens: number; outputTokens: number; searchCalls: number }) {
  return (
    (usage.inputTokens * pricing.require(`openai:${model}:input`)) / 1_000_000 +
    (usage.outputTokens * pricing.require(`openai:${model}:output`)) / 1_000_000 +
    usage.searchCalls * pricing.require("openai:web_search:call")
  );
}
