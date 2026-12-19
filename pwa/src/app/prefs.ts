import { useSyncExternalStore } from "react";
import { type ArticulationSettings, defaultArticulation, migrateArticulation } from "../../shared/audio/articulation.ts";
import type { SpeechSpeed, VoiceRef } from "../../shared/audio/speech.ts";
import type { LevelChoice } from "../../shared/lesson/levels.ts";
import type { ContentSource, LearnerLevel, ListeningMode, ReadingGuide, Register } from "../../shared/lesson/model.ts";
import { defaultLearnerLevel, sentenceCounts } from "../../shared/lesson/settings.ts";
import { defaultNewsPrefs, isCountryCode, type NewsPrefs, type Place } from "../../shared/news/geography.ts";

// Device preferences, stored in localStorage so the theme and typeface apply before the first paint. They stay on
// the device and are never sent anywhere.

export type Prefs = {
  readonly theme: "system" | "light" | "dark";
  readonly typeface: "gothic" | "mincho";
  readonly uiLanguage: "auto" | "en" | "sv";
  /** The guide shown above a word on the first request in reading: furigana by default, or romaji. Never both. */
  readonly readingGuide: ReadingGuide;
  /** Highlight the spoken word, in listening (still obscured) and in reading, when the voice gives timing. */
  readonly highlight: boolean;
  /** How obscured text looks in listening: word-shaped silhouettes or blurred glyphs. */
  readonly veil: "silhouette" | "blur";
  readonly articulation: ArticulationSettings;
  /** Show an illustration during the first listening of a sentence, where the lesson's visual plan says it helps. */
  readonly images: boolean;
  /** Withhold the illustration from half of the helpful sentences (chosen deterministically) to compare later recall. */
  readonly imageExperiment: boolean;
  readonly learnerLevel: LearnerLevel;
  readonly speed: SpeechSpeed;
  /** generated: the provider speaks slower. rate: natural speech played slower with pitch preserved. */
  readonly slowing: "generated" | "rate";
  /** webaudio: sample-accurate, low latency. media: HTML audio, pitch-preserving rate and lock-screen candidate. */
  readonly engine: "webaudio" | "media";
  readonly autoplay: boolean;
  /** Total plays per request, including the first. Zero means repeat until stopped. */
  readonly playCount: 0 | 1 | 2 | 3 | 5;
  readonly pauseSeconds: number;
  readonly learnedWordGestures: boolean;
  /** auto: cut phrases from the sentence recording when timing exists. separate: always generate phrases. */
  readonly phraseAudio: "auto" | "separate";
  /** The unit used by lesson navigation and playback. */
  readonly listeningMode: ListeningMode;
  readonly prefetchSentences: number;
  readonly voice: VoiceRef | null;
  readonly translationVoice: VoiceRef | null;
  readonly supportLanguage: string | null;
  readonly sentenceCount: number;
  /** Former choice between natural and gentler Japanese, kept for lessons and clients without a level. */
  readonly register: Register;
  readonly lastSource: ContentSource;
  /** The linguistic level of new lessons: a fixed reference level, or adaptive. */
  readonly level: LevelChoice;
  /** Review lessons, remembered between reviews: length, form and focus. auto lets the app decide. */
  readonly review: { readonly sentences: number; readonly style: "auto" | "story" | "sentences"; readonly focus: "auto" | "listening" | "reading" };
  /** The news catalogue: home location, places followed, views and categories shown, and the title language. */
  readonly news: NewsPrefs;
  /** The Discover tab last chosen. Mini-stories arrive in the next phase; until then only news is available. */
  readonly discoverTab: "news" | "stories";
};

export const defaultPrefs: Prefs = {
  theme: "system",
  typeface: "gothic",
  uiLanguage: "auto",
  readingGuide: "furigana",
  highlight: true,
  veil: "silhouette",
  articulation: defaultArticulation,
  images: false,
  imageExperiment: false,
  learnerLevel: defaultLearnerLevel,
  speed: "slow",
  slowing: "generated",
  engine: "webaudio",
  autoplay: true,
  playCount: 1,
  pauseSeconds: 2,
  learnedWordGestures: false,
  phraseAudio: "auto",
  listeningMode: "phrase",
  prefetchSentences: 1,
  voice: null,
  translationVoice: null,
  supportLanguage: null,
  sentenceCount: sentenceCounts.default,
  register: "natural",
  lastSource: "week",
  level: "adaptive",
  review: { sentences: 10, style: "auto", focus: "auto" },
  news: defaultNewsPrefs,
  discoverTab: "news",
};

/** Playback rates used for slow and very slow speech when slowing by playback rate. */
export const slowingRates: Record<SpeechSpeed, number> = { natural: 1, slow: 0.8, "very-slow": 0.65 };

const key = "jlc:prefs";
const listeners = new Set<() => void>();
let current: Prefs = load();
let legacyModePending = (() => {
  try { return !Object.hasOwn(JSON.parse(localStorage.getItem(key) ?? "{}"), "listeningMode"); }
  catch { return true; }
})();

/** Carry an existing lesson's mode into the new global preference once, before the learner changes it in Settings. */
export function restoreLegacyListeningMode(mode: unknown) {
  if (!legacyModePending || (mode !== "phrase" && mode !== "sentence")) return;
  setPrefs({ listeningMode: mode });
}

/**
 * Preferences saved by earlier versions, brought to the current shape. The reading aid (none, furigana, romaji)
 * became the reading guide, which is always furigana unless the learner chose romaji. The text display modes
 * (hidden, progressive, highlight, full) gave way to the listen-and-read stages; only the wish for highlighting is kept.
 */
export function migratePrefs(stored: Record<string, unknown>): Prefs {
  const { readingAid, textDisplay, ...rest } = stored;
  const migrated: Record<string, unknown> = { ...rest };
  if (![0, 1, 2, 3, 5].includes(rest.playCount as number)) migrated.playCount = defaultPrefs.playCount;
  if (![1, 2, 3, 4, 5].includes(rest.pauseSeconds as number)) migrated.pauseSeconds = defaultPrefs.pauseSeconds;
  if (migrated.readingGuide === undefined && readingAid !== undefined) migrated.readingGuide = readingAid === "romaji" ? "romaji" : "furigana";
  if (migrated.highlight === undefined && textDisplay !== undefined) migrated.highlight = textDisplay !== "full";
  const articulation = typeof migrated.articulation === "object" && migrated.articulation ? migrated.articulation as Record<string, unknown> : undefined;
  const review = typeof migrated.review === "object" && migrated.review ? { ...defaultPrefs.review, ...migrated.review as object } : defaultPrefs.review;
  return { ...defaultPrefs, ...migrated, review, news: validNewsPrefs(migrated.news), articulation: migrateArticulation(articulation) } as Prefs;
}

/**
 * Stored or imported news preferences, keeping only well-formed values. Runs while the module loads (load() below), so
 * it must not use module-level constants declared after that call.
 */
export function validNewsPrefs(value: unknown): NewsPrefs {
  const strings = (list: unknown, max = 60) => Array.isArray(list) ? list.filter((item): item is string => typeof item === "string").slice(0, max) : [];
  const text = (item: unknown) => (typeof item === "string" && item.trim() ? item.trim().slice(0, 80) : undefined);
  if (!value || typeof value !== "object") return defaultNewsPrefs;
  const stored = value as Record<string, unknown>;
  const home = (stored.home && typeof stored.home === "object" ? stored.home : {}) as Record<string, unknown>;
  const country = typeof home.country === "string" && isCountryCode(home.country) ? home.country : undefined;
  const places = (Array.isArray(stored.places) ? stored.places : []).flatMap((item): Place[] => {
    const place = item as Record<string, unknown> | null;
    if (!place || !["country", "region", "locality"].includes(place.kind as string) || typeof place.country !== "string" || !isCountryCode(place.country)) return [];
    const fields = { region: text(place.region), municipality: text(place.municipality), locality: text(place.locality), label: text(place.label) };
    return [{ kind: place.kind as Place["kind"], country: place.country, ...Object.fromEntries(Object.entries(fields).filter(([, item]) => item !== undefined)) }];
  }).slice(0, 20);
  return {
    home: country ? { country, ...Object.fromEntries(Object.entries({ region: text(home.region), municipality: text(home.municipality), locality: text(home.locality) }).filter(([, item]) => item !== undefined)) } : {},
    places,
    scopeOrder: strings(stored.scopeOrder),
    hiddenScopes: strings(stored.hiddenScopes),
    categoryOrder: strings(stored.categoryOrder, 7),
    hiddenCategories: strings(stored.hiddenCategories, 7),
    titleLanguage: stored.titleLanguage === "ja" ? "ja" : "support",
  };
}

function load(): Prefs {
  try {
    return migratePrefs(JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>);
  } catch {
    return defaultPrefs;
  }
}

export function getPrefs() {
  return current;
}

export function setPrefs(update: Partial<Prefs>) {
  if (update.listeningMode) legacyModePending = false;
  current = { ...current, ...update };
  try {
    localStorage.setItem(key, JSON.stringify(current));
  } catch {
    // Storage full or unavailable: keep the preference for this session.
  }
  applyAppearance(current);
  for (const listener of listeners) listener();
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}

const darkQuery = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : undefined;

export function applyAppearance(prefs: Prefs = current) {
  const dark = prefs.theme === "dark" || (prefs.theme === "system" && darkQuery?.matches === true);
  const root = document.documentElement;
  root.dataset.theme = dark ? "dark" : "light";
  root.dataset.typeface = prefs.typeface;
  const color = dark ? "#0E0F12" : "#F6F4EF";
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) meta.content = color;
}

darkQuery?.addEventListener("change", () => applyAppearance());
