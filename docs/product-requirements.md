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

Keep the app MIT-licensed, self-hostable and non-commercial with no accounts, persistent user profiles or application analytics. Use the [engineering principles](../AGENTS.md) for phase gates, reliability, data privacy and evaluation.
