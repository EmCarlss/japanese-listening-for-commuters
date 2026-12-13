# Product context

Japanese Listening for Commuters is an international application for interactive Japanese listening practice, particularly for commuters who cannot or do not want to speak aloud. The long-term product vision is in [docs/product-requirements.md](docs/product-requirements.md).

The project is in technical validation. Do not implement long-term product requirements prematurely. Build each requirement only after the technical assumptions it depends on have been verified (4.13).

The native ChatGPT iPhone app is the primary development and acceptance-testing platform. Retain cross-platform compatibility where practical, but do not prioritize desktop-specific troubleshooting.

# Engineering principles

These principles apply to all subsequent development.

## 4.1 LLM-first

Use language models for tasks requiring semantic, contextual or linguistic understanding, including:

- News selection.
- News summarization.
- Text generation.
- Contextual translation.
- Linguistic segmentation.
- Grammatical interpretation.
- Context-dependent readings.
- Context-dependent romanization.
- Linguistic explanations.

Do not attempt to replace semantic reasoning with simplistic deterministic heuristics.

## 4.2 Determinism where appropriate

Use deterministic code for tasks that do not require semantic reasoning, including:

- Identity management.
- State management.
- Lesson navigation.
- Playback position.
- UI behavior.
- Data validation.
- Presentation settings.
- Provenance and traceability.
- Ordering and reconstruction of original text.

Do not use LLM calls for operations that can be performed reliably and deterministically.

Use deterministic transformations of already established linguistic information where appropriate and reliable.

## 4.3 Semantic understanding over heuristics

Avoid hardcoded linguistic rules, keyword lists, regular-expression-based linguistic classification and language-specific special cases that attempt to substitute for semantic understanding.

Do not use fixed keyword lists or predefined topic categories to determine news significance.

Deterministic validation, formatting and presentation logic are allowed and encouraged.

The distinction is whether the task requires semantic judgment.

## 4.4 Precision over coverage

Prioritize accurate, contextually appropriate translations, readings, summaries and explanations over exhaustive but potentially misleading output.

Never invent linguistic or factual information to fill missing data.

Do not silently replace uncertainty with an apparently precise answer.

## 4.5 Semantic identity

Every news story, sentence and linguistic unit must have a stable identity within its lesson.

The original written form, contextual reading, romanization, translation and playback representation of a linguistic unit must refer to the same linguistic entity.

Repeated occurrences of the same word must retain their individual contextual identity.

Identical written forms do not necessarily imply identical meanings or readings.

Presentation changes must never alter underlying linguistic identity.

## 4.6 Single source of truth

Once generated and validated, the original lesson text must remain unchanged throughout the lesson.

Repetition, translation, navigation and playback must reference the original lesson content.

The AI must not silently regenerate, paraphrase or replace the text during playback or repetition.

All alternative representations must derive from or refer to the same established original text.

## 4.7 Listening-first

Listening comprehension is the primary pedagogical objective.

Reading assistance and contextual translations support listening comprehension rather than replacing it.

Listening involves active interpretation. A translation is never spoken or shown automatically after Japanese playback. The learner requests it explicitly, and written and spoken translations are separate controls.

The learner can adapt how much Japanese each playback step presents, phrase by phrase or sentence by sentence, at any time during a lesson. Both modes use the same lesson content and position.

The application must not become primarily a reading, vocabulary testing or pronunciation assessment application.

## 4.8 Silent interaction

All essential learning functions must be available through graphical controls.

The learner must never be required to speak to:

- Start a lesson.
- Continue playback.
- Repeat content.
- Navigate between sentences.
- Navigate between news stories.
- Reveal translations.
- Change presentation settings.
- Change the support language.
- Request new learning material.

The application must be usable in public environments where speaking aloud is inconvenient or inappropriate.

## 4.9 Minimalism

Prefer the simplest architecture that satisfies verified requirements.

Avoid premature abstractions, unnecessary dependencies, databases, background services, microservices and persistent storage.

Do not introduce infrastructure merely to anticipate hypothetical future requirements.

Prefer removing unnecessary complexity over adding compensating complexity.

## 4.10 Robustness and recoverability

Recover gracefully from transient communication failures.

Never silently skip linguistic content or change playback position because of a failed operation.

Preserve the learner's position and settings during recoverable failures within the active session.

Repeated commands must not accidentally advance the lesson multiple times.

Do not discard an entire lesson because of a recoverable error affecting an individual operation.

## 4.11 Test-driven reliability

Protect established functionality with automated regression tests.

Separate deterministic software tests from evaluations of AI-generated linguistic content.

Use representative linguistic evaluation cases, including Japanese contextual readings, ambiguous words, grammatical particles and multi-word expressions.

Do not weaken tests merely to accommodate incorrect behavior.

Fix underlying causes rather than introducing narrow workarounds for individual test cases.

## 4.12 Open standards and portability

Prefer open standards and transparent implementations.

Avoid unnecessary dependencies on individual hosting providers or AI vendors.

Keep host-specific integration separate from the core lesson representation and navigation logic, without introducing unnecessary abstraction layers.

The application should be possible to self-host.

## 4.13 Evidence before expansion

Verify critical technical capabilities through minimal end-to-end prototypes before implementing dependent functionality.

Do not assume undocumented capabilities exist.

Do not expand the product until its fundamental technical assumptions have been verified.

## 4.14 No silent degradation

Do not conceal unsupported capabilities, failed operations or incorrect linguistic output behind misleading fallbacks.

Clearly distinguish requested functionality, successful execution and verified results.

Never claim that a capability works solely because a server request succeeded.

## 4.15 Privacy by design

Do not collect unnecessary personal information.

Do not introduce persistent storage or tracking unless explicitly required and approved.

Document which information is processed by the application, hosting provider and AI host.

Do not log complete user conversations or lesson content unnecessarily.

## 4.16 Small, controlled changes

Prefer small, independently testable changes.

Avoid unrelated refactoring when implementing a specific feature or fixing a defect.

Investigate the root cause of failures before modifying the architecture.

Keep documentation, tests and implementation synchronized.

## 4.17 International by design

Japanese is the fixed target language. The learner selects the support language.

- Translations, contextual word explanations, instructions and interface labels follow the selected support language.
- The initial default may be inferred from the learner's ChatGPT language or locale, where available. The learner must be able to change it.
- Do not hardcode Swedish, English or any other language as the support language.
- Separate UI localization of fixed interface labels from dynamically generated translations and explanations.
- Do not implement separate application logic for each support language.
- Design for international distribution from the beginning.

Fixed labels in technical validation diagnostics do not define a default support language.

# Standalone PWA (`pwa/`, branch `standalone-pwa`)

The standalone app follows the same engineering principles, with these product-owner decisions of 2026-12-11:

- It runs on its own server with its own providers, separate from the plugin. Do not change the plugin when working on
  the app, and do not deploy either without explicit instruction.
- Persistent storage is **approved** for the app: IndexedDB on the device; on the server only sessions, sign-in
  attempts, the usage ledger, short-lived lesson jobs and the audio cache, in SQLite on a durable volume (4.9, 4.15).
- Every request that can cost money goes through server-side validation, authorization and the usage ledger. Keep
  worst-case reservations, idempotency and the AI kill switch intact.
- Automated tests use mock providers only. A real-provider call needs an explicitly authorized budget, and the first
  call with a new prompt or schema is made alone and checked before any batch.
- Mock voices and mock lessons are always labelled as mock. There is no browser or Apple speech synthesis and no
  silent fallback to lower-quality speech (4.14).
- Speech timing comes from providers or a real aligner; never present estimated timings as exact (4.14).
- Before claiming visual quality, render the screens (`npm run screenshots`) and look at them. Before claiming
  responsiveness, measure it (`npm run perf`, and the lab on a device).
- Architecture, provider research, iOS limits, experiments and acceptance checks are in `docs/standalone-pwa/`.

Product-owner decisions of 2026-12-12 (listening-first phase):

- The former MCP services are discontinued; the app is the product. The plugin code stays in the repository unchanged.
- The app teaches by a cycle: listen (text obscured, positions kept), read and understand (Japanese-first help: reading
  above the word and a simple Japanese definition; the support-language meaning only on a second deliberate request),
  listen again. Nothing may reveal hidden Japanese or a translation prematurely, on any layout. See
  `docs/standalone-pwa/listening-first.md`.
- Word articulation techniques and generated Japanese definitions are hypotheses until evaluated by listening and
  reading, preferably by a native speaker. Do not describe a technique as approved until the product owner records it
  in `docs/standalone-pwa/articulation.md`.
- Linguistic aids (lemma, pronunciation, definition) come from the lesson-writing call. Code may segment and convert
  what the model established (morae from a katakana pronunciation), never decide pronunciation or meaning itself.
- The difficult-word collection lives in IndexedDB only. Do not add server-side vocabulary storage, sync or accounts
  without a new decision.
- Hosting stays within the existing Railway service and plan: one instance, no new services, databases or background
  timers; the audio cache is bounded.

Product-owner decisions of 2026-12-12 (phase 3: adaptive learning):

- Production spending limits stay at `LIMIT_DAILY_USD=1` and `LIMIT_MONTHLY_USD=5`; the server audio cache limit is
  200 MB (`AUDIO_CACHE_MAX_MB`, now also the default). Do not raise them, change credentials or touch Tekisei.
- Text sent to a speech provider is normalized on the server by what is spoken (sentence, phrase, word); lesson text is
  never changed and every spoken character must reach the provider unchanged and in order. See
  `docs/standalone-pwa/speech-normalization.md`. Raise `normalizationVersion` whenever the rules change.
- Very slow, Slow word and Spell are separate controls. While listening, only the selected word may ever become
  readable, and only on the learner's request.
- The learner model (lexemes, senses, five dimensions, append-only evidence) lives in IndexedDB only. Senses are never
  merged because lemma and reading match: only identical meanings or a semantic assessment the learner requests merge
  them. Observations make a difficulty possible; only retrieval outcomes confirm it. Never invent evidence events,
  including in migrations. See `docs/standalone-pwa/learning-model.md`.
- Kanji data comes from the bundled KANJIDIC2/KRADFILE extract (CC BY-SA 4.0, attribution on every display, monthly
  update procedure in `docs/standalone-pwa/kanji.md`). Never present language-model output as kanji etymology.
- Reviews use ts-fsrs; do not write a custom scheduler. One card per sense and dimension; a success with help visible
  is never unaided recall. Self-assessment is not objective measurement: never present it as such.
- Practice material is fiction or general explanation, labelled as such; review words are never put into news. Count a
  review word as included only after a semantic check of its sense. See `docs/standalone-pwa/review.md` and
  `docs/standalone-pwa/practice.md`.
- No paid image provider may be configured or called without the owner's authorization. Images are optional, labelled
  ("Illustration, generated" or "Mock illustration"), stored on the device only, and never depict real events as if
  photographed. See `docs/standalone-pwa/visuals.md`.
- Present retention figures as observational unless they come from a randomized comparison, and never as general
  proof. See `docs/standalone-pwa/evaluation.md`.


Product-owner decisions of 2026-12-13 (adaptive learning engine and minimal-friction review):

- The interface stays simple while the algorithms grow: one primary action per screen, remembered defaults, options
  behind a single button, no explanations of algorithms, no probabilities, scores or training statistics in the
  learning interface (diagnostics live in *Speech lab → Learner model*). Inspect rendered screenshots before claiming a
  design works (`npm run screenshots`, `docs/standalone-pwa/screenshots/phase5-*`).
- Review is one button that prepares a personalized review lesson on the device and has the existing practice pipeline
  write it. Do not add a second generator. Review words stay unmarked while listening; checks name the word, come after
  the first hearing, and are optional. See `docs/standalone-pwa/review.md`.
- Vocabulary familiarity is estimated on the device only (TypeScript, IndexedDB, a Web Worker for training). No
  Supabase, Python, ML service, Redis, background workers or paid infrastructure. FSRS remains the only scheduler; the
  estimator never schedules or changes a card. The learned model may influence generation only after its chronological
  evaluation beats the baseline (`docs/standalone-pwa/familiarity.md`). Never present synthetic results as evidence
  about a learner, or claim the model improves learning.
- Encounters count only audio actually played and text actually shown, once per occurrence; never from unopened
  lessons. Assistance before an answer never counts as unaided recall.
- Levels N5–N1 are approximate reference points; never claim to assess a JLPT level or classify words by an official
  JLPT list. Level changes the language, not the ideas, the orthography, the speech speed or the reading aids
  (`docs/standalone-pwa/difficulty.md`).
- Word-frequency data comes from the bundled JMdict extract (CC BY-SA 4.0, attribution in Settings, monthly update with
  `npm run frequency-data`).
- Railway production autodeploys `standalone-pwa`. Develop on another branch and never push to `standalone-pwa`
  without the owner's explicit authorization for the resulting deployment. Do not change Railway settings.

Product-owner decisions of 2026-12-13 (Discover, Phase 1 of 2):

- Discover is the home screen and the content is the screen: no dashboards, welcome panels, slogans, decorative
  statistics, oversized cards, streaks or scores. Four destinations: Discover, Review, Lessons, Words. Inspect rendered
  screenshots before claiming a design works (`npm run screenshots -- discover-screens`, `screenshots/phase6-*`).
- Never search, generate or translate automatically: not on launch, navigation, area or filter changes, reconnecting,
  time passing, service-worker updates or lesson completion. Refresh is explicit, one area at a time, under a ledger
  reservation. No cron, crawler, worker or push.
- News titles name the specific subject and withhold the outcome, without invented mysteries or clickbait; source
  headlines only behind a deliberate action. The lesson resolves the question early, as news does.
- Geography is the learner's typed choice: never detect location or infer it from the network; send only the name of
  the area refreshed. Place identity is the canonical key of its fields, not its label.
- Catalogue provenance is the server's signed report; never trust client-supplied sources or dates. Retrieval time is
  never a publication time; unknown dates stay unknown.
- A lesson's `origin` is the only catalogue link; entry states are derived from lessons and positions, never stored.
  Completion is never undone by replay. Selecting or completing content creates no vocabulary evidence.
- Mini-stories (Phase 2) extend this catalogue (kind `story`, same rows, states, navigation and job store); do not fork
  it. See `docs/standalone-pwa/discover.md` and `docs/standalone-pwa/discover-report.md`.

Product-owner decisions of 2026-12-13 (Mini-stories, Phase 2 of 2):

- Start every new task from `docs/standalone-pwa/README.md`, the documentation index. Keep it, the design documents and
  the tests in step with the code; prompts should only need to state what is new.
- Real-provider acceptance happens on the deployed app (`docs/standalone-pwa/live-acceptance.md`); local work and tests
  use mock providers and need no credentials. Do not ask for firewall changes.
- Story variety comes from the local taxonomy and sampler (`shared/stories/`), never from asking the model for random
  stories. Specifications are versioned; change the taxonomy only with a version bump and the diversity measurement
  (`npm run measure-stories`). Synthetic diversity is not evidence of narrative quality.
- Keep competence (the familiarity estimator), the lexical challenge target (92–98%, start 95%, slow, bounded) and the
  general level separate; never move level and target after the same story; never show numeric targets or coverage
  to the learner. Coverage is a prediction, not measured comprehension.
- The familiarity profile shapes generation before writing; one revision at most, only for material, evidence-backed
  problems, never for high coverage or small deviations, never by inserting words to lower coverage.
- News may prefer familiar words but facts and terminology come first; Review's policy, FSRS and retrieval are not
  changed by story logic. Selection, completion and interest are never knowledge.
