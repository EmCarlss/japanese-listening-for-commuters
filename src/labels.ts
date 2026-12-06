// Fixed interface labels, kept separate from generated lesson content and from learning logic. Catalogs exist for
// English and Swedish. Translations and meanings are generated in any support language, independently of these.

export type Labels = {
  readonly previous: string;
  readonly next: string;
  readonly start: string;
  readonly repeat: string;
  readonly phrase: string;
  readonly sentence: string;
  readonly extraSlow: string;
  readonly listeningMode: string;
  readonly phraseMode: string;
  readonly sentenceMode: string;
  readonly translation: string;
  readonly readTranslation: string;
  readonly furigana: string;
  readonly romaji: string;
  readonly completedSentence: string;
  readonly sources: string;
  readonly close: string;
  readonly fullscreen: string;
  readonly inline: string;
  readonly speechFailed: string;
  readonly displayModeFailed: string;
  readonly newLesson: string;
  readonly backToLesson: string;
  readonly content: string;
  readonly today: string;
  readonly week: string;
  readonly topic: string;
  readonly topicPlaceholder: string;
  readonly sentences: string;
  readonly supportLanguage: string;
  readonly create: string;
  readonly createAgain: string;
  readonly sending: string;
  readonly requestSent: string;
  readonly requestFailed: string;
  readonly creating: string;
  /** Uses {count} and {total}. */
  readonly received: string;
  readonly invalid: string;
  readonly missingLesson: string;
  readonly speechRequests: string;
  readonly commands: string;
  readonly instructions: string;
};

export const labels: Readonly<Record<string, Labels>> = {
  en: {
    previous: "Previous",
    next: "Next",
    start: "Start",
    repeat: "Repeat",
    phrase: "Phrase",
    sentence: "Sentence",
    extraSlow: "Extra slow",
    listeningMode: "Listening mode",
    phraseMode: "Phrase by phrase",
    sentenceMode: "Sentence by sentence",
    translation: "Translation",
    readTranslation: "Read translation",
    furigana: "Furigana",
    romaji: "Romaji",
    completedSentence: "Last complete sentence",
    sources: "Sources",
    close: "Close",
    fullscreen: "Open fullscreen",
    inline: "Show in chat",
    speechFailed: "The speech request could not be sent. Try again.",
    displayModeFailed: "The display mode could not be changed.",
    newLesson: "New lesson",
    backToLesson: "Back to lesson",
    content: "Content",
    today: "Today’s news",
    week: "Past 7 days",
    topic: "Topic",
    topicPlaceholder: "For example: trains in Japan",
    sentences: "Sentences",
    supportLanguage: "Support language",
    create: "Create lesson",
    createAgain: "Create again",
    sending: "Sending…",
    requestSent: "Request sent. ChatGPT is writing the lesson, which appears in the chat when it is ready.",
    requestFailed: "The request could not be sent. Try again.",
    creating: "ChatGPT is writing the lesson…",
    received: "{count} of {total} sentences received",
    invalid: "The lesson did not pass validation, so it is not shown. ChatGPT usually corrects it and tries again. If no lesson appears, create it again.",
    missingLesson: "The lesson did not reach the app. Create it again.",
    speechRequests: "Speech requests (evaluation)",
    commands: "Commands",
    instructions: "Full instructions",
  },
  sv: {
    previous: "Föregående",
    next: "Nästa",
    start: "Starta",
    repeat: "Upprepa",
    phrase: "Fras",
    sentence: "Mening",
    extraSlow: "Extra långsamt",
    listeningMode: "Lyssningsläge",
    phraseMode: "Frasvis",
    sentenceMode: "Meningsvis",
    translation: "Översättning",
    readTranslation: "Läs upp översättning",
    furigana: "Furigana",
    romaji: "Romaji",
    completedSentence: "Senaste hela meningen",
    sources: "Källor",
    close: "Stäng",
    fullscreen: "Öppna i helskärm",
    inline: "Visa i chatten",
    speechFailed: "Uppläsningsbegäran kunde inte skickas. Försök igen.",
    displayModeFailed: "Visningsläget kunde inte ändras.",
    newLesson: "Ny lektion",
    backToLesson: "Tillbaka till lektionen",
    content: "Innehåll",
    today: "Dagens nyheter",
    week: "Senaste 7 dagarna",
    topic: "Ämne",
    topicPlaceholder: "Till exempel: tåg i Japan",
    sentences: "Meningar",
    supportLanguage: "Stödspråk",
    create: "Skapa lektion",
    createAgain: "Skapa igen",
    sending: "Skickar…",
    requestSent: "Begäran skickad. ChatGPT skriver lektionen, som visas i chatten när den är klar.",
    requestFailed: "Begäran kunde inte skickas. Försök igen.",
    creating: "ChatGPT skriver lektionen…",
    received: "{count} av {total} meningar mottagna",
    invalid: "Lektionen klarade inte valideringen och visas därför inte. ChatGPT brukar rätta den och försöka igen. Om ingen lektion visas, skapa den igen.",
    missingLesson: "Lektionen nådde inte appen. Skapa den igen.",
    speechRequests: "Uppläsningsbegäran (utvärdering)",
    commands: "Kommandon",
    instructions: "Fullständiga instruktioner",
  },
};

/** Interface language used when neither the support language nor the ChatGPT locale has a catalog. */
export const fallbackInterfaceLanguage = "en";

function baseLanguage(tag: string) {
  try {
    return new Intl.Locale(tag).language;
  } catch {
    return undefined;
  }
}

/**
 * The interface follows the support language when a catalog exists for it, otherwise the ChatGPT locale's
 * language, otherwise the fallback.
 */
export function interfaceLanguage(supportLanguage: string, locale: string) {
  return [baseLanguage(supportLanguage), baseLanguage(locale)].find(code => code !== undefined && code in labels)
    ?? fallbackInterfaceLanguage;
}

export function format(template: string, values: Readonly<Record<string, string | number>>) {
  return template.replace(/\{(\w+)\}/gu, (match, key: string) => (key in values ? String(values[key]) : match));
}
