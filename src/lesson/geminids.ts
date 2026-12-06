import type { Lesson } from "./model.js";

// Fixed Phase 2 example lesson. Japanese source text, segmentation, readings, romanization, translations and
// contextual meanings are authored content. English and Swedish are test support languages.
export const geminids: Lesson = {
  id: "geminids",
  title: { en: "The Geminids", sv: "Geminiderna" },
  supportLanguages: ["en", "sv"],
  sentences: [
    {
      id: "s1",
      translation: {
        en: "The Geminids are a meteor shower that can be seen every December.",
        sv: "Geminiderna är en meteorskur som kan ses varje december.",
      },
      phrases: [
        {
          id: "s1p1",
          translation: { en: "The Geminids", sv: "Geminiderna" },
          tokens: [
            {
              id: "s1p1w1",
              kind: "word",
              segments: [["ふたご"], ["座", "ざ"], ["流星群", "りゅうせいぐん"]],
              romaji: "futagoza ryūseigun",
              meaning: {
                en: "the Geminids, a meteor shower named after the constellation Gemini",
                sv: "Geminiderna, en meteorskur uppkallad efter stjärnbilden Tvillingarna",
              },
            },
            {
              id: "s1p1w2",
              kind: "word",
              segments: [["は"]],
              romaji: "wa",
              meaning: {
                en: "topic particle: marks what the sentence is about",
                sv: "temapartikel: markerar vad meningen handlar om",
              },
            },
            { id: "s1p1x1", kind: "punctuation", text: "、", romaji: "," },
          ],
        },
        {
          id: "s1p2",
          translation: { en: "every year in December", sv: "varje år i december" },
          tokens: [
            {
              id: "s1p2w1",
              kind: "word",
              segments: [["毎年", "まいとし"]],
              romaji: "maitoshi",
              meaning: { en: "every year", sv: "varje år" },
            },
            {
              id: "s1p2w2",
              kind: "word",
              segments: [["12月", "じゅうにがつ"]],
              romaji: "jūnigatsu",
              meaning: { en: "December", sv: "december" },
            },
            {
              id: "s1p2w3",
              kind: "word",
              segments: [["に"]],
              romaji: "ni",
              meaning: { en: "particle marking a time: “in”", sv: "partikel för en tidpunkt: ”i”" },
            },
          ],
        },
        {
          id: "s1p3",
          translation: { en: "are a meteor shower that can be seen.", sv: "är en meteorskur som kan ses." },
          tokens: [
            {
              id: "s1p3w1",
              kind: "word",
              segments: [["見", "み"], ["られる"]],
              romaji: "mirareru",
              meaning: {
                en: "can be seen; potential form of 見る, “to see”",
                sv: "kan ses; potentialform av 見る, ”se”",
              },
            },
            {
              id: "s1p3w2",
              kind: "word",
              segments: [["流星群", "りゅうせいぐん"]],
              romaji: "ryūseigun",
              meaning: { en: "meteor shower", sv: "meteorskur" },
            },
            {
              id: "s1p3w3",
              kind: "word",
              segments: [["です"]],
              romaji: "desu",
              meaning: { en: "polite “is, are”", sv: "artigt ”är”" },
            },
            { id: "s1p3x1", kind: "punctuation", text: "。", romaji: "." },
          ],
        },
      ],
    },
    {
      id: "s2",
      translation: {
        en: "In places where the sky is dark, you can sometimes see many shooting stars.",
        sv: "På platser där himlen är mörk kan man ibland se många stjärnfall.",
      },
      phrases: [
        {
          id: "s2p1",
          translation: { en: "In places where the sky is dark,", sv: "På platser där himlen är mörk" },
          tokens: [
            {
              id: "s2p1w1",
              kind: "word",
              segments: [["空", "そら"]],
              romaji: "sora",
              meaning: { en: "sky", sv: "himmel" },
            },
            {
              id: "s2p1w2",
              kind: "word",
              segments: [["の"]],
              romaji: "no",
              meaning: {
                en: "marks 空 as the subject of 暗い inside the description: “where the sky is dark”",
                sv: "markerar 空 som subjekt för 暗い i beskrivningen: ”där himlen är mörk”",
              },
            },
            {
              id: "s2p1w3",
              kind: "word",
              segments: [["暗", "くら"], ["い"]],
              romaji: "kurai",
              meaning: { en: "dark", sv: "mörk" },
            },
            {
              id: "s2p1w4",
              kind: "word",
              segments: [["場所", "ばしょ"]],
              romaji: "basho",
              meaning: { en: "place, places", sv: "plats, platser" },
            },
            {
              id: "s2p1w5",
              kind: "word",
              segments: [["では"]],
              romaji: "de wa",
              meaning: {
                en: "で, “in, at”, with the contrasting は: “in such places”",
                sv: "で, ”på, i”, med det kontrasterande は: ”på sådana platser”",
              },
            },
            { id: "s2p1x1", kind: "punctuation", text: "、", romaji: "," },
          ],
        },
        {
          id: "s2p2",
          translation: { en: "many shooting stars", sv: "många stjärnfall" },
          tokens: [
            {
              id: "s2p2w1",
              kind: "word",
              segments: [["たくさん"]],
              romaji: "takusan",
              meaning: { en: "many, a lot", sv: "många, mycket" },
            },
            {
              id: "s2p2w2",
              kind: "word",
              segments: [["の"]],
              romaji: "no",
              meaning: {
                en: "links たくさん to the noun that follows: “many …”",
                sv: "binder たくさん till substantivet som följer: ”många …”",
              },
            },
            {
              id: "s2p2w3",
              kind: "word",
              segments: [["流", "なが"], ["れ"], ["星", "ぼし"]],
              romaji: "nagareboshi",
              meaning: { en: "shooting star, shooting stars", sv: "stjärnfall" },
            },
            {
              id: "s2p2w4",
              kind: "word",
              segments: [["が"]],
              romaji: "ga",
              meaning: { en: "subject particle", sv: "subjektspartikel" },
            },
          ],
        },
        {
          id: "s2p3",
          translation: { en: "can sometimes be seen.", sv: "kan ibland synas." },
          tokens: [
            {
              id: "s2p3w1",
              kind: "word",
              segments: [["見", "み"], ["える"]],
              romaji: "mieru",
              meaning: { en: "to be visible, can be seen", sv: "synas, vara synlig" },
            },
            {
              id: "s2p3w2",
              kind: "word",
              segments: [["こと"]],
              romaji: "koto",
              meaning: {
                en: "turns 見える into a noun; with もあります: “it sometimes happens”",
                sv: "gör 見える till ett substantiv; med もあります: ”det händer ibland”",
              },
            },
            {
              id: "s2p3w3",
              kind: "word",
              segments: [["も"]],
              romaji: "mo",
              meaning: {
                en: "“also, even”; part of こともある, “sometimes”",
                sv: "”också, även”; del av こともある, ”ibland”",
              },
            },
            {
              id: "s2p3w4",
              kind: "word",
              segments: [["あります"]],
              romaji: "arimasu",
              meaning: { en: "polite “there is”; here: “it happens”", sv: "artigt ”det finns”; här: ”det händer”" },
            },
            { id: "s2p3x1", kind: "punctuation", text: "。", romaji: "." },
          ],
        },
      ],
    },
    {
      id: "s3",
      translation: {
        en: "When watching, wear warm clothes and look out across a wide area of the sky.",
        sv: "När du tittar, ta på dig varma kläder och blicka ut över en stor del av himlen.",
      },
      phrases: [
        {
          id: "s3p1",
          translation: { en: "When watching,", sv: "När du tittar," },
          tokens: [
            {
              id: "s3p1w1",
              kind: "word",
              segments: [["観察", "かんさつ"], ["する"]],
              romaji: "kansatsu suru",
              meaning: { en: "to observe, to watch", sv: "observera, titta på" },
            },
            {
              id: "s3p1w2",
              kind: "word",
              segments: [["とき"]],
              romaji: "toki",
              meaning: { en: "time, when", sv: "tid, när" },
            },
            {
              id: "s3p1w3",
              kind: "word",
              segments: [["は"]],
              romaji: "wa",
              meaning: {
                en: "topic particle: makes “when watching” the topic",
                sv: "temapartikel: gör ”när du tittar” till tema",
              },
            },
            { id: "s3p1x1", kind: "punctuation", text: "、", romaji: "," },
          ],
        },
        {
          id: "s3p2",
          translation: { en: "wear warm clothes, and", sv: "ta på dig varma kläder och" },
          tokens: [
            {
              id: "s3p2w1",
              kind: "word",
              segments: [["暖", "あたた"], ["かい"]],
              romaji: "atatakai",
              meaning: { en: "warm", sv: "varm" },
            },
            {
              id: "s3p2w2",
              kind: "word",
              segments: [["服", "ふく"]],
              romaji: "fuku",
              meaning: { en: "clothes", sv: "kläder" },
            },
            {
              id: "s3p2w3",
              kind: "word",
              segments: [["を"]],
              romaji: "o",
              meaning: { en: "object particle", sv: "objektspartikel" },
            },
            {
              id: "s3p2w4",
              kind: "word",
              segments: [["着", "き"], ["て"]],
              romaji: "kite",
              meaning: {
                en: "te-form of 着る, “to put on (clothes)”: “put on, and …”",
                sv: "te-form av 着る, ”ta på sig (kläder)”: ”ta på dig och …”",
              },
            },
            { id: "s3p2x1", kind: "punctuation", text: "、", romaji: "," },
          ],
        },
        {
          id: "s3p3",
          translation: {
            en: "look out across a wide area of the sky.",
            sv: "blicka ut över en stor del av himlen.",
          },
          tokens: [
            {
              id: "s3p3w1",
              kind: "word",
              segments: [["空", "そら"]],
              romaji: "sora",
              meaning: { en: "sky", sv: "himmel" },
            },
            {
              id: "s3p3w2",
              kind: "word",
              segments: [["を"]],
              romaji: "o",
              meaning: { en: "object particle", sv: "objektspartikel" },
            },
            {
              id: "s3p3w3",
              kind: "word",
              segments: [["広", "ひろ"], ["く"]],
              romaji: "hiroku",
              meaning: { en: "widely, over a wide area", sv: "brett, över ett stort område" },
            },
            {
              id: "s3p3w4",
              kind: "word",
              segments: [["見渡", "みわた"], ["しましょう"]],
              romaji: "miwatashimashō",
              meaning: {
                en: "let’s look out over; polite suggestion form of 見渡す",
                sv: "låt oss blicka ut över; artig uppmaning av 見渡す",
              },
            },
            { id: "s3p3x1", kind: "punctuation", text: "。", romaji: "." },
          ],
        },
      ],
    },
  ],
};
