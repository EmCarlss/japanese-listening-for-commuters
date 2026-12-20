import { afterEach, describe, expect, test } from "vitest";
import { OpenAiClient } from "../../server/ai/openai.ts";
import { openDatabase } from "../../server/db.ts";
import { Jobs } from "../../server/jobs.ts";
import { LessonJobs } from "../../server/lesson/jobs.ts";
import { MockLessonGenerator, OpenAiLessonGenerator } from "../../server/lesson/generator.ts";
import { assemble, MockNewsResearcher, OpenAiNewsResearcher } from "../../server/news/research.ts";
import { ReportSigner } from "../../server/news/signing.ts";
import { checkTitle, eventIdFor, groundResearch, parseRefresh, type ResearchOutput } from "../../server/news/validate.ts";
import { UsageLedger } from "../../server/usage/ledger.ts";
import { Pricing } from "../../server/usage/pricing.ts";
import { entryState, type LessonSummary, lessonsByEntry } from "../../shared/catalog/state.ts";
import { chronological, expiredEntries, groupByCategory, knownEvents, mergeRefresh, orderedCategories, publishedOf, stamp } from "../../shared/news/catalog.ts";
import { allScopes, homePlaces, placeKey, placeScope, visibleScopes, defaultNewsPrefs } from "../../shared/news/geography.ts";
import { newsCategories, type NewsEntry, type NewsRefreshRequest, type NewsRefreshResult, type NewsReport } from "../../shared/news/model.ts";
import { dateInUrl, normalizeUrl } from "../../shared/news/url.ts";
import { addDays } from "../../shared/lesson/settings.ts";
import { fakeFetch, json, output, today } from "./fixtures.ts";
import { startServer } from "./server-auth.test.ts";

const limits = { dailyUsd: 5, monthlyUsd: 50, dailyLessons: 10, concurrentLessons: 1, concurrentSpeech: 2 };
const now = () => new Date();
const key = () => crypto.randomUUID();

function request(overrides: Partial<NewsRefreshRequest> = {}): NewsRefreshRequest {
  return { idempotencyKey: key(), scope: { id: "global", kind: "global" }, language: "en", date: today(), categories: [...newsCategories], known: [], ...overrides };
}

const story = (overrides: Partial<ResearchOutput["stories"][number]> = {}): ResearchOutput["stories"][number] => ({
  headline: "Bank cuts rate",
  summary: "The central bank cut its rate to 1.5 percent.",
  facts: ["The rate is 1.5 percent."],
  claims: [],
  category: "economy",
  tags: ["rates"],
  event_date: today(),
  geography: null,
  same_as: null,
  sources: [{ url: "https://news.example/a", title: "Bank cuts rate to 1.5%", publisher: "Example News", published: today(), updated: null }],
  ...overrides,
});

describe("addresses and dates in addresses", () => {
  test("tracking parameters, fragments and www are ignored when comparing addresses", () => {
    expect(normalizeUrl("https://WWW.News.example/a/?utm_source=x&b=1#top")).toBe("news.example/a?b=1");
    expect(normalizeUrl("ftp://news.example/a")).toBeUndefined();
  });

  test("a date written in the address is read deterministically, and only a real date", () => {
    expect(dateInUrl("https://news.example/2026/12/11/rate-cut")).toBe("2026-12-11");
    expect(dateInUrl("https://news.example/news/20261211-rate")).toBe("2026-12-11");
    expect(dateInUrl("https://news.example/2026/13/40/x")).toBeUndefined();
    expect(dateInUrl("https://news.example/articles/12345")).toBeUndefined();
  });
});

describe("geography", () => {
  test("same-named towns in different regions are different places, and a label never changes identity", () => {
    const a = placeKey({ kind: "locality", country: "SE", region: "Uppsala län", municipality: "Håbo", locality: "Bålsta" });
    const b = placeKey({ kind: "locality", country: "SE", region: "Skåne län", locality: "Bålsta" });
    expect(a).not.toBe(b);
    expect(placeScope({ kind: "locality", country: "SE", region: "Uppsala  län", municipality: "Håbo", locality: "Bålsta", label: "Home" }).id).toBe(a);
    expect(placeKey({ kind: "region", country: "se", region: " UPPSALA LÄN " })).toBe("SE/uppsala län");
  });

  test("a home town implies its country, region and local view; extra places follow; duplicates disappear", () => {
    const home = { country: "SE", region: "Uppsala län", municipality: "Håbo", locality: "Bålsta" };
    expect(homePlaces(home).map(place => place.kind)).toEqual(["country", "region", "locality"]);
    const prefs = { ...defaultNewsPrefs, home, places: [{ kind: "country" as const, country: "JP" }, { kind: "country" as const, country: "SE" }] };
    expect(allScopes(prefs).map(item => item.scope.id)).toEqual(["global", "SE", "SE/uppsala län", "SE/uppsala län/håbo/bålsta", "JP"]);
    const ordered = allScopes({ ...prefs, scopeOrder: ["JP", "global"] }).map(item => item.scope.id);
    expect(ordered.slice(0, 2)).toEqual(["JP", "global"]);
    expect(visibleScopes({ ...prefs, hiddenScopes: allScopes(prefs).map(item => item.scope.id) })).toHaveLength(1);
    expect(homePlaces({ region: "Uppsala län" })).toEqual([]);
  });

  test("the server accepts a scope only when its id is the canonical key of its own fields", () => {
    const scope = placeScope({ kind: "locality", country: "SE", region: "Uppsala län", locality: "Bålsta" });
    expect(parseRefresh(request({ scope }), now()).ok).toBe(true);
    expect(parseRefresh(request({ scope: { ...scope, id: "SE" } }), now()).ok).toBe(false);
    expect(parseRefresh(request({ language: "ja" }), now()).ok).toBe(false);
    expect(parseRefresh(request({ date: addDays(today(), -5) }), now()).ok).toBe(false);
    expect(parseRefresh({ ...request(), extra: 1 }, now()).ok).toBe(false);
  });
});

describe("grounding the research answer", () => {
  test("only retrieved sources inside the window count, and a story needs one with a date", () => {
    const grounding = groundResearch({
      suitable: true,
      stories: [
        story({ sources: [...story().sources, { url: "https://news.example/never-retrieved", title: "x", publisher: "y", published: today(), updated: null }] }),
        story({ headline: "old", sources: [{ url: "https://news.example/old", title: "Old", publisher: "Y", published: addDays(today(), -30), updated: null }] }),
        story({ headline: "undated", event_date: null, sources: [{ url: "https://news.example/undated", title: "U", publisher: "Y", published: null, updated: null }] }),
      ],
    }, request(), ["https://news.example/a", "https://news.example/old", "https://news.example/undated"], now());
    expect(grounding.stories).toHaveLength(1);
    expect(grounding.stories[0].report.sources.map(source => source.url)).toEqual(["https://news.example/a"]);
    expect(grounding.dropped).toEqual({ stories: 2, sources: 2 });
  });

  test("a date in the address corroborates or overrides the date the model read", () => {
    const date = today();
    const [y, m, d] = date.split("-");
    const agreeing = groundResearch({ suitable: true, stories: [story({ sources: [{ url: `https://news.example/${y}/${m}/${d}/a`, title: "A", publisher: "P", published: `${date}T08:15:00+01:00`, updated: null }] })] }, request(), [`https://news.example/${y}/${m}/${d}/a`], now());
    expect(agreeing.stories[0].report.sources[0]).toMatchObject({ published: `${date}T08:15:00+01:00`, dateBasis: "page+url" });
    const yesterday = addDays(date, -4);
    const conflicting = groundResearch({ suitable: true, stories: [story({ sources: [{ url: `https://news.example/${yesterday.replaceAll("-", "/")}/b`, title: "B", publisher: "P", published: date, updated: null }] })] }, request(), [`https://news.example/${yesterday.replaceAll("-", "/")}/b`], now());
    expect(conflicting.stories[0].report.sources[0]).toMatchObject({ published: yesterday, dateBasis: "url" });
    const unknown = groundResearch({ suitable: true, stories: [story({ sources: [{ url: "https://news.example/c", title: "C", publisher: "P", published: "last Tuesday", updated: null }] })] }, request(), ["https://news.example/c"], now());
    expect(unknown.stories[0].report.sources[0].dateBasis).toBe("unknown");
    expect(unknown.stories[0].report.sources[0].published).toBeUndefined();
  });

  test("a local view needs a stated relation to the area with evidence; national news is not local news", () => {
    const scope = placeScope({ kind: "locality", country: "SE", region: "Uppsala län", locality: "Bålsta" });
    const grounding = groundResearch({
      suitable: true,
      stories: [
        story({ headline: "local", geography: { relation: "located", evidence: "The council of Håbo decided." }, sources: [{ url: "https://news.example/l", title: "L", publisher: "P", published: today(), updated: null }] }),
        story({ headline: "national", geography: { relation: "none", evidence: "" } }),
        story({ headline: "unexplained", geography: null, sources: [{ url: "https://news.example/u", title: "U", publisher: "P", published: today(), updated: null }] }),
      ],
    }, request({ scope }), ["https://news.example/a", "https://news.example/l", "https://news.example/u"], now());
    expect(grounding.stories.map(item => item.headline)).toEqual(["local"]);
    expect(grounding.stories[0].report.geography).toEqual({ relation: "located", evidence: "The council of Håbo decided." });
  });

  test("reports of one address are one event; a known event continues only on a shared address or a close date", () => {
    const known = [
      { id: "n-known", summary: "Rate cut", date: today(), urls: ["news.example/a"] },
      { id: "n-old", summary: "An older decision", date: addDays(today(), -6), urls: ["news.example/z"] },
    ];
    const grounding = groundResearch({
      suitable: true,
      stories: [
        story(),
        story({ headline: "duplicate", sources: [{ url: "https://news.example/a", title: "Same", publisher: "Q", published: today(), updated: null }, { url: "https://news.example/a2", title: "Other", publisher: "R", published: today(), updated: null }] }),
        story({ headline: "follow-up", same_as: "n-known", sources: [{ url: "https://news.example/f", title: "F", publisher: "P", published: today(), updated: null }] }),
        story({ headline: "new decision", same_as: "n-old", sources: [{ url: "https://news.example/n", title: "N", publisher: "P", published: today(), updated: null }] }),
      ],
    }, request({ known }), ["https://news.example/a", "https://news.example/a2", "https://news.example/f", "https://news.example/n"], now());
    expect(grounding.stories.map(item => [item.headline, item.continues])).toEqual([
      ["Bank cuts rate", "n-known"],
      ["follow-up", "n-known"],
      ["new decision", undefined],
    ]);
    expect(grounding.stories[0].report.sources.map(source => source.url)).toEqual(["https://news.example/a", "https://news.example/a2"]);
  });
});

describe("spoiler-free titles", () => {
  test("a title may not repeat a source headline, and must be in the right script and length", () => {
    expect(checkTitle("New policy rate decision from the Bank of Japan", "support", ["Bank of Japan cuts rate to 0.25%"])).toBe("New policy rate decision from the Bank of Japan");
    expect(checkTitle("Bank of Japan cuts rate to 0.25%", "support", ["Bank of Japan cuts rate to 0.25%"])).toBeUndefined();
    expect(checkTitle("Short", "support", [])).toBeUndefined();
    expect(checkTitle("日本銀行の新しい金利判断", "support", [])).toBeUndefined();
    expect(checkTitle("日本銀行の新しい金利判断", "ja", [])).toBe("日本銀行の新しい金利判断");
    expect(checkTitle("Read more at https://news.example/a now", "support", [])).toBeUndefined();
    expect(checkTitle("New research on exercise and memory.", "support", [])).toBe("New research on exercise and memory");
  });

  test("events without a valid title in both languages are left out and counted", () => {
    const signer = new ReportSigner(openDatabase(":memory:"));
    const grounding = groundResearch({ suitable: true, stories: [story(), story({ headline: "b", sources: [{ url: "https://news.example/b", title: "B", publisher: "P", published: today(), updated: null }] })] }, request(), ["https://news.example/a", "https://news.example/b"], now());
    const result = assemble(request(), grounding.stories, new Map([[0, { title: "New policy rate decision", ja: "新しい金利の判断" }], [1, { title: "Only support language" }]]), signer, "test", now());
    expect(result.entries).toHaveLength(1);
    expect(result.untitled).toBe(1);
    expect(result.entries[0]).toMatchObject({ id: eventIdFor(["news.example/a"]), titles: { en: "New policy rate decision", ja: "新しい金利の判断" } });
  });
});

describe("signed reports", () => {
  test("only an unchanged report signed by this server verifies; the key survives a restart", () => {
    const db = openDatabase(":memory:");
    const signer = new ReportSigner(db);
    const grounding = groundResearch({ suitable: true, stories: [story()] }, request(), ["https://news.example/a"], now());
    const [report] = assemble(request(), grounding.stories, new Map([[0, { title: "New policy rate decision", ja: "新しい金利の判断" }]]), signer, "test", now()).entries.map(entry => entry.report);
    expect(signer.verify(report)).toBe(true);
    expect(new ReportSigner(db).verify(report)).toBe(true);
    expect(signer.verify({ ...report, facts: [...report.facts, "An invented fact."] })).toBe(false);
    expect(signer.verify({ ...report, sources: [{ ...report.sources[0], url: "https://elsewhere.example/x" }] })).toBe(false);
    expect(new ReportSigner(openDatabase(":memory:")).verify(report)).toBe(false);
  });
});

/** Runs a mock refresh through the job runner and returns its result. */
async function mockRefresh(jobs: Jobs<NewsRefreshRequest, NewsRefreshResult>, body: NewsRefreshRequest) {
  const created = await jobs.create("owner", body);
  if (!created.ok) throw new Error(created.message);
  await jobs.settled(created.job.id);
  const job = jobs.get("owner", created.job.id);
  if (!job?.result) throw new Error(`no result: ${JSON.stringify(job)}`);
  return job.result;
}

function newsJobs(db = openDatabase(":memory:")) {
  const signer = new ReportSigner(db);
  const researcher = new MockNewsResearcher(signer);
  const ledger = new UsageLedger(db, limits);
  const jobs = new Jobs<NewsRefreshRequest, NewsRefreshResult>(db, ledger, {
    kind: "news",
    provider: "mock",
    parse: (body, at) => {
      const parsed = parseRefresh(body, at);
      return parsed.ok ? { ok: true, request: parsed.request } : { ok: false, code: "INVALID_REQUEST", message: "invalid", issues: parsed.issues };
    },
    estimate: () => 0,
    model: () => "mock",
    detail: () => "mock",
    run: (body, context) => researcher.refresh(body, context),
    interruptedMessage: "interrupted",
  });
  return { db, signer, jobs, ledger };
}

describe("refreshing and merging the catalogue", () => {
  test("first refresh, then new events and a later report about a known one, then nothing new", async () => {
    const { jobs } = newsJobs();
    let entries: NewsEntry[] = [];
    const apply = (result: NewsRefreshResult) => {
      const merged = mergeRefresh(entries, result);
      const changed = new Map(merged.changed.map(entry => [entry.id, entry]));
      entries = [...entries.map(entry => changed.get(entry.id) ?? entry), ...merged.changed.filter(entry => !entries.some(item => item.id === entry.id))];
      return merged;
    };
    const first = await mockRefresh(jobs, request());
    expect(first.entries).toHaveLength(10);
    // The undated story is dropped, and so is its source that the search never returned.
    expect(first.dropped).toMatchObject({ stories: 1, sources: 1 });
    expect(first.entries.every(entry => entry.titles.en && entry.titles.ja && entry.report.signature)).toBe(true);
    expect(apply(first)).toMatchObject({ added: 10, updated: 0 });

    const second = await mockRefresh(jobs, request({ known: knownEvents(entries) }));
    expect(second.entries.map(entry => entry.category)).toEqual(["science"]);
    expect(second.updates).toHaveLength(1);
    const rate = entries.find(entry => entry.titles.en?.startsWith("New policy rate decision"));
    expect(second.updates[0].id).toBe(rate?.id);
    expect(apply(second)).toMatchObject({ added: 1, updated: 1 });
    const updated = entries.find(entry => entry.id === rate?.id);
    expect(updated?.reports).toHaveLength(2);
    expect(updated?.titles).toEqual(rate?.titles);

    const third = await mockRefresh(jobs, request({ known: knownEvents(entries) }));
    expect(third.entries).toHaveLength(0);
    expect(third.updates).toHaveLength(0);
    // Merging the same result again changes nothing.
    expect(mergeRefresh(entries, second).changed).toHaveLength(0);
  });

  test("the same event found in another view keeps its identity and gains the view", () => {
    const report = { id: "r1", eventId: "n1", scopeId: "global", retrievedAt: new Date().toISOString(), category: "economy", tags: [], summary: "s", facts: ["f"], claims: [], sources: [{ url: "https://news.example/a", title: "t", publisher: "p", published: today(), dateBasis: "page" }], model: "m", signature: "sig-0123456789" } as NewsReport;
    const base: NewsRefreshResult = { scopeId: "global", language: "en", retrievedAt: report.retrievedAt, entries: [{ id: "n1", category: "economy", titles: { en: "Title", ja: "題名です" }, report }], updates: [], dropped: { stories: 0, sources: 0, titles: 0 }, searchCalls: 1, mock: false };
    const [entry] = mergeRefresh([], base).changed;
    const other = { ...report, id: "r2", eventId: "n-other", scopeId: "SE" };
    const merged = mergeRefresh([entry], { ...base, scopeId: "SE", entries: [{ id: "n-other", category: "politics", titles: { sv: "Titel här", ja: "別の題名" }, report: other }] });
    expect(merged).toMatchObject({ added: 0, updated: 1 });
    expect(merged.changed[0]).toMatchObject({ id: "n1", category: "economy", titles: { en: "Title", ja: "題名です", sv: "Titel här" } });
    expect(Object.keys(merged.changed[0].scopes)).toEqual(["global", "SE"]);
  });

  test("a failed search fails the job and keeps no partial result; nothing is reserved twice for one key", async () => {
    const { jobs, ledger } = newsJobs();
    const body = request({ scope: placeScope({ kind: "locality", country: "SE", locality: "mock-fail" }) });
    const created = await jobs.create("owner", body);
    if (!created.ok) throw new Error("not created");
    await jobs.settled(created.job.id);
    expect(jobs.get("owner", created.job.id)).toMatchObject({ stage: "failed", error: { code: "PROVIDER_UNAVAILABLE" } });
    const again = await jobs.create("owner", body);
    expect(again).toMatchObject({ ok: true, status: 200, job: { id: created.job.id } });
    expect(ledger.summary("owner").recent).toHaveLength(1);
  });

  test("a sparse local view returns only what concerns the town", async () => {
    const { jobs } = newsJobs();
    const result = await mockRefresh(jobs, request({ scope: placeScope({ kind: "locality", country: "SE", region: "Uppsala län", locality: "Fjordvik" }) }));
    expect(result.entries).toHaveLength(1);
    expect(result.dropped.stories).toBe(1);
    expect(result.entries[0].report.geography?.relation).toBe("located");
  });
});

const entry = (id: string, published: string | undefined, category = "economy" as NewsEntry["category"], retrievedAt = new Date().toISOString()): NewsEntry => ({
  id,
  kind: "news",
  category,
  titles: { en: id },
  reports: [{ id: `r-${id}`, eventId: id, scopeId: "global", retrievedAt, category, tags: [], summary: id, facts: [id], claims: [], sources: [{ url: `https://news.example/${id}`, title: id, publisher: "p", ...(published ? { published } : {}), dateBasis: published ? "page" : "unknown" }], model: "m", signature: "sig-0123456789" }],
  scopes: { global: retrievedAt },
  firstSeenAt: retrievedAt,
});

describe("chronology, categories and retention", () => {
  test("newest first within a category, timed before untimed on the same day, unknown dates by retrieval", () => {
    const date = today();
    const list = [entry("older", addDays(date, -3)), entry("dayonly", date), entry("timed", `${date}T09:00:00+00:00`), entry("undated", undefined, "economy", `${date}T10:00:00Z`)];
    expect(chronological(list).map(item => item.id).slice(0, 3)).toEqual(["undated", "timed", "dayonly"]);
    const early = entry("early", undefined, "economy", `${date}T08:00:00Z`);
    expect(chronological([early, list[2]]).map(item => item.id)).toEqual(["timed", "early"]);
    expect(publishedOf(list[2])).toBe(`${date}T09:00:00+00:00`);
    const groups = groupByCategory([...list, entry("sport", date, "sport")], "global", orderedCategories(["sport"], ["culture"]));
    expect(groups.map(group => group.category)).toEqual(["sport", "economy"]);
    expect(groupByCategory(list, "SE", orderedCategories([], []))).toEqual([]);
  });

  test("categories keep the learner's order and hidden ones disappear; defaults restore all seven", () => {
    expect(orderedCategories(["science", "economy"], ["sport"])).toEqual(["science", "economy", "politics", "health", "climate", "culture"]);
    expect(orderedCategories([], [])).toEqual([...newsCategories]);
  });

  test("unselected entries expire after the retention window; entries with a lesson never do", () => {
    const at = new Date();
    const old = new Date(at.getTime() - 15 * 86_400_000).toISOString();
    const list = [entry("fresh", today()), entry("stale", undefined, "economy", old), entry("kept", undefined, "economy", old)];
    expect(expiredEntries(list, new Set(["kept"]), at)).toEqual(["stale"]);
    expect(expiredEntries(list, new Set(), at, 14, 1).sort()).toEqual(["kept", "stale"]);
  });

  test("time stamps are compact and honest", () => {
    const at = new Date(2026, 11, 13, 12, 0);
    const words = { today: "Today", yesterday: "Yesterday", unknown: "Date unknown" };
    expect(stamp(new Date(2026, 11, 13, 8, 15).toISOString(), at, "en-GB", words)).toBe("Today · 08:15");
    expect(stamp("2026-12-13", at, "en-GB", words)).toBe("Today");
    expect(stamp("2026-12-12", at, "en-GB", words)).toBe("Yesterday");
    expect(stamp("2026-12-11", at, "en-GB", words)).toBe("11 Dec");
    expect(stamp("2025-12-11", at, "en-GB", words)).toBe("11 Dec 2025");
    expect(stamp(undefined, at, "en-GB", words)).toBe("Date unknown");
    // A refresh time keeps its time on any day.
    expect(stamp(new Date(2026, 11, 11, 7, 30).toISOString(), at, "en-GB", words, { time: "always" })).toBe("11 Dec · 07:30");
    expect(stamp(new Date(2026, 11, 12, 7, 30).toISOString(), at, "en-GB", words, { time: "always" })).toBe("Yesterday · 07:30");
    expect(stamp(new Date(2026, 11, 11, 7, 30).toISOString(), at, "en-GB", words)).toBe("11 Dec");
  });
});

describe("catalogue entry state", () => {
  const can = { online: true, enabled: true };
  const lesson = (id: string, createdAt: string, position?: LessonSummary["position"], sentence = 1): LessonSummary => ({ id, createdAt, origin: { kind: "news", entryId: "e1" }, sentences: 10, sentence, ...(position ? { position } : {}) });

  test("each state comes from real lessons and positions, not from navigation", () => {
    const lessons = (items: LessonSummary[]) => lessonsByEntry(items, "news").get("e1");
    expect(entryState("e1", undefined, undefined, can)).toEqual({ kind: "new" });
    expect(entryState("e1", undefined, undefined, { online: false, enabled: true })).toEqual({ kind: "unavailable", reason: "offline" });
    expect(entryState("e1", undefined, { status: "running", entryId: "e1" }, can)).toEqual({ kind: "generating" });
    expect(entryState("e1", undefined, { status: "failed", entryId: "e1", message: "x", retryable: true }, can)).toMatchObject({ kind: "failed" });
    expect(entryState("e1", lessons([lesson("l1", "2026-12-13T08:00:00Z", { step: 0 })]), undefined, can)).toEqual({ kind: "ready", lessonId: "l1" });
    expect(entryState("e1", lessons([lesson("l1", "2026-12-13T08:00:00Z", { step: 7, startedAt: "x" }, 4)]), undefined, can)).toEqual({ kind: "in-progress", lessonId: "l1", sentence: 4, total: 10 });
    // A position saved before start times were recorded, beyond the start, counts as started; at the start it does not.
    expect(entryState("e1", lessons([lesson("l1", "2026-12-13T08:00:00Z", { step: 5 }, 2)]), undefined, can)).toEqual({ kind: "in-progress", lessonId: "l1", sentence: 2, total: 10 });
    // Replaying after completion keeps it completed.
    expect(entryState("e1", lessons([lesson("l1", "2026-12-13T08:00:00Z", { step: 0, startedAt: "x", completedAt: "y" })]), undefined, can)).toEqual({ kind: "completed", lessonId: "l1" });
    // Offline, an existing lesson still opens.
    expect(entryState("e1", lessons([lesson("l1", "2026-12-13T08:00:00Z")]), undefined, { online: false, enabled: false })).toMatchObject({ kind: "ready" });
    // The newest version decides.
    expect(entryState("e1", lessons([lesson("old", "2026-12-12T08:00:00Z", { step: 0, completedAt: "y", startedAt: "x" }), lesson("new", "2026-12-13T08:00:00Z")]), undefined, can)).toEqual({ kind: "ready", lessonId: "new" });
  });
});

describe("lessons from catalogue entries", () => {
  async function signedEntry(db = openDatabase(":memory:")) {
    const { jobs, signer } = newsJobs(db);
    const result = await mockRefresh(jobs, request());
    return { db, signer, item: result.entries[0] };
  }

  const lessonSettings = (item: { id: string; titles: Record<string, string>; report: NewsReport }) => ({
    source: "news" as const,
    sentenceCount: 3,
    supportLanguage: "en",
    register: "natural" as const,
    date: today(),
    news: { entryId: item.id, title: item.titles.en, reports: [item.report] },
  });

  test("a verified report becomes a lesson with the chosen title and only the report's sources", async () => {
    const { db, signer, item } = await signedEntry();
    const jobs = new LessonJobs(db, new UsageLedger(db, limits), new MockLessonGenerator(0), Date.now, settings => settings.news && !settings.news.reports.every(report => signer.verify(report)) ? ["unverified"] : []);
    const created = await jobs.create("owner", { idempotencyKey: key(), settings: lessonSettings(item) });
    if (!created.ok) throw new Error(JSON.stringify(created));
    await jobs.settled(created.job.id);
    const lesson = jobs.get("owner", created.job.id)?.lesson;
    expect(lesson).toMatchObject({ source: "news", title: item.titles.en });
    expect(lesson?.sources.map(source => source.url)).toEqual(item.report.sources.map(source => source.url));
  });

  test("a changed report is refused before anything is reserved", async () => {
    const { db, signer, item } = await signedEntry();
    const ledger = new UsageLedger(db, limits);
    const before = ledger.summary("owner").recent.length;
    const jobs = new LessonJobs(db, ledger, new MockLessonGenerator(0), Date.now, settings => settings.news && !settings.news.reports.every(report => signer.verify(report)) ? ["unverified"] : []);
    const tampered = { ...item, report: { ...item.report, facts: ["Something the search never found."] } };
    expect(await jobs.create("owner", { idempotencyKey: key(), settings: lessonSettings(tampered) })).toMatchObject({ ok: false, code: "INVALID_SETTINGS" });
    expect(ledger.summary("owner").recent.length).toBe(before);
    expect(await jobs.create("owner", { idempotencyKey: key(), settings: { ...lessonSettings(item), source: "week" } })).toMatchObject({ ok: false, code: "INVALID_SETTINGS" });
  });

  test("the OpenAI writer gets the reports and the title, and no web search is made", async () => {
    const { item } = await signedEntry();
    const { fetch, calls } = fakeFetch([() => json({ status: "completed", model: "gpt-6-luna", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(output(3)) }] }], usage: { input_tokens: 2000, output_tokens: 3000 } })]);
    const generator = new OpenAiLessonGenerator({ client: new OpenAiClient({ apiKey: "sk-test-not-real", baseUrl: "https://api.invalid/v1", fetch }), pricing: new Pricing(), researchModel: "gpt-6-luna", lessonModel: "gpt-6-luna", researchEffort: "low", lessonEffort: "low", researchFormat: "text", maxSearchCalls: 3, maxRepairs: 1 });
    const outcome = await generator.generate({ id: key(), settings: lessonSettings(item), now: new Date(), onStage: () => undefined });
    expect(outcome.ok).toBe(true);
    expect(calls).toHaveLength(1);
    const body = calls[0].body as { tools?: unknown; input: string };
    expect(body.tools).toBeUndefined();
    expect(body.input).toContain(`<headline>${JSON.stringify(item.titles.en)}</headline>`);
    expect(body.input).toContain(item.report.summary.slice(0, 40));
    expect(body.input).not.toContain(item.report.signature);
    if (outcome.ok) expect(outcome.lesson.title).toBe(item.titles.en);
    // Writing only: no search reserve.
    expect(generator.estimate(lessonSettings(item))).toBeLessThan(generator.estimate({ ...lessonSettings(item), source: "week", news: undefined }));
  });
});

describe("the OpenAI news researcher", () => {
  function researcher(fetch: typeof globalThis.fetch) {
    return new OpenAiNewsResearcher({ client: new OpenAiClient({ apiKey: "sk-test-not-real", baseUrl: "https://api.invalid/v1", fetch }), pricing: new Pricing(), signer: new ReportSigner(openDatabase(":memory:")), researchModel: "gpt-6-luna", researchEffort: "low", researchFormat: "text", maxSearchCalls: 3, titleModel: "gpt-6-luna", titleEffort: "low" });
  }
  const searchResponse = (stories: ResearchOutput["stories"], urls: string[]) => json({
    status: "completed",
    model: "gpt-6-luna",
    output: [...urls.map(url => ({ type: "web_search_call", action: { type: "search", sources: [{ type: "url", url }] } })), { type: "message", content: [{ type: "output_text", text: JSON.stringify({ suitable: true, stories }) }] }],
    usage: { input_tokens: 30_000, output_tokens: 4_000 },
  });
  const titleResponse = (titles: unknown[]) => json({ status: "completed", model: "gpt-6-luna", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ titles }) }] }], usage: { input_tokens: 2_000, output_tokens: 600 } });

  test("a local refresh sends only the coarse area as approximate location, bounded searches, and titles only new events", async () => {
    const { fetch, calls } = fakeFetch([
      () => searchResponse([story({ geography: { relation: "located", evidence: "In Bålsta." } }), story({ headline: "known", same_as: null, geography: { relation: "affects", evidence: "Commuters." }, sources: [{ url: "https://news.example/k", title: "K", publisher: "P", published: today(), updated: null }] })], ["https://news.example/a", "https://news.example/k"]),
      () => titleResponse([{ index: 0, subject: "rates", withheld: "the cut", title: "New policy rate decision", title_ja: "新しい金利の判断" }]),
    ]);
    const scope = placeScope({ kind: "locality", country: "SE", region: "Uppsala län", municipality: "Håbo", locality: "Bålsta" });
    const outcome = await researcher(fetch).refresh(request({ scope, timeZone: "Europe/Stockholm", known: [{ id: "n-k", summary: "k", date: today(), urls: ["news.example/k"] }] }), { now: now(), onStage: () => undefined });
    expect(outcome.ok).toBe(true);
    const search = calls[0].body as { tools: { user_location: unknown }[]; max_tool_calls: number; input: string };
    expect(search.tools[0].user_location).toEqual({ type: "approximate", country: "SE", region: "Uppsala län", city: "Bålsta", timezone: "Europe/Stockholm" });
    expect(search.max_tool_calls).toBe(3);
    expect(search.input).toContain("Bålsta");
    const titles = calls[1].body as { input: string; tools?: unknown };
    expect(titles.tools).toBeUndefined();
    expect(titles.input).not.toContain("news.example/k");
    if (outcome.ok) {
      expect(outcome.result.entries).toHaveLength(1);
      expect(outcome.result.updates).toEqual([expect.objectContaining({ id: "n-k" })]);
      // Two searches at $0.01, 30,000 + 2,000 input and 4,000 + 600 output tokens at Luna rates.
      expect(outcome.costUsd).toBeCloseTo(0.02 + 32_000 * 0.1e-6 + 4_600 * 0.5e-6, 6);
    }
  });

  test("a global refresh sends no location; a failed request is charged conservatively", async () => {
    const { fetch, calls } = fakeFetch([() => new Response("{}", { status: 500 })]);
    const r = researcher(fetch);
    const outcome = await r.refresh(request(), { now: now(), onStage: () => undefined });
    expect((calls[0].body as { tools: Record<string, unknown>[] }).tools[0].user_location).toBeUndefined();
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.costUsd === null || outcome.costUsd > 0).toBe(true);
    expect(r.estimate()).toBeLessThan(0.1);
  });
});

describe("news over HTTP", () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => cleanups.splice(0).forEach(cleanup => cleanup()));

  test("refresh is explicit, authenticated, idempotent and budgeted; titles need verified reports", async () => {
    const server = await startServer();
    expect((await server.request("/api/news/refresh", { method: "POST", json: request() })).status).toBe(401);
    await server.login();
    // Nothing paid happens on its own: no usage before the first explicit request.
    expect((await (await server.request("/api/admin/usage")).json() as { recent: unknown[] }).recent).toHaveLength(0);
    expect(((await (await server.request("/api/catalog")).json()) as { news: unknown }).news).toEqual({ id: "mock", mock: true });
    const body = request();
    const created = await server.request("/api/news/refresh", { method: "POST", json: body });
    expect(created.status).toBe(202);
    const job = await created.json() as { id: string };
    await server.app.news.settled(job.id);
    const done = await (await server.request(`/api/news/jobs/${job.id}`)).json() as { stage: string; result: NewsRefreshResult };
    expect(done.stage).toBe("done");
    expect((await server.request("/api/news/refresh", { method: "POST", json: body })).status).toBe(200);
    expect((await server.request(`/api/lessons/jobs/${job.id}`)).status).toBe(404);
    const usage = await (await server.request("/api/admin/usage")).json() as { recent: { kind: string }[] };
    expect(usage.recent.map(item => item.kind)).toEqual(["news"]);

    const items = done.result.entries.slice(0, 2).map(item => ({ id: item.id, reports: [item.report] }));
    const titles = await server.request("/api/news/titles", { method: "POST", json: { language: "de", items } });
    expect(titles.status).toBe(200);
    expect(Object.keys((await titles.json() as { titles: object }).titles)).toHaveLength(2);
    const forged = await server.request("/api/news/titles", { method: "POST", json: { language: "de", items: [{ id: "x", reports: [{ ...items[0].reports[0], summary: "forged" }] }] } });
    expect(forged.status).toBe(400);

    await server.request("/api/admin/ai", { method: "POST", json: { enabled: false } });
    expect((await server.request("/api/news/refresh", { method: "POST", json: request() })).status).toBe(403);
  });
});

describe("backup of lessons and catalogue links", () => {
  test("version 4 carries lessons, positions and only the entries lessons were made from; importing keeps completions", async () => {
    const { exportLearner, mergeNewsEntries, mergePositions, parseLearnerExport } = await import("../../shared/learner/transfer.ts");
    const { lesson } = await import("./fixtures.ts");
    const linked = entry("linked", today());
    const transient = entry("transient", today());
    const made = { ...lesson(3), id: "33333333-3333-4333-8333-333333333333", origin: { kind: "news" as const, entryId: "linked", scopeId: "global" }, savedAt: 1 };
    const plain = { ...lesson(3), id: "44444444-4444-4444-8444-444444444444" };
    const file = JSON.parse(JSON.stringify(exportLearner([], [], new Date(), {
      lessons: [made, plain],
      positions: { [made.id]: { step: 4, completedAt: "2026-12-12T10:00:00.000Z", startedAt: "2026-12-12T09:00:00.000Z" }, other: { step: 1 } },
      newsEntries: [linked, transient],
      newsPrefs: { titleLanguage: "ja" },
    })));
    const parsed = parseLearnerExport(file);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.lessons.map(item => item.id)).toEqual([made.id, plain.id]);
    expect(parsed.lessons[0].origin).toEqual({ kind: "news", entryId: "linked", scopeId: "global" });
    expect("savedAt" in parsed.lessons[0]).toBe(false);
    expect(Object.keys(parsed.positions)).toEqual([made.id]);
    expect(parsed.newsEntries.map(item => item.id)).toEqual(["linked"]);
    expect(parsed.newsPrefs).toEqual({ titleLanguage: "ja" });
    // A malformed origin is dropped, never trusted; the lesson itself is kept.
    const forged = parseLearnerExport({ ...file, lessons: [{ ...file.lessons[0], origin: { kind: "elsewhere", entryId: 7 } }] });
    expect(forged.ok && forged.lessons[0].origin).toBeUndefined();
    // Merging positions keeps the earliest start and completion: importing never undoes a completion.
    expect(mergePositions({ step: 0, startedAt: "2026-12-13T08:00:00.000Z" }, parsed.positions[made.id])).toEqual({ step: 0, startedAt: "2026-12-12T09:00:00.000Z", completedAt: "2026-12-12T10:00:00.000Z" });
    const local = { ...linked, titles: { en: "Local title" } };
    expect(mergeNewsEntries(local, { ...linked, titles: { en: "Other", sv: "Svensk" } }).titles).toEqual({ en: "Local title", sv: "Svensk" });
  });
});
