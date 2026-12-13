# Japanese Listening — standalone PWA

*Slow down the language, not the ideas.*

An installable, mobile-first Progressive Web App for Japanese listening practice, independent of ChatGPT and Claude. It
runs as its own small service: a React client and a Node server that holds the AI credentials, the sign-in and the
cost controls. The Skybridge plugin at the repository root is separate and unchanged.

Status: **production integration and lesson UI update implemented on 2026-12-12 and verified with mock providers only; see
[the integration report](../docs/standalone-pwa/production-ai-and-ui.md) and [the phase 3 report](../docs/standalone-pwa/adaptive-learning.md).** The app is
deployed on Railway by the product owner; in this phase no real language or speech provider was called, because no
paid test budget was authorized. Word articulation techniques and the Japanese explanations need human evaluation,
ideally by a native speaker, before they are considered settled. See [the architecture](../docs/standalone-pwa/architecture.md),
[the listening-first phase report](../docs/standalone-pwa/listening-first.md),
[word articulation](../docs/standalone-pwa/articulation.md), [speech normalization](../docs/standalone-pwa/speech-normalization.md), [learner model](../docs/standalone-pwa/learning-model.md), [review](../docs/standalone-pwa/review.md), [practice material](../docs/standalone-pwa/practice.md), [images](../docs/standalone-pwa/visuals.md), [evaluation](../docs/standalone-pwa/evaluation.md), [kanji data](../docs/standalone-pwa/kanji.md), [provider research](../docs/standalone-pwa/provider-research.md),
[iOS notes](../docs/standalone-pwa/ios-pwa.md), [experiment log](../docs/standalone-pwa/experiments.md) and
[acceptance checklist](../docs/standalone-pwa/acceptance.md).

## What is here

- **Discover.** The home screen is content: recent news by area (global, the learner's country, region and town, and
  any other places followed) and by category, newest first, with spoiler-free titles in the support language (or
  Japanese) that name the subject and leave the outcome for listening. Refreshing is manual, one area at a time,
  bounded and budgeted; nothing is searched on its own. Tapping a title writes a ten-sentence lesson from the verified
  reports, or opens the one already made; each title shows whether it is ready, in progress or completed. See
  [docs/standalone-pwa/discover.md](../docs/standalone-pwa/discover.md).
- **Mini-stories.** The second Discover tab: short fiction written for this learner. A local engine samples varied,
  compatible narrative specifications (genre, setting, era, protagonist, form, perspective, structure, techniques…);
  New suggestions asks the model for titles and plans; a tap writes the story with the current level and a vocabulary
  profile aimed at about 95% familiar words by ear, adjusted slowly within 92–98%. See
  [docs/standalone-pwa/stories.md](../docs/standalone-pwa/stories.md).
- **Four destinations.** Discover, Review, Lessons and Words in a bottom tab bar on phones and a rail on wide screens;
  Settings from the header.
- **Listening-first lessons.** The touch-friendly progress indicator is the stage navigation: Listen → Read and understand → Listen again → Next. New sentences start obscured as
  word shapes with the spoken word highlighted; *Read* reveals them without moving a word. Phrase and sentence modes
  share one position and one stable layout. Their persistent choice is in Settings; play, replay, very slow, whole sentence, natural speed, previous and next remain in the player.
- **Slow word and Spell.** Tap a hidden word to hear it slowly and continuously (cut from the very slow sentence
  recording when timing allows). *Spell* plays it mora by mora, a pause, then whole, from the lesson's contextual
  pronunciation. Both sit under the name of the word they act on. Techniques are compared in the speech lab; none is
  approved yet.
- **One word while listening.** A tap reveals only that word in place and its Japanese definition in Kana, and plays it slowly.
  Furigana, the support-language meaning and Kanji analysis remain optional. The rest of the sentence stays hidden.
- **Clean speech input.** Punctuation that a voice could read aloud is never sent: the server normalizes the text it
  sends by what is spoken (sentence, phrase or word), keeps lesson text unchanged and preserves timing.
- **Japanese-first help.** First tap on a word while reading: furigana directly above it and a simple Japanese
  definition (romaji only as a preference). Second tap: the meaning in the support language.
- **Learner model.** Every word met is recorded per sense (never merged by lemma alone) with evidence along five
  dimensions: listening, connected speech, reading, pronunciation and meaning. *Words* filters by kind of difficulty,
  due reviews, recency and repetition, shows the evidence behind each state, compares meanings on request, and exports
  and imports everything. Stored on the device only.
- **Review.** Spaced, silent retrieval with FSRS (ts-fsrs): auditory recognition, connected speech, orthographic
  recognition, pronunciation and meaning recall, plus kanji checks. Rated Again/Hard/Good/Easy; help before the answer
  is recorded and never counts as recall. A full session, and a short one offered now and then between sentences.
- **Practice material.** Short stories, review sentences, listening, reading or mixed practice written around the
  learner's own review words: fiction, labelled as such, never news. Coverage of the words is verified by sense and
  reported.
- **Images (foundations).** Optional illustrations during first listening where a visual plan says they help, captioned
  with what they are, withdrawn after reading, with an optional with/without comparison. Only a mock image provider
  exists: no paid image provider is configured.
- **Retention figures.** Unaided recall by time since first met, transfer to new contexts and the image comparison,
  stated as observational.
- **Kanji analysis.** Optional, per word: meanings, readings, the reading in this word, radical and visible components
  from the bundled KANJIDIC2 and KRADFILE (© EDRDG, CC BY-SA 4.0), and kanji shared by several difficult words offered
  as possible sources.
- **Lesson creation.** From a Discover title, or under Lessons → New lesson: today's news, this week, Japan, science
  and technology, or a custom topic; 1–20 sentences; any
  support language; natural or gentler Japanese; simple Japanese definitions at three levels. News is researched with
  OpenAI web search and grounded in the pages it actually retrieved; the lesson, including every word's lemma,
  pronunciation and definition, is written in a separate strict-schema call and validated deterministically.
- **Phone, tablet and desktop.** Thumb-reachable controls on phones; a navigation rail, a focused centre, an assistance
  column and keyboard shortcuts on desktop; one state for every width.
- **Speech lab.** Compare providers, models, voices and speeds on identical authored material, generated slow speech
  against pitch-preserving playback rate, phrase cuts against separately generated phrases, inspect timing on a
  waveform, measure latency, cost and text fidelity, run blinded listening comparisons, rate word articulation
  techniques blind, and check punctuation (as written, normalized and cut from the sentence) per provider and model.
- **Offline and installable.** Service worker shell, lessons, audio and vocabulary in IndexedDB, session restoration.
- **Private and cost-controlled.** Owner password, server-side sessions, durable spending limits, a kill switch, a
  bounded audio cache.

## Quick start (development)

Requires Node 24.x. `ts-fsrs@6.0.1` declares Node 24 or later; the app's package engine now selects Node 24 for Railway builds.

```sh
cd pwa
npm install
npm run hash-password          # prints OWNER_PASSWORD_HASH for a password you type
cp .env.example .env           # optional; or export variables in your shell
OWNER_PASSWORD_HASH='scrypt$…' npm run dev
```

`npm run dev` starts the API server on port 8787 and Vite on <http://localhost:5173> (also on your LAN, so a phone on
the same network can open it). Without provider keys, development uses the **mock** lesson generator (authored sample
sentences) and the **mock** voice (tones with exact timing). Both are labelled as mock wherever they appear.

To try the built app as it will run in production:

```sh
npm run build
OWNER_PASSWORD_HASH='scrypt$…' npm start     # serves dist/ and the API on PORT (default 8787)
```

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | API server with reload, and Vite dev server with `/api` proxied to it |
| `npm run build` | Production build of the client into `dist/`, including the service worker |
| `npm start` | Production server (serves `dist/` and the API) |
| `npm test` | Unit and server integration tests (Vitest), mock providers only |
| `npm run test:e2e` | Builds, then end-to-end tests in Chromium (Pixel 7) and WebKit (iPhone 14 Pro) |
| `npm run screenshots` | Renders every screen and the learning cycle at phone, tablet and desktop sizes, light and dark, to `docs/standalone-pwa/screenshots` |
| `npm run perf` | Measures responsiveness and the learning interactions in Chromium and WebKit to `docs/standalone-pwa/measurements` |
| `npm run type-check` | TypeScript check of client, server, shared code and tests |
| `npm run hash-password` | Prints a password hash for `OWNER_PASSWORD_HASH` without echoing the password |
| `npm run kanji-data` | Refreshes the bundled KANJIDIC2/KRADFILE extract (monthly; licence condition) |
| `npm run frequency-data` | Refreshes the bundled JMdict frequency bands (monthly; licence condition) |
| `npm run measure-familiarity` | Times the familiarity estimator on synthetic histories to `docs/standalone-pwa/measurements` |

No test calls a paid provider. Providers are exercised through fake `fetch` implementations that return their
documented response shapes.

## Environment variables

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `OWNER_PASSWORD_HASH` | yes | – | scrypt hash from `npm run hash-password`. Without it nobody can sign in. |
| `PUBLIC_ORIGIN` | production | – | `https://your-domain`. Used for same-origin checks; the server refuses to start in production without it. |
| `DATA_DIR` | production | `./data` | Directory on a **durable volume** for the SQLite database and audio cache. Without an explicit `DATA_DIR` in production, AI generation stays off, because usage limits could reset. |
| `NODE_ENV` | – | – | `production` enables Secure `__Host-` cookies, HSTS, trusted proxy headers and disables mocks by default. |
| `PORT` | – | 8787 | Railway sets this. |
| `AI_GENERATION_ENABLED` | – | `true` | Hard switch. `false` stops every paid request; saved lessons and cached audio keep working. |
| `LIMIT_DAILY_USD` / `LIMIT_MONTHLY_USD` | – | 2 / 20 | Spending limits, enforced before each request with worst-case reservations (UTC days). |
| `LIMIT_DAILY_LESSONS` | – | 20 | Lessons per UTC day. |
| `LIMIT_CONCURRENT_LESSONS` / `LIMIT_CONCURRENT_SPEECH` | – | 1 / 3 | Paid requests in flight at once. |
| `OPENAI_API_KEY` | for lessons | – | Enables real lesson generation and transcription. |
| `OPENAI_RESEARCH_MODEL` / `OPENAI_LESSON_MODEL` | – | `gpt-6-luna` / `gpt-6-luna` | Luna is the initial choice for grounded news research and Japanese lesson writing. Select another model for a specific task only after linguistic acceptance testing and a new cost estimate. Repair uses the lesson model. |
| `OPENAI_RESEARCH_EFFORT` / `OPENAI_LESSON_EFFORT` | – | `low` / `low` | Reasoning effort. |
| `OPENAI_SEMANTIC_EFFORT` | – | `low` | Reasoning effort for sense comparison and practice sense checks. |
| `OPENAI_RESEARCH_FORMAT` | – | `text` | Research uses web search and JSON instructions, validated after the response. `json` tries Structured Outputs in the same request as web search; keep it for a separately verified combination. Lesson writing remains a strict-schema call. |
| `OPENAI_MAX_SEARCH_CALLS` / `OPENAI_MAX_REPAIRS` | – | 3 / 1 | Bounds on web searches per research call and repair attempts. Source grounding still requires a retrieved source. |
| `OPENAI_TRANSCRIPTION_MODEL` | – | `gpt-transcribe` | For the lab's text-fidelity measurement. |
| `ELEVENLABS_API_KEY` | for ElevenLabs | – | Enables ElevenLabs voices. |
| `ELEVENLABS_VOICES` | with ElevenLabs | – | `voiceId:Label,voiceId:Label` — Japanese voices from your ElevenLabs account. |
| `ELEVENLABS_OUTPUT_FORMAT` | – | `mp3_44100_128` | Any documented output format; `wav_24000` gives exact timing at three times the size. |
| `GEMINI_API_KEY` | for Gemini | – | Enables Gemini 3.8 TTS voices. |
| `DEFAULT_VOICE` | – | first configured | `provider:model:voice`, for example `elevenlabs:eleven_multilingual_v2:abc123`. |
| `PRICING_OVERRIDES` | – | – | JSON object of price keys to USD, overriding the built-in table in `server/usage/pricing.ts`. |
| `OPENAI_SEMANTIC_MODEL` | – | `gpt-6-luna` | Model for sense comparison and checking review-word senses. It stays on Luna if only the lesson model is changed. |
| `AUDIO_CACHE_MAX_MB` | – | 200 | Size limit of the server's audio cache. Beyond it the least recently used recordings are removed after each write (no timers). |
| `MOCK_PROVIDERS` | – | dev: `true`, prod: `false` | Adds the mock voice and, without an OpenAI key, the mock lesson generator. |
| `TRUST_PROXY` | – | prod: `true` | Use the last `X-Forwarded-For` entry for sign-in rate limiting. |

Secrets are read only on the server and never logged. Configuration problems are printed by name, never by value.

## Deploying on Railway

This app runs as its own Railway service (the product owner reports that the former MCP services have been
discontinued). The production service is connected to `standalone-pwa`, and Railway may deploy a push to that branch
automatically. See [the current deployment handoff](../docs/standalone-pwa/production-ai-and-ui.md) before pushing.

1. In the existing Railway project, add a service from this repository and branch, with **Root Directory** `pwa`.
2. Set **Build Command** `npm ci && npm run build` and **Start Command** `npm start`. Node 24 comes from `engines`.
3. Add a **Volume** to the service, mounted at `/data`, and set `DATA_DIR=/data`.
4. Generate a domain, then set `PUBLIC_ORIGIN=https://<that domain>` and `NODE_ENV=production`.
5. Set `OWNER_PASSWORD_HASH` (from `npm run hash-password` on your own machine) and the limits you want.
6. Add provider keys as Railway **variables** (sealed if you like): `OPENAI_API_KEY`, `ELEVENLABS_API_KEY` with
   `ELEVENLABS_VOICES`, `GEMINI_API_KEY`. Keep keys out of the repository and out of build logs.
7. Set **Watch Paths** to `pwa/**` so plugin changes do not redeploy the PWA, and vice versa.
8. Health check path: `/api/health`.
9. As a second line of defence, set provider-side limits: an OpenAI project budget, the character quota of your
   ElevenLabs plan, and a Google Cloud budget alert for Gemini.

After the first deploy, sign in, open **Settings** to confirm the limits, the AI switch and the durable-storage state,
then open the **Speech lab**.

## Data on the device

Lessons, generated audio, lesson positions, evaluation ratings and the learner model (words, senses, evidence and
review state) are stored in the browser's IndexedDB on the device. The server receives only:

- the text to be spoken (sentences, translations, and the kana of words heard slowly or spelled), which it passes to
  the speech provider and caches as audio;
- when the learner asks to compare a word's meanings, those meanings with one example sentence each, which it passes to
  the language model;
- with a news refresh: the area refreshed (country code and the names of region, municipality or town as typed), the
  support language, the date and time zone, the categories shown, and short summaries and addresses of up to 40 news
  events already on the device; with a news lesson or a title request: the reports of the events concerned, which the
  server itself produced and signed, and up to 60 words the learner very probably knows;
- with story suggestions: the sampled specifications, the support language, level, length and up to 30 recent titles;
  with a story: the chosen proposal, the target and a compact profile (at most 60 familiar, 10 challenge and 16 avoid
  words as lemmas, readings and meanings), never history or estimates.

The home location is never detected and never sent except as the name of an area being refreshed.

Learner data otherwise never leaves the device unless the learner exports it. Browser storage can be cleared by the
system or the learner, and nothing synchronizes between devices. The Words screen exports everything as a file
(version 5: words, evidence, the familiarity model's examples, lessons with their progress, the news entries and story
proposals lessons were made from, the news preferences, the story variation history and the lexical challenge state).

## Layout

```
pwa/
  shared/   Isomorphic, deterministic code: lesson model and navigation, settings and dates, speech keys,
            alignment-to-token timing, API types, authored lab material.
  server/   node:http server: config, SQLite, auth, usage ledger and pricing, paid jobs, OpenAI client, lesson
            generation and validation, news refresh (research, grounding, titles, signed reports), speech
            providers, audio store and routes.
  src/      React client: screens, audio library and engines, playback controller and plans, session state,
            IndexedDB storage, preferences, i18n, service worker template, styles.
  test/     unit/ (Vitest) and e2e/ (Playwright).
  scripts/  dev runner, password hashing, icon rendering, kanji data extraction (npm run kanji-data).
```
