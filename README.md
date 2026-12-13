# Japanese Listening for Commuters

*Slow down the language, not the ideas.*

An open-source, mobile-first application for learning to understand spoken Japanese through meaningful content, deliberate listening practice and personalized review. Designed for train journeys, commutes and other situations where speaking aloud is impractical, it is intended for learners worldwide, not for speakers of any particular native language.

The product is an installable Progressive Web App (PWA) that runs independently of ChatGPT and Claude. It is currently developed and used as a personal learning tool; the source is available under the MIT license.

## The vision

Learning Japanese should not require choosing between intellectually interesting content and language that is accessible at your current level. The goal is to make real-world topics — from local news to science, culture and international affairs — understandable in Japanese while gradually reducing the need for assistance.

The app aims to develop listening comprehension in particular, rather than optimize for streaks, points or time spent in the app. It combines listening-first lessons, contextual language assistance, spaced retrieval and a learner model that adapts to what the individual actually knows.

## How learning works

1. **Listen first.** Hear a Japanese sentence before seeing its written form. Replay the sentence or a meaningful phrase at an appropriate speed.
2. **Read and understand.** Reveal the text. Explore individual words, contextual Japanese definitions, furigana, optional romaji, translations and kanji information when needed.
3. **Listen again.** Return to the audio with a better understanding, without relying on the written text.
4. **Review and transfer.** Revisit difficult words and senses at spaced intervals, both in isolation and in new contexts.

The learner controls the pace. The experience is designed to work silently, with touch controls and headphones, without requiring spoken answers. Self-assessment and retrieval are preferred to punitive scoring.

## Product direction

| Area | Intended experience |
| --- | --- |
| Discover | Browse current news by geography and topic, with spoiler-free titles that preserve the listening challenge. Short fictional stories will complement news. |
| Lessons | Generate lessons from news or a chosen topic, select an approximate JLPT level or use adaptive difficulty, and return to saved lessons. |
| Listening | Natural and slow Japanese audio, phrase and sentence playback, and very slow word-level pronunciation support. |
| Words | Build a personal vocabulary record that distinguishes word senses and evidence of listening, reading, pronunciation and meaning. |
| Review | Use spaced retrieval (FSRS), low-friction self-assessment and personalized review lessons that revisit difficult language in new contexts. |
| Adaptation | Estimate familiarity from observed learning evidence and adjust lexical difficulty without unnecessarily simplifying the underlying ideas. |
| Offline use | Install on the home screen and revisit locally saved lessons, vocabulary and previously downloaded audio without a network connection. |

These describe the product direction and work across development branches, not a claim that every feature is already available in production.

## Internationalization (i18n)

Japanese is the fixed **target language**, but the learner's native or preferred language is not fixed.

- **Interface language:** the UI is being developed with internationalization in mind; localized interface strings should be maintained separately from learning content and business logic. Additional language catalogs can be introduced over time.
- **Support language:** the learner chooses the language used for translations, contextual meanings and other explanatory assistance. This is distinct from the interface language.
- **Japanese-first assistance:** simple Japanese definitions and original Japanese audio take precedence; translations and romanization remain optional.
- **Content geography:** a learner's country, region, town and other places of interest are independent of their language preferences. No country or language is assumed to be the default audience.

Swedish is one possible localization and support language, not a restriction on the product. Support-language generation and complete UI localization are different capabilities; the existence of a support language does not imply a complete interface catalog.

## Learning science and evaluation

The project draws on research into second-language acquisition, retrieval practice, spaced repetition and lexical coverage. Its design principles are:

- Distinguish immediate comprehension from long-term retention and transfer to new contexts.
- Distinguish actual retrieval from answers obtained after revealing help.
- Use contextual word senses, rather than treating every occurrence of a written word as the same knowledge.
- Keep the learner model interpretable and evaluate adaptive predictions against a simpler baseline before relying on them.
- Evaluate Japanese linguistic quality, audio quality and usability separately from automated software tests.

These are design and research goals. The application has not yet demonstrated improved learning outcomes in a controlled learner study.

## Architecture

The standalone application lives in `pwa/` on the PWA development branches.

- **Client:** React, TypeScript, Vite, service worker and IndexedDB.
- **Server:** Node.js and SQLite, with authentication, durable API spending limits and bounded audio caching.
- **Content:** AI-generated lessons using the OpenAI API; news lessons are designed to be grounded in retrieved sources, with structured validation.
- **Audio:** configurable speech providers, including ElevenLabs and Gemini; speech quality and word articulation are evaluated in a dedicated speech lab.
- **Learning:** device-local vocabulary evidence, FSRS scheduling and an experimental adaptive familiarity model.

Provider credentials stay on the server. Learner history is primarily stored on the device, with export and import for portability. New content generation and uncached speech require a connection and configured providers; the server also processes the inputs needed for those requests.

## Development status and source code

The repository began as an MCP/ChatGPT Live voice experiment. That work established the feasibility of a graphical listening interface, but the standalone PWA is now the product direction. The default branch still contains the original experiment's code; use the branches below for the PWA and its documentation.

| Branch | Purpose |
| --- | --- |
| [standalone-pwa](https://github.com/EmCarlss/japanese-listening-for-commuters/tree/standalone-pwa) | Standalone application and deployment line |
| [adaptive-review](https://github.com/EmCarlss/japanese-listening-for-commuters/tree/adaptive-review) | Adaptive familiarity estimation, difficulty selection and personalized review development |
| [discover-content](https://github.com/EmCarlss/japanese-listening-for-commuters/tree/discover-content) | Content discovery, personalized news catalogue and foundations for mini-stories |
| [main](https://github.com/EmCarlss/japanese-listening-for-commuters/tree/main) | Original MCP experiment and this project overview |

The newer development work has been tested with mock providers and automated browser tests. Real-provider content quality, pronunciation, behavior on physical mobile devices and long-term learning outcomes require further evaluation. Development-branch features should not be assumed to be deployed.

### Getting started

For local development, self-hosting, configuration, tests and deployment, start with the [standalone PWA README](https://github.com/EmCarlss/japanese-listening-for-commuters/blob/standalone-pwa/pwa/README.md). It documents the Node.js requirements and provider configuration, including a mock mode for development without paid API calls.

For the latest work, see:

- [Listening-first design and implementation](https://github.com/EmCarlss/japanese-listening-for-commuters/blob/standalone-pwa/docs/standalone-pwa/listening-first.md)
- [Standalone architecture](https://github.com/EmCarlss/japanese-listening-for-commuters/blob/standalone-pwa/docs/standalone-pwa/architecture.md)
- [Adaptive review research and implementation report](https://github.com/EmCarlss/japanese-listening-for-commuters/blob/adaptive-review/docs/standalone-pwa/adaptive-review.md)
- [Discover and personalized news design](https://github.com/EmCarlss/japanese-listening-for-commuters/blob/discover-content/docs/standalone-pwa/discover.md)
- [Discover validation and outstanding work](https://github.com/EmCarlss/japanese-listening-for-commuters/blob/discover-content/docs/standalone-pwa/discover-report.md)
- [Original MCP experiment documentation (README history)](https://github.com/EmCarlss/japanese-listening-for-commuters/commits/main/README.md)

## License

[MIT](LICENSE). Third-party linguistic datasets and dependencies retain their respective licenses; see the standalone application documentation for details.
