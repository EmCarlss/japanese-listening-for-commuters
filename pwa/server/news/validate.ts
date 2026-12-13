import { createHash, randomUUID } from "node:crypto";
import * as z from "zod";
import { isPublicationTime } from "../../shared/news/catalog.ts";
import { isCountryCode, placeKey } from "../../shared/news/geography.ts";
import {
  type DateBasis,
  newsCategories,
  type NewsCategory,
  newsLimits,
  type NewsRefreshRequest,
  type NewsReport,
  type NewsScope,
  type NewsSource,
  searchWindowDays,
} from "../../shared/news/model.ts";
import { dateInUrl, isWebAddress, normalizeUrl } from "../../shared/news/url.ts";
import { addDays, daysBetween, isDate } from "../../shared/lesson/settings.ts";
import type { UnsignedReport } from "./signing.ts";

// Validation of news requests from the device and grounding of the research model's answer. Deterministic: it checks
// structure, provenance, dates and limits. Whether an event is significant, how it relates to an area and which
// category fits are judged by the research model; whether a title gives the outcome away by the title model.

const text = (max: number) => z.string().trim().min(1).max(max);
const name = z.string().trim().min(1).max(80);
const id = z.string().min(1).max(80).regex(/^[\w:-]+$/u);

const scopeSchema = z.object({
  id: z.string().min(1).max(400),
  kind: z.enum(["global", "country", "region", "locality"]),
  country: z.string().optional(),
  region: name.optional(),
  municipality: name.optional(),
  locality: name.optional(),
}).strict();

export const sourceSchema = z.object({
  url: z.string().max(2000),
  title: text(300),
  publisher: text(120),
  published: z.string().optional(),
  updated: z.string().optional(),
  dateBasis: z.enum(["page", "url", "page+url", "unknown"]),
}).strict();

export const reportSchema = z.object({
  id,
  eventId: id,
  scopeId: z.string().min(1).max(400),
  retrievedAt: z.string().max(40),
  category: z.enum(newsCategories),
  tags: z.array(z.string().max(40)).max(8),
  eventDate: z.string().optional(),
  summary: text(newsLimits.summary),
  facts: z.array(text(newsLimits.text)).max(newsLimits.facts),
  claims: z.array(text(newsLimits.text)).max(newsLimits.claims),
  geography: z.object({ relation: z.enum(["located", "affects", "nearby"]), evidence: text(newsLimits.text) }).strict().optional(),
  sources: z.array(sourceSchema).min(1).max(newsLimits.sourcesPerReport),
  model: z.string().max(80),
  signature: z.string().min(10).max(100),
}).strict();

const refreshSchema = z.object({
  idempotencyKey: z.string(),
  scope: scopeSchema,
  language: z.string().min(2).max(35),
  date: z.string(),
  timeZone: z.string().max(64).optional(),
  categories: z.array(z.enum(newsCategories)).min(1).max(newsCategories.length),
  known: z.array(z.object({
    id,
    summary: z.string().max(300),
    date: z.string().optional(),
    urls: z.array(z.string().max(2000)).max(3),
  }).strict()).max(newsLimits.known),
}).strict();

const issuesOf = (error: z.ZodError) => error.issues.slice(0, 12).map(issue => `${issue.path.join(".") || "request"}: ${issue.message}`);

function canonicalLanguage(tag: string) {
  try {
    return Intl.getCanonicalLocales(tag)[0];
  } catch {
    return undefined;
  }
}

/** A support language: a valid tag that is not Japanese, the target language. */
export function supportLanguage(tag: string) {
  const canonical = canonicalLanguage(tag);
  if (!canonical) return undefined;
  return new Intl.Locale(canonical).language === "ja" ? undefined : canonical;
}

/** The scope's id must be the canonical key of its own fields, so the id cannot claim another place. */
function checkScope(scope: NewsScope): string[] {
  if (scope.kind === "global") return scope.id === "global" && !scope.country ? [] : ["scope: global has no place fields"];
  if (!isCountryCode(scope.country)) return ["scope.country: must be an ISO 3166-1 alpha-2 code"];
  if (scope.kind === "region" && !scope.region) return ["scope.region: is required"];
  if (scope.kind === "locality" && !scope.locality && !scope.municipality) return ["scope.locality: a locality or municipality is required"];
  const expected = placeKey({ kind: scope.kind, country: scope.country, region: scope.region, municipality: scope.municipality, locality: scope.locality });
  return scope.id === expected ? [] : ["scope.id: does not match the place"];
}

export function parseRefresh(body: unknown, now: Date): { ok: true; request: NewsRefreshRequest } | { ok: false; issues: string[] } {
  const parsed = refreshSchema.safeParse(body);
  if (!parsed.success) return { ok: false, issues: issuesOf(parsed.error) };
  const request = parsed.data;
  const issues = checkScope(request.scope);
  const language = supportLanguage(request.language);
  if (!language) issues.push("language: must be a valid language tag other than Japanese");
  if (!isDate(request.date)) issues.push("date: must be YYYY-MM-DD");
  else if (Math.abs(daysBetween(now.toISOString().slice(0, 10), request.date)) > 1) issues.push("date: must be the learner's current date");
  if (request.timeZone !== undefined) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: request.timeZone });
    } catch {
      issues.push("timeZone: is not a known time zone");
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    request: {
      ...request,
      language: language as string,
      categories: [...new Set(request.categories)],
      known: request.known.map(item => ({ ...item, urls: item.urls.map(url => normalizeUrl(url) ?? url) })),
    },
  };
}

// --- Grounding ---------------------------------------------------------------------------------------------------

export const researchOutput = z.object({
  suitable: z.boolean(),
  stories: z.array(z.object({
    headline: z.string(),
    summary: z.string(),
    facts: z.array(z.string()),
    claims: z.array(z.string()),
    category: z.string(),
    tags: z.array(z.string()),
    event_date: z.string().nullable(),
    geography: z.object({ relation: z.string(), evidence: z.string() }).nullable(),
    same_as: z.string().nullable(),
    sources: z.array(z.object({
      url: z.string(),
      title: z.string(),
      publisher: z.string(),
      published: z.string().nullable(),
      updated: z.string().nullable(),
    })),
  })).max(30),
});

export type ResearchOutput = z.infer<typeof researchOutput>;

/** A grounded story: verified sources and validated fields, not yet signed or titled. */
export type GroundedStory = {
  readonly headline: string;
  readonly report: Omit<UnsignedReport, "id" | "eventId" | "retrievedAt" | "scopeId" | "model">;
  /** The known event it continues, when it is a later report about one. */
  readonly continues?: string;
  readonly urls: readonly string[];
};

export type Grounding = {
  readonly stories: readonly GroundedStory[];
  readonly dropped: { readonly stories: number; readonly sources: number };
};

const clip = (value: string, max: number) => value.trim().replace(/\s+/gu, " ").slice(0, max);
const day = (value: string) => value.slice(0, 10);

/**
 * Keeps only what the search verifiably retrieved: sources whose address the web search tool consulted or cited,
 * published inside the window, and stories with at least one such source and at least one date. Dates the page
 * stated are checked against a date in the address when there is one; a disagreement keeps the address's date.
 * For regional and local areas, a story needs a stated relation to the area with evidence. Stories reporting the
 * same address are merged. A story continues a known event when it shares a source address with it, or when the
 * model says so and their dates are within three days; otherwise it is new (precision over merging).
 */
export function groundResearch(output: ResearchOutput, request: NewsRefreshRequest, retrieved: readonly string[], now: Date): Grounding {
  const known = new Set(retrieved.map(normalizeUrl).filter((url): url is string => !!url));
  const windowDays = searchWindowDays[request.scope.kind];
  const from = addDays(request.date, -(windowDays - 1) - 1);
  const to = addDays(request.date, 1);
  const latest = now.getTime() + 86_400_000;
  const local = request.scope.kind === "region" || request.scope.kind === "locality";
  let droppedSources = 0;
  let droppedStories = 0;
  const accepted: { story: GroundedStory; date?: string }[] = [];

  for (const story of output.stories) {
    const sources: NewsSource[] = [];
    for (const source of story.sources) {
      const normalized = normalizeUrl(source.url);
      if (!normalized || !known.has(normalized) || !isWebAddress(source.url) || sources.some(item => normalizeUrl(item.url) === normalized)) {
        droppedSources++;
        continue;
      }
      const stated = source.published && isPublicationTime(source.published.trim()) ? source.published.trim() : undefined;
      const fromUrl = dateInUrl(source.url);
      let published: string | undefined;
      let basis: DateBasis = "unknown";
      if (stated && fromUrl) {
        if (Math.abs(daysBetween(day(stated), fromUrl)) <= 1) {
          published = stated;
          basis = "page+url";
        } else {
          published = fromUrl;
          basis = "url";
        }
      } else if (stated) {
        published = stated;
        basis = "page";
      } else if (fromUrl) {
        published = fromUrl;
        basis = "url";
      }
      if (published && (day(published) < from || day(published) > to || Date.parse(published.length === 10 ? `${published}T00:00:00Z` : published) > latest)) {
        droppedSources++;
        continue;
      }
      const updated = source.updated && isPublicationTime(source.updated.trim()) && (!published || source.updated.trim() >= published) && Date.parse(source.updated.trim()) <= latest
        ? source.updated.trim()
        : undefined;
      sources.push({
        url: source.url.trim(),
        title: clip(source.title, 300) || "—",
        publisher: clip(source.publisher, 120) || "—",
        ...(published ? { published } : {}),
        ...(updated ? { updated } : {}),
        dateBasis: basis,
      });
      if (sources.length >= newsLimits.sourcesPerReport) break;
    }
    const eventDate = story.event_date && isDate(story.event_date) && story.event_date <= to ? story.event_date : undefined;
    const dates = sources.map(source => source.published).filter((value): value is string => !!value).map(day).sort();
    const category = (newsCategories as readonly string[]).includes(story.category) ? story.category as NewsCategory : undefined;
    const facts = story.facts.map(item => clip(item, newsLimits.text)).filter(Boolean).slice(0, newsLimits.facts);
    const summary = clip(story.summary, newsLimits.summary);
    const relation = story.geography?.relation;
    const evidence = story.geography ? clip(story.geography.evidence, newsLimits.text) : "";
    const relevant = !local || ((relation === "located" || relation === "affects" || relation === "nearby") && evidence.length > 0);
    if (sources.length === 0 || !category || !summary || facts.length === 0 || !relevant || (dates.length === 0 && !eventDate)) {
      droppedStories++;
      continue;
    }
    const date = dates[0] ?? eventDate;
    const urls = sources.map(source => normalizeUrl(source.url) as string);
    const duplicate = accepted.find(item => item.story.urls.some(url => urls.includes(url)));
    if (duplicate) {
      // The same report under two stories: one event. The first keeps its fields and gains the other's sources.
      const merged = [...duplicate.story.report.sources, ...sources.filter(source => !duplicate.story.urls.includes(normalizeUrl(source.url) as string))].slice(0, newsLimits.sourcesPerReport);
      duplicate.story = { ...duplicate.story, report: { ...duplicate.story.report, sources: merged }, urls: merged.map(source => normalizeUrl(source.url) as string) };
      continue;
    }
    const byUrl = request.known.find(item => item.urls.some(url => urls.includes(url)));
    const claimed = story.same_as ? request.known.find(item => item.id === story.same_as) : undefined;
    const continues = byUrl?.id ?? (claimed?.date && date && Math.abs(daysBetween(claimed.date, date)) <= 3 ? claimed.id : undefined);
    accepted.push({
      date,
      story: {
        headline: clip(story.headline, 200),
        urls,
        ...(continues ? { continues } : {}),
        report: {
          category,
          tags: [...new Set(story.tags.map(tag => clip(tag, 40).toLowerCase()).filter(Boolean))].slice(0, 8),
          ...(eventDate ? { eventDate } : {}),
          summary,
          facts,
          claims: story.claims.map(item => clip(item, newsLimits.text)).filter(Boolean).slice(0, newsLimits.claims),
          ...(local && relation && relation !== "none" ? { geography: { relation: relation as "located" | "affects" | "nearby", evidence } } : {}),
          sources,
        },
      },
    });
  }
  return { stories: accepted.map(item => item.story), dropped: { stories: droppedStories, sources: droppedSources } };
}

/** The stable id of a new event: derived from its first verified source address. */
export function eventIdFor(urls: readonly string[]) {
  return `n${createHash("sha256").update(urls[0] ?? randomUUID()).digest("hex").slice(0, 20)}`;
}

// --- Titles ------------------------------------------------------------------------------------------------------

const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const japaneseScript = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const comparable = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, "");

/**
 * Structural checks of a generated title. Whether it reveals the outcome is a semantic judgment made by the title
 * model; deterministically, a title must at least not repeat a source's own headline, which states the outcome.
 */
export function checkTitle(title: string | null | undefined, language: "support" | "ja", sourceTitles: readonly string[], minimum: number = language === "ja" ? 6 : 12): string | undefined {
  const value = (title ?? "").trim().replace(/\s+/gu, " ").replace(/[.。]$/u, "");
  const length = Array.from(value).length;
  if (length < minimum || length > newsLimits.title) return undefined;
  if (/https?:|www\./iu.test(value) || /[\n<>]/u.test(value)) return undefined;
  if (language === "ja" ? !japaneseScript.test(value) : kana.test(value)) return undefined;
  const own = comparable(value);
  if (sourceTitles.some(source => {
    const other = comparable(source);
    return other.length > 0 && (other === own || (own.length >= 12 && other.includes(own)));
  })) return undefined;
  return value;
}

export const titleOutput = z.object({
  titles: z.array(z.object({
    index: z.int(),
    subject: z.string(),
    withheld: z.string(),
    title: z.string(),
    title_ja: z.string().nullable(),
  })),
});

const titleRequestSchema = z.object({
  language: z.string().min(2).max(35),
  items: z.array(z.object({ id, reports: z.array(reportSchema).min(1).max(newsLimits.reportsPerLesson) }).strict()).min(1).max(newsLimits.titlesPerRequest),
}).strict();

export function parseTitleRequest(body: unknown, verify: (report: NewsReport) => boolean) {
  const parsed = titleRequestSchema.safeParse(body);
  if (!parsed.success) return { ok: false as const, message: issuesOf(parsed.error).join("; ") };
  const language = supportLanguage(parsed.data.language);
  if (!language) return { ok: false as const, message: "language: must be a valid language tag other than Japanese" };
  if (parsed.data.items.some(item => item.reports.some(report => !verify(report)))) {
    return { ok: false as const, message: "A report could not be verified. Refresh the news and try again." };
  }
  return { ok: true as const, request: { language, items: parsed.data.items as { id: string; reports: NewsReport[] }[] } };
}
