# Product requirements

Japanese Listening is an open-source, listening-first experience for commuters who can use graphical controls without speaking. Japanese and Swedish are the first target and translation languages. The lesson model should accommodate other languages.

## Lesson creation

- Default to the three most significant news stories from the preceding seven days, with 10–15 natural Japanese sentences per story. Use reliable, current sources and retain references for each story. Verify publication and event dates, explain significance and separate confirmed developments from speculation. Select for international significance by default and respect geographic preferences when specified.
- Offer today's news, this week's news or a user-specified topic. Allow configuration of story and sentence counts, including up to 20 sentences per story or custom topic. Start with Japanese, Swedish translation and furigana as the default reading assistance. Start the default lesson with one graphical action or an ordinary request to ChatGPT. Interpret requests semantically, applying defaults to unspecified settings.
- Give stories and sentences stable identities and preserve the original Japanese. Use AI for contextual translation, segmentation, readings, romanization and word explanations. All written, spoken and translated representations must refer to the same linguistic units, with distinct identities for repeated contextual occurrences. Prefer short, meaningful phrases of roughly three words without forcing a fixed count.

## Listening and interaction

- Play the current phrase, repeat it or its entire sentence, and navigate to previous and next phrases, sentences and stories. Let the learner continue or replay without advancing the underlying text or requiring speech.
- Offer contextual Swedish translation, clickable words with contextual explanations, configurable kanji and furigana, and optional romaji. Show the most recently completed full sentence and lesson progress while keeping the current phrase central.
- Preserve the active lesson position, language and reading preferences across recoverable failures. Prevent duplicate requests from skipping steps. Keep the primary interaction compact, accessible and usable on phones in light and dark mode.
- Validate native host voice and UI interaction experimentally before building dependent functionality. Use the host’s existing language generation, retrieval and voice where supported. Track protocol, host integration and real voice verification separately.

Keep the app MIT-licensed, self-hostable and non-commercial with no accounts, persistent user profiles or application analytics. Use the [engineering principles](../AGENTS.md) for phase gates, reliability, data privacy and evaluation.
