import type {
  Catalog,
  CreateLessonRequest,
  LessonJob,
  SessionInfo,
  SpeechResult,
  TranscriptionResult,
  UsageSummary,
} from "../../shared/api.ts";
import type { SpeechRequest } from "../../shared/audio/speech.ts";
import type { SenseAssessmentRequest, SenseAssessmentResult } from "../../shared/learner/senses.ts";
import type { VisualAsset, VisualPlan, VisualStyle } from "../../shared/visual/model.ts";
import type { Lesson } from "../../shared/lesson/model.ts";
import type { NewsJob, NewsRefreshRequest, TitleRequest, TitleResult } from "../../shared/news/model.ts";
import type { ProposalRequest, StoryJob } from "../../shared/stories/model.ts";

// The client side of the API contract. Requests are same-origin with the session cookie; nothing secret lives in
// client code. A rejected session raises an event so the app can return to the sign-in screen.

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }

  get offline() {
    return this.code === "OFFLINE";
  }
}

export const unauthenticatedEvent = "jlc:unauthenticated";

async function request<T>(path: string, init: RequestInit = {}, kind: "json" | "bytes" = "json"): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: "same-origin",
      headers: init.body ? { "content-type": "application/json", ...init.headers } : init.headers,
    });
  } catch {
    throw new ApiError(0, "OFFLINE", "No connection to the server.");
  }
  if (!response.ok) {
    let code = "HTTP_ERROR";
    let message = `The server answered ${response.status}.`;
    let details: Record<string, unknown> = {};
    try {
      const body = await response.json() as { error?: { code?: string; message?: string } & Record<string, unknown> };
      if (body.error?.code) code = body.error.code;
      if (body.error?.message) message = body.error.message;
      details = body.error ?? {};
    } catch {
      // Not JSON, for example a proxy error page.
    }
    if (response.status === 401 && code === "UNAUTHENTICATED") window.dispatchEvent(new Event(unauthenticatedEvent));
    throw new ApiError(response.status, code, message, details);
  }
  return (kind === "bytes" ? await response.arrayBuffer() : await response.json()) as T;
}

const post = <T>(path: string, body: unknown) => request<T>(path, { method: "POST", body: JSON.stringify(body) });

export const api = {
  session: () => request<SessionInfo>("/api/session"),
  login: (password: string) => post<SessionInfo>("/api/login", { password }),
  logout: () => post<SessionInfo>("/api/logout", {}),
  catalog: () => request<Catalog>("/api/catalog"),
  labLesson: () => request<Lesson>("/api/lab/lesson"),
  speech: (speech: SpeechRequest) => post<SpeechResult>("/api/speech", speech),
  speechAudio: (key: string) => request<ArrayBuffer>(`/api/speech/${encodeURIComponent(key)}`, {}, "bytes"),
  createLesson: (body: CreateLessonRequest) => post<LessonJob>("/api/lessons", body),
  lessonJob: (id: string) => request<LessonJob>(`/api/lessons/jobs/${encodeURIComponent(id)}`),
  transcribe: (key: string) => post<TranscriptionResult>("/api/transcribe", { key }),
  assessSenses: (body: SenseAssessmentRequest) => post<SenseAssessmentResult>("/api/learner/senses", body),
  visualPlan: (body: unknown) => post<VisualPlan>("/api/visuals/plan", body),
  visualImage: (body: { scene: string; style: VisualStyle; alt: string }) => post<{ asset: VisualAsset; data: string }>("/api/visuals/image", body),
  newsRefresh: (body: NewsRefreshRequest) => post<NewsJob>("/api/news/refresh", body),
  newsJob: (id: string) => request<NewsJob>(`/api/news/jobs/${encodeURIComponent(id)}`),
  newsTitles: (body: TitleRequest) => post<TitleResult>("/api/news/titles", body),
  storyProposals: (body: ProposalRequest) => post<StoryJob>("/api/stories/proposals", body),
  storyJob: (id: string) => request<StoryJob>(`/api/stories/jobs/${encodeURIComponent(id)}`),
  storyTitles: (body: { language: string; items: { id: string; title: string; premise: string }[] }) => post<TitleResult>("/api/stories/titles", body),
  usage: () => request<UsageSummary>("/api/admin/usage"),
  setAi: (enabled: boolean) => post<UsageSummary["ai"]>("/api/admin/ai", { enabled }),
};
