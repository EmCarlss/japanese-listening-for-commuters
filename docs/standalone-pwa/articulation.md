# Extremely slow word articulation

How the app lets a learner hear one word extremely slowly, why it is built this way, and what still has to be found
out by listening. Written for the product owner, a native-speaker evaluator and future agents. Status on 2026-12-12:
**implemented and verified with the mock voice only; no technique is approved for production.**

## What the learner gets (updated in phase 3)

There are three separate slowing controls in the transport, so the learner never has to guess what a button will play:

| Control | Plays | Acts on |
| --- | --- | --- |
| **Very slow** | The current phrase or sentence, very slow but intelligible | The unit |
| **Slow word** | The selected word slowly and continuously, keeping its unity as a word | The word named above the pair ("Word 5/14") |
| **Spell** | The word mora by mora (the technique below), a pause (700 ms by default), then the whole word naturally | The same word |

Tapping an obscured word while listening selects it and plays **Slow word** at once. Nothing is revealed: no kanji,
kana, romaji, definition or translation. While a word is sounding, a row of dots (one per mora) shows its rhythm; when
the timing is known, the dot for the sounding beat lights. If a sentence was playing, it stops (never overlaps), and the
main button offers **Continue** from that word. The pair's caption names the selected word, or else the word being
spoken, or else the unit's first word, and turns to the accent colour when the learner chose the word. Keyboard: `W`
slow word, `M` spell (`B` still works).

### Slow word

By default the word is **cut from the very slow recording of its own sentence**: the same recording the Very slow
control plays, usually already loaded. The reading, accent and devoicing are exactly those of the sentence, because
the provider spoke the word in context. The cut stops halfway into the gap to each neighbouring word. A voice that
cannot generate slow speech (Eleven v4 Turbo, v3) is slowed with pitch-preserving playback rate (0.65).

When the recording's timing cannot locate the word, the word's pronunciation is generated on its own at the slowest
speed instead, and so it is when the learner chooses "The word alone" in Settings. This works for older lessons too,
from the sentence or from their reading.

### Spell

Spell uses the configured mora technique (Settings → Slow word and spelling: mora clips by default, or mora chant) and
needs the word's **contextual pronunciation**. Older lessons (schema 1) have only an orthographic reading, so Spell
refuses their words with a message instead of guessing (`は` would be spelled ハ, `せい` as セ・イ). Slow word still
works for them.

The continuous slow-word techniques remain in the speech lab for comparison. Choosing "Slow word" there with **Use in
lessons** sets the Slow word control to "The word alone". Settings saved by the previous version with a slow-word
technique are migrated the same way, and Spell gets the default mora technique.

## What it rests on

The linguistic foundation is the word's **contextual pronunciation**, which the language model writes for every word in
the lesson (schema 2): katakana with ー for every long vowel as actually spoken, the particles は, へ and を as ワ, エ and
オ, ッ for a geminate, ン for the moraic nasal, and numbers as said in context. Examples from the authored material:

| Word | Reading (orthographic) | Pronunciation | Morae |
| --- | --- | --- | --- |
| 政策金利 | せいさくきんり | セーサクキンリ | セ・ー・サ・ク・キ・ン・リ |
| 日本銀行 | にっぽんぎんこう | ニッポンギンコー | ニ・ッ・ポ・ン・ギ・ン・コ・ー |
| 30分 | さんじゅっぷん | サンジュップン | サ・ン・ジュ・ッ・プ・ン |
| は (particle) | – | ワ | ワ |
| 毛糸 (two sounds) | けいと | ケイト | ケ・イ・ト |

Why the model and not code: whether えい is a long vowel (政策 セーサク) or two vowels across a morpheme boundary (毛糸
ケイト), whether は is the particle (ワ) or part of a word (はし), and how a number is read in context are semantic
decisions (principles 4.1 and 4.3). The validator only checks form: katakana, and the same number of morae as the
reading, which catches a dropped or added mora without judging pronunciation.

Once the pronunciation is established, everything else is deterministic (principle 4.2), in
[`shared/lesson/kana.ts`](../../pwa/shared/lesson/kana.ts) and [`shared/audio/articulation.ts`](../../pwa/shared/audio/articulation.ts):

- **Mora segmentation** follows fixed orthographic rules: small ゃゅょぁぃぅぇぉゎ join the kana before them (キョ, ティ,
  ファ); ッ, ン and ー are each a mora. Characters are never split one by one.
- **Articulation units** decide what each unit sounds like when spoken alone, because special morae cannot be:

| Mora | Mora policy (one unit per beat) | Syllable policy (heavy syllables) |
| --- | --- | --- |
| Combined kana (キョ, シャ) | one unit | one unit |
| Long vowel ー | the previous vowel spoken again: セ・エ | joined and held: セー |
| Geminate ッ | a **silent beat**: the closure is a silence | joined to the syllable before: ガッ |
| Moraic ン | spoken as ン | joined to the syllable before: キン |

The silent beat for ッ is deliberate: a geminate is a held closure, which for voiceless stops is silence. Speaking
"っ" alone is not possible, and a provider asked to would produce a glottal stop or skip it. The repeated vowel for ー
follows how morae are counted aloud (とうきょう as と・お・きょ・お); whether a learner finds that helpful or confusing
next to the spelling is one of the open questions.

## Four techniques

Built in [`src/lesson/articulation.ts`](../../pwa/src/lesson/articulation.ts) as plans of cached recordings and
silences, played by the same controller and engines as sentences.

| Technique | Slow part | Pauses | Engine | Cost profile |
| --- | --- | --- | --- | --- |
| **Mora clips** (default, provisional) | each unit generated on its own, in kana, at the voice's slow speed, trimmed to its spoken span by the provider's timing | exact, scheduled by the app; ッ as a 320 ms silent beat | Web Audio | each mora is generated once per voice and reused by every word: about 110 short recordings per voice in total |
| **Mora chant** | all units in one request; the server builds the provider's pause markup | provider: ElevenLabs `<break time="…s" />` on Multilingual v2 and Flash v2.5 only; Gemini units separated by 、 with a style instruction | Web Audio | one request per word; break tags may count as billed characters |
| **Slow word** | the whole word in kana at the slowest speed the voice generates | none inside the word | Web Audio | one short request per word |
| **Slow word, stretched** | slow word, further slowed to 75% with pitch-preserving playback rate | none inside the word | HTML audio | as slow word |

Then, for every technique, the **whole word**: cut from the sentence recording the learner has been hearing (free, and
exactly the contextual pronunciation) when the provider's timing locates it, otherwise generated from the pronunciation
on its own. A cut never reaches into the neighbouring words: it stops halfway into the gap. Without timing (Gemini) the
whole word is always generated, never estimated.

Older lessons (schema 1) have no pronunciation, only an orthographic reading. For them only Slow word is offered: from
the sentence recording, or from the reading. Splitting `は` or `せい` into morae would assert a pronunciation the
lesson never gave, so Spell refuses.

### Why mora clips is the provisional default

- It is the only technique whose pauses and silent beats the app controls exactly.
- It is the cheapest at scale: the mora inventory is finite and shared by every word.
- It matches the pattern the product brief describes (せ・い・さ・く・き・ん・り, then the word).
- Its known risk is the one the brief warns about: isolated morae lose coarticulation and pitch accent. The whole word
  that follows restores both, but only listening can say whether the slow part helps or misleads.

This is a reasoned starting point, not an evaluation result.

## Interaction and timing details

- **No overlap.** Every new request (another word, Play, Next) supersedes the current one: the sound stops at once,
  pending loads never start, and a sequence midway through its pauses stops at the next step. Verified by unit tests
  with fake engines and by an end-to-end test that samples the engines every frame during rapid taps (at most one
  sound at any time).
- **Loading.** All recordings of a plan are loaded and decoded before the first sound, so the pauses are the plan's own
  and not loading delays. At most two load at once, inside the server's concurrent-speech limit.
- **Beats.** For a single-recording slow part, beat times come from the provider's character timing mapped onto the
  kana; if the timing does not map, the beats are shown without animation rather than estimated.
- **Continue.** After interrupting a unit, Continue starts it again from the word's timing minus a short lead-in. Without
  timing the button says Replay and starts from the beginning.
- **Caching.** Each recording is an ordinary speech request: text (the kana actually spoken), language, provider, model,
  voice, speed and, for mora chant, the units and pause, all part of the content-addressed key with the resolved
  provider parameters. The same pronunciation is never paid for twice, on the server or on the device. Adding the
  units form did not change any existing key.

## Speech lab

**Speech lab → Word articulation** runs any word of the authored material through all six variants (four techniques,
mora and syllable policies for the two mora techniques) with the current voice. It shows the pronunciation, its morae
and both unit segmentations, lets the pauses (160/260/400 ms between units, 450/700/1000 ms before the whole word) and
the source of the whole word (cut or generated) be changed, and reports how many recordings each variant needs and the
time to first sound.

Each variant is rated 1–5 for **correctness** (is the pronunciation right, including long vowels, ッ and ン),
**naturalness** and **helpfulness** (does it help to recognize the word in the sentence), with a checkbox for ratings
by a native speaker. **Blind order** shuffles and anonymizes the variants until revealed. Ratings stay on the device
and export as JSON. **Use in lessons** sets the technique the player uses; Settings shows the same choice.

## Evaluation protocol (required before approval)

1. Authorize a small speech budget and configure the candidate voices on the server.
2. For each candidate voice, in the lab, rate all six variants blind on at least these words, which cover the hard
   cases: 政策金利 (long vowel, ン), 日本銀行 (ッ, long vowel), 30分 (ッ, ン, number), は (particle), エネルギー
   (katakana, long vowel), 示しました (inflection, devoicing), 研究 (combined kana, long vowel), 個人情報 (two long vowels).
3. Have a native speaker of Japanese rate at least the two best variants, marking the ratings as native.
4. Listen specifically for: a spoken "っ" or glottal stop instead of a silence; ー read as a dash or swallowed; ン
   distorted when alone; は read as "ha"; clicks at clip edges; the whole word cut too short or including a neighbour.
5. Approve one technique, unit policy and pause pair for production, or none, and record the decision in this file.

## Open questions

- Do isolated mora clips sound like Japanese being taught, or like disconnected phonemes?
- Is the repeated vowel (セ・エ) clearer than the held syllable (セー) for learners who read the word as せい?
- Does ElevenLabs honour break tags in Japanese reliably, and are they billed as characters? Are its single-kana clips
  stable, or do some come back in the wrong language or with trailing noise?
- Does Gemini read 、-separated kana as separate syllables, or merge them, or read the commas?
- Is a cut of the word from slow connected speech natural enough, or should the whole word be generated alone?
- Is ElevenLabs' minimum slow speed (0.7) slow enough for "slow word", and does a further 0.75 stretch sound acceptable?
- Is a slow word cut from the very slow sentence clean at its edges, or does it carry fragments of its neighbours?
  Is it more helpful than the word generated alone, which loses context but has clean edges?

### Linguistic caution (phase 3)

Spelling is deterministic in timing, not in correctness. Separately generated morae lose **coarticulation** and
**pitch accent**, and they cannot show **vowel devoicing**: in 示しました the i of し is normally devoiced, yet a
generated し alone is voiced. **Long vowels** (セ・エ versus セー), the **moraic nasal** alone (ン), the **geminate**
silence, and **combined kana** (キョ as one unit) are handled by explicit rules (above). Their pedagogical value is
unknown. **Context-dependent readings** are safe only because the units come from the lesson's contextual
pronunciation, which the language model wrote for this sentence. The orthographic reading is never used for that.
For these reasons the continuous Slow word, with its context and accent, is the first control offered on a tap. Spell
stays a second, deliberate request, and both remain provisional until a native speaker has rated them.
