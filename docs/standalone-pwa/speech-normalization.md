# Speech-text normalization

This document explains what the app sends to a speech provider, why that differs from the lesson text, and what still
has to be found out by listening. It is written for the product owner, a native-speaker evaluator and future agents.

Status on 2026-12-12: **implemented and verified with the mock voice only. No real provider has been called. Whether
ElevenLabs v4 Turbo still reads any punctuation aloud after this change is unknown until someone listens.**

## The problem

The product owner heard ElevenLabs read punctuation aloud in short Japanese phrases. The app sent lesson text to the
provider exactly as written. A phrase generated on its own, such as `日本銀行は、`, ended in a comma, and a provider
can read that comma as a word ("ten") or give it a strange sound.

The most likely way this happened: phrase mode cuts each phrase out of the whole-sentence recording when the provider
returns character timing. When the timing is missing or cannot be matched to the text, the app falls back to
generating the phrase on its own, punctuation included. Eleven v4 Turbo's timestamp support was never documented or
verified (see `elevenlabs.ts`), so this fallback may be what the owner heard.

## Seven texts, kept apart

| Concept | Where it lives | Changes? |
| --- | --- | --- |
| Original lesson text | `Lesson.sentences[].text`, phrases, tokens | Never. It is the single source of truth (4.6). |
| Displayed text | The same tokens, rendered by `JapaneseText` | Presentation only. |
| Contextual pronunciation | `Word.pronunciation` (katakana, from the language model) | Never; used to speak isolated words. |
| Speech request text | `SpeechRequest.text`: the lesson text of the unit, or a word's kana | Never rewritten by the client. |
| Provider input | `speechInput(text, language, utterance).text`, computed on the server | Derived deterministically. |
| Provider control markup | Built only inside a provider adapter from validated data (ElevenLabs `<break>`) | Never comes from lesson text. |
| Alignment and mapping | `SpeechInput.source` (provider character → lesson character), provider timing | Validated before use. |

## What is spoken decides the rules

Code: [`shared/audio/normalize.ts`](../../pwa/shared/audio/normalize.ts). Every request says what it is
(`SpeechRequest.utterance`). A request without an utterance is a complete sentence.

| Utterance | Used for | Kept | Removed or replaced |
| --- | --- | --- | --- |
| `sentence` | Whole sentences, translations | 、。？！ (`,` `.` `?` `!` become the Japanese forms), 「」『』, ・, 〜, %, punctuation inside numbers, dates, times and Latin words | Opening brackets, dashes and ellipses become a pause 、. Closing brackets, decorative symbols (※ ★ → ♪), emoji and Western quotation marks are removed. A trailing pause is dropped. Adjacent marks merge into the strongest one. |
| `phrase` | A phrase generated on its own (the fallback, or "Always generate phrases") | As sentence, inside the phrase. A final ？ or ！ is kept for intonation. | All punctuation at either edge, and every quotation mark. |
| `word` | A word's kana for Slow word, Spell and the whole word | Only punctuation inside numbers and Latin words | Everything else. |
| `verbatim` | Speech-lab comparisons only | Everything | Nothing. |

Examples, all covered by tests in `test/unit/speech-normalization.test.ts`:

| Lesson text | Utterance | Sent to the provider |
| --- | --- | --- |
| `日本銀行は、` | phrase | `日本銀行は` |
| `「金融緩和」を` | phrase | `金融緩和を` |
| `本当ですか？` | phrase | `本当ですか？` |
| `日銀は、「金融緩和」を続けると述べた。` | sentence | unchanged |
| `しかし,物価は上がった.` | sentence | `しかし、物価は上がった。` |
| `日本銀行（日銀）は利上げした。` | sentence | `日本銀行、日銀は利上げした。` |
| `しかし……物価は` | sentence | `しかし、物価は` |
| `金利は0.5%`, `午前10:30`, `2026/12/12`, `1,000円`, `U.S.の経済`, `COVID-19`, `−5度` | any | unchanged |
| `ドナルド・トランプ氏は` | sentence | unchanged |
| `（笑）` | word | `笑` |

Text in another language than Japanese (translations) is sent unchanged: its punctuation follows that language's
conventions, which providers handle.

### Deterministic rules, semantic decisions elsewhere

Whether a character is punctuation, and whether a period sits between two digits, are orthographic facts. That is a
well-defined formatting operation (principle 4.2). The rules never decide how anything is read or what it means.
An isolated word is spoken from the contextual pronunciation the lesson's language model wrote. It is never spoken
from its written form, which might be read in another way. Sentences and phrases go to the provider in their written
form with kanji, because rewriting them in kana would lose the context the provider uses for accent. The rules never
insert a character; they only remove characters or replace one punctuation mark with another.

### Known limits of the rules

- A middle dot is kept in sentences and phrases (`米・中・日`, `ドナルド・トランプ`). Whether a provider ever reads it
  aloud is unverified. It is removed from isolated words.
- A wave dash `〜` is kept, because in ranges (`3〜5%`) it is read as から and the provider has to say that. At a
  phrase edge it is removed.
- A slash between digits or Latin letters is kept (dates, `km/h`). Elsewhere it is kept inside sentences and removed
  at phrase edges.
- A parenthetical gets a pause before it and none after it. That is how the text is usually read aloud, but not
  always.

## Alignment is preserved

- **Explicit mapping.** `speechInput` returns `source`, the index of the lesson character behind every provider
  character. Tests check that it rises strictly and that a provider character differs from its source character only
  when a punctuation mark became its canonical form.
- **Spoken characters are invariant.** Normalization never adds, removes or reorders a letter, kana, kanji or digit.
  `sameSpokenCharacters` checks this across all the lab material and adversarial texts. Because of this invariant,
  the provider's character timing of its input maps onto the lesson's tokens with the existing matcher
  (`characterTimes`), which skips only punctuation, symbols and spaces. Removed punctuation is simply untimed. Words
  are never untimed.
- **Validation before use.** A recording's timing is used for highlighting, cutting phrases, cutting words and
  Continue only after `checkAlignment` (consistent lengths, finite and ordered times) and `unitTiming` (every word of
  the unit located) accept it. Otherwise timing is reported as unavailable. Nothing is estimated.
- **Provenance.** The server stores the provider input with the audio (`SpeechResult.input`, with the rules' version)
  whenever it differs from the request text. The stored alignment is the provider's alignment of that input.

## Cache identity

- The key includes `{ input, normalization: 1 }` **only when normalization changed the text**
  (`shared/audio/speech.ts`).
- A recording whose text the rules leave alone keeps the key it always had. That covers almost every sentence, every
  kana word and every unit of the mora techniques. Audio already on devices and on the server stays valid, including
  offline, and is not paid for again.
- A recording whose text the rules change gets a new key on the server and a new lookup identity on devices. Audio
  generated earlier from the raw text (for example `日本銀行は、` with its comma) is therefore never served for it again.
- Changing the rules means raising `normalizationVersion`. Every recording whose input then differs from its text gets
  a new key.

## Provider markup cannot come from lesson text

ElevenLabs interprets tags such as `<break time="1s" />` inside the text. Lesson text is generated by a language model,
so `ElevenLabsProvider.input` turns `<` and `>` in plain text into `＜` and `＞`. Break tags are produced only by the
server, for the mora-chant unit form, from kana that the request validation already checked. Gemini receives text and
a separate style instruction, never markup.

## Complete-sentence synthesis first

Wherever the provider gives timing, the app already preferred one recording per sentence:

- **Phrases** are cut from the sentence recording (phrase mode with "Cut from sentence", the default). That gives the
  prosody of the whole sentence and no isolated punctuation at all.
- **Slow word** (new) is cut from the *very slow* recording of the sentence, the same recording the Very slow control
  plays. The reading and accent are exactly those of the sentence. See `articulation.md`.
- **The whole word** after spelling is cut from the sentence recording at the learner's speed.

When timing is missing or does not match, the app falls back to generating the phrase or word on its own. That
request is now normalized as a phrase or word, so punctuation at its edges is never sent.

Whether cutting from the sentence actually sounds better than generating a phrase on its own, and whether cut
boundaries are clean in connected speech, can only be judged by listening.

## Speech lab: punctuation experiments

**Speech lab → Punctuation** lists every phrase of the current material sentence plus authored items. The items cover
complete sentences, quotations, questions (Japanese and ASCII marks, as a sentence and as a phrase), numbers (dates,
times, percentages, ranges, abbreviations), sentences ending in an ellipsis or dash, a trailing comma, parentheses,
middle dots and isolated words with punctuation. Each item shows its text and exactly what is sent. It can be heard:

- **As written**: verbatim, the old behaviour.
- **Normalized**: what the app now sends.
- **Cut from sentence**: for material phrases only. There is no fallback here: if timing cannot place the phrase,
  the lab says so instead.

For each variant the listener answers "Was punctuation spoken?" (yes/no) and rates naturalness 1–5. Ratings stay on
the device, export as JSON, and are summarized **per provider and model**, never pooled. Real-provider listening must
stay within an explicitly authorized test budget (the production limits are $1 a day and $5 a month).

## Remaining speech-quality uncertainties

1. Whether ElevenLabs v4 Turbo (the configured default) returns character timing at all. If it does not, every phrase
   is generated on its own. Normalization then matters most, and highlighting, Continue and phrase cutting are
   unavailable.
2. Whether v4 Turbo reads any of the kept marks aloud: 、 inside a phrase, 「」, ・, 〜, ？.
3. Whether phrases cut from the sentence recording sound natural at their boundaries, and whether a slow word cut from
   the very slow recording includes audible fragments of its neighbours.
4. Whether `apply_text_normalization: "auto"` reads numbers in context correctly (`30分`, `0.5%`, `2026年`).
