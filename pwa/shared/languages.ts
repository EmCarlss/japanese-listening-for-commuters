// Support languages offered in the lesson setup, adapted from the Skybridge plugin. The list is data, not logic: every
// language follows the same code path, and the language model writes the translations and meanings. Japanese is
// excluded because it is the target language. The device locale is offered as well when it is missing from the list.

export const supportLanguageList = [
  "ar", "bg", "bn", "ca", "cs", "da", "de", "el", "en", "es", "et", "fa", "fi", "fil", "fr", "he", "hi", "hr", "hu",
  "id", "it", "ko", "lt", "lv", "ms", "nb", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sr", "sv", "sw", "ta", "th",
  "tr", "uk", "ur", "vi", "zh-Hans", "zh-Hant",
] as const;

export const targetLanguage = "ja";

function parse(tag: string) {
  try {
    return new Intl.Locale(tag);
  } catch {
    return undefined;
  }
}

/**
 * The listed language that best matches the locale: the full tag, then the language with its likely script, then
 * the language alone. A valid locale language that is missing from the list is used as it is. Returns undefined for
 * an invalid locale or Japanese.
 */
export function localeSupportLanguage(locale: string): string | undefined {
  const parsed = parse(locale);
  if (!parsed || parsed.language === targetLanguage) return undefined;
  const { script } = parsed.maximize();
  const candidates = [parsed.baseName, `${parsed.language}-${script}`, parsed.language];
  return candidates.find(code => (supportLanguageList as readonly string[]).includes(code)) ?? parsed.language;
}

/** The setup's starting support language: the device locale's language, or English when it has none. */
export function defaultSupportLanguage(locale: string) {
  return localeSupportLanguage(locale) ?? "en";
}

/** The languages to offer, with the locale's and the current choice's languages included. */
export function supportLanguageOptions(locale: string, current?: string) {
  const extra = [localeSupportLanguage(locale), current].filter((code): code is string => code !== undefined);
  return [...new Set([...supportLanguageList, ...extra])];
}

/** A language's name in the display language, or its code when the name is unknown. */
export function languageName(code: string, displayLanguage = code) {
  try {
    return new Intl.DisplayNames([displayLanguage], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}
