# Japanese Listening — standalone PWA

*Slow down the language, not the ideas.*

An installable, mobile-first Progressive Web App for Japanese listening practice, independent of ChatGPT and Claude. It
runs as its own small service: a React client and a Node server that holds the AI credentials, the sign-in and the
cost controls. The Skybridge plugin at the repository root is separate and unchanged.

Status: **Milestone A complete, foundations of Milestone B in place.** Everything runs with mock providers. Real
providers are implemented against their documentation but have **not** been called: no API keys were available during
development and no paid test budget was authorized. See [the architecture](../docs/standalone-pwa/architecture.md),
[provider research](../docs/standalone-pwa/provider-research.md), [iOS notes](../docs/standalone-pwa/ios-pwa.md),
[experiment log](../docs/standalone-pwa/experiments.md) and [acceptance checklist](../docs/standalone-pwa/acceptance.md).

## What is here

- **Lesson player.** Phrase and sentence listening with one shared position, play/replay, very slow, whole sentence or
  natural speed, previous/next, written and spoken translations on request, word meanings, on-demand furigana or
  romaji above the tapped word, and four text modes: hidden, progressive reveal, synchronized highlight and full.
- **Lesson creation.** Today's news, this week, Japan, science and technology, or a custom topic; 1–20 sentences; any
  support language; natural or gentler Japanese. News is researched with OpenAI web search and grounded in the pages
  it actually retrieved; the lesson is written in a separate strict-schema call and validated deterministically.
- **Speech lab.** Compare providers, models, voices and speeds on identical authored material, generated slow speech
  against pitch-preserving playback rate, phrase cuts against separately generated phrases, inspect timing on a
  waveform, measure latency, cost and text fidelity, and run blinded listening comparisons.
- **Offline and installable.** Service worker shell, lessons and audio in IndexedDB, session restoration.
- **Private and cost-controlled.** Owner password, server-side sessions, durable spending limits, a kill switch.

## Quick start (development)

Requires Node 22.12 or later (Node 24 recommended; Railway uses the `engines` range).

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
| `npm run screenshots` | Renders every screen in light and dark appearance to `docs/standalone-pwa/screenshots` |
| `npm run perf` | Measures responsiveness in Chromium and WebKit to `docs/standalone-pwa/measurements` |
| `npm run type-check` | TypeScript check of client, server, shared code and tests |
| `npm run hash-password` | Prints a password hash for `OWNER_PASSWORD_HASH` without echoing the password |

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
| `OPENAI_RESEARCH_MODEL` / `OPENAI_LESSON_MODEL` | – | `gpt-6.1-terra` / `gpt-6.2-sol` | Models for news research and lesson writing. |
| `OPENAI_RESEARCH_EFFORT` / `OPENAI_LESSON_EFFORT` | – | `low` / `low` | Reasoning effort. |
| `OPENAI_RESEARCH_FORMAT` | – | `json` | `json` uses Structured Outputs together with web search. If the API rejects that combination, set `text`. |
| `OPENAI_MAX_SEARCH_CALLS` / `OPENAI_MAX_REPAIRS` | – | 6 / 1 | Bounds on web searches per research call and repair attempts. |
| `OPENAI_TRANSCRIPTION_MODEL` | – | `gpt-transcribe` | For the lab's text-fidelity measurement. |
| `ELEVENLABS_API_KEY` | for ElevenLabs | – | Enables ElevenLabs voices. |
| `ELEVENLABS_VOICES` | with ElevenLabs | – | `voiceId:Label,voiceId:Label` — Japanese voices from your ElevenLabs account. |
| `ELEVENLABS_OUTPUT_FORMAT` | – | `mp3_44100_128` | Any documented output format; `wav_24000` gives exact timing at three times the size. |
| `GEMINI_API_KEY` | for Gemini | – | Enables Gemini 3.8 TTS voices. |
| `DEFAULT_VOICE` | – | first configured | `provider:model:voice`, for example `elevenlabs:eleven_multilingual_v2:abc123`. |
| `PRICING_OVERRIDES` | – | – | JSON object of price keys to USD, overriding the built-in table in `server/usage/pricing.ts`. |
| `MOCK_PROVIDERS` | – | dev: `true`, prod: `false` | Adds the mock voice and, without an OpenAI key, the mock lesson generator. |
| `TRUST_PROXY` | – | prod: `true` | Use the last `X-Forwarded-For` entry for sign-in rate limiting. |

Secrets are read only on the server and never logged. Configuration problems are printed by name, never by value.

## Deploying on Railway (manual; nothing is deployed automatically)

This app is meant to run as a **separate Railway service** next to the existing MCP plugin service, which is not
affected.

1. In the existing Railway project, add a service from this repository and branch, with **Root Directory** `pwa`.
2. Set **Build Command** `npm ci && npm run build` and **Start Command** `npm start`. Node comes from `engines`.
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

## Layout

```
pwa/
  shared/   Isomorphic, deterministic code: lesson model and navigation, settings and dates, speech keys,
            alignment-to-token timing, API types, authored lab material.
  server/   node:http server: config, SQLite, auth, usage ledger and pricing, OpenAI client, lesson generation
            and validation, speech providers, audio store and routes.
  src/      React client: screens, audio library and engines, playback controller and plans, session state,
            IndexedDB storage, preferences, i18n, service worker template, styles.
  test/     unit/ (Vitest) and e2e/ (Playwright).
  scripts/  dev runner, password hashing, icon rendering.
```
