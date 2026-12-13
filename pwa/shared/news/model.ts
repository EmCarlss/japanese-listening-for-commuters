// The news catalogue: recent events found on an explicit refresh, kept on the device, each with a spoiler-free title
// and the verified reports a lesson can later be written from. A catalogue entry is not a lesson; a lesson is
// generated only when the learner selects it. See docs/standalone-pwa/discover.md.

/** Seven broad, stable categories. Every event has exactly one, so it appears once per geographical view. */
export const newsCategories = ["economy", "politics", "science", "health", "climate", "culture", "sport"] as const;
export type NewsCategory = (typeof newsCategories)[number];

/** Geographical scopes of the catalogue. Geography is independent of topic, support language and target language. */
export type ScopeKind = "global" | "country" | "region" | "locality";

/**
 * A geographical scope as sent to the server: coarse names the learner chose, never an address or a position. Its
 * id is a canonical key built from the structured fields (shared/news/geography.ts), so that two places with the same
 * name in different regions differ, and renaming the label shown for it does not change it.
 */
export type NewsScope = {
  readonly id: string;
  readonly kind: ScopeKind;
  /** ISO 3166-1 alpha-2, uppercase. Absent only for global. */
  readonly country?: string;
  readonly region?: string;
  readonly municipality?: string;
  readonly locality?: string;
};

/**
 * How a report's publication date is known. page: the research model read it on the retrieved page. url: written in
 * the address. page+url: both, agreeing. unknown: neither. Only the address is checked deterministically; a page date
 * is the research model's reading of a page the search tool actually retrieved.
 */
export type DateBasis = "page" | "url" | "page+url" | "unknown";

export type NewsSource = {
  readonly url: string;
  /** The publisher's headline. It may reveal the outcome, so it is shown only on a deliberate request. */
  readonly title: string;
  readonly publisher: string;
  /** Original publication: YYYY-MM-DD, or a date and time with an offset when the page states the time. */
  readonly published?: string;
  /** The article's own update time, when the page states one. */
  readonly updated?: string;
  readonly dateBasis: DateBasis;
};

/** How an event concerns a regional or local scope, with the evidence for it. Global and national views have none. */
export type GeographicRelevance = {
  readonly relation: "located" | "affects" | "nearby";
  readonly evidence: string;
};

/**
 * One verified research result about one event, as the server returned it and signed it. The signature lets the
 * server recognise its own grounded result when a lesson is requested later, without keeping a copy: a client cannot
 * add sources or facts that were never retrieved.
 */
export type NewsReport = {
  readonly id: string;
  readonly eventId: string;
  readonly scopeId: string;
  /** When the server retrieved and verified it, ISO 8601. Never used as a publication time. */
  readonly retrievedAt: string;
  readonly category: NewsCategory;
  /** Optional finer, internal tags; never shown as categories. */
  readonly tags: readonly string[];
  /** The date of the event itself when known and different from publication, YYYY-MM-DD. */
  readonly eventDate?: string;
  /** A short internal factual description in English, for writing the lesson. Never shown before listening. */
  readonly summary: string;
  readonly facts: readonly string[];
  /** Claims, forecasts and allegations, attributed. */
  readonly claims: readonly string[];
  readonly geography?: GeographicRelevance;
  readonly sources: readonly NewsSource[];
  /** The research model, or mock. */
  readonly model: string;
  readonly signature: string;
};

/** A catalogue entry about one event, stored on the device. */
export type NewsEntry = {
  /** Stable event identity, shared by every geographical view the event appears in. */
  readonly id: string;
  readonly kind: "news";
  readonly category: NewsCategory;
  /** Spoiler-free titles by language code; ja is the Japanese title. */
  readonly titles: Readonly<Record<string, string>>;
  /** Reports about this event, oldest first, at most maxReports. */
  readonly reports: readonly NewsReport[];
  /** The views it belongs to: scope id → when it was first found there (ISO). */
  readonly scopes: Readonly<Record<string, string>>;
  readonly firstSeenAt: string;
  readonly mock?: boolean;
};

export const newsLimits = {
  /** Stories asked for in one refresh. */
  storiesPerRefresh: 12,
  /** Known events sent with a refresh so the search can skip them and recognise follow-ups. */
  known: 40,
  reportsPerEntry: 4,
  /** Reports sent with a lesson request. */
  reportsPerLesson: 3,
  sourcesPerReport: 6,
  facts: 12,
  claims: 8,
  text: 400,
  summary: 900,
  title: 120,
  /** Entries translated in one title request. */
  titlesPerRequest: 30,
  /** Unselected entries are removed this many days after they were last retrieved (a catalogue policy only). */
  retentionDays: 14,
  /** At most this many entries are kept on the device; the oldest unselected ones go first. */
  maxEntries: 400,
} as const;

/** Publication windows searched, in days including today: wider for small areas, where news is sparse. */
export const searchWindowDays: Record<ScopeKind, number> = { global: 7, country: 7, region: 14, locality: 14 };

export type KnownEvent = {
  readonly id: string;
  /** The internal English summary, shortened. */
  readonly summary: string;
  readonly date?: string;
  /** Normalized source addresses. */
  readonly urls: readonly string[];
};

export type NewsRefreshRequest = {
  /** A client-generated UUID: repeating the request never searches or charges twice. */
  readonly idempotencyKey: string;
  readonly scope: NewsScope;
  /** The support language for titles (never Japanese, which is the target language). */
  readonly language: string;
  /** The learner's local date, YYYY-MM-DD. */
  readonly date: string;
  /** The learner's IANA time zone, used only as approximate location context for the search. */
  readonly timeZone?: string;
  /** The categories shown, in order; hidden categories are not searched. */
  readonly categories: readonly NewsCategory[];
  readonly known: readonly KnownEvent[];
};

export type NewEntry = { readonly id: string; readonly category: NewsCategory; readonly titles: Readonly<Record<string, string>>; readonly report: NewsReport };

export type NewsRefreshResult = {
  readonly scopeId: string;
  readonly language: string;
  readonly retrievedAt: string;
  /** Events not in the catalogue before. */
  readonly entries: readonly NewEntry[];
  /** New reports about events the device already has (same event: no new title is generated). */
  readonly updates: readonly { readonly id: string; readonly report: NewsReport }[];
  /** What could not be used: stories without a retrieved, dated or relevant source, sources dropped, titles invalid. */
  readonly dropped: { readonly stories: number; readonly sources: number; readonly titles: number };
  readonly searchCalls: number;
  readonly mock: boolean;
};

export type NewsJob = {
  readonly id: string;
  readonly stage: "queued" | "researching" | "writing" | "validating" | "repairing" | "done" | "failed";
  readonly result?: NewsRefreshResult;
  readonly error?: { readonly code: string; readonly message: string };
  readonly costUsd?: number;
};

export type TitleRequest = {
  readonly language: string;
  readonly items: readonly { readonly id: string; readonly reports: readonly NewsReport[] }[];
};

export type TitleResult = {
  readonly language: string;
  readonly titles: Readonly<Record<string, string>>;
  readonly costUsd: number;
  readonly mock: boolean;
};

/** What a lesson about a catalogue event is written from: its spoiler-free title and its signed reports. */
export type NewsLessonInput = {
  readonly entryId: string;
  /**
   * The spoiler-free title in the support language, used as the lesson title. Absent when the catalogue has no title
   * in that language: the writer then writes one under the same rule.
   */
  readonly title?: string;
  readonly reports: readonly NewsReport[];
  /**
   * Words this learner very probably knows by ear, to prefer for the surrounding language where natural. Facts and
   * established terminology always come first; there is no coverage target for news.
   */
  readonly profile?: { readonly familiar: readonly string[] };
};
