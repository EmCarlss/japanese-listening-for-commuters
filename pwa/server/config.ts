import path from "node:path";

// Server configuration from environment variables. Secrets are read here and never logged. Every setting that can
// incur cost has a conservative default.

export type Config = {
  readonly production: boolean;
  readonly port: number;
  /** The public origin, such as https://listening.example.com. Required in production for CSRF checks. */
  readonly publicOrigin?: string;
  readonly ownerPasswordHash?: string;
  /** Directory for the SQLite database and the audio cache. Must be a durable volume in production. */
  readonly dataDir: string;
  readonly dataDirIsExplicit: boolean;
  readonly trustProxy: boolean;
  readonly staticDir: string;
  /** Mock providers: no network, no cost, clearly labelled. Never enabled implicitly in production. */
  readonly mockProviders: boolean;
  /** Delay multiplier for the mock lesson generator, 0 in tests. */
  readonly mockDelayMs: number;
  /** Size limit of the server's audio cache in bytes; least recently used recordings are removed beyond it. */
  readonly audioCacheMaxBytes: number;
  readonly aiEnabledByEnv: boolean;
  readonly limits: {
    readonly dailyUsd: number;
    readonly monthlyUsd: number;
    readonly dailyLessons: number;
    readonly concurrentLessons: number;
    readonly concurrentSpeech: number;
  };
  readonly openai?: {
    readonly apiKey: string;
    readonly researchModel: string;
    readonly lessonModel: string;
    readonly researchEffort: string;
    readonly lessonEffort: string;
    readonly semanticEffort: string;
    readonly researchFormat: "json" | "text";
    readonly maxSearchCalls: number;
    readonly maxRepairs: number;
    readonly transcriptionModel: string;
    /** Model for small semantic judgments (comparing a word's senses). Independent of the lesson model. */
    readonly semanticModel: string;
    readonly baseUrl: string;
  };
  readonly elevenlabs?: {
    readonly apiKey: string;
    /** Voice ids with labels, from ELEVENLABS_VOICES as "id:Label,id:Label". */
    readonly voices: readonly { id: string; label: string }[];
    readonly outputFormat: string;
    readonly baseUrl: string;
  };
  readonly gemini?: { readonly apiKey: string; readonly baseUrl: string };
  readonly pricingOverrides: Readonly<Record<string, number>>;
  readonly defaultVoice?: { provider: string; model: string; voice: string };
};

type Env = Readonly<Record<string, string | undefined>>;

function flag(value: string | undefined, fallback: boolean) {
  if (value === undefined || value.trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function number(value: string | undefined, fallback: number, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new Error(`Invalid numeric configuration value: ${JSON.stringify(value)}`);
  }
  return parsed;
}

function text(value: string | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function parseVoices(value: string | undefined) {
  if (!value) return [];
  return value.split(",").map(item => item.trim()).filter(Boolean).map(item => {
    const separator = item.indexOf(":");
    const id = (separator === -1 ? item : item.slice(0, separator)).trim();
    const label = (separator === -1 ? item : item.slice(separator + 1)).trim() || id;
    if (!/^[A-Za-z0-9_-]{1,64}$/u.test(id)) throw new Error(`Invalid ElevenLabs voice id in ELEVENLABS_VOICES: ${JSON.stringify(id)}`);
    return { id, label };
  });
}

function parseVoiceRef(value: string | undefined) {
  if (!value) return undefined;
  const [provider, model, ...voice] = value.split(":");
  if (!provider || !model || voice.length === 0) throw new Error("DEFAULT_VOICE must be provider:model:voice");
  return { provider, model, voice: voice.join(":") };
}

function parsePricing(value: string | undefined): Record<string, number> {
  if (!value) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("PRICING_OVERRIDES must be a JSON object of price keys to numbers");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("PRICING_OVERRIDES must be a JSON object");
  const result: Record<string, number> = {};
  for (const [key, price] of Object.entries(parsed)) {
    if (typeof price !== "number" || !Number.isFinite(price) || price < 0) throw new Error(`Invalid price for ${key}`);
    result[key] = price;
  }
  return result;
}

export function loadConfig(env: Env = process.env, cwd = process.cwd()): Config {
  const production = env.NODE_ENV === "production";
  const explicitDataDir = text(env.DATA_DIR);
  const openaiKey = text(env.OPENAI_API_KEY);
  const elevenKey = text(env.ELEVENLABS_API_KEY);
  const geminiKey = text(env.GEMINI_API_KEY);
  const publicOrigin = text(env.PUBLIC_ORIGIN)?.replace(/\/+$/u, "");
  if (publicOrigin) {
    const url = new URL(publicOrigin);
    if (url.origin !== publicOrigin) throw new Error("PUBLIC_ORIGIN must be an origin such as https://example.com, without a path");
    if (production && url.protocol !== "https:") throw new Error("PUBLIC_ORIGIN must use https in production");
  }
  const researchFormat = text(env.OPENAI_RESEARCH_FORMAT) ?? "text";
  if (researchFormat !== "json" && researchFormat !== "text") throw new Error("OPENAI_RESEARCH_FORMAT must be json or text");

  return {
    production,
    port: number(env.PORT, 8787, { min: 1, max: 65535 }),
    publicOrigin,
    ownerPasswordHash: text(env.OWNER_PASSWORD_HASH),
    dataDir: path.resolve(cwd, explicitDataDir ?? "data"),
    dataDirIsExplicit: explicitDataDir !== undefined,
    trustProxy: flag(env.TRUST_PROXY, production),
    staticDir: path.resolve(cwd, text(env.STATIC_DIR) ?? "dist"),
    mockProviders: flag(env.MOCK_PROVIDERS, !production),
    mockDelayMs: number(env.MOCK_DELAY_MS, 600, { max: 10_000 }),
    audioCacheMaxBytes: number(env.AUDIO_CACHE_MAX_MB, 200, { min: 10, max: 100_000 }) * 1024 * 1024,
    aiEnabledByEnv: flag(env.AI_GENERATION_ENABLED, true),
    limits: {
      dailyUsd: number(env.LIMIT_DAILY_USD, 2, { max: 1000 }),
      monthlyUsd: number(env.LIMIT_MONTHLY_USD, 20, { max: 10_000 }),
      dailyLessons: number(env.LIMIT_DAILY_LESSONS, 20, { max: 1000 }),
      concurrentLessons: number(env.LIMIT_CONCURRENT_LESSONS, 1, { min: 1, max: 4 }),
      concurrentSpeech: number(env.LIMIT_CONCURRENT_SPEECH, 3, { min: 1, max: 8 }),
    },
    openai: openaiKey
      ? {
        apiKey: openaiKey,
        researchModel: text(env.OPENAI_RESEARCH_MODEL) ?? "gpt-6-luna",
        lessonModel: text(env.OPENAI_LESSON_MODEL) ?? "gpt-6-luna",
        researchEffort: text(env.OPENAI_RESEARCH_EFFORT) ?? "low",
        lessonEffort: text(env.OPENAI_LESSON_EFFORT) ?? "low",
        semanticEffort: text(env.OPENAI_SEMANTIC_EFFORT) ?? "low",
        researchFormat,
        maxSearchCalls: number(env.OPENAI_MAX_SEARCH_CALLS, 3, { min: 1, max: 20 }),
        maxRepairs: number(env.OPENAI_MAX_REPAIRS, 1, { max: 2 }),
        transcriptionModel: text(env.OPENAI_TRANSCRIPTION_MODEL) ?? "gpt-transcribe",
        semanticModel: text(env.OPENAI_SEMANTIC_MODEL) ?? "gpt-6-luna",
        baseUrl: text(env.OPENAI_BASE_URL) ?? "https://api.openai.com/v1",
      }
      : undefined,
    elevenlabs: elevenKey
      ? {
        apiKey: elevenKey,
        voices: parseVoices(env.ELEVENLABS_VOICES),
        outputFormat: text(env.ELEVENLABS_OUTPUT_FORMAT) ?? "mp3_44100_128",
        baseUrl: text(env.ELEVENLABS_BASE_URL) ?? "https://api.elevenlabs.io",
      }
      : undefined,
    gemini: geminiKey ? { apiKey: geminiKey, baseUrl: text(env.GEMINI_BASE_URL) ?? "https://generativelanguage.googleapis.com" } : undefined,
    pricingOverrides: parsePricing(env.PRICING_OVERRIDES),
    defaultVoice: parseVoiceRef(text(env.DEFAULT_VOICE)),
  };
}

/** Problems that make the configuration unsafe to serve. Returned rather than thrown so tests can inspect them. */
export function configProblems(config: Config): string[] {
  const problems: string[] = [];
  if (!config.ownerPasswordHash) problems.push("OWNER_PASSWORD_HASH is not set, so nobody can sign in.");
  if (config.production && !config.publicOrigin) problems.push("PUBLIC_ORIGIN is required in production.");
  return problems;
}
