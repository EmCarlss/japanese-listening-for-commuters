# Production AI integration and lesson UI update

12 December 2026. Branch `standalone-pwa`. The code and automated acceptance use fake OpenAI responses and mock speech. No paid OpenAI call was made, and no Railway configuration was changed. A successful real lesson and a physical iPhone check are still required before describing the integration as operational in production.

## Existing integration and changes

The server already selected OpenAI when `OPENAI_API_KEY` was set, and otherwise selected an explicitly enabled mock provider. It used the Responses API, a separate news research stage with `web_search`, strict Structured Outputs for lesson writing, source grounding against retrieved URLs, deterministic lesson validation, one bounded repair by default, idempotent jobs, and a durable SQLite spending ledger. Semantic sense comparison and practice coverage also used model calls. ElevenLabs remains the speech provider. The client never receives the OpenAI key.

The research request now requires a web search. Its default format is text containing instructed JSON, followed by structural validation and source grounding. This avoids depending on the untested combination of web search and strict JSON Schema in the *same* request; lesson writing still uses strict JSON Schema in a second request. Completed responses without usable usage or answer text fail explicitly. Usage accounting reads cached input and cache-write token counts, and counts reasoning tokens only through `output_tokens`. The initial reservation includes a possible 30-minute cache-write rate. Unsupported model prices fail during server startup unless corresponding `PRICING_OVERRIDES` are configured. HTTP 400 model rejections, invalid credentials, rate limits, refusals, incomplete responses, and network timeouts retain distinct errors. A budget rejection suggests fewer sentences.

The reservation is a planning bound based on prompt/output budgets and assumed web-search content. OpenAI does not document an exact maximum content-token count for `search_context_size`, so this is not a guaranteed provider invoice cap. Keep the existing application limits and set a separate OpenAI project budget.

## Publicly documented configuration

Start every language task with `gpt-6-luna`, while keeping each role and its reasoning effort configurable. The identifier and capabilities are verified against the [Luna model page](https://developers.openai.com/api/docs/models/gpt-6-luna), the [web-search guide](https://developers.openai.com/api/docs/guides/tools-web-search), and the [Structured Outputs guide](https://developers.openai.com/api/docs/guides/structured-outputs). **Access in the owner's API project and actual Japanese quality are unverified.**

| Work | Model | Reason |
| --- | --- | --- |
| Current news research | `gpt-6-luna` | Responses API web search, with up to three search calls by default. A researched URL is still required for each accepted news story. |
| Japanese lesson writing and linguistic metadata, including practice | `gpt-6-luna` | Strict Structured Outputs, followed by deterministic structural validation and human linguistic review. |
| Contextual definitions, sense comparison and practice coverage checking | `gpt-6-luna` | Definitions are part of the lesson request; semantic checks are separate, reserved calls. |
| Validation and repair | `gpt-6-luna` | Structural validation runs locally; at most one repair uses the configured lesson model. |

Luna supports the Responses API, web search, Structured Outputs, `low` reasoning effort and up to 128,000 output tokens. The app's largest lesson request allows 61,000 output tokens. This verifies API capability, not Japanese linguistic accuracy. The research and structured writing calls stay separate because their combined strict-schema behavior has not been live-tested.

As of 12 December 2026, [Standard pricing](https://developers.openai.com/api/docs/pricing) per million Luna text tokens is $0.10 input, $0.01 cached input, $0.125 30-minute cache write, $0.25 12-hour cache write and $0.50 output. Web search is $0.01 per call plus search-content tokens at model rates. `input_tokens` includes cached tokens, and `output_tokens` includes reasoning tokens; the code separates the former and does not add the latter again. No extended cache retention, Fast processing, regional processing, or background processing is requested.

With `OPENAI_MAX_SEARCH_CALLS=3`, one allowed repair and Luna for all roles, the code's planned reservations are:

| Sentences | Topic, no research | News, including research |
| ---: | ---: | ---: |
| 1 | $0.009 | $0.047 |
| 3 | $0.016 | $0.054 |
| 5 | $0.022 | $0.060 |
| 10 | $0.039 | $0.077 |
| 20 | $0.071 | $0.109 |

The actual settled amount uses reported usage and search calls, normally below the reservation when no repair is needed. These lower estimates do not establish that Luna will produce acceptable Japanese or that the provider will accept the owner's project and requests. Prices may change; verify the official pricing page before production activation and use `PRICING_OVERRIDES` if needed.

[Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra) is a possible escalation for a **specific** linguistic task only after representative evaluation shows a Luna failure. There is no automatic escalation. The selected model's prices enter both the reservation and actual-cost calculation: for one news sentence, changing only lesson writing and repair to Terra would raise the planned reservation from about $0.047 to $0.129; changing every role to Terra would raise it to about $0.201. Re-estimate before any such configuration change.

## Railway activation, without sharing a key in chat

The current production service has the `standalone-pwa` GitHub branch attached, one replica, the `/data` volume, sleep mode, ElevenLabs variables, `LIMIT_DAILY_USD=1`, `LIMIT_MONTHLY_USD=5`, and `MOCK_PROVIDERS` configured. `OPENAI_API_KEY` is absent. Do not copy or alter Tekisei credentials.

1. In the OpenAI dashboard, create a dedicated **Japanese Listening** project, set a project budget, and create a project-scoped API key there.
2. In Railway, open **Japanese Listening for Commuters → japanese-listening-pwa → production → Variables**. Add `OPENAI_API_KEY` as a service variable directly in that interface; use the sealed/secret option if offered. Never put its value in Git, a screenshot, a build command, the browser, or this conversation.
3. Keep `LIMIT_DAILY_USD=1`, `LIMIT_MONTHLY_USD=5`, `DATA_DIR=/data`, the existing authentication and ElevenLabs variables, and `AUDIO_CACHE_MAX_MB=200`. Set `MOCK_PROVIDERS=false` when switching from development lessons, and ensure `AI_GENERATION_ENABLED=true` and the owner switch in Settings is on.
4. Recommended explicit model settings: `OPENAI_RESEARCH_MODEL=gpt-6-luna`, `OPENAI_LESSON_MODEL=gpt-6-luna`, `OPENAI_SEMANTIC_MODEL=gpt-6-luna`, `OPENAI_RESEARCH_EFFORT=low`, `OPENAI_LESSON_EFFORT=low`, `OPENAI_SEMANTIC_EFFORT=low`, `OPENAI_RESEARCH_FORMAT=text`, `OPENAI_MAX_SEARCH_CALLS=3`, `OPENAI_MAX_REPAIRS=1`. These match code defaults except that the explicit variables make the production choice auditable.
5. Apply the Railway variable change only during the approved live acceptance window. Inspect the new deployment and `/api/catalog` before creating a lesson. The catalog identifies the lesson generator as `openai`; that alone does **not** prove a successful real lesson.

Railway's [GitHub autodeploy documentation](https://docs.railway.com/deployments/github-autodeploys) says a push to the connected branch deploys automatically. The requested code push must therefore wait until autodeploy has been disabled in the service's **Settings → Source** or the owner explicitly changes the deployment instruction. No production setting was changed during this development phase.

## Bounded live acceptance proposal

After the owner approves paid testing, run the small [Luna linguistic acceptance plan](luna-linguistic-acceptance.md): a three-sentence topic lesson, one current-news sentence and one bounded sense assessment. The two lesson reservations total about **$0.063**; the small semantic assessment adds less than a cent with the stated sample. One sentence and one selected word through the already configured ElevenLabs voice can be allowed about **$0.08** for 1,000 characters at the configured multilingual-v2 estimate. The combined planned allowance is about **$0.15**, subject to actual search-content usage and provider prices, not a hard invoice cap. Stop after any error and inspect settled versus reserved costs before continuing. No paid call was made in this phase.

## Lesson UI and learner evidence

The progress display is now an accessible, touch-sized stage control. Listen, Read and Listen again use the existing phrase-stage reducer; Next uses the existing playback navigation. Sentence/Phrase is persisted in Settings, and a saved legacy lesson choice is carried forward once for existing users. The lower mode row is gone. Selecting a hidden word reveals only that occurrence and its short Japanese definition in Kana, and still starts slow-word audio. Furigana, support-language meaning, Spell, and Kanji analysis remain deliberate controls; Close conceals the word again.

The Kana rendering is a deterministic projection of the model's validated annotated definition: each Kanji/digit/Latin run uses its supplied reading. The projection is validated to contain only Kana and punctuation, then stored as optional `definitionKana`. Older lessons derive the same view at display time when annotations suffice. If not, they show the available richer definition or an explicit absence; no reading is guessed and no API call is made on tap. This transformation cannot detect a *semantically wrong* reading supplied by a model.

A listening tap now records one `listen-word-help` observation, weakly suggesting listening or meaning difficulty. Its automatic written reveal and automatic slow playback add no separate evidence. Deliberate Furigana, translation, Slow word, Spell, articulation, and review outcomes remain separate. This does not create reading/orthographic difficulty from an automatic disclosure. FSRS histories and existing evidence are unchanged.

## Runtime and verification limits

`ts-fsrs@6.0.1` declares `node >=24.0.0` in the lockfile. The former app engine range admitted Node 22, matching the Railway build warning. `pwa/package.json` now selects Node 24.x without upgrading dependencies. Node 24.22.3 was used for local type checking, unit tests and the production build. Deployment will rebuild on Node 24 when the updated commit is deployed; verify that Railpack honors the engine and that the persistent volume and sleep behavior continue normally. Production configuration itself was not changed.

Automated tests use mock providers and headless Chromium/WebKit. The screenshot set covers iPhone-sized, 360 px, tablet and desktop layouts in light and dark appearance; before and after comparisons are under `screenshots/phase4-before` and `screenshots/phase4-after`. Headless WebKit is not a physical iPhone. A final iPhone 14 Pro check must cover installed PWA safe areas, thumb reach, no overlap while assistance is open, audio interruption/resume, and real speech and Japanese quality.

The optional [headless measurements](measurements/) passed in both engines. Median stage-switch paint times were 10.3 ms in Chromium and 19 ms in WebKit; median selected-word reveal or close times were 22.4 ms and 39 ms. These are development-Mac measurements with mock audio, not iPhone latency estimates.

| WebKit view | Before | After |
| --- | --- | --- |
| iPhone, light | [Listen](screenshots/phase4-before/iphone-light-listen.png) · [selected word](screenshots/phase4-before/iphone-light-word-help.png) | [Listen](screenshots/phase4-after/iphone-light-listen.png) · [one-tap help](screenshots/phase4-after/iphone-light-word-help.png) |
| iPhone, dark | [Listen](screenshots/phase4-before/iphone-dark-listen.png) · [selected word](screenshots/phase4-before/iphone-dark-word-help.png) | [Listen](screenshots/phase4-after/iphone-dark-listen.png) · [one-tap help](screenshots/phase4-after/iphone-dark-word-help.png) |
| Desktop, light | [Listen](screenshots/phase4-before/desktop-light-listen.png) · [selected word](screenshots/phase4-before/desktop-light-word-help.png) | [Listen](screenshots/phase4-after/desktop-light-listen.png) · [one-tap help](screenshots/phase4-after/desktop-light-word-help.png) |
| Desktop, dark | [Listen](screenshots/phase4-before/desktop-dark-listen.png) · [selected word](screenshots/phase4-before/desktop-dark-word-help.png) | [Listen](screenshots/phase4-after/desktop-dark-listen.png) · [one-tap help](screenshots/phase4-after/desktop-dark-word-help.png) |

The app processes lesson settings and selected review words on the server; OpenAI receives research prompts and lesson/practice inputs, while ElevenLabs receives normalized speech text. Railway processes hosting requests and keeps SQLite usage and audio cache on the mounted volume. Lesson content and learner histories remain in device IndexedDB, apart from the one-day job result retained on the server and speech audio cache. No new tracking or persistent service was introduced.
