# Phase 3 report: adaptive learning, multimodal foundations, long-term retention

This is the historical phase 3 report. The later one-tap word assistance and stage navigation are documented in
[the production AI and UI update](production-ai-and-ui.md). Review, practice and ratings were redesigned on
2026-12-13: see [the adaptive review report](adaptive-review.md).

Product owner's brief: "Japanese Listening — Phase 3" (2026-12-12). Branch `standalone-pwa`. **Nothing was deployed.**
**No real language, speech or image provider was called**: no test budget was authorized, and the production limits
($1 a day, $5 a month) were not touched. Every result below comes from automated tests with mock providers, from
headless browsers on the development Mac, and from rendered screenshots. Nothing was measured on an iPhone, and nothing
was heard or read by a person.

## Status at a glance

| Area | Implemented | Verified with mocks | Verified with real providers | Verified by people | Not implemented |
| --- | --- | --- | --- | --- | --- |
| A. Speech normalization and alignment | ✓ | ✓ | – | – | |
| A. Punctuation lab (per provider/model) | ✓ | ✓ | – | – | |
| A. Slow word / Spell / one word while listening | ✓ | ✓ | – | – | |
| B. Lexemes, senses, dimensions, evidence, migration | ✓ | ✓ | n/a | – | |
| B. Meaning comparison (LLM) | ✓ | ✓ (mock) | – | – | |
| B. Kanji analysis (KANJIDIC2/KRADFILE) | ✓ | ✓ | n/a | – | Semantic/phonetic components, etymology, mnemonics |
| C. FSRS reviews, five activities, kanji checks | ✓ | ✓ | n/a | – | Objective recognition tests |
| C. Review moments, practice check | ✓ | ✓ | n/a | – | |
| C. Practice material with sense-verified coverage | ✓ | ✓ (mock writer, mock lemma-only check) | – | – | Review words in news; deliberate introduction of new senses |
| D. Visual plan, image interface, storage, disclosure, removal | ✓ | ✓ (mock planner and images) | – (no provider authorized) | – | A real image provider; word-picture button |
| D. Retention figures and image comparison | ✓ | ✓ | n/a | – | Studies beyond the image comparison |

## Commits

| Milestone | Commit |
| --- | --- |
| A: speech normalization, Slow word and Spell, one word while listening | `3b83b2451866db2bde3449ba7a43d2582847e3c2` |
| B: learner model, kanji analysis | `49cdb0519934b1a7708ae180e0978f5624d0d88d` |
| C: FSRS reviews, practice material | `3416e0c8d8bf6c0e1cad854c1542dbfc173a98ac` |
| D: images, retention figures, this report | `2cc3df86b9ed9187d817d6f60948c8cfcf6717a2` (this table was then filled in by one documentation commit) |

## Milestone A: speech correctness and interaction

**Normalization** ([`speech-normalization.md`](speech-normalization.md)). The server derives the provider text from the
lesson text by what is spoken:

- **Sentences** keep 、。？！ (Western forms become Japanese ones), 「」 and ・. Opening brackets, dashes and ellipses
  become a pause. Closing brackets, decorative symbols and stray quotes go.
- **Phrases generated on their own** lose all edge punctuation except a final ？ or ！.
- **Isolated words** keep only punctuation inside numbers and Latin words.
- **Always preserved:** decimals, times, dates, thousands separators, %, U.S., COVID-19, −5, ranges with 〜.
- **Never changed:** spoken characters. They reach the provider unchanged and in order (tested over all material), so
  timing maps unchanged. Each provider character has an explicit source index.
- **Cache keys** include the normalized input only when it differs from the text. Existing audio keeps its key and its
  offline availability. Audio made from raw text that the rules change is never served again (version
  `normalizationVersion = 1`).
- **ElevenLabs:** angle brackets in lesson text are sent full-width, so lesson text can never become markup.

The most likely cause of the reported problem: Eleven v4 Turbo's timestamp support was never verified. Without
timestamps, phrases fell back to being generated on their own, edge punctuation included.

**Complete-sentence synthesis.** This was already the default for phrases where timing exists. **Slow word** is now
cut from the *very slow* sentence recording, and the whole word after spelling from the sentence recording. Phrases
and words generated on their own remain as fallbacks, now normalized.

**Interaction** ([`articulation.md`](articulation.md)):

- The transport has **Previous · Very slow · Play · [Slow word · Spell under "Word 5/14"] · Next**.
- Tapping a hidden word selects it (ring) and plays Slow word. Its card offers *Show word* (in place, alone),
  *Reading*, *Definition* and the support language, each on request and independently, and closes to conceal it.
- Spell refuses words without a contextual pronunciation (older lessons).
- Keyboard: W slow word, M spell, H show or hide the word, Esc.
- With the definition or meaning open, the reserve grows so the card never covers the selected word.

## Milestone B: the learner model

[`learning-model.md`](learning-model.md).

- **Identity:**
  - Lexeme = the model's lemma and lemma reading. Inflections are one lexeme; homographs with different readings and
    homophones are apart.
  - A **sense** merges only on identical meaning or a semantic assessment the learner requests: one bounded LLM call
    whose answer must partition the senses exactly. Over-splitting is the safe error.
- **Five dimensions** (listening, connected speech, reading, pronunciation, meaning), each with its own evidence and
  review card.
- **Evidence:**
  - Append-only events, written in the same transaction as the occurrence.
  - Observations are weighed by kind and stage (table in the doc) and count once per occurrence. They only make a
    difficulty *possible*; retrieval confirms it.
  - Unit repeats are never attributed to words; kanji evidence is separate.
  - Removing a word discounts earlier observations.
- **States** are words, not percentages: unknown, possible difficulty, difficult, learning, recalled recently, plus
  due.
- **Words screen:**
  - Filters: Difficult, Listening, Reading, Pronunciation, Meaning, Due, Recent, Repeatedly difficult.
  - Each entry shows the evidence behind it, offers *Compare meanings*, and can be removed or forgotten.
  - Export and import cover everything.
- **Migration:**
  - IndexedDB 2 → 3 runs inside the upgrade transaction (tested on a real version 2 database).
  - Version 1 totals are kept as dated-less `legacy` totals; **no events are invented**.
  - Version 1 exports still import.
- **Kanji** ([`kanji.md`](kanji.md)):
  - Data: KANJIDIC2 and KRADFILE, © EDRDG, CC BY-SA 4.0. 2,999 jōyō and jinmeiyō kanji, 136 KB compressed, precached.
  - Shown: meanings, readings, the reading in this word (only where the lesson placed it), radical, and visible
    components (labelled as not etymology).
  - Kanji shared by several difficult words are offered as **hypotheses**.
  - Attribution appears on every display and in Settings → Data sources. There is an update script and a monthly
    update procedure.

## Milestone C: active recall and personalized content

**Reviews** ([`review.md`](review.md)):

- **Scheduler:** ts-fsrs 6.0.1 (MIT), default parameters, no fuzz, one card per sense and dimension.
- **Activities** (silent recall, then self-rating Again/Hard/Good/Easy): auditory recognition, connected speech
  (preferring a sentence without observed difficulty, marked "New context"), orthographic recognition, pronunciation
  retrieval, meaning recall, and kanji checks.
- **Help before the answer** caps a success at Hard and marks it assisted. *Tomorrow* postpones without evidence.
- **Where reviews appear:**
  - a full session (rail, library);
  - a three-item review offered at most once per sitting after five sentences;
  - a check after practice material.

**Practice material** ([`practice.md`](practice.md)):

- **Kinds:** story, review sentences, listening, reading and kanji, mixed. An optional theme.
- **Review words:** 10–20, chosen on the device with a transparent score. The reasons are shown.
- **Sent to the model:** only those words, each with up to two contexts already met.
- **Prompt:** asks for 80–90% coverage only where natural, a new context with the same meaning, easier surrounding
  vocabulary, and fiction or general knowledge, never news.
- **Verification:** uses are found by lemma and reading (so inflected forms count), and every use's sense is checked
  by a language model. A merely present written form never counts.
- **Revision:** at most one, within the repair budget, keeping the better version.
- **Report:** included, wrong sense and missed words, coverage, and difficulty proxies. Labelled **Practice ·
  Fiction**. Review words are never put into news.

## Milestone D: multimodal foundations

**Images** ([`visuals.md`](visuals.md)):

- **Off by default.** *Prepare images* asks for a visual plan: one bounded call judging which sentences an image would
  help, with neutral scene descriptions, groups sharing one image, and candidate concrete words.
- **Generation:** on demand per helpful sentence, behind a provider-independent interface. **Only a labelled mock
  provider exists.** Without an image provider, no plan is made either.
- **Storage:** images stay on the device only; the server stores none.
- **Disclosure:** each image is captioned ("Illustration, generated. Not a photograph of real events." / "Mock
  illustration").
- **Progressive removal:** shown during first listening only and withdrawn after reading. *Show image* and *Hide
  image* are available.
- **Optional comparison:** withholds images from half the helpful sentences, assigned by hash, and records each
  condition.

**Retention** ([`evaluation.md`](evaluation.md)):

- *Words → Retention so far* shows unaided recall by interval since first met (1–6, 7–29, 30+ days), new versus
  familiar contexts, and with versus without image. It also counts translations revealed.
- Assisted reviews are excluded, no rate is shown under 5 reviews, and the figures are stated as observational.

## Infrastructure and cost

- **Unchanged:** one Railway service and instance, the SQLite volume, authentication, the spending limits, and sleep
  mode. There are no timers or workers.
- **Audio cache:** the default is now the owner's 200 MB.
- **Images:** the server stores none.
- **New server routes:**
  - `POST /api/learner/senses`: meaning comparison (ledger kind `semantic`).
  - `POST /api/visuals/plan`: visual plan (`semantic`).
  - `POST /api/visuals/image`: image (`image`; mock only).
  - All three are under the existing reservations and AI switch.
- **New setting:** `OPENAI_SEMANTIC_MODEL` (defaults to the lesson model).
- **Worst-case reservations, 10 sentences, one repair** (computed by the estimator): topic $0.74, news $0.91, practice
  with 20 words $0.80. The real cost is usually far lower. With the $1 daily limit, a second 10-sentence lesson starts
  only after the first has settled.
- **Per-call costs:**
  - Meaning comparison: about $0.006.
  - Visual plan: about $0.01.
  - Speech: unchanged, except that edge-punctuation phrases get new keys once.
- **Download size:** 157 KB of JavaScript (gzip), up from 126 KB before this phase. The increase comes from ts-fsrs and
  the new screens. It is precached by the service worker, so it is downloaded once per version. The kanji data (136 KB)
  loads only when an analysis is opened.

## Data migrations and compatibility

- IndexedDB 2 → 3 converts the collection to lexemes; 3 → 4 adds `visuals`. Lessons, audio and positions are
  untouched.
- Lessons from before schema 2 still play. Slow word works for them; Spell refuses them honestly.
- Preferences: a stored slow-word technique becomes the Slow word source, and Spell gets mora clips.
- Speech cache keys and device lookups are unchanged for every recording whose text the rules leave alone.
- Older servers without `visuals` in the catalog are handled (images unavailable).

## Mobile and desktop

Both layouts come from one tree, with state preserved on resize (tested).

- **Phone (iPhone 14 Pro first):** the six-button transport fits at 360 px with 48 px discs. The word card sits in the
  reserve, review controls are one-handed, and images are at most 20% of the height.
- **Desktop:** the rail adds **Review**. The assistance column holds the word card. Keyboard: W, M, H, L, R, S, T, ←
  →, Space, Esc. The kanji analysis opens as a sheet.
- **Before:** `screenshots/before-phase3/` (12 images from `fcf6442`).
- **After:** `screenshots/` holds 5 sizes × 2 themes, including:
  - `*-03b-listen-show-word` and `*-03c-listen-word-help`;
  - `*-06b-kanji`, `*-14-difficult-words`, `*-15b-new-practice`;
  - `*-18-review-prompt`, `*-19-review-answer`, `*-12b-listen-image`;
  - `*-16b-lab-punctuation`.

Problems found in screenshots and end-to-end tests, and fixed, are logged in `experiments.md` §20–23. Among them:

- a word card clipping its definition;
- an image collapsed to zero height;
- an image scrolled out of view;
- a race in the image comparison;
- removal not removing a word.

## Tests and performance

- **Unit (Vitest):** 226 tests in 15 files, all passing.
- **End to end (Playwright, Chromium and WebKit):** 66 tests in 5 files. 65 pass; 1 is skipped by design (the
  offline test runs in Chromium only).
- **Screenshots:** 10 tests, passing. Type checks are clean.

Medians, headless, mock voice, **not an iPhone** (Chromium / WebKit):

| Interaction | Chromium | WebKit |
| --- | --- | --- |
| Show word while listening → painted | 22 ms | 39 ms |
| Cached Slow word: tap → sound scheduled | 1 ms | 2 ms |
| Cached Spell: tap → sound scheduled | 1 ms | 3 ms |
| Observation stored (lexeme + event, one transaction) | 2 ms | 4 ms |
| Listen ↔ read | 14 ms | 24 ms |
| First tap → furigana and definition | 11 ms | 21 ms |
| Second tap → translation | 25 ms | 48 ms |
| Highlight lag behind the audio clock | 6 ms | 11 ms |

## Remaining human evaluations and uncertainties

1. **Speech, per provider and model** (Speech lab → Punctuation):
   - Is punctuation still read aloud by Eleven v4 Turbo?
   - Does v4 Turbo return timestamps?
   - Are cut phrases and the slow word clean at their edges?
2. **Slow word and Spell:** native-speaker ratings of all techniques (`articulation.md`), including devoicing, pitch
   accent and coarticulation. No technique is approved.
3. **Real lessons:**
   - definitions and pronunciations;
   - practice stories (naturalness, level, interest, real coverage, and the sense check's accuracy);
   - meaning comparisons (spot checks by a reader of Japanese).
4. **Whether the states match the learner's own sense** of what is hard, and whether review load is sustainable.
5. **Images:** none can be judged until a provider is authorized.
6. **Retention:** only months of use, preferably with the image comparison on, can show anything, and only for this
   learner.

## Physical iPhone acceptance

The full list is in [`acceptance.md`](acceptance.md), sections *Learning flow*, *Learner model, review and practice*,
*Images* and *Punctuation in speech*. Most important:

- one-handed use of the six-button transport and the word card;
- that only the selected word is ever readable while listening;
- the review flow;
- kanji components rendering (⺡, 𠆢, 𠂉);
- the IndexedDB upgrade of an existing installation keeping its words, which needs a check on the owner's own phone
  after deployment, since the upgrade converts real data.

## Deferred, and why

- **A real image provider:** no authorization or budget.
- **A word-picture button:** depends on a provider.
- **Objective recognition tests** (multiple choice): self-assessment was enough for silent commuting use. Objective
  tests need distractors chosen semantically, which is an LLM task with its own cost.
- **Review words inside news lessons:** factual integrity comes first. They are used only in practice material.
- **Deliberately introducing other senses** of known words in practice: not needed before real senses exist in the
  data.
- **Semantic and phonetic components, etymology, mnemonics:** no verified licensed source.
- **Word-frequency weighting:** no licensed list is bundled.
- **Synchronization and multiple users:** not requested now. Identities, append-only evidence and deterministic merging
  are ready for them.
