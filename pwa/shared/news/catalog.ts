import { type KnownEvent, type NewsCategory, newsCategories, type NewsEntry, newsLimits, type NewsRefreshResult, type NewsReport, type NewsSource } from "./model.ts";
import { normalizeUrl } from "./url.ts";

// Deterministic operations on the news catalogue: merging a refresh into what the device has, chronological order
// within categories, retention, and the time stamps shown. Nothing here judges meaning; the research step does that.

// --- Identity and merging -------------------------------------------------------------------------------------------

function urlsOf(reports: readonly Pick<NewsReport, "sources">[]) {
  return new Set(reports.flatMap(report => report.sources.map(source => normalizeUrl(source.url)).filter((url): url is string => !!url)));
}

/** Keeps the first report (the original event) and the newest others, at most reportsPerEntry. */
function boundedReports(reports: readonly NewsReport[]) {
  const unique = reports.filter((report, index) => reports.findIndex(item => item.id === report.id) === index);
  if (unique.length <= newsLimits.reportsPerEntry) return unique;
  return [unique[0], ...unique.slice(-(newsLimits.reportsPerEntry - 1))];
}

function withReport(entry: NewsEntry, report: NewsReport, scopeId: string, at: string, titles: Readonly<Record<string, string>> = {}): NewsEntry {
  const known = entry.reports.some(item => item.id === report.id);
  const missingTitles = Object.fromEntries(Object.entries(titles).filter(([language]) => !entry.titles[language]));
  const inScope = scopeId in entry.scopes;
  if (known && inScope && Object.keys(missingTitles).length === 0) return entry;
  return {
    ...entry,
    titles: { ...entry.titles, ...missingTitles },
    reports: known ? entry.reports : boundedReports([...entry.reports, report]),
    scopes: inScope ? entry.scopes : { ...entry.scopes, [scopeId]: at },
  };
}

export type MergeOutcome = {
  /** Entries to write: new ones and changed ones. */
  readonly changed: readonly NewsEntry[];
  readonly added: number;
  readonly updated: number;
  /** Updates about events no longer on the device (removed by retention meanwhile). */
  readonly orphaned: number;
};

/**
 * Merges a refresh into the catalogue. An incoming event is the same as one the device has when it has the same id
 * or shares a source address with it; it then gains the report and the view but keeps its identity, category,
 * titles and every lesson association. Otherwise it is new. Idempotent: merging the same result twice changes nothing.
 */
export function mergeRefresh(existing: readonly NewsEntry[], result: NewsRefreshResult): MergeOutcome {
  const byId = new Map(existing.map(entry => [entry.id, entry]));
  const urlOwner = new Map<string, string>();
  for (const entry of existing) for (const url of urlsOf(entry.reports)) urlOwner.set(url, entry.id);
  const changed = new Map<string, NewsEntry>();
  const current = (id: string) => changed.get(id) ?? byId.get(id);
  let added = 0;
  let updated = 0;
  let orphaned = 0;
  const scopeId = result.scopeId;
  const at = result.retrievedAt;

  for (const item of result.entries) {
    const sameId = current(item.id);
    const sharedUrl = [...urlsOf([item.report])].map(url => urlOwner.get(url)).find((id): id is string => !!id);
    const match = sameId ?? (sharedUrl ? current(sharedUrl) : undefined);
    if (match) {
      // The report keeps the event id the server gave it: it is signed, and the entry's own id is what stays stable.
      const next = withReport(match, item.report, scopeId, at, item.titles);
      if (next !== match) {
        changed.set(match.id, next);
        updated++;
      }
      continue;
    }
    const entry: NewsEntry = {
      id: item.id,
      kind: "news",
      category: item.category,
      titles: { ...item.titles },
      reports: [item.report],
      scopes: { [scopeId]: at },
      firstSeenAt: at,
      ...(result.mock ? { mock: true } : {}),
    };
    changed.set(entry.id, entry);
    for (const url of urlsOf([item.report])) urlOwner.set(url, entry.id);
    added++;
  }
  for (const update of result.updates) {
    const match = current(update.id);
    if (!match) {
      orphaned++;
      continue;
    }
    const next = withReport(match, update.report, scopeId, at);
    if (next !== match) {
      changed.set(match.id, next);
      updated++;
    }
  }
  return { changed: [...changed.values()], added, updated, orphaned };
}

/** The events sent with a refresh, so the search can leave them out or recognise follow-ups: the newest first. */
export function knownEvents(entries: readonly NewsEntry[], limit: number = newsLimits.known): KnownEvent[] {
  return [...entries]
    .sort((a, b) => (latestRetrieval(b) < latestRetrieval(a) ? -1 : 1))
    .slice(0, limit)
    .map(entry => {
      const first = entry.reports[0];
      const date = publishedOf(entry) ?? first?.eventDate;
      return {
        id: entry.id,
        summary: (first?.summary ?? "").slice(0, 200),
        ...(date ? { date: date.slice(0, 10) } : {}),
        urls: [...urlsOf(entry.reports)].slice(0, 3),
      };
    });
}

/** The reports a lesson is written from: the newest ones, at most reportsPerLesson. */
export function lessonReports(entry: NewsEntry) {
  return entry.reports.slice(-newsLimits.reportsPerLesson);
}

// --- Dates and order ---------------------------------------------------------------------------------------------

const datePattern = /^\d{4}-\d{2}-\d{2}$/u;
/** A date and time with an explicit offset, as accepted from the research step. */
const dateTimePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/u;

export function isPublicationTime(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (datePattern.test(value)) return !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
  return dateTimePattern.test(value) && !Number.isNaN(Date.parse(value));
}

function earliestPublication(sources: readonly NewsSource[]) {
  const times = sources.map(source => source.published).filter((value): value is string => !!value);
  return times.sort((a, b) => instant(a) - instant(b))[0];
}

/** The event's original publication: the earliest known source publication of its first report. */
export function publishedOf(entry: Pick<NewsEntry, "reports">): string | undefined {
  for (const report of entry.reports) {
    const time = earliestPublication(report.sources);
    if (time) return time;
  }
  return undefined;
}

/** The latest update time a source states, when later than the publication. */
export function updatedOf(entry: Pick<NewsEntry, "reports">): string | undefined {
  const times = entry.reports.flatMap(report => report.sources.map(source => source.updated)).filter((value): value is string => !!value);
  return times.sort((a, b) => instant(b) - instant(a))[0];
}

export function latestRetrieval(entry: Pick<NewsEntry, "reports" | "firstSeenAt">) {
  return entry.reports.reduce((latest, report) => (report.retrievedAt > latest ? report.retrievedAt : latest), entry.firstSeenAt);
}

/** A time as milliseconds: a date alone counts as the start of that day (UTC), so it sorts below timed items of it. */
function instant(value: string) {
  return datePattern.test(value) ? Date.parse(`${value}T00:00:00Z`) : Date.parse(value);
}

/**
 * The sort key of an entry: its publication time when known; otherwise the event date; otherwise, as a documented
 * fallback for undated events only, when it was first retrieved. dated says whether a publication time is known.
 */
export function sortKey(entry: NewsEntry): { time: number; dated: boolean } {
  const published = publishedOf(entry);
  if (published) return { time: instant(published), dated: true };
  const eventDate = entry.reports[0]?.eventDate;
  if (eventDate) return { time: instant(eventDate), dated: false };
  return { time: Date.parse(entry.firstSeenAt), dated: false };
}

/** Newest first, then by first retrieval, then by id: a total, stable order that lesson state never changes. */
export function chronological(entries: readonly NewsEntry[]) {
  return [...entries].sort((a, b) => {
    const left = sortKey(a);
    const right = sortKey(b);
    return right.time - left.time || (a.firstSeenAt < b.firstSeenAt ? 1 : a.firstSeenAt > b.firstSeenAt ? -1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
}

/** The categories in the learner's order, with hidden ones removed. Unknown ids are ignored; new ones follow. */
export function orderedCategories(order: readonly string[], hidden: readonly string[]): NewsCategory[] {
  const known = order.filter((item): item is NewsCategory => (newsCategories as readonly string[]).includes(item));
  const all = [...new Set([...known, ...newsCategories])];
  return all.filter(category => !hidden.includes(category));
}

/** The entries of one view grouped by category in the given order, each newest first. Empty categories are left out. */
export function groupByCategory(entries: readonly NewsEntry[], scopeId: string, categories: readonly NewsCategory[]) {
  const inScope = entries.filter(entry => scopeId in entry.scopes);
  return categories
    .map(category => ({ category, entries: chronological(inScope.filter(entry => entry.category === category)) }))
    .filter(group => group.entries.length > 0);
}

// --- Retention ----------------------------------------------------------------------------------------------------

/**
 * Entries to remove from the device: unselected entries last retrieved more than retentionDays ago, and beyond
 * maxEntries the oldest unselected ones. Entries with a lesson (`kept`) are never removed here. Local only: no request
 * is ever made to prune.
 */
export function expiredEntries(entries: readonly NewsEntry[], kept: ReadonlySet<string>, now: Date, retentionDays: number = newsLimits.retentionDays, maxEntries: number = newsLimits.maxEntries) {
  const limit = now.getTime() - retentionDays * 86_400_000;
  const expired = new Set(entries.filter(entry => !kept.has(entry.id) && Date.parse(latestRetrieval(entry)) < limit).map(entry => entry.id));
  const remaining = entries.filter(entry => !expired.has(entry.id));
  if (remaining.length > maxEntries) {
    const removable = chronological(remaining.filter(entry => !kept.has(entry.id))).reverse();
    for (const entry of removable.slice(0, remaining.length - maxEntries)) expired.add(entry.id);
  }
  return [...expired];
}

// --- Display ------------------------------------------------------------------------------------------------------

export type StampWords = { readonly today: string; readonly yesterday: string; readonly unknown: string };

function localDay(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * A compact, locale-aware time stamp in the device's time zone: "Today · 08:15", "Yesterday", "11 Dec", or
 * "11 Dec 2025" in another year. A date without a time is shown without one; an unknown date says so.
 */
export function stamp(value: string | undefined, now: Date, locale: string, words: StampWords, options: { readonly time?: "today" | "always" } = {}) {
  if (!value) return words.unknown;
  const timed = !datePattern.test(value);
  // A date alone is a calendar date, not an instant: it is the same day in every time zone.
  const date = timed ? new Date(value) : new Date(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10)));
  if (Number.isNaN(date.getTime())) return words.unknown;
  const days = Math.round((localDay(now) - localDay(date)) / 86_400_000);
  const time = timed ? new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date) : "";
  // News shows the time only for today; a refresh time shows it always, since when it happened is the point.
  const withTime = (text: string) => (time && (days === 0 || options.time === "always") ? `${text} · ${time}` : text);
  if (days === 0) return withTime(words.today);
  if (days === 1) return withTime(words.yesterday);
  const sameYear = date.getFullYear() === now.getFullYear();
  return withTime(new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) }).format(date));
}

/** The title to show: in the requested language, otherwise none (the caller decides what to offer). */
export function titleIn(entry: Pick<NewsEntry, "titles">, language: string) {
  return entry.titles[language];
}
