import { createServer, type Server } from "node:http";
import path from "node:path";
import type { AiStatus, Catalog, SessionInfo, TranscriptionResult } from "../shared/api.ts";
import { labMaterial, materialAsOutput } from "../shared/lab/material.ts";
import type { Lesson } from "../shared/lesson/model.ts";
import { OpenAiClient } from "./ai/openai.ts";
import { MockSenseAssessor, OpenAiSenseAssessor, parseAssessmentRequest, type SenseAssessor } from "./learner/senses.ts";
import type { VisualRequest } from "../shared/visual/model.ts";
import { MockVisualPlanner, MockVisualProvider, OpenAiVisualPlanner, parsePlanInput, type VisualPlanner, type VisualProvider, visualId } from "./visual/service.ts";
import { ProviderError } from "./ai/provider-error.ts";
import { verifyPassword } from "./auth/password.ts";
import { recordSignIn, signInDelay } from "./auth/rate-limit.ts";
import { createSession, deleteExpiredSessions, deleteSession, ownerId, readSession, sessionLifetimeMs } from "./auth/sessions.ts";
import type { Config } from "./config.ts";
import { type Database, getSetting, openDatabase, setSetting } from "./db.ts";
import {
  clientAddress,
  type Context,
  HttpError,
  isSameOrigin,
  parseCookies,
  readJson,
  Router,
  sendError,
  sendJson,
  serveStatic,
  setSecurityHeaders,
} from "./http.ts";
import { type LessonGenerator, MockLessonGenerator, OpenAiLessonGenerator } from "./lesson/generator.ts";
import { LessonJobs } from "./lesson/jobs.ts";
import { promptVersion } from "./lesson/prompts.ts";
import { validateLesson } from "./lesson/validate.ts";
import { ElevenLabsProvider } from "./speech/elevenlabs.ts";
import { characterErrorRate } from "./speech/fidelity.ts";
import { GeminiProvider } from "./speech/gemini.ts";
import { MockSpeechProvider } from "./speech/mock.ts";
import type { SpeechProvider } from "./speech/provider.ts";
import { SpeechService } from "./speech/service.ts";
import { SpeechStore } from "./speech/store.ts";
import { UsageLedger } from "./usage/ledger.ts";
import { Pricing } from "./usage/pricing.ts";
import { Jobs } from "./jobs.ts";
import type { NewsJob, NewsRefreshRequest, NewsRefreshResult, TitleResult } from "../shared/news/model.ts";
import { MockNewsResearcher, type NewsResearcher, OpenAiNewsResearcher } from "./news/research.ts";
import { ReportSigner } from "./news/signing.ts";
import { parseRefresh, parseTitleRequest } from "./news/validate.ts";
import type { ProposalRequest, ProposalResult, StoryJob } from "../shared/stories/model.ts";
import { MockStoryWriter, OpenAiStoryWriter, type StoryWriter } from "./stories/writer.ts";
import { parseProposalRequest } from "./stories/validate.ts";
import * as z from "zod";

export type AppDependencies = {
  /** Replaces fetch for every provider, for tests. */
  fetch?: typeof fetch;
  clock?: () => number;
  database?: Database;
};

export type App = {
  readonly server: Server;
  readonly db: Database;
  readonly ledger: UsageLedger;
  readonly jobs: LessonJobs;
  readonly news: Jobs<NewsRefreshRequest, NewsRefreshResult>;
  readonly stories: Jobs<ProposalRequest, ProposalResult>;
  readonly speech: SpeechService;
  close(): Promise<void>;
};

const ownerAiSetting = "ai_enabled";

export async function createApp(config: Config, dependencies: AppDependencies = {}): Promise<App> {
  const clock = dependencies.clock ?? Date.now;
  const db = dependencies.database ?? openDatabase(path.join(config.dataDir, "app.sqlite"));
  const pricing = new Pricing(config.pricingOverrides);
  if (config.openai) {
    // Unknown model prices must fail at startup, before a lesson request can create an unpriced paid job.
    for (const model of new Set([config.openai.researchModel, config.openai.lessonModel, config.openai.semanticModel])) {
      pricing.require(`openai:${model}:input`);
      pricing.require(`openai:${model}:output`);
    }
  }
  const ledger = new UsageLedger(db, config.limits, clock);
  ledger.abandonStale();
  deleteExpiredSessions(db, clock());

  const cookieName = config.production ? "__Host-jlc_session" : "jlc_session";
  const durableStorage = !config.production || config.dataDirIsExplicit;

  function aiStatus(): AiStatus & { envEnabled: boolean; ownerEnabled: boolean } {
    const ownerEnabled = getSetting(db, ownerAiSetting, true);
    const base = { envEnabled: config.aiEnabledByEnv, ownerEnabled };
    if (!config.aiEnabledByEnv) return { ...base, enabled: false, reason: "AI generation is switched off on the server (AI_GENERATION_ENABLED)." };
    if (!ownerEnabled) return { ...base, enabled: false, reason: "AI generation is paused in Settings." };
    if (!durableStorage) return { ...base, enabled: false, reason: "No durable DATA_DIR is configured, so usage limits could reset. Generation stays off." };
    return { ...base, enabled: true };
  }

  // Providers: real ones only when their key is configured, mocks only when explicitly enabled.
  const openai = config.openai ? new OpenAiClient({ apiKey: config.openai.apiKey, baseUrl: config.openai.baseUrl, fetch: dependencies.fetch }) : undefined;
  let generator: LessonGenerator | undefined;
  if (openai && config.openai) {
    generator = new OpenAiLessonGenerator({
      client: openai, pricing, ...config.openai,
      diagnostics: trace => console.info(JSON.stringify(trace)),
    });
  } else if (config.mockProviders) {
    generator = new MockLessonGenerator(config.mockDelayMs);
  }
  let assessor: SenseAssessor | undefined;
  if (openai && config.openai) assessor = new OpenAiSenseAssessor({ client: openai, pricing, model: config.openai.semanticModel, effort: config.openai.semanticEffort });
  else if (config.mockProviders) assessor = new MockSenseAssessor();
  // Images: only the mock provider exists; no paid image provider is configured without the owner's authorization.
  // Without an image provider there is no planner either, so no money is spent on plans that could not be used.
  const imageProvider: VisualProvider | undefined = config.mockProviders ? new MockVisualProvider() : undefined;
  const planner: VisualPlanner | undefined = !imageProvider ? undefined : imageProvider.mock || !openai || !config.openai ? new MockVisualPlanner() : new OpenAiVisualPlanner({ client: openai, pricing, model: config.openai.semanticModel });
  const providers: SpeechProvider[] = [];
  if (config.elevenlabs) providers.push(new ElevenLabsProvider({ ...config.elevenlabs, pricing, fetch: dependencies.fetch }));
  if (config.gemini) providers.push(new GeminiProvider({ ...config.gemini, pricing, fetch: dependencies.fetch }));
  if (config.mockProviders) providers.push(new MockSpeechProvider());

  const speech = new SpeechService({ providers, store: new SpeechStore(config.dataDir, { maxBytes: config.audioCacheMaxBytes, clock }), ledger, aiEnabled: aiStatus, clock });
  const catalogVersion = await speech.catalogVersion();

  // News catalogue: the reports a refresh verified are signed, so a lesson request can only use what was retrieved.
  const signer = new ReportSigner(db);
  let researcher: NewsResearcher | undefined;
  if (openai && config.openai) {
    researcher = new OpenAiNewsResearcher({
      client: openai,
      pricing,
      signer,
      researchModel: config.openai.researchModel,
      researchEffort: config.openai.researchEffort,
      researchFormat: config.openai.researchFormat,
      maxSearchCalls: config.openai.maxSearchCalls,
      titleModel: config.openai.semanticModel,
      titleEffort: config.openai.semanticEffort,
    });
  } else if (config.mockProviders) {
    researcher = new MockNewsResearcher(signer, config.mockDelayMs);
  }
  const verifyReports = (settings: { news?: { reports: readonly Parameters<ReportSigner["verify"]>[0][] } }) =>
    settings.news && !settings.news.reports.every(report => signer.verify(report))
      ? ["news.reports: a report could not be verified as one this server retrieved. Refresh the news and try again."]
      : [];
  const jobs = new LessonJobs(db, ledger, generator ?? new MockLessonGenerator(0), clock, verifyReports);
  jobs.recover();
  const activeResearcher = researcher ?? new MockNewsResearcher(signer);
  const news = new Jobs<NewsRefreshRequest, NewsRefreshResult>(db, ledger, {
    kind: "news",
    provider: activeResearcher.id,
    parse(body, now) {
      const parsed = parseRefresh(body, now);
      return parsed.ok ? { ok: true, request: parsed.request } : { ok: false, code: "INVALID_REQUEST", message: "The news request is invalid.", issues: parsed.issues };
    },
    estimate: request => activeResearcher.estimate(request),
    model: request => `refresh:${request.scope.kind}`,
    detail: request => `news refresh, ${request.scope.kind}`,
    run: (request, context) => activeResearcher.refresh(request, context),
    interruptedMessage: "The server restarted during the news refresh. Refresh again.",
  }, clock);
  news.recover();

  // Mini-stories: proposals for specifications sampled on the device, as idempotent jobs under a reservation.
  let storyWriter: StoryWriter | undefined;
  if (openai && config.openai) storyWriter = new OpenAiStoryWriter({ client: openai, pricing, model: config.openai.lessonModel, effort: config.openai.lessonEffort });
  else if (config.mockProviders) storyWriter = new MockStoryWriter(config.mockDelayMs);
  const activeWriter = storyWriter ?? new MockStoryWriter();
  const stories = new Jobs<ProposalRequest, ProposalResult>(db, ledger, {
    kind: "story",
    provider: activeWriter.id,
    parse(body) {
      const parsed = parseProposalRequest(body);
      return parsed.ok ? { ok: true, request: parsed.request } : { ok: false, code: "INVALID_REQUEST", message: "The story request is invalid.", issues: parsed.issues };
    },
    estimate: request => activeWriter.estimate(request),
    model: request => `proposals:${request.specs.length}`,
    detail: request => `story proposals, ${request.specs.length}`,
    run: (request, context) => activeWriter.proposals(request, context),
    interruptedMessage: "The server restarted while suggestions were being written. Ask for new suggestions again.",
  }, clock);
  stories.recover();

  function defaultVoice() {
    if (config.defaultVoice) return config.defaultVoice;
    for (const provider of providers) {
      const model = provider.info.models[0];
      const voice = provider.info.voices.find(item => item.id !== "none");
      if (model && voice) return { provider: provider.info.id, model: model.id, voice: voice.id };
    }
    return null;
  }

  const router = new Router();
  const route = (method: string, pattern: string, handler: (context: Context) => Promise<void> | void, auth = true) =>
    router.add(method, pattern, handler, { auth, mutation: method !== "GET" && method !== "HEAD" });

  route("GET", "/api/health", ({ res }) => sendJson(res, 200, { ok: true }), false);

  route("GET", "/api/session", ({ res, cookies }) => {
    const session = readSession(db, cookies[cookieName], clock());
    sendJson(res, 200, { authenticated: session !== undefined } satisfies SessionInfo);
  }, false);

  route("POST", "/api/login", async ({ req, res, client }) => {
    const body = await readJson(req, 4 * 1024) as { password?: unknown } | undefined;
    const delay = signInDelay(db, client, clock());
    if (delay > 0) {
      sendError(res, 429, "TOO_MANY_ATTEMPTS", "Too many sign-in attempts. Try again later.", { retryAfterSeconds: Math.ceil(delay / 1000) });
      return;
    }
    if (!config.ownerPasswordHash) {
      sendError(res, 503, "NOT_CONFIGURED", "Sign-in is not configured on this server.");
      return;
    }
    const password = typeof body?.password === "string" ? body.password : "";
    const valid = await verifyPassword(password, config.ownerPasswordHash);
    recordSignIn(db, client, valid, clock());
    if (!valid) {
      sendError(res, 401, "INVALID_PASSWORD", "The password is not correct.");
      return;
    }
    const token = createSession(db, ownerId, clock());
    const secure = config.production ? "; Secure" : "";
    res.setHeader("Set-Cookie", `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(sessionLifetimeMs / 1000)}${secure}`);
    sendJson(res, 200, { authenticated: true } satisfies SessionInfo);
  }, false);

  route("POST", "/api/logout", ({ res, cookies }) => {
    deleteSession(db, cookies[cookieName]);
    const secure = config.production ? "; Secure" : "";
    res.setHeader("Set-Cookie", `${cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`);
    sendJson(res, 200, { authenticated: false } satisfies SessionInfo);
  });

  route("GET", "/api/catalog", ({ res }) => {
    const catalog: Catalog = {
      version: catalogVersion,
      providers: speech.providers(),
      defaultVoice: defaultVoice(),
      ai: aiStatus(),
      lessonGenerator: generator ? { id: generator.id, mock: generator.mock } : null,
      news: researcher ? { id: researcher.id, mock: researcher.mock } : null,
      stories: storyWriter ? { id: storyWriter.id, mock: storyWriter.mock } : null,
      visuals: imageProvider ? { provider: imageProvider.id, mock: imageProvider.mock } : null,
    };
    sendJson(res, 200, catalog);
  });

  let labLesson: Lesson | undefined;
  route("GET", "/api/lab/lesson", ({ res }) => {
    if (!labLesson) {
      const result = validateLesson({
        id: "lab-material-v1",
        createdAt: "2026-12-11T00:00:00.000Z",
        settings: { source: "topic", topic: "Speech evaluation", sentenceCount: labMaterial.length, supportLanguage: "en", register: "natural", date: "2026-12-11" },
        output: { title: "Speech evaluation set", topic: "Representative advanced Japanese for comparing voices", sentences: labMaterial.map(materialAsOutput) },
        sources: [],
        provenance: { generator: "authored", promptVersion, repaired: false },
      });
      if (!result.ok) throw new Error(`Lab material is invalid: ${result.issues.join("; ")}`);
      labLesson = result.lesson;
    }
    sendJson(res, 200, labLesson, { "Cache-Control": "private, max-age=3600" });
  });

  route("POST", "/api/speech", async ({ req, res, owner }) => {
    const outcome = await speech.synthesize(owner as string, await readJson(req));
    if (outcome.ok) sendJson(res, 200, outcome.result);
    else sendError(res, outcome.status, outcome.code, outcome.message);
  });

  route("GET", "/api/speech/:key", async ({ res, params }) => {
    const audio = await speech.audio(params.key);
    if (!audio) {
      sendError(res, 404, "NOT_FOUND", "No audio with this key.");
      return;
    }
    res.writeHead(200, { "Content-Type": audio.mimeType, "Content-Length": audio.bytes.byteLength, "Cache-Control": "private, max-age=31536000, immutable" });
    res.end(audio.bytes);
  });

  route("GET", "/api/speech/:key/meta", async ({ res, params }) => {
    const meta = await speech.meta(params.key);
    if (meta) sendJson(res, 200, { ...meta, cached: true, generationMs: 0, costUsd: 0 });
    else sendError(res, 404, "NOT_FOUND", "No audio with this key.");
  });

  route("POST", "/api/lessons", async ({ req, res, owner }) => {
    const ai = aiStatus();
    if (!ai.enabled) {
      sendError(res, 403, "AI_DISABLED", ai.reason ?? "AI generation is disabled.");
      return;
    }
    if (!generator) {
      sendError(res, 503, "NOT_CONFIGURED", "No lesson generator is configured. Set OPENAI_API_KEY.");
      return;
    }
    // Practice material carries up to 20 review words with short contexts; a catalogue news lesson up to three signed
    // reports with their sources.
    const created = await jobs.create(owner as string, await readJson(req, 128 * 1024));
    if (created.ok) sendJson(res, created.status, created.job);
    else sendError(res, created.status, created.code, created.message, created.issues ? { issues: created.issues } : {});
  });

  route("GET", "/api/lessons/jobs/:id", ({ res, params, owner }) => {
    const job = jobs.get(owner as string, params.id);
    if (job) sendJson(res, 200, job);
    else sendError(res, 404, "NOT_FOUND", "No such lesson job.");
  });

  // News catalogue refresh: explicit, one area at a time, as an idempotent job under a budget reservation.
  route("POST", "/api/news/refresh", async ({ req, res, owner }) => {
    const ai = aiStatus();
    if (!ai.enabled) {
      sendError(res, 403, "AI_DISABLED", ai.reason ?? "AI generation is disabled.");
      return;
    }
    if (!researcher) {
      sendError(res, 503, "NOT_CONFIGURED", "News needs OPENAI_API_KEY.");
      return;
    }
    const created = await news.create(owner as string, await readJson(req, 64 * 1024));
    if (created.ok) sendJson(res, created.status, created.job satisfies NewsJob);
    else sendError(res, created.status, created.code, created.message, created.issues ? { issues: created.issues } : {});
  });

  route("GET", "/api/news/jobs/:id", ({ res, params, owner }) => {
    const job = news.get(owner as string, params.id);
    if (job) sendJson(res, 200, job satisfies NewsJob);
    else sendError(res, 404, "NOT_FOUND", "No such news job.");
  });

  // Titles in another support language for entries the device already has: explicit and budgeted.
  route("POST", "/api/news/titles", async ({ req, res, owner }) => {
    if (!researcher) {
      sendError(res, 503, "NOT_CONFIGURED", "News needs OPENAI_API_KEY.");
      return;
    }
    const parsed = parseTitleRequest(await readJson(req, 160 * 1024), report => signer.verify(report));
    if (!parsed.ok) {
      sendError(res, 400, "BAD_REQUEST", parsed.message);
      return;
    }
    const { language, items } = parsed.request;
    const result = await reserved(res, owner as string, "semantic", researcher.mock ? "mock" : "openai", researcher.mock ? "mock" : config.openai?.semanticModel ?? "", researcher.titlesEstimate(items.length), `news titles, ${items.length}, ${language}`, () => researcher.titles(language, items));
    if (result) sendJson(res, 200, { language, titles: result.titles, costUsd: result.costUsd, mock: researcher.mock } satisfies TitleResult);
  });

  // Story suggestions: explicit, bounded, one batch at a time.
  route("POST", "/api/stories/proposals", async ({ req, res, owner }) => {
    const ai = aiStatus();
    if (!ai.enabled) {
      sendError(res, 403, "AI_DISABLED", ai.reason ?? "AI generation is disabled.");
      return;
    }
    if (!storyWriter) {
      sendError(res, 503, "NOT_CONFIGURED", "Stories need OPENAI_API_KEY.");
      return;
    }
    const created = await stories.create(owner as string, await readJson(req, 96 * 1024));
    if (created.ok) sendJson(res, created.status, created.job satisfies StoryJob);
    else sendError(res, created.status, created.code, created.message, created.issues ? { issues: created.issues } : {});
  });

  route("GET", "/api/stories/jobs/:id", ({ res, params, owner }) => {
    const job = stories.get(owner as string, params.id);
    if (job) sendJson(res, 200, job satisfies StoryJob);
    else sendError(res, 404, "NOT_FOUND", "No such story job.");
  });

  // Story titles in another support language: explicit and budgeted, like news titles.
  const storyTitleRequest = z.object({
    language: z.string().min(2).max(35),
    items: z.array(z.object({ id: z.string().min(1).max(80), title: z.string().trim().min(1).max(120), premise: z.string().trim().min(1).max(600) }).strict()).min(1).max(30),
  }).strict();
  route("POST", "/api/stories/titles", async ({ req, res, owner }) => {
    if (!storyWriter) {
      sendError(res, 503, "NOT_CONFIGURED", "Stories need OPENAI_API_KEY.");
      return;
    }
    const parsed = storyTitleRequest.safeParse(await readJson(req, 64 * 1024));
    const language = parsed.success ? Intl.getCanonicalLocales(parsed.data.language)[0] : undefined;
    if (!parsed.success || !language || new Intl.Locale(language).language === "ja") {
      sendError(res, 400, "BAD_REQUEST", "language (not Japanese) and up to 30 items with id, title and premise are required.");
      return;
    }
    const writer = storyWriter;
    const result = await reserved(res, owner as string, "semantic", writer.mock ? "mock" : "openai", writer.mock ? "mock" : config.openai?.lessonModel ?? "", writer.titlesEstimate(parsed.data.items.length), `story titles, ${parsed.data.items.length}, ${language}`, () => writer.titles(language, parsed.data.items));
    if (result) sendJson(res, 200, { language, titles: result.titles, costUsd: result.costUsd, mock: writer.mock } satisfies TitleResult);
  });

  route("POST", "/api/transcribe", async ({ req, res, owner }) => {
    const body = await readJson(req, 4 * 1024) as { key?: unknown } | undefined;
    if (!openai || !config.openai) {
      sendError(res, 503, "NOT_CONFIGURED", "Transcription needs OPENAI_API_KEY.");
      return;
    }
    const ai = aiStatus();
    if (!ai.enabled) {
      sendError(res, 403, "AI_DISABLED", ai.reason ?? "AI generation is disabled.");
      return;
    }
    const key = typeof body?.key === "string" ? body.key : "";
    const [audio, meta] = await Promise.all([speech.audio(key), speech.meta(key)]);
    if (!audio || !meta) {
      sendError(res, 404, "NOT_FOUND", "No audio with this key.");
      return;
    }
    const model = config.openai.transcriptionModel;
    const minutes = Math.max(1 / 60, (meta.durationSec ?? Array.from(meta.request.text).length / 1.6) / 60);
    const estimate = minutes * pricing.require(`openai:${model}:minute`);
    const reservation = ledger.reserve({ owner: owner as string, kind: "transcription", provider: "openai", model, estimateUsd: estimate, detail: "speech fidelity" });
    if (!reservation.ok) {
      sendError(res, reservation.code === "BUSY" ? 409 : 429, reservation.code, reservation.message);
      return;
    }
    try {
      const text = await openai.transcribe(audio.bytes, audio.mimeType, model);
      ledger.settle(reservation.id, estimate);
      sendJson(res, 200, { text, characterErrorRate: characterErrorRate(text, meta.request.text), costUsd: estimate, model } satisfies TranscriptionResult);
    } catch (error) {
      if (!(error instanceof ProviderError)) {
        ledger.fail(reservation.id, null, "INTERNAL");
        throw error;
      }
      ledger.fail(reservation.id, error.charge === "none" ? 0 : null, error.code);
      sendError(res, 502, error.code, error.message);
    }
  });

  // Semantic sense assessment for the learner model: one bounded language-model call on the learner's request.
  route("POST", "/api/learner/senses", async ({ req, res, owner }) => {
    if (!assessor) {
      sendError(res, 503, "NOT_CONFIGURED", "Comparing meanings needs OPENAI_API_KEY.");
      return;
    }
    const ai = aiStatus();
    if (!ai.enabled) {
      sendError(res, 403, "AI_DISABLED", ai.reason ?? "AI generation is disabled.");
      return;
    }
    const parsed = parseAssessmentRequest(await readJson(req, 64 * 1024));
    if (!parsed.ok) {
      sendError(res, 400, "BAD_REQUEST", parsed.message);
      return;
    }
    const estimate = assessor.estimate(parsed.request);
    const reservation = ledger.reserve({ owner: owner as string, kind: "semantic", provider: assessor.mock ? "mock" : "openai", model: assessor.id, estimateUsd: estimate, detail: `sense assessment, ${parsed.request.lexemes.length} words` });
    if (!reservation.ok) {
      sendError(res, reservation.code === "BUSY" ? 409 : 429, reservation.code, reservation.message);
      return;
    }
    try {
      const result = await assessor.assess(parsed.request);
      ledger.settle(reservation.id, result.costUsd);
      sendJson(res, 200, { ...result, mock: assessor.mock });
    } catch (error) {
      if (!(error instanceof ProviderError)) {
        ledger.fail(reservation.id, null, "INTERNAL");
        throw error;
      }
      ledger.fail(reservation.id, error.charge === "none" ? 0 : null, error.code);
      sendError(res, 502, error.code, error.message);
    }
  });

  /** Runs a paid operation under a ledger reservation, settling or failing it. */
  async function reserved<T extends { costUsd: number }>(res: Parameters<typeof sendJson>[0], owner: string, kind: "semantic" | "image", provider: string, model: string, estimate: number, detail: string, work: () => Promise<T>): Promise<T | undefined> {
    const ai = aiStatus();
    if (!ai.enabled) {
      sendError(res, 403, "AI_DISABLED", ai.reason ?? "AI generation is disabled.");
      return undefined;
    }
    const reservation = ledger.reserve({ owner, kind, provider, model, estimateUsd: estimate, detail });
    if (!reservation.ok) {
      sendError(res, reservation.code === "BUSY" ? 409 : 429, reservation.code, reservation.message);
      return undefined;
    }
    try {
      const result = await work();
      ledger.settle(reservation.id, result.costUsd);
      return result;
    } catch (error) {
      if (!(error instanceof ProviderError)) {
        ledger.fail(reservation.id, null, "INTERNAL");
        throw error;
      }
      ledger.fail(reservation.id, error.charge === "none" ? 0 : null, error.code);
      sendError(res, 502, error.code, error.message);
      return undefined;
    }
  }

  route("POST", "/api/visuals/plan", async ({ req, res, owner }) => {
    if (!planner || !imageProvider) {
      sendError(res, 503, "NOT_CONFIGURED", "Images need an image provider, and none is configured.");
      return;
    }
    const parsed = parsePlanInput(await readJson(req, 64 * 1024));
    if (!parsed.ok) {
      sendError(res, 400, "BAD_REQUEST", parsed.message);
      return;
    }
    const result = await reserved(res, owner as string, "semantic", planner.mock ? "mock" : "openai", planner.id, planner.estimate(parsed.input), `visual plan, ${parsed.input.sentences.length} sentences`, () => planner.plan(parsed.input));
    if (result) sendJson(res, 200, { lessonId: parsed.input.lessonId, createdAt: new Date(clock()).toISOString(), sentences: result.sentences, assessedBy: planner.mock ? "mock" : result.model, costUsd: result.costUsd });
  });

  route("POST", "/api/visuals/image", async ({ req, res, owner }) => {
    if (!imageProvider) {
      sendError(res, 503, "NOT_CONFIGURED", "No image provider is configured. Image generation needs an explicitly authorized provider.");
      return;
    }
    const body = await readJson(req, 4 * 1024) as { scene?: unknown; style?: unknown; alt?: unknown } | undefined;
    const scene = typeof body?.scene === "string" ? body.scene.trim() : "";
    const alt = typeof body?.alt === "string" ? body.alt.trim().slice(0, 300) : "";
    if (!scene || Array.from(scene).length > 300 || (body?.style !== "illustration" && body?.style !== "diagram")) {
      sendError(res, 400, "BAD_REQUEST", "scene (1–300 characters) and style (illustration or diagram) are required.");
      return;
    }
    const request: VisualRequest = { scene, style: body.style, alt: alt || scene };
    const image = await reserved(res, owner as string, "image", imageProvider.id, imageProvider.model, imageProvider.estimate(request), `image, ${request.style}`, () => imageProvider.generate(request));
    if (!image) return;
    const asset = {
      id: await visualId(request, imageProvider.id, imageProvider.model),
      mimeType: image.mimeType,
      width: image.width,
      height: image.height,
      alt: request.alt,
      disclosure: imageProvider.mock ? "mock" : "illustrative",
      provider: imageProvider.id,
      model: imageProvider.model,
      createdAt: new Date(clock()).toISOString(),
      costUsd: image.costUsd,
    };
    sendJson(res, 200, { asset, data: Buffer.from(image.bytes).toString("base64") });
  });

  route("GET", "/api/admin/usage", async ({ res, owner }) => {
    sendJson(res, 200, { ...ledger.summary(owner as string), ai: aiStatus(), durableStorage, audioCache: await speech.usage() });
  });

  route("POST", "/api/admin/ai", async ({ req, res }) => {
    const body = await readJson(req, 1024) as { enabled?: unknown } | undefined;
    if (typeof body?.enabled !== "boolean") {
      sendError(res, 400, "BAD_REQUEST", "enabled must be true or false.");
      return;
    }
    setSetting(db, ownerAiSetting, body.enabled);
    sendJson(res, 200, aiStatus());
  });

  const server = createServer(async (req, res) => {
    setSecurityHeaders(res, config.production);
    const url = new URL(req.url ?? "/", "http://localhost");
    const context: Context = {
      req,
      res,
      url,
      params: {},
      client: clientAddress(req, config.trustProxy),
      cookies: parseCookies(req.headers.cookie),
    };
    try {
      if (url.pathname.startsWith("/api/")) {
        const match = router.match(req.method ?? "GET", url.pathname);
        if (match === undefined) return sendError(res, 404, "NOT_FOUND", "Unknown endpoint.");
        if (match === "method") return sendError(res, 405, "METHOD_NOT_ALLOWED", "Method not allowed.");
        const { route: found, params } = match;
        if (found.options.mutation && !isSameOrigin(req, config.publicOrigin, config.trustProxy)) {
          return sendError(res, 403, "CROSS_ORIGIN", "Cross-origin requests are not allowed.");
        }
        if (found.options.auth) {
          const session = readSession(db, context.cookies[cookieName], clock());
          if (!session) return sendError(res, 401, "UNAUTHENTICATED", "Sign in first.");
          context.owner = session.owner;
        }
        await found.handler({ ...context, params, owner: context.owner });
        return;
      }
      if ((req.method === "GET" || req.method === "HEAD") && (await serveStatic(context, config.staticDir))) return;
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
    } catch (error) {
      if (error instanceof HttpError) return sendError(res, error.status, error.code, error.message);
      console.error("request failed", req.method, url.pathname, error instanceof Error ? error.message : "unknown error");
      if (!res.headersSent) sendError(res, 500, "INTERNAL", "Something went wrong on the server.");
      else res.end();
    }
  });

  return {
    server,
    db,
    ledger,
    jobs,
    news,
    stories,
    speech,
    async close() {
      await new Promise<void>(resolve => server.close(() => resolve()));
      await jobs.drain();
      await news.drain();
      await stories.drain();
      db.close();
    },
  };
}
