# Standalone PWA: architecture and decisions

This records how the standalone app is built and why. It is written for the product owner and for future agents.
Code lives in [`pwa/`](../../pwa); the Skybridge plugin at the repository root is unchanged.

## Shape

```
 iPhone home-screen app (React)                       Node server (node:http, one process)
 ┌──────────────────────────────────┐                ┌─────────────────────────────────────────┐
 │ Screens: library, new lesson,     │  same-origin   │ Auth: scrypt password, sessions, limits │
 │ player, speech lab, settings      │  HTTPS + cookie│ Usage ledger: reserve → settle (SQLite) │
 │                                   │ ─────────────▶ │ Lessons: research → write → validate    │──▶ OpenAI Responses
 │ Playback: plan → controller →     │                │ Speech: catalog → cache → provider      │──▶ ElevenLabs / Gemini
 │   Web Audio | HTML audio engine   │ ◀───────────── │ Audio store: bounded, content-addressed │
 │ IndexedDB: lessons, audio, index, │   JSON, audio  │ Static files: built app, service worker │
 │   vocabulary (difficult words)    │                │                                         │
 │ Service worker: app shell         │                └─────────────────────────────────────────┘
 └──────────────────────────────────┘                        durable volume: app.sqlite, audio/
```

The client never sees a provider key and never calls a provider. Every request that can cost money passes through
the server's validation, authorization and usage ledger.

## Decisions

### 1. A separate app beside the plugin, with adapted copies of the deterministic core

`pwa/` is a self-contained package on the `standalone-pwa` branch. Railway can run it as its own service with the
root directory `pwa`, so the plugin service is unaffected. The plugin's deterministic modules were **copied and
adapted** rather than imported across packages: the lesson model and navigation, reading alignment and validation,
date windows, the support-language list and the lesson-writing rules. Cross-package imports would have coupled the two
builds and broken Railway's root-directory isolation, and the standalone versions already diverge (lesson identity,
provenance, new content sources, nullable Structured Output fields, grounded sources). The provenance of each adapted
file is stated at its top.

### 2. A deliberately small stack

- **Client:** React 19, TypeScript and Vite, as in the plugin. No router or state library: a 60-line history router
  and React state cover five screens. Icons from `lucide-react`. No CSS framework: a hand-written design system.
- **Server:** plain `node:http` with a 200-line routing and security layer. A framework would add a dependency for
  about fifteen routes; owning the layer keeps security headers and body limits explicit.
- **TypeScript without a build step on the server.** Node 22.12+ strips types (`--experimental-strip-types`), verified
  on Node 22.12 and 24.22. The server's code is the source.
- **SQLite built into Node** (`node:sqlite`) for the only server state that must survive restarts. No database
  service, no ORM. Runtime dependencies in total: `react`, `react-dom`, `zod`, `lucide-react`.

### 3. Lessons live on the device; the server keeps only what cost control and security need

Lessons, positions, generated audio, the learner's vocabulary and evaluation ratings are stored in IndexedDB. The server stores sessions (as
hashes), sign-in attempts (hashed addresses, kept a day), the usage ledger, lesson jobs (results kept 24 hours so a
dropped connection can still collect a lesson) and a content-addressed audio cache that avoids paying twice for
identical speech. There is no central lesson database, as requested.

### 4. Private access

- One owner. The password is stored as an scrypt hash (N=2^15, r=8, p=3) in `OWNER_PASSWORD_HASH`; parameters are
  encoded in the hash so they can be raised later.
- Sessions are random 256-bit tokens; SQLite stores only their SHA-256. Cookies are `HttpOnly`, `SameSite=Strict`,
  `Path=/`, and in production `Secure` with the `__Host-` prefix. Sessions slide for 90 days so the installed app does
  not ask for the password on a train.
- CSRF: every state-changing endpoint requires `Origin` to equal `PUBLIC_ORIGIN` (and rejects cross-site
  `Sec-Fetch-Site`), and requires `application/json`, which forces a CORS preflight for cross-origin pages. Together
  with `SameSite=Strict` this follows OWASP's origin-verification guidance without a token round trip.
- Sign-in attempts are rate limited durably: 5 failures per client per 15 minutes and 20 globally per hour, because a
  single-account app is attacked by changing addresses. A global lock can delay the owner; that trade-off is
  acceptable for a private app.
- Every route declares `auth` and `mutation` explicitly; a test calls every protected route without a session.
- Responses carry a strict Content Security Policy (`default-src 'self'`, no inline script), `frame-ancestors 'none'`,
  `nosniff`, `no-referrer`, a restrictive `Permissions-Policy` and, in production, HSTS.

### 5. Cost control that survives restarts, retries and races

The [usage ledger](../../pwa/server/usage/ledger.ts) reserves each request's **worst-case** cost inside one
`BEGIN IMMEDIATE` SQLite transaction that also checks the daily limit, the monthly limit, the daily lesson count and
the number of requests already in flight. Reservations count until settled with the actual cost from the provider's
usage report. Consequences:

- Concurrent or duplicated requests cannot spend past a limit: the second reservation sees the first.
- A restart cannot reset usage: the ledger is on the durable volume, and reservations left by a crash are marked
  *abandoned* at startup and keep counting at their reserved amount.
- A failed request is charged at its reservation unless the provider certainly did not charge (authentication and
  validation errors), so a flaky network cannot hide spending.
- Without an explicit durable `DATA_DIR` in production, AI generation refuses to run instead of running unaccounted.
- Lesson creation is idempotent: the client sends a UUID per lesson; repeating it returns the same job; reusing it
  for different settings is refused. Identical speech is generated once: concurrent identical requests share one
  provider call, and later ones are free cache hits.
- `AI_GENERATION_ENABLED=false` (hard) or the owner switch in Settings stops all paid requests while saved lessons and
  cached audio keep working.

Prices are a configurable table read from the providers' pricing pages on 2026-12-11, with Google's announced
2027-01-01 increase scheduled. An unknown price blocks the request rather than guessing.

### 6. Lesson generation: research and writing are separate calls

```
news  ─▶ research (web_search, json_schema)  ─▶ grounding  ─▶ write (json_schema, no tools) ─▶ validate ─▶ lesson
topic ───────────────────────────────────────────────────────▶ write ──────────────────────────▶ validate ─▶ lesson
                                                                     ▲                          │
                                                                     └──── one repair with ─────┘
                                                                           every problem listed
```

- **Why two calls.** OpenAI documents web search and Structured Outputs separately and does not state that they can be
  combined in one request; keeping search out of the writing call also keeps the writer's input to vetted data. The
  research call asks for a structured brief (confirmed facts, unconfirmed claims, event date, sources with publication
  dates) as JSON text and validates it locally. `OPENAI_RESEARCH_FORMAT=json` can request a strict schema in the
  research call only after that combination is verified live.
- **Grounding.** Web search returns no publication dates, so the model reports them from the pages. Deterministic
  checks then keep only sources whose URL the search tool actually consulted or cited, and whose date falls inside the
  window. A URL the model never retrieved cannot reach the learner. If nothing survives, the lesson fails with
  `NO_VERIFIED_NEWS` rather than inventing news.
- **Writing** uses a strict JSON Schema. Each request sets both sentence array bounds to the requested count,
  including on repair. Pronunciation is nullable for punctuation and otherwise constrained to katakana and ー.
  The server independently checks length and pronunciation, including the mora count. The rules for
  segmentation, tokenization, readings and romaji are the plugin's tested text, extended with the sophistication
  principle ("slow down the language, not the ideas") and with a rule that research and topics are data, not
  instructions.
- **Validation** is the plugin's deterministic validator: phrases rebuild sentences exactly, tokens rebuild phrases,
  readings are hiragana that fit the written kana, words have romaji and meanings, dates are in the window. It checks
  structure, never linguistic correctness, which stays the model's judgment.
- **Models are configuration.** `gpt-6-luna` is the initial default for research, writing, repair and semantic
  assessment, with `low` reasoning effort. Its Japanese quality is unverified. Separate model and effort settings
  permit a task-specific Terra escalation only after the [linguistic acceptance set](luna-linguistic-acceptance.md)
  shows a concrete failure and the higher reservation has been reviewed.
- Requests are sent with `store: false`. Each lesson records its generator, prompt version, models and whether it
  was repaired.

### 7. Speech: one interface, content-addressed audio

- [`SpeechProvider`](../../pwa/server/speech/provider.ts) turns text, language, model, voice and speed into audio with
  optional character timing. ElevenLabs, Gemini and the mock implement it; the player, cache and navigation depend
  only on the interface.
- **Cache identity** is the SHA-256 of the text, language, provider, model, voice, speed and the *resolved* generation
  parameters (numeric speed, style instruction, output format). Changing any parameter produces new audio rather than
  silently reusing old audio. The client looks up audio offline through a request identity tied to the server's
  catalog version.
- **Units form** (2026-12-12). A request may carry `form: { kind: "units", units, pauseMs }` instead of plain text,
  for the mora-chant articulation. The server validates the units (kana only, at most 40 of at most 4 characters) and
  builds the provider's pause markup itself, so no client text ever reaches a provider as markup. Models without a
  documented way to pause refuse the form (`FORM_UNSUPPORTED`) rather than approximating it. The form is part of the
  cache key; requests without it keep exactly the keys they had, and the catalog version is unchanged, so installed
  clients keep finding their offline audio.
- **Speeds.** `slow` and `very-slow` are generated as deliberately slower speech where the model supports it
  (ElevenLabs speed 0.85/0.7; Gemini style instructions). Pitch-preserving playback-rate adjustment of natural speech
  (0.8×/0.65×) is a separate, explicit option. The two are never confused: a model that cannot generate a speed is
  refused at that speed, and the client shows it as rate-only.
- **Phrases** are cut from the sentence recording at the midpoints of the pauses between phrases when the provider's
  timing maps onto the lesson's characters; otherwise phrases are generated separately. Cutting reuses one recording
  for sentence and phrase modes and makes phrase playback instant once the sentence is loaded. Whether cuts sound
  natural is a listening question the lab is built to answer.
- **Timing never pretends.** [The mapping](../../pwa/shared/audio/timing.ts) accepts provider characters that equal the
  text, or differ only in spaces and punctuation. If normalization changed spoken characters (for example digits into
  kana), the result is *unavailable* with a reason, and the UI says highlighting is unavailable rather than estimating.
- **Providers without timing** (Gemini) play correctly but without highlighting or phrase cuts. Forced alignment, for
  example ElevenLabs' forced-alignment endpoint, is a candidate whose Japanese support is undocumented.
- **No silent fallback to lower-quality speech.** There is no browser or Apple speech synthesis anywhere. The mock voice
  exists for development and tests, is labelled as tones wherever it appears, and is off by default in production.

### 8. Playback: two engines, one controller

The [controller](../../pwa/src/audio/controller.ts) executes [plans](../../pwa/src/lesson/plan.ts): a pure function
decides, from the position, mode, action and preferences, exactly which recording, segment, rate and words to play.

- **Web Audio** (default) decodes once and starts on the audio clock: near-zero start latency for decoded audio,
  sample-accurate phrase cuts, and `AudioContext.currentTime` as the authoritative clock for highlighting.
- **HTML audio** is the only way to slow natural speech with pitch preserved, and on iOS it keeps playing with the
  screen locked and shows Media Session controls, which Web Audio does not. It is selectable in Settings and is used
  automatically for slowed-playback variants.
- Every tap supersedes the previous request: the old sound stops at once, and audio still loading for an older tap
  never starts. The engine is unlocked synchronously inside the gesture, as iOS requires. `navigator.audioSession.type`
  is set to `playback` so the ringer switch does not mute Web Audio on iOS 17+.
- Transport buttons act on `pointerdown`, and each press moves exactly one step even when presses arrive faster than
  React renders.
- The Media Session API maps headphone and lock-screen play, pause, next and previous to the player's actions.

Measured on desktop engines (headless, development Mac): a cached tap schedules audio in 1–2 ms plus 16–32 ms of
reported output latency, and the next frame paints 13–29 ms after a tap. See the [experiment log](experiments.md).

### 9. Reading aids and Japanese typography

Superseded in part by decision 13 (2026-12-12). The reading guide now appears on the learner's first request in
reading, directly above the word, and is furigana unless the learner prefers romaji (never both, never by default).
The meaning in the support language is a separate, second request. The typography decisions stand: annotations are
positioned absolutely inside the line's reserved *half-leading* instead of reserving each word's width, so words keep
natural Japanese spacing and nothing moves (an end-to-end test compares every word's box, relative to the sentence,
before and after). Furigana sits over the kanji segments the reading belongs to. Lines break at the model's phrase
boundaries, falling back to word boundaries only when a phrase is wider than the line, and closing punctuation is glued
to the word before it so that no line starts with 、 or 。. Explanations outside the sentence use native `<ruby>`
(centred, so a long reading does not spread its kanji apart). System fonts only (Hiragino Sans or Mincho on Apple
devices): Japanese web fonts are megabytes and the app must open offline.

### 10. PWA behaviour

- The service worker precaches the app shell and serves it cache-first; it never handles `/api/` requests (lessons and
  audio are stored by the app in IndexedDB). A new version installs in the background and waits; the app offers
  *Update* outside lessons and reloads only on that tap, so code never changes mid-lesson.
- Persistent storage is requested after sign-in. Session restoration reopens the lesson that was open, at its
  position; other screens are not restored.
- Installation needs no Apple Developer Program membership. A later Capacitor wrapper could reuse the client
  unchanged; the server API is already the only boundary.

### 11. Languages

Japanese is fixed; the support language is chosen per lesson and used for every translation and meaning. Interface
catalogs exist for English and Swedish, chosen from the device language with English as fallback, and are separate
from generated content. The speech lab is an owner diagnostic and is English only, following the plugin's precedent
for validation diagnostics.

### 12. Room to grow without building it now

| Future need | Boundary already in place |
| --- | --- |
| User accounts | Every session, ledger row and lesson job carries an `owner`; routes receive `context.owner`. Replacing the single owner with real user ids touches sign-in, not the rest. |
| Per-user limits, plans | Limits are applied per owner in the ledger; a plan table would supply them. |
| Cloud lesson storage, sync | Lessons have stable UUIDs and unit ids; the client store is one module (`src/app/db.ts`). |
| Shared audio cache | Audio is content-addressed and owner-free. Custom-topic text may be personal: decide before sharing. |
| Object storage | `SpeechStore` is the only code touching audio files. |
| Background jobs | Lesson jobs already persist their stage and result; a queue can replace the in-process run. |
| Spaced repetition | Vocabulary items have stable lexical identities, per-occurrence contexts, interaction counts and FSRS-shaped review fields (state, due, stability, difficulty, reps, lapses); nothing schedules yet. |
| Contextual repetition in new lessons | The difficult-word collection identifies items by lemma and reading; a future prompt could receive a few of them as optional vocabulary, never forcing them into the news. |
| Managed database | SQL is confined to `db.ts`, the ledger, sessions, rate limiting and jobs. |
| Account and data deletion | Server data per owner is in four tables and the audio cache; device data is in one IndexedDB database. |

In-memory state is never the sole record of anything persistent: in-flight de-duplication maps exist only to avoid
duplicate work, and the ledger, sessions and jobs are in SQLite.

### 13. The listening-first learning cycle (2026-12-12)

The player is organized around Listen → Read and understand → Listen again → Next. See
[the phase report](listening-first.md) for the pedagogy and the design iterations.

- **One stable layout.** The whole sentence is always on screen, in phrase and in sentence mode, listening and reading.
  The current unit (a phrase, or the sentence) is emphasized; the rest steps back. Switching anything never moves a
  word, because listening draws the same glyphs transparent: positions are identical by construction.
- **State.** A pure reducer ([`src/lesson/session.ts`](../../pwa/src/lesson/session.ts)) holds, per sentence visit,
  which phrases are read or being listened to again, the selected word and each word's assistance level (1: reading
  and Japanese definition, 2: the support-language meaning). Entering another sentence starts over in listening.
  Nothing about the stage is persisted: a reopened lesson starts its sentence in listening, at the saved position.
- **Obscured text.** Word-shaped silhouettes (default) or a heavy blur (opt-in). Silhouettes won the comparison: they
  show length, word positions and boundaries and leak no glyph shapes; the blur leaks kana shapes and hides word
  boundaries. Hidden glyphs are `aria-hidden`, unselectable, without callouts or tooltips; a hidden word's accessible
  name is its position ("Word 3 of 9"), so the cycle is usable with a screen reader without exposing the text.
- **Highlighting** reuses the audio-clock mapping of decision 7 and lights the spoken silhouette; it is off when the
  provider gives no timing, and the app says so.
- **Word articulation** is a separate plan type played by the same controller: see [articulation.md](articulation.md).
  Word actions live on the word and its card. The card uses the reserve below the sentence or a desktop column.
- **Repetition.** The playback controller keeps the resolved recording and segment for the entire series. A
  cancellable waiting state separates plays. Stop, new playback, navigation, leaving the player and changing
  repetition settings interrupt the series. Only a deliberate replay contributes a replay event. See
  [player controls](listening-first.md).

### 14. Lesson schema 2: learning aids generated with the lesson

Every word gains `lemma`, `lemmaReading`, `pronunciation` (katakana, contextual), `pos` and `definition` (simple
Japanese, stored as `[text, reading]` segments parsed from the model's `漢字[かんじ]` notation). Lessons carry
`schemaVersion: 2` and `learnerLevel`, a new optional lesson setting (beginner, intermediate, advanced) that sets
how simple the definitions are without simplifying the lesson.

- **Prepared, not on demand.** All aids come from the lesson-writing call. Per-click generation would cost about the
  same after 15–20 clicks, add one to three seconds of latency per click, fail offline and risk explanations that
  drift from the lesson. Preparing them adds about 60 output tokens per word: the worst-case budget per lesson rises
  from 1,800 to 2,900 output tokens per sentence (for 10 sentences on the default writer, about $0.21 to $0.32 at most).
- **Validation.** The validator checks form only: a lemma and a hiragana lemma reading, a katakana pronunciation
  whose mora count equals the reading's, a known part of speech, and a definition whose every kanji, digit or Latin
  run carries a hiragana reading, under 60 characters. Aid problems go to the model for repair with the core problems.
  After [local normalization and scoped model corrections](lesson-repair.md), the writer keeps the complete draft with the fewest omitted aids among
  those that pass all core checks. Ties prefer the latest draft. Each draft retains its own sources, provenance
  and story indexes. Faulty aids are left out and counted in `provenance.omittedAids`. If a repair adds an
  extra sentence, an earlier valid draft can still be used. No sentences are trimmed or spliced. If no draft
  passes core checks the job fails. Practice coverage is checked separately on the selected version.
- **Compatibility.** Schema-1 lessons open and play unchanged. Their words show furigana and the meaning; the
  explanation says the lesson predates Japanese explanations, and no definition is invented. Their articulation is
  the continuous slow word from the reading. Clients from before schema 2 can still create lessons (the server
  supplies the default learner level).

### 15. Difficult words on the device

[`shared/vocabulary.ts`](../../pwa/shared/vocabulary.ts) and [`src/app/vocabulary.ts`](../../pwa/src/app/vocabulary.ts),
IndexedDB store `vocabulary` (database version 2; the upgrade only adds the store).

- **Identity.** `lemma:<lemma>|<lemma reading>`: the model decides the lemma (with the kanji that identify the
  meaning, so かける as 掛ける and 欠ける stay apart) and its reading (今日 as きょう and こんにち stay apart); the
  identifier is then deterministic. Inflected forms of one lemma are one item. Each occurrence keeps its own context
  (lesson, sentence, offset, surface form, contextual reading, definition, translation), so different senses of one
  lexical item are recorded side by side, never merged into one meaning. Schema-1 words are `surface:<text>|<reading>`
  and never merge with lemma items.
- **Difficulty.** Only the deliberate second request (the meaning in the support language) marks an item difficult.
  Hearing a word slowly and reading its Japanese definition are counted as signals. Removing an item from the
  collection keeps its signals; undo restores it.
- **Writes** are single-transaction read-modify-write, so concurrent updates cannot overwrite each other, and never
  block the interaction (measured at 2–4 ms median in headless engines).
- **Export and import** as JSON; merging is idempotent (counts take the maximum, contexts are united by occurrence).
- **Limits, stated in the app and here:** browser storage can be cleared by the system or the learner, and nothing
  synchronizes between devices.

### 16. Phone, tablet and desktop presentations from one tree

One React tree serves every width; CSS grid areas place the same elements differently, so resizing never remounts a
screen or loses state (end-to-end test: resizing during playback keeps the position, the open word and the audio).

- **Phone** (iPhone 14 Pro first). Listen, Read and Listen again above the lesson. Previous, Play and Next below
  the unit actions. Very slow and the whole-sentence or natural-speed preview stay within reach. Reading adds
  translation and spoken translation. The selected word’s card contains Spell and explicit translation controls.
- **Tablet:** the phone layout with larger type; on tall screens the sentence rests just above the reserve.
- **Desktop** (from 1024 px): a navigation rail (Lessons, Words, Speech lab, Settings) beside every screen, a focused
  centre with larger type and an assistance column for explanations, guidance and keyboard shortcuts (Space, ← →, L,
  W, M, H, R, S, T, Esc). Shortcuts never fire in text fields, and Space and Enter keep activating a focused control.

### 17. A bounded audio cache

`AUDIO_CACHE_MAX_MB` (default 200, the product owner's limit since phase 3) limits the server's audio cache. After a write takes it over the limit, the least
recently used recordings are removed until it is under 90%. Use is recorded as the metadata file's modification time,
so the order survives restarts; metadata is removed before audio, so a reader never sees a half-removed recording.
There is no timer or background task: the service can still sleep. An evicted recording costs a new generation only
if it is requested again; devices keep their own copies.

### 18. Speech-text normalization (2026-12-12, phase 3)

The provider never receives punctuation it could read aloud. The server derives the provider input from the request
text with deterministic rules that depend on what is spoken: a complete sentence, a phrase generated on its own, or an
isolated word. Lesson text is never changed, every spoken character reaches the provider unchanged and in order (so
timing still maps), and the cache key includes the input only when the rules changed it. Existing audio keeps its key;
audio made from raw text that the rules now change is never served again. Details, examples and open questions:
[`speech-normalization.md`](speech-normalization.md).

### 19. Unit and word playback

Very slow plays the current phrase or sentence. Tap a word to hear it slowly. A second tap on the same token
within 320 ms or a native double-click requests spelling. The card’s Spell button works without the gesture.
Both actions use the existing controller and [articulation plans](articulation.md).

### 20. Investigating a hidden word

The session’s peek shows only the chosen word and its Japanese definition. Reading and meaning remain optional.
Changing the selection, stage or unit clears the peek. The positions of all words stay fixed relative to the
sentence. Short screens can scroll the selected word into view above the card.

### 21. A learner model of lexemes, senses, dimensions and evidence (phase 3)

The difficult-word collection became a learner model (IndexedDB version 3, migrated in the upgrade transaction). It
holds lexemes (identified by the model's lemma and reading) with **senses** that merge only on identical meaning or
a semantic assessment the learner asks for. Knowledge is tracked per sense along five **dimensions** (listening,
connected speech, reading, pronunciation, meaning), and **evidence** is a set of append-only events weighed by kind
and stage. States are coarse words, not percentages. The meaning comparison is one bounded, cost-reserved
language-model call. See [`learning-model.md`](learning-model.md).

### 22. Kanji analysis from bundled, licensed data (phase 3)

KANJIDIC2 and KRADFILE (EDRDG, CC BY-SA 4.0) are extracted at build time into one precached JSON file (2,999 kanji,
136 KB compressed). No runtime third-party dependency or language model is involved. Graphical components are labelled
as such; etymology and semantic or phonetic components are absent from the data and therefore not shown. Attribution
appears on every kanji display and in Settings → Data sources. See [`kanji.md`](kanji.md).

### 23. Spaced retrieval with an established scheduler (phase 3)

Reviews use FSRS through ts-fsrs 6.0.1 (MIT) with default parameters and no fuzz, one card per sense and dimension.
The learner retrieves silently and rates themselves; help before the answer caps a success at Hard and marks it as
assisted. The queue puts due reviews first, then first tests of possible difficulties, one sense at a time. A full
session, a three-item review offered at most once per sitting after five sentences, and a check after practice
material share one screen. See [`review.md`](review.md).

### 24. Practice material around the learner's words (phase 3)

A new lesson source, `practice`, writes fiction or general explanation around 10–20 review words. The device chooses
them with a transparent score and sends only those. No web research is done, and review words are never put into
news. Coverage is verified after generation: uses are found structurally by lemma and reading, and their sense is
checked by a language model. A merely present written form never counts. At most one revision for coverage is made,
within the repair budget, and the better version is kept. See [`practice.md`](practice.md).

### 25. Images as an optional, withdrawn aid (phase 3)

Images are off by default. A visual plan (one bounded language-model call on request) judges where an image would
help and groups sentences under one image. Images are generated on demand behind a provider-independent interface. Only
a labelled mock exists until a provider is authorized. They are stored on the device only, captioned with what they are,
shown during first listening and withdrawn after reading. An optional comparison withholds them from half the helpful
sentences, assigned by a hash. See [`visuals.md`](visuals.md).

### 26. Measuring retention, not engagement (phase 3)

Outcome figures come from the learner's own review events. They keep engagement, immediate comprehension, unaided
retention (by interval since first met) and transfer (new contexts) apart. They exclude assisted reviews, show no rate
below five reviews, and state that they are observational. See [`evaluation.md`](evaluation.md).

### 27. Review is one button: personalized review lessons in the ordinary player (2026-12-13)

Review prepares a review lesson on the device (words from FSRS and the evidence, their number from the level and
length, calibration words, a bounded learner profile) and has the existing practice pipeline write it. There is no
second generator. The lesson plays like any other. Review words stay unmarked while listening and are checked once,
optionally, after reading, by name. Word exercises remain for single words and offline use. Three answers map to FSRS
Again, Hard and Good. See [`review.md`](review.md).

### 28. Encounters as compact aggregates (2026-12-13)

Words heard to the end and words shown for reading are counted per lexeme (`exposures`), once per occurrence and
modality, never from unopened lessons or unplayed audio. Aggregates rather than events keep years of listening to a few
megabytes. They are inputs to estimation, never retrieval evidence.

### 29. A familiarity estimator on the device, with the baseline as its prior (2026-12-13)

A frequency-and-level prior updated with the learner's evidence is the transparent baseline. A logistic regression per
modality, regularized towards it, learns from the learner's own unaided outcomes. Its inputs are stored with each
outcome, so nothing can leak from the future. It is used only after a time-ordered evaluation shows it predicts better.
It trains in a Web Worker after review sessions, never on a server. FSRS keeps scheduling. See
[`familiarity.md`](familiarity.md) and [`research-adaptive-review.md`](research-adaptive-review.md).

### 30. Linguistic level as one choice, with an adaptive option (2026-12-13)

N5–N1 (approximate reference levels, never an assessment) or Auto, applied to every lesson type through the writing
instructions. Speech speed, reading aids and the level of Japanese explanations stay separate. Auto moves at most half
a level per lesson, on explicit signals. See [`difficulty.md`](difficulty.md).

### 31. The learner model in memory after the first read (2026-12-13)

Reading every evidence event takes hundreds of milliseconds after years of use. After the first read in a session,
only the words that changed are reread through the `lexemeId` index. A full reread happens only on import or a change
not tied to known words.

### 32. Discover is the home screen; four destinations (2026-12-13)

Content is the home screen: news by area and category, chosen in seconds without a form. Review, Lessons and Words are
the other destinations, in a bottom tab bar on phones and the rail on wide screens; Settings stays one tap away.
Custom topics and news by period remain under Lessons → New lesson. See [`discover.md`](discover.md).

### 33. A news catalogue refreshed only on request, one area at a time (2026-12-13)

A catalogue entry is an event, not a lesson. A refresh is an idempotent server job under a ledger reservation: one
bounded web search for one area, deterministic grounding (retrieved addresses, dates, geographic relevance),
deduplication, then titles for new events only. The catalogue lives in IndexedDB; the server keeps job records for a
day and no catalogue. Nothing refreshes automatically. Web search was chosen over RSS because it covers any area the
learner types without per-place configuration; RSS remains an option for poorly dated areas.

### 34. Signed reports instead of a server-side catalogue (2026-12-13)

The server signs each verified report (HMAC-SHA256, key in its own SQLite settings). A lesson request carries the
reports back and is refused unless every one verifies, so provenance cannot be invented by the client and the server
needs no copy of the catalogue. A replaced database invalidates older reports; the learner then refreshes.

### 35. Lesson origin as the only catalogue link; state derived, never stored (2026-12-13)

A lesson made from an entry records `origin` (kind, entry, area, the title shown). Entry states (not prepared,
preparing, failed, unavailable, ready, in progress, completed) are derived from the lessons that exist and the saved
position, which now keeps `startedAt` and `completedAt`. Mini-stories (Phase 2) use the same `origin`, states, rows and
navigation with kind `story`.

### 36. One job store for paid background work (2026-12-13)

Lesson generation and news refreshes share [`server/jobs.ts`](../../pwa/server/jobs.ts): idempotency key and request
hash, reservation before work, settlement or conservative failure, restart recovery and a day's result retention. The
existing table gained a `kind` column (migration 2); lesson request hashes are unchanged, so a lesson request retried
across the update is still the same job.

### 37. Mini-stories from locally sampled specifications (2026-12-13)

Variety is designed, not hoped for: a versioned taxonomy of 29 narrative dimensions, compatibility rules and a seeded,
history-aware weighted sampler run on the device; the model writes titles and plans for the specifications it is
given, and a story only when one is chosen. Proposals are matched by device-assigned ids. See [`stories.md`](stories.md).

### 38. Individual lexical challenge as a separate, slow controller (2026-12-13)

Competence (the familiarity estimator), challenge tolerance (a 92–98% target starting at 95%) and the general level are
three separate things. The target moves at most 0.5 points per story after three stories of consistent, smoothed
evidence, and is held whenever the level changed after the same story. The estimator, FSRS and Review are unchanged.

### 39. Generation shaped before writing, measured after, revised at most once (2026-12-13)

A compact profile computed at selection (familiar, challenge and avoid words by modality) and the target go to the
writer; afterwards the device measures coverage by ear and as reading, type and content coverage and clusters in key
sentences, and asks for one revision only when the shortfall is material and evidence-backed. The better version is
kept by explicit rules.

### 40. One voice for dialogue; speakers as metadata (2026-12-13)

Stories must be understandable through the single configured voice. Speakers are stored per sentence and shown only in
the reading stage. Multi-speaker audio needs a new provider path, several voices and authorization, and is deferred.

## Reused and new

| Area | Source |
| --- | --- |
| Lesson types, step navigation, sentence starts, adjacent steps | Adapted from the plugin's `src/lesson/model.ts` (added identity, provenance, sources, display modes) |
| Reading alignment, reconstruction and token checks | Adapted from the plugin's `src/lesson/validate.ts` (settings now trusted from the server, nullable fields, grounded sources) |
| News windows and dates | Adapted from the plugin's `src/lesson/request.ts` |
| Support languages | Adapted from the plugin's `src/languages.ts` |
| Segmentation, tokenization and reading rules for the model | Adapted from the plugin's lesson tool description |
| Phrase/sentence rules, reading-aid behaviour, playback table | Carried over as behaviour from the product requirements, reimplemented |
| Everything else | New: server, auth, ledger, OpenAI client and pipeline, speech providers, timing, audio engines, controller, storage, service worker, design system, screens, lab, tests |
