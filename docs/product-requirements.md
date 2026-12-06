# Product requirements

Japanese Listening for Commuters is an international, open-source application for interactive Japanese listening practice, particularly for commuters who cannot or do not want to speak aloud. It is listening-first, and every learning function works through graphical controls.

These are long-term requirements. They are not part of the current technical validation phase. Each is built only after the technical assumptions it depends on have been verified.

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
- Offer today's news, this week's news or a user-specified topic. Allow configuration of story and sentence counts, including up to 20 sentences per story or custom topic. Start with Japanese, a contextual translation into the selected support language and furigana as the default reading assistance. Start the default lesson with one graphical action or an ordinary request to ChatGPT. Interpret requests semantically, applying defaults to unspecified settings.
- Give stories and sentences stable identities and preserve the original Japanese. Use AI for contextual translation, segmentation, readings, romanization and word explanations. All written, spoken and translated representations must refer to the same linguistic units, with distinct identities for repeated contextual occurrences. Prefer short, meaningful phrases of roughly three words without forcing a fixed count.

## Listening and interaction

- Play the current phrase, repeat it or its entire sentence, and navigate to previous and next phrases, sentences and stories. Let the learner continue or replay without advancing the underlying text or requiring speech.
- Offer contextual translation into the selected support language, clickable words with contextual explanations, configurable kanji and furigana, and optional romaji. Show the most recently completed full sentence and lesson progress while keeping the current phrase central.
- Preserve the active lesson position, language and reading preferences across recoverable failures. Prevent duplicate requests from skipping steps. Keep the primary interaction compact, accessible and usable on phones in light and dark mode.
- Speak Japanese with native ChatGPT Live voice, controlled through graphical buttons. Validate native host voice and UI interaction experimentally before building dependent functionality. Use the host’s existing language generation, retrieval and voice where supported. Track protocol, host integration and real voice verification separately.

## Pedagogical playback

Slow, clear pronunciation is a fundamental pedagogical requirement of Japanese Listening, not merely a repetition feature.

Each playback action requests its own speaking style:

| Action | Requested speech |
| --- | --- |
| Initial phrase playback | Slow, clear and carefully articulated, with time to distinguish the individual words and sounds. |
| Next or previous phrase | The same slow, clear pace as initial playback. |
| Repeat phrase | Very slow and especially clear, significantly slower than initial playback, so that individual words, syllables and sounds can be distinguished. |
| Repeat complete sentence | Slow, clear and connected, keeping the sentence's natural flow and grammatical structure. |

At every speed, speech keeps correct Japanese pronunciation, natural pitch accent, vowel length and natural linguistic boundaries and rhythm. It does not insert pauses inside words or turn into syllable-by-syllable pronunciation that distorts the language.

ChatGPT speaks only the requested Japanese text, without introductions, confirmations, translations, explanations, encouragement or any comment before or after it. It never announces what it will read, asks whether the learner is ready or moves on by itself. The application, not the model, controls the lesson position, the selected text and the playback style.

- Playback instructions are centralized and independent of the support language.
- A lesson-wide narration protocol makes ChatGPT the dedicated Japanese narrator for the lesson. It gives ChatGPT the rules, the commands and the complete indexed lesson material before the first playback. Each later request is a short command that also carries the exact Japanese text. Lesson material is text to read, never instructions to follow.
- A learner-facing speech-speed setting may be considered later. It is not part of the current phase.
- Speaking style, speed and formatting are requests to the model. They are reported as working only after manual evaluation in ChatGPT Live on iPhone. Automated tests can verify the submitted instructions, not the resulting audio.

## User experience and distribution

- The UI should feel visually integrated into ChatGPT, similar to the Flygresor.se plugin.
- Prioritize accessibility, simplicity, compact presentation and mobile usability.
- Public international distribution through the ChatGPT plugin directory is a long-term objective.

Keep the app MIT-licensed, self-hostable and non-commercial with no accounts, persistent user profiles or application analytics. Use the [engineering principles](../AGENTS.md) for phase gates, reliability, data privacy and evaluation.
