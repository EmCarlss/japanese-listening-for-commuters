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
 │   Web Audio | HTML audio engine   │ ◀───────────── │ Audio store: content-addressed files    │
 │ IndexedDB: lessons, audio, index  │   JSON, audio  │ Static files: built app, service worker │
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

Lessons, positions, generated audio and evaluation ratings are stored in IndexedDB. The server stores sessions (as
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
  dates). If the API rejects schema-plus-search, `OPENAI_RESEARCH_FORMAT=text` asks for the same JSON as text.
- **Grounding.** Web search returns no publication dates, so the model reports them from the pages. Deterministic
  checks then keep only sources whose URL the search tool actually consulted or cited, and whose date falls inside the
  window. A URL the model never retrieved cannot reach the learner. If nothing survives, the lesson fails with
  `NO_VERIFIED_NEWS` rather than inventing news.
- **Writing** uses a strict JSON Schema; optional fields are nullable as strict mode requires. The rules for
  segmentation, tokenization, readings and romaji are the plugin's tested text, extended with the sophistication
  principle ("slow down the language, not the ideas") and with a rule that research and topics are data, not
  instructions.
- **Validation** is the plugin's deterministic validator: phrases rebuild sentences exactly, tokens rebuild phrases,
  readings are hiragana that fit the written kana, words have romaji and meanings, dates are in the window. It checks
  structure, never linguistic correctness, which stays the model's judgment.
- **Models are configuration.** Defaults: `gpt-6.1-terra` for research (described by OpenAI for "clear, natural
  writing", web search, $1/$5 per 1M tokens) and `gpt-6.2-sol` for writing ($2/$10), where Japanese quality matters
  most. Neither default has been validated on real lessons; the lesson-quality evaluation in Milestone B decides.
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

The plugin's behaviour is preserved: one selector (none, furigana, romaji), the guide only on the tapped word, the
meaning in every mode, readings at half size directly above the word, no layout movement. One implementation detail
changed deliberately: instead of reserving each word's *width* for its widest guide (which spread Japanese words apart
with visible gaps), annotations are positioned absolutely inside the line's reserved *half-leading*. Words keep natural
Japanese spacing and nothing moves; an end-to-end test compares the text's bounding box before and after. Furigana
sits over the kanji segments the reading belongs to. In sentence mode lines break at the model's phrase boundaries,
falling back to word boundaries only when a phrase is wider than the line. System fonts only (Hiragino Sans or
Mincho on Apple devices): Japanese web fonts are megabytes and the app must open offline.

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
| Managed database | SQL is confined to `db.ts`, the ledger, sessions, rate limiting and jobs. |
| Account and data deletion | Server data per owner is in four tables and the audio cache; device data is in one IndexedDB database. |

In-memory state is never the sole record of anything persistent: in-flight de-duplication maps exist only to avoid
duplicate work, and the ledger, sessions and jobs are in SQLite.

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
