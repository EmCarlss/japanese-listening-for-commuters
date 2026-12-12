# Listening-first learning: phase report

This report describes the original listening-first implementation. The subsequent lesson-control and word-assistance
changes are documented in [the production AI and UI update](production-ai-and-ui.md).

The standalone app's development phase of 2026-12-12, which turned the lesson player into a listening-first learning
method. Written for the product owner and future agents. Implementation details are in
[the architecture](architecture.md) (decisions 13–17); word articulation has [its own note](articulation.md); the
iterations behind the design are in [the experiment log](experiments.md) (entries 11–19).

## Status at a glance

| | Implemented | Verified with mocks | Verified with real providers | Needs human evaluation |
| --- | --- | --- | --- | --- |
| Listen → Read → Listen again cycle, obscured text, highlighting | ✓ | ✓ unit and end-to-end (Chromium, WebKit) | – (highlight timing needs a real voice with timestamps) | iPhone acceptance |
| Inline furigana, Japanese-first help, translation on second tap | ✓ | ✓ | – | iPhone acceptance |
| Lesson schema 2 (lemma, pronunciation, part of speech, simple Japanese definition) | ✓ | ✓ schema, prompts, validation, repair and fallback with fake API responses | **No**: no real lesson was generated in this phase | quality of definitions and pronunciations, by a native speaker or teacher |
| Word articulation (four techniques, two unit policies) | ✓ | ✓ plans, sequencing, no overlap, caching | **No**: no real voice was called | **required** before a technique is approved |
| Units form for providers (ElevenLabs break tags, Gemini separated units) | ✓ | ✓ against documented request shapes | **No** | lab listening |
| Difficult-word collection, export and import | ✓ | ✓ | n/a | iPhone acceptance |
| Phone, tablet and desktop presentations; keyboard | ✓ | ✓ including resize during playback | n/a | iPhone acceptance |
| Bounded server audio cache | ✓ | ✓ | n/a | – |

No real language or speech provider was called: no paid test budget was authorized, and the production spending
limits and credentials were not touched. Nothing was deployed.

## The learning workflow

1. **Listen.** A new sentence appears as word-shaped silhouettes: its length, its words and their boundaries are
   visible, its characters are not. *Play* highlights each word as it is spoken, from the provider's timing and the
   audio clock; the highlighted word stays obscured. Tapping a hidden word, or *Word*, plays it extremely slowly (its
   morae, a pause, then the whole word) and reveals nothing. A cycle indicator above the sentence reads
   *Listen — Read — Listen again — Next*.
2. **Read and understand.** *Read* reveals the sentence in place; no word moves. Tapping a word shows its reading
   directly above it and a short, simple Japanese definition with readings for its kanji. Tapping it again shows its
   meaning in the support language and adds it to the difficult words. A third tap closes it. The sentence translation
   and spoken translation are offered in reading only.
3. **Listen again.** *Listen* obscures the sentence again; the indicator says *Listen again*. After the learner has
   listened again, *Next* is gently suggested.
4. **Next sentence**, which starts in listening.

Nothing is enforced. Phrase mode applies the same cycle phrase by phrase inside the whole, stable sentence.

## Before and after

| Before (2026-12-11) | After (2026-12-12) |
| --- | --- |
| ![Before: listen-first mode hid the text entirely](screenshots/before/light-07b-player-listen-first.png) | ![After: the sentence as silhouettes while listening, the spoken word lit](screenshots/light-player-02-listen-highlight.png) |
| Listening hid everything: no length, no words, no sense of where speech was. | Silhouettes keep every word in place; the spoken word is lit and stays unreadable. |
| ![Before: the reading appeared in a card below the sentence](screenshots/before/light-04-player-word-meaning.png) | ![After: furigana above the word, a simple Japanese definition below](screenshots/light-player-05-read-japanese-help.png) |
| Tapping a word put its reading, romaji and English meaning together in a card under the sentence (inline furigana only with the Furigana aid selected). | The first tap gives the reading above the word and a Japanese definition; no English, no romaji. |
| ![Before: sentence and translation](screenshots/before/light-07-player-sentence-translation.png) | ![After: the meaning on the second tap, collected as a difficult word](screenshots/light-player-06-read-meaning.png) |
| The meaning came with the first tap. | The meaning comes only on the second tap, and the word is collected. |

More: [word heard slowly](screenshots/light-player-03-word-slowly.png), [listening again](screenshots/light-player-09-listen-again.png),
[dark appearance](screenshots/dark-player-06-read-meaning.png), [desktop listening](screenshots/dark-desktop-1512-02-listen-highlight.png),
[desktop reading](screenshots/light-desktop-1512-06-read-meaning.png), [desktop library](screenshots/light-desktop-1280-library.png),
[tablet](screenshots/light-tablet-05-read-japanese-help.png), [narrow phone](screenshots/light-narrow-04-read.png),
[difficult words](screenshots/light-14-difficult-words.png), [speech lab](screenshots/light-16-lab-articulation.png),
[blur veil](screenshots/light-12-player-blur-veil.png). Every screen and state is in [screenshots](screenshots) at
iPhone 14 Pro, 360 pt, 820 pt, 1280 px and 1512 px, light and dark; earlier versions are in
[screenshots/before](screenshots/before).

## Decisions

### Pedagogy

- **One stable layout for the whole cycle.** The sentence never changes shape between listening and reading, phrase
  and sentence, or when a reading appears: the learner's spatial memory of where a word was is part of recognizing it.
- **Silhouettes over blur** for the hidden text: they show word boundaries and leak nothing. Blur stays available.
- **Japanese before translation, by design rather than by restriction.** The first deliberate request stays in
  Japanese; the support language takes a second, deliberate request. Revealing a translation is also the only act that
  marks a word as difficult, so the collection reflects real need rather than curiosity.
- **Help is remembered within a sentence** (returning to a word shows what it reached) and forgotten on the next
  sentence, which starts in listening.
- **The Word button names its target** by position (the selected word, else the word being spoken, else the unit's
  first word), so it never acts on a word the learner cannot identify. After it interrupts a sentence, *Continue*
  resumes from that word: hearing the word slowly, then in context, is the point.

### Architecture

- Learning state is one pure reducer; playback is one controller; both are independent of layout. Phone, tablet and
  desktop are CSS placements of one tree.
- Word articulation is a new plan type played by the existing controller and engines, made only of ordinary cached
  speech requests and silences.
- The linguistic decisions (lemma, pronunciation, definition) are the model's, made with the lesson. Code segments and
  converts what the model established, validates form, and assigns identities.
- No new service, database, timer or dependency. The only new server behaviour is the units form and the cache bound.

## Changes to the lesson schema (version 2)

Per word, all generated with the lesson and validated:

| Field | Example (示しました) | Validation |
| --- | --- | --- |
| `lemma` | 示す | required, kept with its reading |
| `lemmaReading` | しめす | hiragana |
| `pronunciation` | シメシマシタ | katakana with ー; same mora count as the reading |
| `pos` | verb | one of 17 parts of speech |
| `definition` | はっきり伝[つた]えました。 → segments | every kanji, digit or Latin run has a hiragana reading; ≤ 60 characters |

Per lesson: `schemaVersion: 2`, `learnerLevel` (beginner, intermediate or advanced definitions), and
`provenance.omittedAids` when aids were left out after repair. The prompt version is `pwa-2026-12-12.1`.

**Cost.** About 60 more output tokens per word. The worst-case output budget rises from 1,800 to 2,900 tokens per
sentence: for a ten-sentence lesson on the default writer model ($10 per million output tokens), the most that can be
reserved for writing rises from about $0.21 to $0.32. Preparing everything at once was chosen over generating help per
click: per-click calls would cost about the same after 15–20 clicks, add one to three seconds per click, fail offline
and could drift from the lesson's own text.

## Difficult words: identity and persistence

- One item per lexical identity, `lemma:<lemma>|<reading>`, decided from the model's lemma and lemma reading;
  inflected forms are one item; different readings of a spelling are different items; kana spellings carry the kanji
  lemma that identifies their meaning. Each occurrence is a separate context (lesson, sentence, position, surface,
  contextual reading, definition, translation), so different senses are kept apart within an item.
- Older lessons' words are identified by surface form and reading and never merged with lemma items.
- Counts: encounters (distinct occurrences), slow listens, Japanese explanations and translations; first and last
  seen; FSRS-shaped review fields for a future scheduler.
- IndexedDB, written in single transactions. Export and import as JSON, idempotent.
- Stated in the app: stored only in this browser, lost if its data is cleared, not synchronized.

## Phone and desktop

- **Phone:** controls in two rows at the bottom (Listen/Read with Phrase/Sentence; Previous, Very slow, Play, Word,
  Next), unit actions above them, the explanation as a compact card in a constant reserve under the sentence. Short
  sentences are set large; long ones step down in size so that four lines and a card fit at the installed app's height.
- **Tablet:** the phone layout with larger type, the sentence resting just above its explanation on tall screens.
- **Desktop:** navigation rail, a focused centre with large type, an assistance column (explanations while reading;
  guidance and shortcuts while listening, never Japanese), keyboard shortcuts Space, ← →, L, B, R, S, T and Esc.

## Automated tests

- **Unit and server tests (Vitest), 147 passing:** mora segmentation, articulation units under both policies, the
  annotated-definition parser, aid validation and the last-attempt fallback, generator repair with aids, the strict
  schema, the learning reducer (cycle and progressive help), articulation plans for every technique, controller
  sequencing, superseding and resume, vocabulary identity, merging and export, preference migration, the units form
  for each provider, the unchanged cache keys, and cache eviction across restarts.
- **End-to-end tests (Playwright), 39 passing in Chromium (Pixel 7) and WebKit (iPhone 14 Pro), 1 skipped** (offline
  service-worker control exists only in Chromium): a new sentence starts obscured and exposes no Japanese to assistive
  technology or tooltips; highlighting keeps the spoken word obscured; tapping a hidden word articulates it and reveals
  nothing; reading reveals the text; the first tap gives only furigana and Japanese help, the second the translation;
  readings and stage switches move no word; translations collect the word once and it survives a reload; the same word
  in two lessons is one item; resizing between phone and desktop keeps position, open word and playback; desktop
  shortcuts; rapid taps never play two sounds at once; an older lesson still works without invented definitions;
  sign-in, spending controls, offline use and the speech lab as before.
- All with mock providers.

## Performance

Headless desktop engines on the development Mac with the mock voice, not an iPhone. Medians; full numbers in
[the experiment log](experiments.md#19-responsiveness-of-the-learning-interactions).

| | Chromium | WebKit |
| --- | --- | --- |
| Listen ↔ read, painted | 14 ms | 24 ms |
| First tap → furigana and definition painted | 10 ms | 19 ms |
| Second tap → translation painted | 25 ms | 50 ms |
| Difficult word stored | 2 ms | 4 ms |
| Cached word articulation → first sound scheduled | 1 ms | 3 ms |
| Highlight lag behind the audio clock | 6 ms | 11 ms |

## Infrastructure and cost

- Same single Railway service and instance; no new services, databases or always-on processes; no timers, so the
  service can still sleep. Tekisei and the Railway plan are untouched.
- The server's audio cache is now bounded (`AUDIO_CACHE_MAX_MB`, default 500 MB) with least-recently-used eviction after
  writes. The SQLite volume, cost ledger, spending limits, kill switch and sign-in are unchanged.
- Speech cost of articulation with mora clips is close to zero after warm-up: each mora is generated once per voice
  (about 110 one- or two-character requests in total) and the whole word is usually cut from the sentence recording.
  Mora chant costs one request per word, plus any characters ElevenLabs bills for break tags.
- Lesson generation costs about 50% more output tokens (see the schema section).

## Compatibility

- Lessons saved before this phase open and play. Their words show furigana and meanings; the explanation says the
  lesson predates Japanese explanations; their articulation is the continuous slow word from the reading. Their
  difficult words are identified by surface form.
- Preferences migrate: the reading aid becomes the reading guide (furigana unless romaji was chosen), the text
  display becomes the highlight switch.
- IndexedDB upgrades from version 1 to 2 by adding a store; nothing is rewritten. From this version on, an open tab
  closes its connection when a newer version needs to upgrade. A tab still running the previous version (for example a
  second desktop browser tab) blocks the upgrade until it is closed; the installed iPhone app runs a single instance.
- Existing audio cache keys and the catalog version are unchanged, so saved audio is still found offline.
- Clients from before this version can still create lessons.

## Known limitations

- Nothing here has met a real voice or a real lesson: definition quality, pronunciation accuracy, highlight accuracy
  and articulation quality are unverified.
- First articulation of a new word with a real voice waits for up to one short recording per mora (two at a time).
- On screens shorter than the installed iPhone app (for example Safari with toolbars), a four-line sentence with an
  open card needs a scroll; the selected word is scrolled clear of the card automatically.
- Furigana of adjacent words with long readings can overlap horizontally; not seen in the authored material.
- The blur veil, if chosen, leaks more than the silhouettes.
- The vocabulary is per browser and per device; the interface is in English and Swedish only.
- The authored mock material (now with definitions and pronunciations) still needs native-speaker review.

## Remaining evaluations

**Listening (required):** rate the articulation variants blind for each candidate voice, with a native speaker, using
the protocol in [articulation.md](articulation.md#evaluation-protocol-required-before-approval), and record an approved
technique or none.

**Reading:** a native speaker or teacher reviews generated definitions and pronunciations on real lessons at each
learner level.

**iPhone acceptance:** the updated checklist in [acceptance.md](acceptance.md): obscured text and long-press, highlight
timing with a real voice, articulation and no overlap, the read stage and furigana, the words collection across app
restarts, rotation during playback, older lessons, and first-play latency of a new word.
