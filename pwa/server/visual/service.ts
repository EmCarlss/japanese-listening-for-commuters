import { canonicalJson, sha256Hex } from "../../shared/audio/speech.ts";
import { type SentenceVisual, type VisualRequest, visualLimits } from "../../shared/visual/model.ts";
import type { OpenAiClient } from "../ai/openai.ts";
import { ProviderError } from "../ai/provider-error.ts";
import type { Pricing } from "../usage/pricing.ts";

// Visual support on the server: the plan (a semantic judgment of where an image would help, by a language model, on
// the learner's request) and image providers behind one interface. Only the mock provider exists: no paid image
// provider is configured or called until the product owner authorizes one. The server stores no images, so the data
// volume cannot grow; the device keeps them in IndexedDB.

export type PlanInput = {
  readonly lessonId: string;
  /** news: real events, so images are illustrative only. topic and practice: explanatory or invented. */
  readonly kind: "news" | "topic" | "practice";
  readonly sentences: readonly { readonly id: string; readonly text: string; readonly translation: string; readonly words: readonly { readonly tokenId: string; readonly text: string; readonly meaning: string; readonly pos?: string }[] }[];
};

export function parsePlanInput(body: unknown): { ok: true; input: PlanInput } | { ok: false; message: string } {
  const value = body as PlanInput | null;
  const text = (item: unknown, max: number) => typeof item === "string" && Array.from(item).length <= max;
  if (!value || !text(value.lessonId, 64) || !["news", "topic", "practice"].includes(value.kind)) return { ok: false, message: "lessonId and kind are required." };
  if (!Array.isArray(value.sentences) || value.sentences.length < 1 || value.sentences.length > visualLimits.maxSentences) return { ok: false, message: `1–${visualLimits.maxSentences} sentences.` };
  for (const sentence of value.sentences) {
    if (!sentence || !text(sentence.id, 40) || !text(sentence.text, 200) || !text(sentence.translation, 300) || !Array.isArray(sentence.words) || sentence.words.length > 60) return { ok: false, message: "A sentence is malformed." };
    if (!sentence.words.every((word: PlanInput["sentences"][number]["words"][number]) => word && text(word.tokenId, 40) && text(word.text, 40) && text(word.meaning, 300))) return { ok: false, message: "A word is malformed." };
  }
  return { ok: true, input: value };
}

export type VisualPlanner = { readonly id: string; readonly mock: boolean; estimate(input: PlanInput): number; plan(input: PlanInput): Promise<{ sentences: SentenceVisual[]; model: string; costUsd: number }> };

/** Keeps only judgments about the sentences and words that were sent, within the limits. */
export function sanitizePlan(input: PlanInput, raw: unknown): SentenceVisual[] | null {
  const items = (raw as { sentences?: unknown } | null)?.sentences;
  if (!Array.isArray(items)) return null;
  return input.sentences.map(sentence => {
    const found = (items as Record<string, unknown>[]).find(item => item.sentence_id === sentence.id) ?? {};
    const helpful = found.helpful === true && typeof found.scene === "string" && found.scene.trim().length > 0;
    const tokens = new Set(sentence.words.map(word => word.tokenId));
    const words = (Array.isArray(found.words) ? found.words as Record<string, unknown>[] : [])
      .filter(word => typeof word.token_id === "string" && tokens.has(word.token_id) && typeof word.scene === "string" && word.scene.trim().length > 0)
      .slice(0, visualLimits.maxWordsPerSentence)
      .map(word => ({ tokenId: word.token_id as string, scene: (word.scene as string).trim().slice(0, visualLimits.maxScene) }));
    return {
      sentenceId: sentence.id,
      helpful,
      group: helpful && typeof found.group === "string" && found.group.length <= 40 ? found.group : null,
      style: helpful ? (found.style === "diagram" ? "diagram" : "illustration") : null,
      scene: helpful ? (found.scene as string).trim().slice(0, visualLimits.maxScene) : null,
      words,
    };
  });
}

const planInstructions = `You decide where a picture would help a learner understand spoken Japanese without translating it.
You receive a lesson's sentences with their translations and words. For each sentence decide whether an image shown while the learner first hears it would make its meaning clearer. Most sentences do not need one: say yes only when a picture conveys the situation or concept better than words (concrete scenes, physical processes, spatial relations, clear quantities or trends as a simple diagram).
For abstract economic, scientific or social content prefer a simple conceptual diagram or visual metaphor over a generic photograph-like scene.
Describe the scene in plain English for an illustrator: no text, letters or numbers in the image, no likeness of any real person, no logos, nothing that reveals words the learner is meant to hear. For news about real events the image is an illustration of the concept, never a depiction of the actual event as if photographed.
Give sentences that would share the same picture the same group name, so one image can serve several sentences.
For each sentence you may also name up to three words (by token id) whose meaning a picture explains well: concrete objects, physical actions, spatial relations. Never particles, grammar or abstract words.`;

const planSchema = {
  type: "object",
  additionalProperties: false,
  required: ["sentences"],
  properties: {
    sentences: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["sentence_id", "helpful", "group", "style", "scene", "words"],
        properties: {
          sentence_id: { type: "string" },
          helpful: { type: "boolean" },
          group: { type: ["string", "null"] },
          style: { anyOf: [{ type: "string", enum: ["illustration", "diagram"] }, { type: "null" }] },
          scene: { type: ["string", "null"] },
          words: { type: "array", items: { type: "object", additionalProperties: false, required: ["token_id", "scene"], properties: { token_id: { type: "string" }, scene: { type: "string" } } } },
        },
      },
    },
  },
};

export class OpenAiVisualPlanner implements VisualPlanner {
  readonly id: string;
  readonly mock = false;
  readonly #client: OpenAiClient;
  readonly #pricing: Pricing;
  readonly #model: string;
  constructor(options: { client: OpenAiClient; pricing: Pricing; model: string }) {
    this.#client = options.client;
    this.#pricing = options.pricing;
    this.#model = options.model;
    this.id = `openai:${options.model}`;
  }
  #tokens(input: PlanInput) {
    return { input: 900 + Array.from(JSON.stringify(input)).length, output: 120 + input.sentences.length * 160 };
  }
  estimate(input: PlanInput) {
    const tokens = this.#tokens(input);
    return (tokens.input * this.#pricing.require(`openai:${this.#model}:input`) + tokens.output * this.#pricing.require(`openai:${this.#model}:output`)) / 1_000_000;
  }
  async plan(input: PlanInput) {
    const response = await this.#client.respond({
      model: this.#model,
      instructions: planInstructions,
      input: JSON.stringify({ lesson_kind: input.kind, sentences: input.sentences.map(sentence => ({ sentence_id: sentence.id, japanese: sentence.text, translation: sentence.translation, words: sentence.words.map(word => ({ token_id: word.tokenId, text: word.text, meaning: word.meaning, pos: word.pos })) })) }),
      maxOutputTokens: this.#tokens(input).output,
      schema: { name: "visual_plan", schema: planSchema },
    });
    const costUsd = (response.usage.inputTokens * this.#pricing.require(`openai:${this.#model}:input`) + response.usage.outputTokens * this.#pricing.require(`openai:${this.#model}:output`)) / 1_000_000;
    let parsed: unknown;
    try {
      parsed = JSON.parse(response.text);
    } catch {
      parsed = null;
    }
    const sentences = sanitizePlan(input, parsed);
    if (!sentences) throw new ProviderError("OpenAI", "PROVIDER_FORMAT", "The visual plan was not usable.", { charge: "unknown" });
    return { sentences, model: response.model, costUsd };
  }
}

/** A deterministic plan for tests and development, labelled as a mock: every third sentence, first noun as a word. */
export class MockVisualPlanner implements VisualPlanner {
  readonly id = "mock";
  readonly mock = true;
  estimate() {
    return 0;
  }
  async plan(input: PlanInput) {
    const sentences = input.sentences.map((sentence, index): SentenceVisual => {
      const helpful = index % 3 === 0;
      const noun = sentence.words.find(word => word.pos === "noun");
      return {
        sentenceId: sentence.id,
        helpful,
        group: helpful ? `group-${Math.floor(index / 6)}` : null,
        style: helpful ? (index % 2 === 0 ? "illustration" : "diagram") : null,
        scene: helpful ? `Mock scene for sentence ${index + 1}` : null,
        words: noun ? [{ tokenId: noun.tokenId, scene: `Mock picture of a word` }] : [],
      };
    });
    return { sentences, model: "mock", costUsd: 0 };
  }
}

export type GeneratedImage = { readonly bytes: Uint8Array; readonly mimeType: string; readonly width: number; readonly height: number; readonly costUsd: number };

export type VisualProvider = {
  readonly id: string;
  readonly model: string;
  readonly mock: boolean;
  estimate(request: VisualRequest): number;
  generate(request: VisualRequest): Promise<GeneratedImage>;
};

/** The image's content-derived id: the same scene, style, provider and model always give the same image. */
export function visualId(request: VisualRequest, provider: string, model: string) {
  return sha256Hex(canonicalJson({ v: 1, scene: request.scene.normalize("NFC"), style: request.style, provider, model }));
}

/**
 * Deterministic placeholder images: abstract shapes derived from the scene's hash, labelled "Mock illustration".
 * They exercise storage, display, disclosure and progressive removal without any cost.
 */
export class MockVisualProvider implements VisualProvider {
  readonly id = "mock";
  readonly model = "mock-shapes";
  readonly mock = true;
  estimate() {
    return 0;
  }
  async generate(request: VisualRequest): Promise<GeneratedImage> {
    const hash = await sha256Hex(request.scene);
    const n = (index: number) => Number.parseInt(hash.slice(index * 2, index * 2 + 2), 16);
    const hue = Math.round((n(0) / 255) * 360);
    const shapes = Array.from({ length: 5 }, (_, index) => {
      const x = 40 + (n(index + 1) / 255) * 560;
      const y = 40 + (n(index + 6) / 255) * 260;
      const r = 24 + (n(index + 11) / 255) * 70;
      return request.style === "diagram"
        ? `<rect x="${(60 + index * 110).toFixed(0)}" y="${(320 - r * 2.6).toFixed(0)}" width="70" height="${(r * 2.6).toFixed(0)}" rx="8" fill="hsl(${(hue + index * 24) % 360} 45% 62%)"/>`
        : `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${r.toFixed(0)}" fill="hsl(${(hue + index * 40) % 360} 50% 68%)" opacity="0.85"/>`;
    }).join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="hsl(${hue} 30% 94%)"/>${shapes}<text x="20" y="340" font-family="sans-serif" font-size="18" fill="#555">Mock illustration</text></svg>`;
    return { bytes: new TextEncoder().encode(svg), mimeType: "image/svg+xml", width: 640, height: 360, costUsd: 0 };
  }
}
