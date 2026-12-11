// Representative advanced Japanese for comparing speech providers on identical material, in the lesson model's
// input format. Each sentence exercises something that commonly goes wrong in synthesis or alignment: a fixed
// official reading (日本銀行 as にっぽんぎんこう), katakana loanwords, Latin letters (AI), numbers with counters
// (2時間30分), long multi-clause sentences and a sentence that is a single phrase.
//
// Authored for the speech evaluation and as mock lesson content. The Japanese, readings and translations still need
// review by a native speaker or teacher before they are presented to learners as reference material.

/** A word: [text, reading or null for kana-only words, romaji, English meaning]. Punctuation: [text, romaji]. */
type TokenRow = readonly [string, string | null, string, string] | readonly [string, string];

export type MaterialSentence = {
  readonly id: string;
  readonly domain: string;
  readonly challenge: string;
  readonly translation: string;
  readonly phrases: readonly { readonly translation: string; readonly tokens: readonly TokenRow[] }[];
};

export const labMaterial: readonly MaterialSentence[] = [
  {
    id: "economy-boj",
    domain: "Economics",
    challenge: "Fixed official reading にっぽんぎんこう, long compound nouns",
    translation: "The Bank of Japan signaled that it will review the monetary easing that has continued for a long time and raise its policy interest rate step by step.",
    phrases: [
      { translation: "The Bank of Japan", tokens: [["日本銀行", "にっぽんぎんこう", "Nippon Ginkō", "the Bank of Japan (official reading にっぽん)"], ["は", null, "wa", "topic particle"], ["、", ","]] },
      {
        translation: "reviewing the monetary easing that has long continued,",
        tokens: [
          ["長く", "ながく", "nagaku", "for a long time"],
          ["続いた", "つづいた", "tsuzuita", "that continued; past of 続く"],
          ["金融緩和", "きんゆうかんわ", "kin'yū kanwa", "monetary easing"],
          ["を", null, "o", "object particle"],
          ["見直し", "みなおし", "minaoshi", "reviewing, revising (and …); stem of 見直す"],
          ["、", ","],
        ],
      },
      {
        translation: "the policy interest rate, step by step",
        tokens: [
          ["政策金利", "せいさくきんり", "seisaku kinri", "policy interest rate"],
          ["を", null, "o", "object particle"],
          ["段階的に", "だんかいてきに", "dankaiteki ni", "gradually, in stages"],
        ],
      },
      {
        translation: "indicated a policy of raising it.",
        tokens: [
          ["引き上げる", "ひきあげる", "hikiageru", "to raise"],
          ["方針", "ほうしん", "hōshin", "policy, intended course"],
          ["を", null, "o", "object particle"],
          ["示しました", "しめしました", "shimeshimashita", "indicated, signaled; polite past of 示す"],
          ["。", "."],
        ],
      },
    ],
  },
  {
    id: "science-deep-sea",
    domain: "Science",
    challenge: "Katakana loanwords, embedded question with のか",
    translation: "The research team revealed how microorganisms living in the deep sea, where light does not reach, obtain energy.",
    phrases: [
      { translation: "The research team", tokens: [["研究", "けんきゅう", "kenkyū", "research"], ["チーム", null, "chīmu", "team"], ["は", null, "wa", "topic particle"], ["、", ","]] },
      {
        translation: "in the deep sea where light does not reach",
        tokens: [
          ["光", "ひかり", "hikari", "light"],
          ["の", null, "no", "marks 光 as the subject inside the description"],
          ["届かない", "とどかない", "todokanai", "does not reach; negative of 届く"],
          ["深海", "しんかい", "shinkai", "the deep sea"],
          ["で", null, "de", "in, at (place of activity)"],
        ],
      },
      { translation: "the microorganisms that live there", tokens: [["暮らす", "くらす", "kurasu", "to live"], ["微生物", "びせいぶつ", "biseibutsu", "microorganisms"], ["が", null, "ga", "subject particle"], ["、", ","]] },
      {
        translation: "how they obtain energy",
        tokens: [
          ["どのように", null, "dono yō ni", "how, in what way"],
          ["エネルギー", null, "enerugī", "energy"],
          ["を", null, "o", "object particle"],
          ["得ている", "えている", "ete iru", "are obtaining; 得る in the ている form"],
          ["の", null, "no", "nominalizes the clause: “the fact of …”"],
          ["か", null, "ka", "question marker inside the sentence: “whether, how”"],
          ["を", null, "o", "object particle"],
        ],
      },
      { translation: "they made clear.", tokens: [["明らかに", "あきらかに", "akiraka ni", "clear(ly); with する: to make clear"], ["しました", null, "shimashita", "did; polite past of する"], ["。", "."]] },
    ],
  },
  {
    id: "history-edo",
    domain: "History",
    challenge: "Historical vocabulary, passive voice",
    translation: "In Japan during the Edo period, highways and post towns were developed, and the movement of people and goods became lively.",
    phrases: [
      { translation: "In Japan during the Edo period,", tokens: [["江戸時代", "えどじだい", "Edo jidai", "the Edo period (1603–1868)"], ["の", null, "no", "of"], ["日本", "にほん", "Nihon", "Japan"], ["では", null, "de wa", "in (contrastive)"], ["、", ","]] },
      {
        translation: "highways and post towns were developed, and",
        tokens: [
          ["街道", "かいどう", "kaidō", "highway, main road"],
          ["や", null, "ya", "and (among others)"],
          ["宿場町", "しゅくばまち", "shukubamachi", "post town"],
          ["が", null, "ga", "subject particle"],
          ["整備され", "せいびされ", "seibi sare", "were developed (passive), and …"],
          ["、", ","],
        ],
      },
      {
        translation: "the movement of people and goods",
        tokens: [["人", "ひと", "hito", "people"], ["や", null, "ya", "and (among others)"], ["物", "もの", "mono", "goods, things"], ["の", null, "no", "of"], ["移動", "いどう", "idō", "movement"], ["が", null, "ga", "subject particle"]],
      },
      { translation: "became lively.", tokens: [["活発に", "かっぱつに", "kappatsu ni", "active(ly), lively"], ["なりました", null, "narimashita", "became; polite past of なる"], ["。", "."]] },
    ],
  },
  {
    id: "policy-ai",
    domain: "Technology policy",
    challenge: "Latin letters (AI), formal news register",
    translation: "In response to the rapid spread of generative AI, the government intends to draw up new guidelines on copyright and the protection of personal information.",
    phrases: [
      { translation: "The government,", tokens: [["政府", "せいふ", "seifu", "the government"], ["は", null, "wa", "topic particle"], ["、", ","]] },
      {
        translation: "in response to the rapid spread of generative AI,",
        tokens: [
          ["生成AI", "せいせいえーあい", "seisei ēai", "generative AI"],
          ["の", null, "no", "of"],
          ["急速な", "きゅうそくな", "kyūsoku na", "rapid"],
          ["普及", "ふきゅう", "fukyū", "spread, widespread adoption"],
          ["を", null, "o", "object particle"],
          ["受けて", "うけて", "ukete", "in response to; te-form of 受ける"],
          ["、", ","],
        ],
      },
      {
        translation: "concerning copyright and the protection of personal information",
        tokens: [
          ["著作権", "ちょさくけん", "chosakuken", "copyright"],
          ["や", null, "ya", "and (among others)"],
          ["個人情報", "こじんじょうほう", "kojin jōhō", "personal information"],
          ["の", null, "no", "of"],
          ["保護", "ほご", "hogo", "protection"],
          ["に関する", "にかんする", "ni kansuru", "concerning, relating to"],
        ],
      },
      { translation: "new guidelines", tokens: [["新たな", "あらたな", "arata na", "new"], ["指針", "ししん", "shishin", "guidelines"], ["を", null, "o", "object particle"]] },
      { translation: "intends to compile.", tokens: [["まとめる", null, "matomeru", "to compile, to put together"], ["考え", "かんがえ", "kangae", "intention, plan"], ["です", null, "desu", "polite “is”"], ["。", "."]] },
    ],
  },
  {
    id: "world-climate",
    domain: "International affairs",
    challenge: "Long multi-clause sentence, をめぐって construction",
    translation: "Concerning the response to climate change, how the costs should be shared between developed and emerging countries has become a major point of contention.",
    phrases: [
      {
        translation: "As for the response to climate change,",
        tokens: [
          ["気候変動", "きこうへんどう", "kikō hendō", "climate change"],
          ["へ", null, "e", "toward, to"],
          ["の", null, "no", "links へ to the noun that follows"],
          ["対応", "たいおう", "taiō", "response, measures"],
          ["を", null, "o", "part of をめぐって"],
          ["めぐって", null, "megutte", "concerning, over (をめぐって)"],
          ["は", null, "wa", "topic particle"],
          ["、", ","],
        ],
      },
      {
        translation: "between developed and emerging countries,",
        tokens: [
          ["先進国", "せんしんこく", "senshinkoku", "developed countries"],
          ["と", null, "to", "and"],
          ["新興国", "しんこうこく", "shinkōkoku", "emerging countries"],
          ["の", null, "no", "of"],
          ["間", "あいだ", "aida", "between"],
          ["で", null, "de", "in, among"],
          ["、", ","],
        ],
      },
      {
        translation: "how the burden of costs should be shared",
        tokens: [["費用", "ひよう", "hiyō", "costs"], ["の", null, "no", "of"], ["負担", "ふたん", "futan", "burden, share"], ["の", null, "no", "of"], ["あり方", "ありかた", "arikata", "the way something should be"], ["が", null, "ga", "subject particle"]],
      },
      {
        translation: "has become a major point of contention.",
        tokens: [["大きな", "おおきな", "ōkina", "big, major"], ["争点", "そうてん", "sōten", "point of contention"], ["と", null, "to", "as (with なる: to become)"], ["なっています", null, "natte imasu", "has become; polite ている form of なる"], ["。", "."]],
      },
    ],
  },
  {
    id: "short-debate",
    domain: "Short sentence",
    challenge: "A sentence that is a single phrase",
    translation: "The debate is still continuing.",
    phrases: [
      {
        translation: "The debate is still continuing.",
        tokens: [["議論", "ぎろん", "giron", "debate, discussion"], ["は", null, "wa", "topic particle"], ["まだ", null, "mada", "still"], ["続いています", "つづいています", "tsuzuite imasu", "is continuing; polite ている form of 続く"], ["。", "."]],
      },
    ],
  },
  {
    id: "travel-numbers",
    domain: "Numbers",
    challenge: "Digits with counters and a sound change (30分 = さんじゅっぷん)",
    translation: "From Tokyo to Osaka it takes about two hours and thirty minutes by shinkansen.",
    phrases: [
      { translation: "From Tokyo to Osaka,", tokens: [["東京", "とうきょう", "Tōkyō", "Tokyo"], ["から", null, "kara", "from"], ["大阪", "おおさか", "Ōsaka", "Osaka"], ["まで", null, "made", "to, as far as"], ["は", null, "wa", "topic particle"], ["、", ","]] },
      { translation: "by shinkansen, about", tokens: [["新幹線", "しんかんせん", "shinkansen", "shinkansen, bullet train"], ["で", null, "de", "by (means)"], ["およそ", null, "oyoso", "about, approximately"]] },
      { translation: "it takes two hours and thirty minutes.", tokens: [["2時間", "にじかん", "ni jikan", "two hours"], ["30分", "さんじゅっぷん", "sanjuppun", "thirty minutes"], ["かかります", null, "kakarimasu", "takes (time); polite form of かかる"], ["。", "."]] },
    ],
  },
];

/** The sentence text of a material sentence. */
export function materialText(sentence: MaterialSentence) {
  return sentence.phrases.map(phrase => phrase.tokens.map(token => token[0]).join("")).join("");
}

/** A material sentence in the language model's lesson output format, as the lesson validator expects it. */
export function materialAsOutput(sentence: MaterialSentence) {
  return {
    text: materialText(sentence),
    translation: sentence.translation,
    phrases: sentence.phrases.map(phrase => ({
      text: phrase.tokens.map(token => token[0]).join(""),
      translation: phrase.translation,
      tokens: phrase.tokens.map(token =>
        token.length === 2
          ? { text: token[0], reading: null, romaji: token[1], meaning: null }
          : { text: token[0], reading: token[1], romaji: token[2], meaning: token[3] }
      ),
    })),
  };
}
