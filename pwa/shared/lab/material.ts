import type { PartOfSpeech } from "../lesson/model.ts";

// Representative advanced Japanese for comparing speech providers on identical material, in the lesson model's
// input format. Each sentence exercises something that commonly goes wrong in synthesis or alignment: a fixed
// official reading (日本銀行 as にっぽんぎんこう), katakana loanwords, Latin letters (AI), numbers with counters
// (2時間30分), long multi-clause sentences and a sentence that is a single phrase.
//
// Every word also carries the schema-2 learning aids: lemma, lemma reading, contextual pronunciation in katakana
// (long vowels as ー, the particle は as ワ), part of speech and a simple Japanese definition with [readings].
//
// Authored for the speech evaluation and as mock lesson content. The Japanese, readings, pronunciations, definitions
// and translations still need review by a native speaker or teacher before they are presented to learners as
// reference material.

type Aids = { readonly l: string; readonly lr: string; readonly p: string; readonly pos: PartOfSpeech; readonly d: string };

export type MaterialWord = {
  readonly text: string;
  readonly reading: string | null;
  readonly romaji: string;
  readonly meaning: string;
  readonly aids: Aids;
};
export type MaterialPunctuation = { readonly text: string; readonly romaji: string };
export type MaterialToken = MaterialWord | MaterialPunctuation;

export type MaterialSentence = {
  readonly id: string;
  readonly domain: string;
  readonly challenge: string;
  readonly translation: string;
  readonly phrases: readonly { readonly translation: string; readonly tokens: readonly MaterialToken[] }[];
};

const w = (text: string, reading: string | null, romaji: string, meaning: string, aids: Aids): MaterialWord => ({ text, reading, romaji, meaning, aids });
const comma: MaterialPunctuation = { text: "、", romaji: "," };
const stop: MaterialPunctuation = { text: "。", romaji: "." };

// Particles and other function words recur; their definitions describe what they do in each context.
const wa = (d = "「〜について言[い]うと」という意味[いみ]。") => w("は", null, "wa", "topic particle", { l: "は", lr: "は", p: "ワ", pos: "particle", d });
const o = (d: string, meaning = "object particle") => w("を", null, "o", meaning, { l: "を", lr: "を", p: "オ", pos: "particle", d });
const no = (d: string, meaning = "of") => w("の", null, "no", meaning, { l: "の", lr: "の", p: "ノ", pos: "particle", d });
const ga = (d: string) => w("が", null, "ga", "subject particle", { l: "が", lr: "が", p: "ガ", pos: "particle", d });
const ya = () => w("や", null, "ya", "and (among others)", { l: "や", lr: "や", p: "ヤ", pos: "particle", d: "ほかにもあるものを並[なら]べる言[い]い方[かた]。" });

export const labMaterial: readonly MaterialSentence[] = [
  {
    id: "economy-boj",
    domain: "Economics",
    challenge: "Fixed official reading にっぽんぎんこう, long compound nouns",
    translation: "The Bank of Japan signaled that it will review the monetary easing that has continued for a long time and raise its policy interest rate step by step.",
    phrases: [
      {
        translation: "The Bank of Japan",
        tokens: [
          w("日本銀行", "にっぽんぎんこう", "Nippon Ginkō", "the Bank of Japan (official reading にっぽん)", { l: "日本銀行", lr: "にっぽんぎんこう", p: "ニッポンギンコー", pos: "proper-noun", d: "日本[にほん]のお金[かね]を出[だ]す、国[くに]の銀行[ぎんこう]。" }),
          wa(),
          comma,
        ],
      },
      {
        translation: "reviewing the monetary easing that has long continued,",
        tokens: [
          w("長く", "ながく", "nagaku", "for a long time", { l: "長い", lr: "ながい", p: "ナガク", pos: "i-adjective", d: "長[なが]い時間[じかん]のあいだ。" }),
          w("続いた", "つづいた", "tsuzuita", "that continued; past of 続く", { l: "続く", lr: "つづく", p: "ツヅイタ", pos: "verb", d: "終[お]わらないで、ずっとあった。" }),
          w("金融緩和", "きんゆうかんわ", "kin'yū kanwa", "monetary easing", { l: "金融緩和", lr: "きんゆうかんわ", p: "キンユーカンワ", pos: "noun", d: "お金[かね]を借[か]りやすくするための国[くに]のやり方[かた]。" }),
          o("見直[みなお]すものを示[しめ]す。"),
          w("見直し", "みなおし", "minaoshi", "reviewing, revising (and …); stem of 見直す", { l: "見直す", lr: "みなおす", p: "ミナオシ", pos: "verb", d: "もう一度[いちど]考[かんが]えて、変[か]えること。" }),
          comma,
        ],
      },
      {
        translation: "the policy interest rate, step by step",
        tokens: [
          w("政策金利", "せいさくきんり", "seisaku kinri", "policy interest rate", { l: "政策金利", lr: "せいさくきんり", p: "セーサクキンリ", pos: "noun", d: "中央[ちゅうおう]銀行[ぎんこう]が決[き]める金利[きんり]。" }),
          o("引[ひ]き上[あ]げるものを示[しめ]す。"),
          w("段階的に", "だんかいてきに", "dankaiteki ni", "gradually, in stages", { l: "段階的", lr: "だんかいてき", p: "ダンカイテキニ", pos: "na-adjective", d: "少[すこ]しずつ、順番[じゅんばん]に。" }),
        ],
      },
      {
        translation: "indicated a policy of raising it.",
        tokens: [
          w("引き上げる", "ひきあげる", "hikiageru", "to raise", { l: "引き上げる", lr: "ひきあげる", p: "ヒキアゲル", pos: "verb", d: "今[いま]より高[たか]くする。" }),
          w("方針", "ほうしん", "hōshin", "policy, intended course", { l: "方針", lr: "ほうしん", p: "ホーシン", pos: "noun", d: "これからどうするかという考[かんが]え。" }),
          o("何[なに]を示[しめ]したかを表[あらわ]す。"),
          w("示しました", "しめしました", "shimeshimashita", "indicated, signaled; polite past of 示す", { l: "示す", lr: "しめす", p: "シメシマシタ", pos: "verb", d: "はっきり伝[つた]えました。" }),
          stop,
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
      {
        translation: "The research team",
        tokens: [
          w("研究", "けんきゅう", "kenkyū", "research", { l: "研究", lr: "けんきゅう", p: "ケンキュー", pos: "noun", d: "新[あたら]しいことを知[し]るために、よく調[しら]べること。" }),
          w("チーム", null, "chīmu", "team", { l: "チーム", lr: "ちーむ", p: "チーム", pos: "noun", d: "いっしょに仕事[しごと]をする人[ひと]たちのグループ。" }),
          wa(),
          comma,
        ],
      },
      {
        translation: "in the deep sea where light does not reach",
        tokens: [
          w("光", "ひかり", "hikari", "light", { l: "光", lr: "ひかり", p: "ヒカリ", pos: "noun", d: "太陽[たいよう]などから来[く]る、明[あか]るいもの。" }),
          no("ここでは「が」と同[おな]じ。「光[ひかり]が」という意味[いみ]。", "marks 光 as the subject inside the description"),
          w("届かない", "とどかない", "todokanai", "does not reach; negative of 届く", { l: "届く", lr: "とどく", p: "トドカナイ", pos: "verb", d: "そこまで来[こ]ない。" }),
          w("深海", "しんかい", "shinkai", "the deep sea", { l: "深海", lr: "しんかい", p: "シンカイ", pos: "noun", d: "海[うみ]のとても深[ふか]いところ。" }),
          w("で", null, "de", "in, at (place of activity)", { l: "で", lr: "で", p: "デ", pos: "particle", d: "何[なに]かをする場所[ばしょ]を表[あらわ]す。" }),
        ],
      },
      {
        translation: "the microorganisms that live there",
        tokens: [
          w("暮らす", "くらす", "kurasu", "to live", { l: "暮らす", lr: "くらす", p: "クラス", pos: "verb", d: "毎日[まいにち]そこで生[い]きている。" }),
          w("微生物", "びせいぶつ", "biseibutsu", "microorganisms", { l: "微生物", lr: "びせいぶつ", p: "ビセーブツ", pos: "noun", d: "目[め]では見[み]えない、とても小[ちい]さい生[い]き物[もの]。" }),
          ga("だれが・何[なに]が、を表[あらわ]す。"),
          comma,
        ],
      },
      {
        translation: "how they obtain energy",
        tokens: [
          w("どのように", null, "dono yō ni", "how, in what way", { l: "どのように", lr: "どのように", p: "ドノヨーニ", pos: "adverb", d: "どんな方法[ほうほう]で。" }),
          w("エネルギー", null, "enerugī", "energy", { l: "エネルギー", lr: "えねるぎー", p: "エネルギー", pos: "noun", d: "動[うご]いたり生[い]きたりするために必要[ひつよう]な力[ちから]。" }),
          o("得[え]るものを示[しめ]す。"),
          w("得ている", "えている", "ete iru", "are obtaining; 得る in the ている form", { l: "得る", lr: "える", p: "エテイル", pos: "verb", d: "手[て]に入[い]れている。" }),
          no("「〜こと」と同[おな]じ。", "nominalizes the clause: “the fact of …”"),
          w("か", null, "ka", "question marker inside the sentence: “whether, how”", { l: "か", lr: "か", p: "カ", pos: "particle", d: "分[わ]からないこと・質問[しつもん]を表[あらわ]す。" }),
          o("明[あき]らかにしたものを示[しめ]す。"),
        ],
      },
      {
        translation: "they made clear.",
        tokens: [
          w("明らかに", "あきらかに", "akiraka ni", "clear(ly); with する: to make clear", { l: "明らか", lr: "あきらか", p: "アキラカニ", pos: "na-adjective", d: "よく分[わ]かるように。はっきり。" }),
          w("しました", null, "shimashita", "did; polite past of する", { l: "する", lr: "する", p: "シマシタ", pos: "verb", d: "「した」のていねいな言[い]い方[かた]。" }),
          stop,
        ],
      },
    ],
  },
  {
    id: "history-edo",
    domain: "History",
    challenge: "Historical vocabulary, passive voice",
    translation: "In Japan during the Edo period, highways and post towns were developed, and the movement of people and goods became lively.",
    phrases: [
      {
        translation: "In Japan during the Edo period,",
        tokens: [
          w("江戸時代", "えどじだい", "Edo jidai", "the Edo period (1603–1868)", { l: "江戸時代", lr: "えどじだい", p: "エドジダイ", pos: "proper-noun", d: "今[いま]から約[やく]400年[よんひゃくねん]前[まえ]に始[はじ]まった時代[じだい]。" }),
          no("「その時[とき]の」という意味[いみ]。"),
          w("日本", "にほん", "Nihon", "Japan", { l: "日本", lr: "にほん", p: "ニホン", pos: "proper-noun", d: "アジアの東[ひがし]にある国[くに]。" }),
          w("では", null, "de wa", "in (contrastive)", { l: "では", lr: "では", p: "デワ", pos: "particle", d: "「〜で言[い]うと」という意味[いみ]。" }),
          comma,
        ],
      },
      {
        translation: "highways and post towns were developed, and",
        tokens: [
          w("街道", "かいどう", "kaidō", "highway, main road", { l: "街道", lr: "かいどう", p: "カイドー", pos: "noun", d: "町[まち]と町[まち]をつなぐ大[おお]きな道[みち]。" }),
          ya(),
          w("宿場町", "しゅくばまち", "shukubamachi", "post town", { l: "宿場町", lr: "しゅくばまち", p: "シュクバマチ", pos: "noun", d: "旅[たび]の人[ひと]が泊[と]まる店[みせ]がある町[まち]。" }),
          ga("何[なに]がそうなったかを示[しめ]す。"),
          w("整備され", "せいびされ", "seibi sare", "were developed (passive), and …", { l: "整備する", lr: "せいびする", p: "セービサレ", pos: "verb", d: "使[つか]いやすく、きちんと作[つく]られて。" }),
          comma,
        ],
      },
      {
        translation: "the movement of people and goods",
        tokens: [
          w("人", "ひと", "hito", "people", { l: "人", lr: "ひと", p: "ヒト", pos: "noun", d: "男性[だんせい]や女性[じょせい]、子[こ]どもなど。" }),
          ya(),
          w("物", "もの", "mono", "goods, things", { l: "物", lr: "もの", p: "モノ", pos: "noun", d: "売[う]ったり運[はこ]んだりする品[しな]。" }),
          no("だれの・何[なに]のかを示[しめ]す。"),
          w("移動", "いどう", "idō", "movement", { l: "移動", lr: "いどう", p: "イドー", pos: "noun", d: "ある場所[ばしょ]からほかの場所[ばしょ]へ動[うご]くこと。" }),
          ga("何[なに]がそうなったかを示[しめ]す。"),
        ],
      },
      {
        translation: "became lively.",
        tokens: [
          w("活発に", "かっぱつに", "kappatsu ni", "active(ly), lively", { l: "活発", lr: "かっぱつ", p: "カッパツニ", pos: "na-adjective", d: "元気[げんき]で、さかんに動[うご]くようす。" }),
          w("なりました", null, "narimashita", "became; polite past of なる", { l: "なる", lr: "なる", p: "ナリマシタ", pos: "verb", d: "そのように変[か]わりました。" }),
          stop,
        ],
      },
    ],
  },
  {
    id: "policy-ai",
    domain: "Technology policy",
    challenge: "Latin letters (AI), formal news register",
    translation: "In response to the rapid spread of generative AI, the government intends to draw up new guidelines on copyright and the protection of personal information.",
    phrases: [
      {
        translation: "The government,",
        tokens: [
          w("政府", "せいふ", "seifu", "the government", { l: "政府", lr: "せいふ", p: "セーフ", pos: "noun", d: "国[くに]を動[うご]かす人[ひと]たちのグループ。" }),
          wa(),
          comma,
        ],
      },
      {
        translation: "in response to the rapid spread of generative AI,",
        tokens: [
          w("生成AI", "せいせいえーあい", "seisei ēai", "generative AI", { l: "生成AI", lr: "せいせいえーあい", p: "セーセーエーアイ", pos: "noun", d: "文[ぶん]や絵[え]を自分[じぶん]で作[つく]るコンピューターのしくみ。" }),
          no("何[なに]のかを示[しめ]す。"),
          w("急速な", "きゅうそくな", "kyūsoku na", "rapid", { l: "急速", lr: "きゅうそく", p: "キューソクナ", pos: "na-adjective", d: "とても速[はや]い。" }),
          w("普及", "ふきゅう", "fukyū", "spread, widespread adoption", { l: "普及", lr: "ふきゅう", p: "フキュー", pos: "noun", d: "多[おお]くの人[ひと]が使[つか]うようになること。" }),
          o("受[う]けるものを示[しめ]す。"),
          w("受けて", "うけて", "ukete", "in response to; te-form of 受ける", { l: "受ける", lr: "うける", p: "ウケテ", pos: "verb", d: "それを見[み]て。それが理由[りゆう]で。" }),
          comma,
        ],
      },
      {
        translation: "concerning copyright and the protection of personal information",
        tokens: [
          w("著作権", "ちょさくけん", "chosakuken", "copyright", { l: "著作権", lr: "ちょさくけん", p: "チョサクケン", pos: "noun", d: "本[ほん]や音楽[おんがく]を作[つく]った人[ひと]が持[も]つ権利[けんり]。" }),
          ya(),
          w("個人情報", "こじんじょうほう", "kojin jōhō", "personal information", { l: "個人情報", lr: "こじんじょうほう", p: "コジンジョーホー", pos: "noun", d: "名前[なまえ]や住所[じゅうしょ]など、その人[ひと]についてのこと。" }),
          no("何[なに]のかを示[しめ]す。"),
          w("保護", "ほご", "hogo", "protection", { l: "保護", lr: "ほご", p: "ホゴ", pos: "noun", d: "危[あぶ]なくないように守[まも]ること。" }),
          w("に関する", "にかんする", "ni kansuru", "concerning, relating to", { l: "に関する", lr: "にかんする", p: "ニカンスル", pos: "expression", d: "〜についての。" }),
        ],
      },
      {
        translation: "new guidelines",
        tokens: [
          w("新たな", "あらたな", "arata na", "new", { l: "新た", lr: "あらた", p: "アラタナ", pos: "na-adjective", d: "今[いま]までになかった。" }),
          w("指針", "ししん", "shishin", "guidelines", { l: "指針", lr: "ししん", p: "シシン", pos: "noun", d: "何[なに]をするかを決[き]めるための考[かんが]え方[かた]。" }),
          o("まとめるものを示[しめ]す。"),
        ],
      },
      {
        translation: "intends to compile.",
        tokens: [
          w("まとめる", null, "matomeru", "to compile, to put together", { l: "まとめる", lr: "まとめる", p: "マトメル", pos: "verb", d: "いろいろな考[かんが]えを、ひとつにする。" }),
          w("考え", "かんがえ", "kangae", "intention, plan", { l: "考え", lr: "かんがえ", p: "カンガエ", pos: "noun", d: "するつもりのこと。予定[よてい]。" }),
          w("です", null, "desu", "polite “is”", { l: "です", lr: "です", p: "デス", pos: "auxiliary", d: "「だ」のていねいな言[い]い方[かた]。" }),
          stop,
        ],
      },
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
          w("気候変動", "きこうへんどう", "kikō hendō", "climate change", { l: "気候変動", lr: "きこうへんどう", p: "キコーヘンドー", pos: "noun", d: "地球[ちきゅう]の天気[てんき]が長[なが]い間[あいだ]に変[か]わること。" }),
          w("へ", null, "e", "toward, to", { l: "へ", lr: "へ", p: "エ", pos: "particle", d: "「〜に向[む]けた」という意味[いみ]。" }),
          no("「へ」を後[あと]の言葉[ことば]につなぐ。", "links へ to the noun that follows"),
          w("対応", "たいおう", "taiō", "response, measures", { l: "対応", lr: "たいおう", p: "タイオー", pos: "noun", d: "問題[もんだい]に合[あ]わせて何[なに]かをすること。" }),
          o("「〜をめぐって」の一部[いちぶ]。", "part of をめぐって"),
          w("めぐって", null, "megutte", "concerning, over (をめぐって)", { l: "巡る", lr: "めぐる", p: "メグッテ", pos: "verb", d: "〜について。〜のことで。" }),
          wa(),
          comma,
        ],
      },
      {
        translation: "between developed and emerging countries,",
        tokens: [
          w("先進国", "せんしんこく", "senshinkoku", "developed countries", { l: "先進国", lr: "せんしんこく", p: "センシンコク", pos: "noun", d: "お金[かね]や技術[ぎじゅつ]が進[すす]んだ国[くに]。" }),
          w("と", null, "to", "and", { l: "と", lr: "と", p: "ト", pos: "particle", d: "二[ふた]つのものを並[なら]べる。「〜と〜」。" }),
          w("新興国", "しんこうこく", "shinkōkoku", "emerging countries", { l: "新興国", lr: "しんこうこく", p: "シンコーコク", pos: "noun", d: "最近[さいきん]、急[きゅう]に経済[けいざい]が大[おお]きくなった国[くに]。" }),
          no("後[あと]の「間[あいだ]」につなぐ。"),
          w("間", "あいだ", "aida", "between", { l: "間", lr: "あいだ", p: "アイダ", pos: "noun", d: "二[ふた]つのものの中[なか]。両方[りょうほう]の中[なか]で。" }),
          w("で", null, "de", "in, among", { l: "で", lr: "で", p: "デ", pos: "particle", d: "どこで起[お]きているかを示[しめ]す。" }),
          comma,
        ],
      },
      {
        translation: "how the burden of costs should be shared",
        tokens: [
          w("費用", "ひよう", "hiyō", "costs", { l: "費用", lr: "ひよう", p: "ヒヨー", pos: "noun", d: "何[なに]かをするのに必要[ひつよう]なお金[かね]。" }),
          no("何[なに]のかを示[しめ]す。"),
          w("負担", "ふたん", "futan", "burden, share", { l: "負担", lr: "ふたん", p: "フタン", pos: "noun", d: "だれがお金[かね]を出[だ]すか、ということ。" }),
          no("何[なに]のかを示[しめ]す。"),
          w("あり方", "ありかた", "arikata", "the way something should be", { l: "あり方", lr: "ありかた", p: "アリカタ", pos: "noun", d: "どうあるのがよいか、という形[かたち]。" }),
          ga("何[なに]がそうなっているかを示[しめ]す。"),
        ],
      },
      {
        translation: "has become a major point of contention.",
        tokens: [
          w("大きな", "おおきな", "ōkina", "big, major", { l: "大きな", lr: "おおきな", p: "オーキナ", pos: "prenominal", d: "とても大切[たいせつ]な。" }),
          w("争点", "そうてん", "sōten", "point of contention", { l: "争点", lr: "そうてん", p: "ソーテン", pos: "noun", d: "意見[いけん]がちがって、話[はな]し合[あ]う問題[もんだい]。" }),
          w("と", null, "to", "as (with なる: to become)", { l: "と", lr: "と", p: "ト", pos: "particle", d: "「〜となる」で、〜になる。" }),
          w("なっています", null, "natte imasu", "has become; polite ている form of なる", { l: "なる", lr: "なる", p: "ナッテイマス", pos: "verb", d: "今[いま]、そうなっています。" }),
          stop,
        ],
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
        tokens: [
          w("議論", "ぎろん", "giron", "debate, discussion", { l: "議論", lr: "ぎろん", p: "ギロン", pos: "noun", d: "意見[いけん]を言[い]い合[あ]うこと。" }),
          wa(),
          w("まだ", null, "mada", "still", { l: "まだ", lr: "まだ", p: "マダ", pos: "adverb", d: "今[いま]も終[お]わっていない。" }),
          w("続いています", "つづいています", "tsuzuite imasu", "is continuing; polite ている form of 続く", { l: "続く", lr: "つづく", p: "ツヅイテイマス", pos: "verb", d: "終[お]わらないで、今[いま]もしています。" }),
          stop,
        ],
      },
    ],
  },
  {
    id: "travel-numbers",
    domain: "Numbers",
    challenge: "Digits with counters and a sound change (30分 = さんじゅっぷん)",
    translation: "From Tokyo to Osaka it takes about two hours and thirty minutes by shinkansen.",
    phrases: [
      {
        translation: "From Tokyo to Osaka,",
        tokens: [
          w("東京", "とうきょう", "Tōkyō", "Tokyo", { l: "東京", lr: "とうきょう", p: "トーキョー", pos: "proper-noun", d: "日本[にほん]の首都[しゅと]。いちばん大[おお]きな町[まち]。" }),
          w("から", null, "kara", "from", { l: "から", lr: "から", p: "カラ", pos: "particle", d: "始[はじ]まる場所[ばしょ]を示[しめ]す。" }),
          w("大阪", "おおさか", "Ōsaka", "Osaka", { l: "大阪", lr: "おおさか", p: "オーサカ", pos: "proper-noun", d: "日本[にほん]の西[にし]にある大[おお]きな町[まち]。" }),
          w("まで", null, "made", "to, as far as", { l: "まで", lr: "まで", p: "マデ", pos: "particle", d: "終[お]わる場所[ばしょ]を示[しめ]す。" }),
          wa(),
          comma,
        ],
      },
      {
        translation: "by shinkansen, about",
        tokens: [
          w("新幹線", "しんかんせん", "shinkansen", "shinkansen, bullet train", { l: "新幹線", lr: "しんかんせん", p: "シンカンセン", pos: "noun", d: "とても速[はや]い日本[にほん]の電車[でんしゃ]。" }),
          w("で", null, "de", "by (means)", { l: "で", lr: "で", p: "デ", pos: "particle", d: "何[なに]を使[つか]うかを示[しめ]す。" }),
          w("およそ", null, "oyoso", "about, approximately", { l: "およそ", lr: "およそ", p: "オヨソ", pos: "adverb", d: "だいたい。" }),
        ],
      },
      {
        translation: "it takes two hours and thirty minutes.",
        tokens: [
          w("2時間", "にじかん", "ni jikan", "two hours", { l: "時間", lr: "じかん", p: "ニジカン", pos: "counter", d: "120分[ひゃくにじゅっぷん]の長[なが]さ。" }),
          w("30分", "さんじゅっぷん", "sanjuppun", "thirty minutes", { l: "分", lr: "ふん", p: "サンジュップン", pos: "counter", d: "1時間[いちじかん]の半分[はんぶん]。" }),
          w("かかります", null, "kakarimasu", "takes (time); polite form of かかる", { l: "掛かる", lr: "かかる", p: "カカリマス", pos: "verb", d: "時間[じかん]が必要[ひつよう]です。" }),
          stop,
        ],
      },
    ],
  },
];

export function isMaterialWord(token: MaterialToken): token is MaterialWord {
  return "aids" in token;
}

/** The sentence text of a material sentence. */
export function materialText(sentence: MaterialSentence) {
  return sentence.phrases.map(phrase => phrase.tokens.map(token => token.text).join("")).join("");
}

/** A material sentence in the language model's lesson output format, as the lesson validator expects it. */
export function materialAsOutput(sentence: MaterialSentence) {
  return {
    text: materialText(sentence),
    translation: sentence.translation,
    phrases: sentence.phrases.map(phrase => ({
      text: phrase.tokens.map(token => token.text).join(""),
      translation: phrase.translation,
      tokens: phrase.tokens.map(token =>
        isMaterialWord(token)
          ? {
            text: token.text,
            reading: token.reading,
            romaji: token.romaji,
            meaning: token.meaning,
            lemma: token.aids.l,
            lemma_reading: token.aids.lr,
            pronunciation: token.aids.p,
            pos: token.aids.pos,
            definition_ja: token.aids.d,
          }
          : { text: token.text, reading: null, romaji: token.romaji, meaning: null, lemma: null, lemma_reading: null, pronunciation: null, pos: null, definition_ja: null }
      ),
    })),
  };
}
