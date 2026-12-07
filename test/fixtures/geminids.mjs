// A complete, valid lesson in the lesson tool's input format, adapted from the authored Phase 2 Geminids lesson.
// It stands in for model output in deterministic tests. English, Swedish and German exercise three support
// languages, one of which has no interface catalog. The content still needs review by a Japanese teacher or native
// speaker and is not shown to learners.

const languages = ["en", "sv", "de"];

const title = { en: "The Geminids", sv: "Geminiderna", de: "Die Geminiden" };
const topic = {
  en: "The Geminid meteor shower and how to watch it",
  sv: "Meteorskuren Geminiderna och hur man ser den",
  de: "Der Meteorstrom der Geminiden und wie man ihn beobachtet",
};

// Words are [text, reading or null, romaji, meanings]. Punctuation is [text, romaji].
const sentences = [
  {
    translation: {
      en: "The Geminids are a meteor shower that can be seen every December.",
      sv: "Geminiderna är en meteorskur som kan ses varje december.",
      de: "Die Geminiden sind ein Meteorstrom, der jedes Jahr im Dezember zu sehen ist.",
    },
    phrases: [
      {
        translation: { en: "The Geminids", sv: "Geminiderna", de: "Die Geminiden" },
        tokens: [
          ["ふたご座流星群", "ふたござりゅうせいぐん", "futagoza ryūseigun", {
            en: "the Geminids, a meteor shower named after the constellation Gemini",
            sv: "Geminiderna, en meteorskur uppkallad efter stjärnbilden Tvillingarna",
            de: "die Geminiden, ein nach dem Sternbild Zwillinge benannter Meteorstrom",
          }],
          ["は", null, "wa", {
            en: "topic particle: marks what the sentence is about",
            sv: "temapartikel: markerar vad meningen handlar om",
            de: "Themapartikel: markiert, worum es im Satz geht",
          }],
          ["、", ","],
        ],
      },
      {
        translation: { en: "every year in December", sv: "varje år i december", de: "jedes Jahr im Dezember" },
        tokens: [
          ["毎年", "まいとし", "maitoshi", { en: "every year", sv: "varje år", de: "jedes Jahr" }],
          ["12月", "じゅうにがつ", "jūnigatsu", { en: "December", sv: "december", de: "Dezember" }],
          ["に", null, "ni", {
            en: "particle marking a time: “in”",
            sv: "partikel för en tidpunkt: ”i”",
            de: "Partikel für einen Zeitpunkt: „im“",
          }],
        ],
      },
      {
        translation: {
          en: "are a meteor shower that can be seen.",
          sv: "är en meteorskur som kan ses.",
          de: "sind ein Meteorstrom, der zu sehen ist.",
        },
        tokens: [
          ["見られる", "みられる", "mirareru", {
            en: "can be seen; potential form of 見る, “to see”",
            sv: "kan ses; potentialform av 見る, ”se”",
            de: "kann gesehen werden; Potentialform von 見る, „sehen“",
          }],
          ["流星群", "りゅうせいぐん", "ryūseigun", { en: "meteor shower", sv: "meteorskur", de: "Meteorstrom" }],
          ["です", null, "desu", { en: "polite “is, are”", sv: "artigt ”är”", de: "höfliches „sein“" }],
          ["。", "."],
        ],
      },
    ],
  },
  {
    translation: {
      en: "In places where the sky is dark, you can sometimes see many shooting stars.",
      sv: "På platser där himlen är mörk kan man ibland se många stjärnfall.",
      de: "An Orten mit dunklem Himmel kann man manchmal viele Sternschnuppen sehen.",
    },
    phrases: [
      {
        translation: {
          en: "In places where the sky is dark,",
          sv: "På platser där himlen är mörk",
          de: "An Orten mit dunklem Himmel",
        },
        tokens: [
          ["空", "そら", "sora", { en: "sky", sv: "himmel", de: "Himmel" }],
          ["の", null, "no", {
            en: "marks 空 as the subject of 暗い inside the description: “where the sky is dark”",
            sv: "markerar 空 som subjekt för 暗い i beskrivningen: ”där himlen är mörk”",
            de: "markiert 空 als Subjekt von 暗い in der Beschreibung: „wo der Himmel dunkel ist“",
          }],
          ["暗い", "くらい", "kurai", { en: "dark", sv: "mörk", de: "dunkel" }],
          ["場所", "ばしょ", "basho", { en: "place, places", sv: "plats, platser", de: "Ort, Orte" }],
          ["では", null, "de wa", {
            en: "で, “in, at”, with the contrasting は: “in such places”",
            sv: "で, ”på, i”, med det kontrasterande は: ”på sådana platser”",
            de: "で, „an, in“, mit kontrastivem は: „an solchen Orten“",
          }],
          ["、", ","],
        ],
      },
      {
        translation: { en: "many shooting stars", sv: "många stjärnfall", de: "viele Sternschnuppen" },
        tokens: [
          ["たくさん", null, "takusan", { en: "many, a lot", sv: "många, mycket", de: "viele, eine Menge" }],
          ["の", null, "no", {
            en: "links たくさん to the noun that follows: “many …”",
            sv: "binder たくさん till substantivet som följer: ”många …”",
            de: "verbindet たくさん mit dem folgenden Nomen: „viele …“",
          }],
          ["流れ星", "ながれぼし", "nagareboshi", {
            en: "shooting star, shooting stars",
            sv: "stjärnfall",
            de: "Sternschnuppe, Sternschnuppen",
          }],
          ["が", null, "ga", { en: "subject particle", sv: "subjektspartikel", de: "Subjektpartikel" }],
        ],
      },
      {
        translation: {
          en: "can sometimes be seen.",
          sv: "kan ibland synas.",
          de: "können manchmal gesehen werden.",
        },
        tokens: [
          ["見える", "みえる", "mieru", {
            en: "to be visible, can be seen",
            sv: "synas, vara synlig",
            de: "sichtbar sein, zu sehen sein",
          }],
          ["こと", null, "koto", {
            en: "turns 見える into a noun; with もあります: “it sometimes happens”",
            sv: "gör 見える till ett substantiv; med もあります: ”det händer ibland”",
            de: "macht 見える zum Nomen; mit もあります: „es kommt manchmal vor“",
          }],
          ["も", null, "mo", {
            en: "“also, even”; part of こともある, “sometimes”",
            sv: "”också, även”; del av こともある, ”ibland”",
            de: "„auch, sogar“; Teil von こともある, „manchmal“",
          }],
          ["あります", null, "arimasu", {
            en: "polite “there is”; here: “it happens”",
            sv: "artigt ”det finns”; här: ”det händer”",
            de: "höfliches „es gibt“; hier: „es kommt vor“",
          }],
          ["。", "."],
        ],
      },
    ],
  },
  {
    translation: {
      en: "When watching, wear warm clothes and look out across a wide area of the sky.",
      sv: "När du tittar, ta på dig varma kläder och blicka ut över en stor del av himlen.",
      de: "Zieh beim Beobachten warme Kleidung an und lass den Blick weit über den Himmel schweifen.",
    },
    phrases: [
      {
        translation: { en: "When watching,", sv: "När du tittar,", de: "Beim Beobachten" },
        tokens: [
          ["観察する", "かんさつする", "kansatsu suru", {
            en: "to observe, to watch",
            sv: "observera, titta på",
            de: "beobachten",
          }],
          ["とき", null, "toki", { en: "time, when", sv: "tid, när", de: "Zeit, wenn" }],
          ["は", null, "wa", {
            en: "topic particle: makes “when watching” the topic",
            sv: "temapartikel: gör ”när du tittar” till tema",
            de: "Themapartikel: macht „beim Beobachten“ zum Thema",
          }],
          ["、", ","],
        ],
      },
      {
        translation: { en: "wear warm clothes, and", sv: "ta på dig varma kläder och", de: "zieh warme Kleidung an und" },
        tokens: [
          ["暖かい", "あたたかい", "atatakai", { en: "warm", sv: "varm", de: "warm" }],
          ["服", "ふく", "fuku", { en: "clothes", sv: "kläder", de: "Kleidung" }],
          ["を", null, "o", { en: "object particle", sv: "objektspartikel", de: "Objektpartikel" }],
          ["着て", "きて", "kite", {
            en: "te-form of 着る, “to put on (clothes)”: “put on, and …”",
            sv: "te-form av 着る, ”ta på sig (kläder)”: ”ta på dig och …”",
            de: "te-Form von 着る, „(Kleidung) anziehen“: „zieh an und …“",
          }],
          ["、", ","],
        ],
      },
      {
        translation: {
          en: "look out across a wide area of the sky.",
          sv: "blicka ut över en stor del av himlen.",
          de: "lass den Blick weit über den Himmel schweifen.",
        },
        tokens: [
          ["空", "そら", "sora", { en: "sky", sv: "himmel", de: "Himmel" }],
          ["を", null, "o", { en: "object particle", sv: "objektspartikel", de: "Objektpartikel" }],
          ["広く", "ひろく", "hiroku", {
            en: "widely, over a wide area",
            sv: "brett, över ett stort område",
            de: "weit, über ein großes Gebiet",
          }],
          ["見渡しましょう", "みわたしましょう", "miwatashimashō", {
            en: "let’s look out over; polite suggestion form of 見渡す",
            sv: "låt oss blicka ut över; artig uppmaning av 見渡す",
            de: "lass uns überblicken; höfliche Aufforderungsform von 見渡す",
          }],
          ["。", "."],
        ],
      },
    ],
  },
];

export const supportLanguages = languages;

export const golden = {
  sentences: [
    "ふたご座流星群は、毎年12月に見られる流星群です。",
    "空の暗い場所では、たくさんの流れ星が見えることもあります。",
    "観察するときは、暖かい服を着て、空を広く見渡しましょう。",
  ],
  phrases: [
    "ふたご座流星群は、", "毎年12月に", "見られる流星群です。",
    "空の暗い場所では、", "たくさんの流れ星が", "見えることもあります。",
    "観察するときは、", "暖かい服を着て、", "空を広く見渡しましょう。",
  ],
};

/** The server's UTC date, which the learner's date must be within a day of. */
export const today = () => new Date().toISOString().slice(0, 10);

/**
 * A valid tool input. With `source` "today" or "week", it lists one source published on the learner's date.
 * `sentenceCount` repeats the three sentences as often as needed. The sentences at the `singlePhrase` indexes are
 * given as one phrase, with the sentence's translation and all its tokens.
 */
export function lessonInput({ language = "en", date = today(), source = "topic", sentenceCount = 3, singlePhrase = [] } = {}) {
  const tokens = list => list.map(token => token.length === 2
    ? { text: token[0], romaji: token[1] }
    : { text: token[0], ...(token[1] ? { reading: token[1] } : {}), romaji: token[2], meaning: token[3][language] });
  const all = sentences.map(sentence => ({
    text: sentence.phrases.map(phrase => phrase.tokens.map(token => token[0]).join("")).join(""),
    translation: sentence.translation[language],
    phrases: sentence.phrases.map(phrase => ({
      text: phrase.tokens.map(token => token[0]).join(""),
      translation: phrase.translation[language],
      tokens: tokens(phrase.tokens),
    })),
  }));
  return {
    settings: {
      source,
      ...(source === "topic" ? { topic: "The Geminids" } : {}),
      sentenceCount,
      supportLanguage: language,
      date,
    },
    lesson: {
      title: title[language],
      topic: topic[language],
      ...(source === "topic" ? {} : {
        sources: [{
          title: "Geminid meteor shower peaks this week",
          publisher: "Example Observatory",
          url: "https://example.org/geminids",
          published: date,
        }],
      }),
      sentences: Array.from({ length: sentenceCount }, (_, index) => {
        const sentence = structuredClone(all[index % all.length]);
        if (!singlePhrase.includes(index)) return sentence;
        const tokens = sentence.phrases.flatMap(phrase => phrase.tokens);
        return { ...sentence, phrases: [{ text: sentence.text, translation: sentence.translation, tokens }] };
      }),
    },
  };
}
