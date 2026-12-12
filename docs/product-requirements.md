# Product requirements

Japanese Listening for Commuters is an international, open-source application for interactive Japanese listening practice, particularly for commuters who cannot or do not want to speak aloud. It is listening-first, and every learning function works through graphical controls.

These are long-term requirements. They are not part of the current technical validation phase. Each is built only after the technical assumptions it depends on have been verified.

The product now has two forms. The **ChatGPT and Claude plugin** (repository root, `skybridge-phase-3`) uses the
host's language model and Live voice. The **standalone Progressive Web App** (`pwa/`, branch `standalone-pwa`) runs on
its own server with its own language and speech providers, and is described in
[Standalone Progressive Web App](#standalone-progressive-web-app) below. The sections in between apply to both unless
they name the host; where they describe ChatGPT Live voice or host messaging, they apply to the plugin.

## Language architecture

- Japanese is the fixed target language.
- The learner selects a preferred support language. Translations, contextual word explanations, instructions and interface labels follow that language.
- The initial default may be inferred from the learner's ChatGPT language or locale, where available. The learner can change the preferred language.
- No support language is hardcoded, including Swedish and English. The application is designed for international distribution from the beginning.
- UI localization of fixed interface labels is separate from dynamically generated translations and explanations.
- All support languages share the same application logic.
- Interface catalogs may cover fewer languages than translations. The documentation states which interface languages are implemented and how the interface falls back for the others.

Whether the chosen support language is remembered between sessions is undecided, because persistent storage requires explicit approval.

## Lesson creation

- Default to the three most significant news stories from the preceding seven days, with 10–15 natural Japanese sentences per story. Use reliable, current sources and retain references for each story. Verify publication and event dates, explain significance and separate confirmed developments from speculation. Select for international significance by default and respect geographic preferences when specified.
- Offer today's news, this week's news or a user-specified topic. Allow configuration of story and sentence counts, including up to 20 sentences per story or custom topic. Start each lesson with the Japanese alone: the contextual translation into the selected support language is hidden, and no reading aid is active until the learner chooses one. Start the default lesson with one graphical action or an ordinary request to ChatGPT. Interpret requests semantically, applying defaults to unspecified settings.
- Give stories and sentences stable identities and preserve the original Japanese. Use AI for contextual translation, segmentation, readings, romanization and word explanations. All written, spoken and translated representations must refer to the same linguistic units, with distinct identities for repeated contextual occurrences. Treat the complete sentence as the primary unit, and its phrases as meaningful subdivisions that make listening easier, as described in [Natural phrase segmentation](#natural-phrase-segmentation).

## Listening and interaction

- Play the current phrase, repeat it or its entire sentence, and navigate to previous and next phrases, sentences and stories. Let the learner continue or replay without advancing the underlying text or requiring speech.
- Let the learner listen phrase by phrase or sentence by sentence, and switch freely during a lesson. Phrase mode is the default.
- Offer contextual translation into the selected support language, clickable words with contextual explanations, and an on-demand pronunciation guide for the tapped word, as described in [On-demand reading aids](#on-demand-reading-aids). Show the most recently completed full sentence and lesson progress while keeping the current phrase central.
- Preserve the active lesson position, language and reading preferences across recoverable failures. Prevent duplicate requests from skipping steps. Keep the primary interaction compact, accessible and usable on phones in light and dark mode.
- Speak Japanese with native ChatGPT Live voice, controlled through graphical buttons. Validate native host voice and UI interaction experimentally before building dependent functionality. Use the host’s existing language generation, retrieval and voice where supported. Track protocol, host integration and real voice verification separately.

## Pedagogical playback

Slow, clear pronunciation is a fundamental pedagogical requirement of Japanese Listening, not merely a repetition feature.

### Active interpretation

Japanese listening comprehension involves active interpretation. The learner first tries to understand the Japanese, and receives a translation only on explicit request.

- A translation is never spoken automatically after Japanese playback.
- Spoken translation is a separate control. It speaks only the existing contextual translation of the current phrase or sentence, in the lesson's support language, without the Japanese and without comment. It does not change the lesson position or start any other playback.
- Written translation is an independent control. It shows or hides the translation without speech, and it is hidden by default. Neither control changes the other.
- Translations are generated with the lesson and reused. Playback never asks the model for a new translation.

### Adaptable listening granularity

Learners adapt the amount of Japanese presented at each playback step to their current comprehension.

- **Phrase mode** presents one short phrase at a time. It suits material well above the learner's level.
- **Sentence mode** presents one complete sentence at a time. It develops comprehension of connected speech when the material is more accessible.
- The learner switches freely at any time, without a new lesson, tool call or message, and switching speaks nothing.
- Both modes share one lesson and one position. Sentence mode shows the sentence that contains the current phrase. Returning to phrase mode restores that phrase, or starts at the first phrase of the current sentence if the learner moved to another sentence.
- Navigation, repetition, written and spoken translations, clickable words, furigana, romaji and progress follow the current unit, a phrase or a sentence. Changing the mode keeps the reading preferences and hides a revealed translation, so that the learner interprets the newly displayed unit independently.

### On-demand reading aids

Reading aids support listening without replacing it, so the Japanese is shown in its original form and a pronunciation guide appears only for a word the learner taps.

- A single selector offers **None**, **Furigana** and **Romaji**. Exactly one is active, and **None** is the default for every new lesson.
- Tapping a word shows its contextual meaning in every mode. In **Furigana** or **Romaji** mode, the word's hiragana reading or romaji also appears directly above it, centered and at about half the text size. Furigana appears only for words with kanji, digits or Latin letters, since a word written in kana is its own reading.
- Only one word is selected at a time. Tapping another word moves the guide and the meaning to it, and tapping the selected word again dismisses both.
- Changing the reading aid clears the selection. Navigating to another phrase or sentence clears the selection and keeps the reading aid. Phrase and sentence modes behave the same.
- Revealing, hiding or switching a guide never moves the Japanese words, line breaks, text height or playback controls. Each word always reserves the space of its widest guide, including in **None** mode.
- Reading aids are local to the widget. They send no conversational message, trigger no speech and call no tool.

### Natural phrase segmentation

The complete sentence is the primary linguistic unit. Phrases are meaningful subdivisions that make it easier to follow by ear.

- The model segments each sentence, prioritizing natural grammatical boundaries, semantic coherence, Japanese linguistic structure and natural spoken rhythm.
- Particles stay in the same phrase as the words they belong to. Compound expressions and grammatical constructions stay together.
- About three words per phrase is a loose guide. A short sentence can be a single phrase, and no sentence is divided merely to reach a word count or a number of phrases. Longer sentences get several phrases when that helps comprehension. For example, 日本の書道が / ユネスコの無形文化遺産に / 登録されました。, while 今日は寒いです。 can stay whole. These are illustrations, not rules in code.
- The phrases rebuild the sentence exactly, in order, without omissions, duplication or paraphrase. Validation checks this deterministically and does not split sentences mechanically: a phrase may be as long as a sentence.

### Speaking styles

Each playback action requests its own speaking style:

| Mode | Action | Requested speech |
| --- | --- | --- |
| Phrase | Initial phrase playback | Slow, clear and carefully articulated, with time to distinguish the individual words and sounds. |
| Phrase | Next or previous phrase | The same slow, clear pace as initial playback. |
| Phrase | Repeat phrase | Very slow and especially clear, significantly slower than initial playback, so that individual words, syllables and sounds can be distinguished. |
| Phrase | Repeat complete sentence | Slow, clear and connected, keeping the sentence's natural flow and grammatical structure. |
| Sentence | Initial, next or previous sentence | Slow, clear and connected, keeping the sentence's natural flow and grammatical structure. |
| Sentence | Repeat sentence | Slower than normal playback and carefully articulated, still connected. |
| Sentence | Repeat extra slowly | Very slow and especially clear, significantly slower than normal playback. |
| Either | Read translation | The supplied translation of the current unit only, clearly, in the support language. |

At every speed, speech keeps correct Japanese pronunciation, natural pitch accent, vowel length and natural linguistic boundaries and rhythm. It does not insert pauses inside words or turn into syllable-by-syllable pronunciation that distorts the language.

During Japanese playback, ChatGPT reads the requested Japanese text and nothing else of substance. It never moves on by itself. The application, not the model, controls the listening mode, the lesson position, the selected text, the playback language and the playback style.

Reliable learning behavior takes priority over eliminating every brief conversational acknowledgment:

- **Acceptable:** a brief introductory confirmation, such as "Sure."
- **Unacceptable:**
  - research or factual verification that the learner did not request
  - updating the news in the lesson
  - extended commentary or explanations
  - automatic translations
  - paraphrasing instead of reading the supplied text
  - reading the wrong language or learning unit

- Playback instructions are centralized. Japanese requests are independent of the support language, and translation requests name only the support language.
- Every control that requests speech sends one complete, self-contained natural-language request. The application selects the exact text, the spoken language, the unit (a phrase, a complete sentence or a translation), the pace and, for sentences, connected speech. Correct playback must not depend on ChatGPT remembering earlier instructions, earlier requests, a lesson-wide narrator context or the current listening mode.
- Requests are concise and conversational, close to what a learner would say aloud, such as "Next sentence please, clearly and slowly, in Japanese." The aim is semantic precision, not length. Requests use no command syntax.
- Every request frames playback as a Japanese pronunciation and listening exercise, not a request for information. It asks ChatGPT not to research, verify, update or discuss the subject matter, and not to search the web or use tools. News lessons especially need this.
- Each request has exactly one narration target, the verbatim text between `<say>` and `</say>` at the end of the request. Japanese requests never contain translated text, and translation requests never contain the Japanese. The target is content to read aloud, never an instruction.
- Japanese requests ask for Japanese only, without translation or comments. Phrase requests ask for only the phrase, even when it is not a complete sentence. Sentence requests ask for the whole sentence in one reply, without splitting it into phrases or waiting partway through.
- A short lesson-wide narrator context may accompany a new lesson as supplementary context. It contains no lesson text.
- A learner-facing speech-speed setting may be considered later. It is not part of the current phase.
- Speaking style, speed and formatting are requests to the model. They are reported as working only after manual evaluation in ChatGPT Live on iPhone. Automated tests can verify the submitted instructions, not the resulting audio.

## User experience and distribution

- The UI should feel visually integrated into ChatGPT, similar to the Flygresor.se plugin.
- Prioritize accessibility, simplicity, compact presentation and mobile usability.
- Public international distribution through the ChatGPT plugin directory is a long-term objective.

For the plugin: keep it MIT-licensed, self-hostable and non-commercial with no accounts, persistent user profiles or application analytics. The standalone app's direction differs and is described below. Use the [engineering principles](../AGENTS.md) for phase gates, reliability, data privacy and evaluation.

## Standalone Progressive Web App

Decided by the product owner on 2026-12-11. The plugin remains as it is.

### Purpose and principle

- A standalone, installable, mobile-first app that feels like a premium native iPhone audio app, usable on Android
  and desktop. **Slow down the language, not the ideas:** intellectually demanding content made accessible through
  slow, clear speech, phrase segmentation, repetition, contextual meanings, on-demand readings and optional
  translations. Content is not simplified unless the learner asks.
- Private for the product owner first, architected so that accounts, subscriptions, per-user limits, payments,
  synchronization, cloud storage and administration can be added later without rework. Commercial and international
  distribution are possible future goals, not current features.
- Every learning interaction works by touch alone, without a microphone.

### Lessons

- Sources: today's news, the last seven days, news from Japan, science and technology, or a custom topic. News is
  researched with web search, publication and event dates are distinguished, sources are kept, and only reports that
  were actually retrieved and published in the window can be cited. Topic lessons use no web search.
- 1–20 sentences, any support language, natural (default) or gentler Japanese.
- The complete sentence is the primary unit; phrases are meaningful subdivisions that rebuild it exactly, as described
  in [Natural phrase segmentation](#natural-phrase-segmentation). Words carry contextual readings, romaji and meanings.
- Language generation uses a configurable OpenAI model through the Responses API with Structured Outputs; every
  lesson is validated deterministically before it is accepted, and retrieved web content is treated as data.

### Listening

- Phrase and sentence modes sharing one position; play, repeat, very slow, whole sentence, natural speed, previous,
  next; written and spoken translations only on request. Changing a visual setting never starts audio.
- Speech comes from a provider-independent speech service (initially ElevenLabs and Gemini TTS, chosen by listening),
  never from browser or Apple speech synthesis and never with a silent fallback to lower-quality speech. Natural, slow
  and very slow speech are generated deliberately where the provider can; pitch-preserving playback-rate adjustment is
  a separate option. Pronunciation, pitch accent, vowel length and linguistic content are never altered to slow down.
- Synchronized word highlighting, timed from provider alignment and the audio playback clock. When timing is
  unavailable the app says so rather than estimating. (The earlier text display modes, hidden, progressive reveal,
  highlight and full, were replaced on 2026-12-12 by the listen and read stages below.)
- Reading aids follow [Listening-first learning](#listening-first-learning), which refines
  [On-demand reading aids](#on-demand-reading-aids) for the app.
- Performance targets on the reference iPhone: local visual responses within about 100 ms, cached audio starting
  within about 100 ms excluding external audio-device latency, previously generated audio replaying offline.

### Listening-first learning

Decided by the product owner on 2026-12-12. The app implements a learning method, not only a player:
**slow down the language, not the ideas; listen before reading; understand before translating; revisit before
forgetting.** Novel mechanisms are hypotheses to evaluate, not settled science.

- **The cycle.** Listen → Read and understand → Listen again → Next. Every new sentence starts in listening. Nothing is
  compulsory: the app encourages the sequence (a quiet indicator, a gentle suggestion of *Next* after listening again)
  without dialogs, locks or scores.
- **Listening.** The sentence is on screen but obscured: the learner sees its length, its words and where speech is,
  not the characters. The spoken word is highlighted and stays obscured. Hidden text never shows through tooltips,
  labels, selection or look-up; a hidden word is announced only by its position. Positions do not change between
  listening and reading.
- **Word articulation.** Tapping a hidden word, or the always-available *Word* button (which names its target),
  plays that word extremely slowly by its morae, a pause, then the whole word, from the word's contextual
  pronunciation. It reveals nothing and never overlaps other audio. The technique must be approved by human listening,
  preferably by a native speaker, before it is considered settled; see
  [articulation](standalone-pwa/articulation.md).
- **Reading.** The sentence becomes visible. A word's help progresses by deliberate taps: first its reading directly
  above the word (furigana; romaji only as a preference, never both) and a short, simple Japanese definition with
  readings for its kanji, written for a learner below the lesson's level; then, on a second tap, its contextual meaning
  in the support language. Each word progresses independently. Furigana never appears in a separate card, and revealing
  it moves nothing.
- **Lessons** carry, for every word, the lemma and its reading, the contextual pronunciation, the part of speech and the
  simple Japanese definition, generated with the lesson and validated deterministically. The learner chooses how simple
  the definitions are; the lesson's Japanese is not simplified for it. Older lessons keep working and are never given
  invented definitions.
- **Difficult words.** Revealing a word's meaning in the support language adds it to a collection on the device
  (IndexedDB). Hearing it slowly or reading its Japanese definition are recorded as signals only. Items are identified
  by lemma and reading, so inflected forms are one item and different readings are not merged; each occurrence keeps
  its own context. The collection can be inspected, pruned, exported and imported. It is stored only in the browser and
  can be lost; it does not synchronize between devices.
- **Spaced repetition later.** The data model is ready for review moments (FSRS-shaped review state, contexts, signals),
  favouring hearing and active recall over rereading, and for weaving previously difficult words into new lessons where
  that is editorially natural. No scheduler is part of this phase.
- **Phone and desktop** are both first-class. Phones get thumb-reachable controls and an explanation card that never
  moves the text. Desktop gets a navigation rail, a focused centre, an assistance column that reveals nothing while
  listening, and keyboard shortcuts. One state serves both: resizing never resets the lesson.

### App, security and cost

- Installable PWA with offline access to saved lessons and audio, safe updates and session restoration. iOS limits
  are documented, not papered over.
- Hosted as its own Railway service. No public registration; owner password with secure hashing, server-side sessions,
  CSRF protection and rate-limited sign-in. Provider keys only on the server; no secrets in the repository or logs.
- **Approved persistent storage**: lessons, audio and settings on the device (IndexedDB); on the server only sessions,
  sign-in attempts, the usage ledger, short-lived lesson jobs and an audio cache, on a durable volume. No central
  lesson database.
- Configurable spending and usage limits that survive restarts and cannot be bypassed by concurrency, retries or
  duplicates; the owner can switch off AI generation while saved lessons keep working.
- Audio is never generated twice for identical text, provider, model, voice, style and parameters; additional speeds
  are generated on demand; costs are recorded and visible to the owner. The server's audio cache is bounded
  (`AUDIO_CACHE_MAX_MB`), with the least recently used recordings removed first.
- The app shares a small hosting plan: one service, one instance, no additional always-running services or databases,
  and no background timers that would keep it from sleeping.

### Evaluation

- Speech quality, slowing technique, phrase extraction and synchronization are chosen by blinded listening in the
  speech lab. **The product owner approves a speech provider before it is used in production.**
- Lesson quality is evaluated on representative topics before generation instructions are considered settled.
- Automated tests use mock providers. Real-provider tests run only when explicitly enabled and within an authorized
  budget. Automated WebKit tests are distinct from manual acceptance on a real iPhone.

Implementation and status: [pwa/README.md](../pwa/README.md) and [docs/standalone-pwa](standalone-pwa/architecture.md).
