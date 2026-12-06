// Interface labels, kept separate from lesson content and learning logic. English and Swedish are test
// support languages for the fixed-content prototype.

export type Labels = {
  readonly previous: string;
  readonly next: string;
  readonly repeat: string;
  readonly phrase: string;
  readonly sentence: string;
  readonly translation: string;
  readonly furigana: string;
  readonly romaji: string;
  readonly completedSentence: string;
  readonly close: string;
  readonly supportLanguage: string;
  readonly fullscreen: string;
  readonly inline: string;
  readonly speechFailed: string;
  readonly displayModeFailed: string;
};

export const labels: Readonly<Record<string, Labels>> = {
  en: {
    previous: "Previous",
    next: "Next",
    repeat: "Repeat",
    phrase: "Phrase",
    sentence: "Sentence",
    translation: "Translation",
    furigana: "Furigana",
    romaji: "Romaji",
    completedSentence: "Last complete sentence",
    close: "Close",
    supportLanguage: "Support language",
    fullscreen: "Open fullscreen",
    inline: "Show in chat",
    speechFailed: "The speech request could not be sent. Try again.",
    displayModeFailed: "The display mode could not be changed.",
  },
  sv: {
    previous: "Föregående",
    next: "Nästa",
    repeat: "Upprepa",
    phrase: "Fras",
    sentence: "Mening",
    translation: "Översättning",
    furigana: "Furigana",
    romaji: "Romaji",
    completedSentence: "Senaste hela meningen",
    close: "Stäng",
    supportLanguage: "Stödspråk",
    fullscreen: "Öppna i helskärm",
    inline: "Visa i chatten",
    speechFailed: "Uppläsningsbegäran kunde inte skickas. Försök igen.",
    displayModeFailed: "Visningsläget kunde inte ändras.",
  },
};

/** The available language matching the host locale's language, otherwise the first available language. */
export function chooseLanguage(available: readonly string[], locale: string) {
  let language: string | undefined;
  try {
    language = new Intl.Locale(locale).language;
  } catch {
    language = undefined;
  }
  return available.find(code => code === language) ?? available[0];
}

/** The language's own name for itself, such as “English” or “svenska”. */
export function languageName(code: string) {
  return new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;
}
