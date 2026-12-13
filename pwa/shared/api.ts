import type { CharAlignment } from "./audio/timing.ts";
import type { SpeechRequest, SpeechSpeed, VoiceRef } from "./audio/speech.ts";
import type { Lesson } from "./lesson/model.ts";
import type { LessonSettings } from "./lesson/settings.ts";

// The HTTP API contract between the PWA and its server. Every endpoint except login and health requires a session.

export type ApiError = { readonly error: { readonly code: string; readonly message: string } };

export type SessionInfo = { readonly authenticated: boolean };

export type ModelInfo = {
  readonly id: string;
  readonly label: string;
  /** Speeds the provider generates as deliberately slower speech. Others use playback-rate adjustment only. */
  readonly generatedSpeeds: readonly SpeechSpeed[];
  /** Whether the provider returns character timing for this model. */
  readonly alignment: boolean;
  /**
   * Whether the model can speak separate kana units with pauses in one request (the mora-chant articulation). Absent
   * from catalogs of servers older than schema 2, which is read as no.
   */
  readonly unitPauses?: boolean;
  /** Estimated price for 1,000 characters of Japanese at slow speed, in USD, for display only. */
  readonly estimatedUsdPer1kChars: number;
  readonly note?: string;
};

export type VoiceInfo = { readonly id: string; readonly label: string; readonly note?: string };

export type ProviderInfo = {
  readonly id: string;
  readonly label: string;
  readonly mock: boolean;
  readonly models: readonly ModelInfo[];
  readonly voices: readonly VoiceInfo[];
};

export type Catalog = {
  /** Changes whenever the server's voice presets change, so cached request identities are re-resolved. */
  readonly version: string;
  readonly providers: readonly ProviderInfo[];
  readonly defaultVoice: VoiceRef | null;
  readonly ai: AiStatus;
  readonly lessonGenerator: { readonly id: string; readonly mock: boolean } | null;
  /** The news catalogue's researcher: null when none is configured. Absent from servers before the catalogue. */
  readonly news?: { readonly id: string; readonly mock: boolean } | null;
  /** The mini-story writer: null when none is configured. Absent from servers before mini-stories. */
  readonly stories?: { readonly id: string; readonly mock: boolean } | null;
  /** Image support: null when no image provider is configured (images then cannot be prepared). Absent from older servers. */
  readonly visuals?: { readonly provider: string; readonly mock: boolean } | null;
};

export type AiStatus = {
  readonly enabled: boolean;
  /** Why generation is unavailable, for display. */
  readonly reason?: string;
};

export type SpeechResult = {
  readonly key: string;
  readonly mimeType: string;
  readonly bytes: number;
  /** Length of the audio in seconds, when the server could determine it. */
  readonly durationSec?: number;
  /** Character timing of the text the provider spoke: input.text when present, otherwise request.text. */
  readonly alignment: CharAlignment | null;
  readonly request: SpeechRequest;
  /**
   * The normalized text sent to the provider, when normalization changed the request text (shared/audio/normalize.ts).
   * It differs from the request text only in punctuation, symbols and spaces.
   */
  readonly input?: { readonly text: string; readonly normalization: number };
  readonly cached: boolean;
  /** Provider generation time on the server, in milliseconds. Zero for cached audio. */
  readonly generationMs: number;
  /** Cost of this request, zero when cached. */
  readonly costUsd: number;
  readonly createdAt: string;
};

export type CreateLessonRequest = {
  /** A client-generated UUID. Repeating a request with the same key never generates or charges twice. */
  readonly idempotencyKey: string;
  readonly settings: LessonSettings;
};

export type LessonJobStage = "queued" | "researching" | "writing" | "validating" | "repairing" | "done" | "failed";

export type LessonJob = {
  readonly id: string;
  readonly stage: LessonJobStage;
  readonly lesson?: Lesson;
  readonly error?: { readonly code: string; readonly message: string };
  readonly costUsd?: number;
};

export type TranscriptionResult = {
  readonly text: string;
  /** Character error rate against the source text, ignoring punctuation and spaces, 0 to 1. */
  readonly characterErrorRate: number;
  readonly costUsd: number;
  readonly model: string;
};

export type UsageTotals = { readonly usd: number; readonly count: number };

export type UsageEvent = {
  readonly id: string;
  readonly createdAt: string;
  readonly kind: string;
  readonly provider: string;
  readonly model: string;
  readonly status: string;
  readonly reservedUsd: number;
  readonly actualUsd: number | null;
  readonly detail: string;
};

export type UsageSummary = {
  readonly today: UsageTotals;
  readonly month: UsageTotals;
  readonly limits: { readonly dailyUsd: number; readonly monthlyUsd: number; readonly dailyLessons: number };
  readonly byKind: readonly { readonly kind: string; readonly provider: string; readonly usd: number; readonly count: number }[];
  readonly recent: readonly UsageEvent[];
  readonly ai: AiStatus & { readonly envEnabled: boolean; readonly ownerEnabled: boolean };
  readonly durableStorage: boolean;
  readonly audioCache: { readonly files: number; readonly bytes: number; readonly maxBytes?: number };
};
