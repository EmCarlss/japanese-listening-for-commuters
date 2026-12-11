import { useSyncExternalStore } from "react";
import type { SpeechSpeed, VoiceRef } from "../../shared/audio/speech.ts";
import type { ContentSource, ReadingAid, Register, TextDisplay } from "../../shared/lesson/model.ts";
import { sentenceCounts } from "../../shared/lesson/settings.ts";

// Device preferences, stored in localStorage so the theme and typeface apply before the first paint. They stay on
// the device and are never sent anywhere.

export type Prefs = {
  readonly theme: "system" | "light" | "dark";
  readonly typeface: "gothic" | "mincho";
  readonly uiLanguage: "auto" | "en" | "sv";
  readonly textDisplay: TextDisplay;
  readonly readingAid: ReadingAid;
  readonly speed: SpeechSpeed;
  /** generated: the provider speaks slower. rate: natural speech played slower with pitch preserved. */
  readonly slowing: "generated" | "rate";
  /** webaudio: sample-accurate, low latency. media: HTML audio, pitch-preserving rate and lock-screen candidate. */
  readonly engine: "webaudio" | "media";
  readonly autoplay: boolean;
  /** auto: cut phrases from the sentence recording when timing exists. separate: always generate phrases. */
  readonly phraseAudio: "auto" | "separate";
  readonly prefetchSentences: number;
  readonly voice: VoiceRef | null;
  readonly translationVoice: VoiceRef | null;
  readonly supportLanguage: string | null;
  readonly sentenceCount: number;
  readonly register: Register;
  readonly lastSource: ContentSource;
};

export const defaultPrefs: Prefs = {
  theme: "system",
  typeface: "gothic",
  uiLanguage: "auto",
  textDisplay: "highlight",
  readingAid: "none",
  speed: "slow",
  slowing: "generated",
  engine: "webaudio",
  autoplay: true,
  phraseAudio: "auto",
  prefetchSentences: 1,
  voice: null,
  translationVoice: null,
  supportLanguage: null,
  sentenceCount: sentenceCounts.default,
  register: "natural",
  lastSource: "week",
};

/** Playback rates used for slow and very slow speech when slowing by playback rate. */
export const slowingRates: Record<SpeechSpeed, number> = { natural: 1, slow: 0.8, "very-slow": 0.65 };

const key = "jlc:prefs";
const listeners = new Set<() => void>();
let current: Prefs = load();

function load(): Prefs {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as Partial<Prefs>;
    return { ...defaultPrefs, ...stored };
  } catch {
    return defaultPrefs;
  }
}

export function getPrefs() {
  return current;
}

export function setPrefs(update: Partial<Prefs>) {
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
