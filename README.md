# Japanese Listening for Commuters

Japanese Listening for Commuters is an international application for interactive Japanese listening practice, particularly for commuters who cannot or do not want to speak aloud. Japanese is the fixed target language. Each learner will choose the support language used for translations, explanations and the interface. The planned experience starts with three verified news stories from the preceding week, spoken in short Japanese phrases with optional contextual reading assistance and translations. [Product requirements](docs/product-requirements.md)

The project is in technical validation. Phase 1 displayed **ふたご座流星群は** with a **Byt fras** button. Phase 1B added **Läs upp**, which asks ChatGPT to speak the displayed phrase with its built-in Live voice. Phase 2 replaces both with a fixed three-sentence lesson. The learner moves through it phrase by phrase with spoken playback, reading assistance and contextual word meanings. English and Swedish are test support languages that check that the interface, translations and meanings are not tied to one language. They do not limit the product to these languages.

## Architecture and provenance

This branch starts from the [Skybridge v2.1.2 onboarding control][reference] that rendered inline in a manual ChatGPT Safari test. Skybridge still builds and serves the assets, negotiates MCP, registers the UI resource and manages the iframe lifecycle and sizing. The original Japanese Listening deployment and three controls remain available for comparison. The earlier Japanese Listening timeout has no confirmed root cause.

Phase 1 replaced the onboarding view, demo styles, artwork and credentialed onboarding eval with a diagnostic view, a small stylesheet and deterministic MCP tests. Phase 2 replaces the diagnostic tools, `show_diagnostic_card` and `change_phrase`, with one read-only opener, `show_listening_lesson`, and the diagnostic view with the lesson view. The server stores no lesson position, settings or user data.

The widget uses the native Skybridge view registration with the global entrypoint and versioned resource derived from the built assets. It advertises `prefersBorder: false` and leaves the initial display mode to ChatGPT. The demo's Google Fonts and documentation link allowlists were removed with those features. The framework still derives the domain and asset allowlist from the public origin. The entry point, SDKs, dependency lockfile, tool metadata mechanisms, Vite integration, health marker and native transport are carried over from the verified control. [Skybridge reference release][release]

## Phase 1B: Live voice experiment

The experiment tests whether a widget button can make ChatGPT speak Japanese with its built-in Live voice. The learner should not need to speak, type or submit a message, and no separate audio service is involved. It is a feasibility test, not the lesson interface.

**Läs upp** calls Skybridge's `useSendFollowUpMessage()` with one text content block:

> Speak only the following phrase in Japanese, without any introduction, translation, explanation or additional commentary: ふたご座流星群は

The message ends with the phrase currently displayed, so after **Byt fras** it ends with **ふたご座流星群です。** Each press sends a new message. If the host rejects the request, the widget shows *Uppläsningsbegäran kunde inte skickas. Försök igen.* and keeps the displayed phrase. The server, tools and resource metadata are unchanged.

### Messaging mechanism

In the pinned Skybridge 2.1.2 host adaptor, a plain-string prompt goes to `window.openai.sendFollowUpMessage` whenever ChatGPT injects `window.openai`. Content blocks always go to the MCP Apps `ui/message` request, through the same `App` bridge that carries the **Byt fras** `tools/call`. **Läs upp** sends content blocks, so every host receives `ui/message` with `role: "user"`. OpenAI lists `ui/message` as the standard follow-up method and `window.openai.sendFollowUpMessage` as its ChatGPT compatibility alias. It recommends the standard bridge methods for new UI. [Pinned adaptor][adaptor] · [Skybridge hook][follow-up] · [OpenAI ChatGPT UI][chatgpt-ui] · [MCP Apps specification][apps-spec]

### Findings

**Documented.** OpenAI's Voice Mode FAQ says Live "can also use the plugins and connected apps available to your account" and can "show visual results through supported widgets". Actions that need approval are reviewed on screen, and spoken approval is not supported. Live responses appear as text in the chat while they are spoken. Live is available on web, iOS and Android, and Advanced and Standard voice retire on December 11, 2026. Skybridge documents that the hook posts a message "as if the user had typed it, starting the next assistant turn" and rejects when the host refuses the message. Its documented ChatGPT limits are that mobile supports only the active conversation and that ChatGPT does not accept audio blocks. The MCP Apps specification says the host should add the message to the conversation and may ask for user consent. [Voice Mode FAQ][voice-faq]

**Not documented.** No OpenAI, Skybridge or MCP Apps page describes a widget message during an active Live session, and no public implementation demonstrating it was found. Three behaviors are unverified: whether Live speaks the response, whether the widget stays visible and usable during Live, and whether opening the plugin during Live behaves differently.

**Automated.** The mocked-host tests below check the message content, routing, repetition and rejection handling. They cannot show ChatGPT or Live behavior.

**Hypothesis.** Live speaks its responses to typed messages, and a widget message is posted as a user turn. A **Läs upp** message during Live may therefore be spoken. Only manual testing can confirm this.

**Limitations.** Each press adds the instruction to the conversation as a visible user message. Whether ChatGPT speaks only the phrase, and pronounces it as intended, depends on the model's response. If ChatGPT refuses `ui/message` during Live, the documented compatibility alias is the next mechanism to test, as a separate change. No external text-to-speech, OpenAI Realtime API or paid audio service is used.

### Inline presentation

The live metadata was compared with the onboarding control that rendered inline. Both register the `global` entrypoint, publish `ui.resourceUri` and `ui/resourceUri` and serve `text/html;profile=mcp-app`, and neither sends `availableDisplayModes`. The display-related difference is `ui.prefersBorder: false` on the Japanese Listening resource, which the control omits so that the host decides the border. The control also allows Google Fonts and a documentation redirect domain, and its opener takes an optional `name`. No documentation links `prefersBorder` or entrypoints to side-panel placement, so the cause remains a hypothesis. A separate deployment that changes only `prefersBorder`, after the Live voice result, would isolate it. This experiment does not change display metadata, and ChatGPT controls the final placement.

## Phase 2: Interactive learning interface

Phase 2 validates the complete learning interaction with fixed content before dynamic lessons, news retrieval or persistent preferences.

### Lesson

The lesson describes the Geminid meteor shower in three sentences. Each sentence is divided at Japanese phrase boundaries into three phrases of one to four words.

1. ふたご座流星群は、｜毎年12月に｜見られる流星群です。
2. 空の暗い場所では、｜たくさんの流れ星が｜見えることもあります。
3. 観察するときは、｜暖かい服を着て、｜空を広く見渡しましょう。

Every sentence, phrase, word and punctuation mark has a stable identifier, such as `s1p2w1` for 毎年. Each word holds its written form in segments, with a hiragana reading for every kanji segment, plus its romaji and its contextual meaning in each support language. Phrases and sentences hold their contextual translations. The displayed Japanese, furigana, romaji, translations, meanings and playback text are all derived from this one source. The content was authored with an AI assistant. Automated tests check its structure and completeness, not its linguistic quality, and a review by a Japanese teacher or native speaker is still pending.

### Controls

- **Next** and **Previous** move one phrase, across sentence boundaries, and ask ChatGPT to speak the new phrase. They are disabled at the first and last phrase.
- **Repeat phrase** and **Repeat sentence** ask ChatGPT to speak the current phrase or the whole current sentence.
- **Translation**, **Furigana** and **Romaji** show or hide reading assistance. Furigana starts on, and translation and romaji start hidden so that listening comes first. The product requirements list translation as default reading assistance, so the starting state is a decision to confirm in acceptance.
- Tapping a word shows its reading, romaji and contextual meaning. Moving to another phrase closes it.
- **EN** and **SV** switch the interface labels, translations and meanings.
- The expand button asks ChatGPT for fullscreen, and in fullscreen the same button returns the lesson to the chat.

The header shows sentence and phrase progress, with a thin bar for the whole lesson. Below the controls, the last complete sentence is shown. That is the current sentence once its last phrase is reached, and otherwise the previous sentence. Opening the lesson does not speak. Only the four playback controls send messages. Reading assistance, word meanings, the language switch and the display mode change the widget locally.

The position and settings live in the widget's memory for as long as ChatGPT keeps the view loaded. Nothing is stored. A newly opened lesson starts at the first phrase, and the support language starts from the ChatGPT locale.

### Support languages

The lesson content is in [`src/lesson/geminids.ts`](src/lesson/geminids.ts). The deterministic lesson logic is in [`src/lesson/model.ts`](src/lesson/model.ts): text reconstruction, romaji assembly, navigation, the completed sentence and the speech request. Interface labels are in [`src/labels.ts`](src/labels.ts). The starting support language is the one matching the ChatGPT locale's language, or otherwise the lesson's first listed language. Language names are shown in their own language through `Intl.DisplayNames`. Adding a support language means adding its translations and meanings to the lesson and one label catalog. No code branches on a language, and the tests require every language to be complete.

### Spoken playback

Playback keeps the accepted Phase 1B mechanism: `useSendFollowUpMessage()` with one text content block, sent as an MCP Apps `ui/message` in every host. Each request is the fixed instruction followed by the Japanese text:

> Speak only this Japanese text, with natural Japanese pronunciation, clearly and at a calm pace for a language learner. Do not add an introduction, translation, confirmation or any other words: 毎年12月に

The lesson tool's result also tells ChatGPT to say only the requested text, clearly and at a calm pace. Neither the instruction nor this guidance controls pronunciation, speed or formatting deterministically, and both remain unverified model behavior. If ChatGPT refuses a request, the widget says so and keeps the position. **Repeat phrase** retries the current phrase. The widget does not retry automatically, because a retry could repeat speech.

### Display modes

The documentation conflicts on picture-in-picture, so these findings rely on the most specific sources.

- **Supported modes.** OpenAI's MCP extensions specification states that "ChatGPT supports `inline` and `fullscreen`, but not `pip`," and the pinned Skybridge types agree. OpenAI's UI guidelines still describe PiP for "ongoing or live sessions". OpenAI's reference says mobile may present PiP as fullscreen, and Skybridge's documentation says ChatGPT on mobile turns a PiP request into fullscreen.
- **Fullscreen.** The UI guidelines say "the ChatGPT composer remains overlaid" in fullscreen.
- **Voice.** No OpenAI, Skybridge or MCP Apps page mentions voice or Live in any display mode.
- **Defaults.** The specification also says global entrypoints open fullscreen. When `_meta["openai/ui"]` omits `availableDisplayModes`, as this app does, ChatGPT assumes all modes are available.

On iPhone, fullscreen is therefore the documented way to keep the lesson in view during a Live session. The widget requests it with Skybridge's `useDisplayMode()`, which sends the MCP Apps `ui/request-display-mode` request. It then follows the mode the host reports, because the host may grant, decline or substitute a request. There is no PiP control, because ChatGPT does not support PiP and on iPhone a PiP request would open fullscreen anyway. The resource metadata is unchanged. No ChatGPT DOM is touched. [OpenAI MCP extensions][openai-extensions] · [OpenAI UI guidelines][ui-guidelines] · [Skybridge display mode][display-mode]

Mocked hosts showed that the position survives a mode change while the view stays loaded. Manual acceptance in the ChatGPT iPhone app then answered the three open questions. Live speech kept working in fullscreen, the learning controls stayed reachable without scrolling through the conversation, and the position was kept when the display mode changed.

### Known limitations

- Each playback press adds the instruction and Japanese text to the conversation as a visible user message. Rapid presses send one message each, and how Live handles queued requests is unverified.
- Whether ChatGPT speaks only the requested Japanese is unverified.
- Desktop behavior is not prioritized and was less reliable in Phase 1B.
- Word buttons are as tall as the text line rather than 44 px. All other controls are at least 44 by 44 px.
- The support language and position reset when a lesson is opened again.
- The linguistic content still needs expert review.

## Local development and tests

Use Node `24.23.0` and pnpm `10.34.5`.

```sh
pnpm install --frozen-lockfile
SKYBRIDGE_TELEMETRY_DISABLED=1 pnpm test
SKYBRIDGE_TELEMETRY_DISABLED=1 pnpm start
```

`pnpm test` builds the production assets and runs 27 tests against a local Skybridge child process:

- Nine lesson tests check text reconstruction, identifiers, readings, romaji, translation and label completeness, navigation, the completed sentence, the speech request and language choice.
- Six MCP tests check discovery, the resource, asset delivery, the lesson tool and the legacy protocol.
- Twelve widget tests load the built view into mocked MCP Apps hosts in headless Chromium and WebKit through `playwright-core` 1.61.1. Navigation runs with and without a `window.openai` stub. They cover:
  - playback text and repetition
  - navigation boundaries, progress and the completed sentence
  - reading assistance, word meanings and language switching, which send no messages
  - failed speech requests
  - granted, declined and failed fullscreen requests
  - layouts at 320, 390 and 768 px in light and dark mode

Install the browsers once with `pnpm exec playwright-core install chromium webkit`. The production commands use `/mcp` and `/assets/health`. The default local port is `3000`. If the checkout path contains spaces, start the official built entry directly after the build with `NODE_ENV=production __PORT=3000 SKYBRIDGE_TELEMETRY_DISABLED=1 node dist/__entry.js`. This avoids the pinned CLI's path quoting issue.

## Railway deployment

The [Railway service][railway] runs on its own host at `https://japanese-listening-skybridge-production.up.railway.app/mcp`. It uses Railpack, `npm run build`, `npm start`, one replica and the static health check at `/assets/health`. Set `SKYBRIDGE_TELEMETRY_DISABLED=1`. Railway injects its port and public HTTPS domain. The production smoke suite can run with `MCP_TEST_ORIGIN=https://japanese-listening-skybridge-production.up.railway.app node --test test/mcp.test.mjs test/widget.test.mjs`. It covers modern discovery and the legacy fallback, the tool-to-resource link, asset delivery and the lesson tool result. The widget tests then run against the deployed HTML, assets and tool.

Deploy a clean checkout of the chosen commit through the Railway connector in ChatGPT or with the Railway CLI from the repository root. Then run the production smoke suite and refresh the ChatGPT connection.

```sh
railway up --ci --project 763920e6-087f-4174-a3c7-0f6d44aa3a2c --environment 77e16904-e1cc-4f57-97ab-c9512a460323 --service c8e5b9f9-c54a-4271-b33a-55d0e9459d25
```

The lesson tool takes no input and returns a fixed lesson identifier and speech guidance. ChatGPT sees the tool call and result. Each playback control posts the fixed instruction and the lesson's Japanese text as a user message in the ChatGPT conversation. OpenAI processes that message, and any spoken response, as conversation content. The server receives nothing from the widget. The lesson position, reading assistance and support language stay in the widget and are not stored or sent anywhere. Railway handles public endpoint routing and infrastructure logs. The app has no user accounts, database, persistent profile, application-level analytics or separate AI or audio API usage.


## Verification

Railway deployed `74a08003f2251431809e54e31dd9e8ac96707fdc` on December 6, 2026. All six MCP tests passed locally and against the public service. The original implementation's 15 tests passed separately. MCP Inspector recognized `show_diagnostic_card` as the UI tool, linked it to `ui://views/ext-apps/diagnostic-card.html?v=00771bd7` with MIME type `text/html;profile=mcp-app`, and discovered `change_phrase` separately.

The official Basic Host ran the production build in Chrome light mode at 1280 px and WebKit dark mode at 390 px. Both observed `ui/initialize`, `ui/notifications/initialized` and a size notification. Both displayed the original phrase, the alternate phrase fetched by the button, and the original phrase fetched by a second click. No CSP violation was observed. The local browser test also checked that a failed tool call kept the original phrase and allowed a retry.

The browser runner's direct public asset requests encountered a networking error. The production Basic Host run forwarded the endpoint's MCP and asset responses while preserving the URLs, response bytes, and sandbox CSP. Independent HTTPS checks verified asset delivery. ChatGPT rendering, placement, and button behavior on Safari and iPhone still need manual verification. [Official Basic Host][basic-host]

Before the Phase 1B change, a clean build of the accepted source advertised the same `?v=00771bd7` resource as production, and all six MCP tests passed against production. Phase 1B passed all ten tests locally on Node 24.23.0. In Chromium and WebKit, with and without the `window.openai` stub, the mocked host observed the handshake and received one `ui/message` per **Läs upp** press. Each message carried the displayed phrase before and after **Byt fras**, including repeated presses. A rejected request showed the error and kept the phrase, and the next accepted press cleared it. No message used the compatibility alias. Two deliberate regressions failed the widget tests. Sending the originally opened phrase failed all four runs, and sending a plain string failed both `window.openai` runs. The product owner deployed `07119ca` through the Railway connector in ChatGPT. Production advertises `?v=352e31b4`, while a local build of the same commit advertises `?v=0e9de8f7`. The deployed view JavaScript is byte-identical to the local build. The stylesheet contains two unused Tailwind utilities, `.isolate` and `.block`, that the local build lacks, most likely because Tailwind's automatic source detection scanned other files in Railway's build environment. The `?v=` value therefore depends on the build environment and does not identify a revision.

Phase 2 passed all 27 tests locally on Node 24.23.0, and the TypeScript check passed. The lesson tests found and led to a fix for one defect, a negative position that returned no phrase instead of failing. Two deliberate regressions failed the widget tests. Speaking the previous phrase after **Next** or **Previous** failed the navigation, failure and fullscreen tests in both browsers. Sending a plain string, which ChatGPT would route to its compatibility method, failed both `window.openai` runs. In the tallest layout, with a completed sentence, translation, romaji and a word meaning, the controls end about 300 px from the top. The whole lesson is about 510 px tall at 320 and 390 px and 530 px in fullscreen. Mocked hosts cannot show ChatGPT placement, Live speech or iPhone usability. The product owner deployed `926c5ef` through the Railway connector in ChatGPT and accepted it on iPhone.

Budget about **US$2–3/month in additional metered Railway usage** for the Phase 1 service at light traffic. This estimate assumes roughly 0.20–0.25 GB of memory and 0.005–0.02 average vCPU, with minimal egress. Early production samples are too short to establish a billing rate. Any incremental charge depends on the existing workspace plan and included usage. Phase 1B and Phase 2 each replace the deployment in the same service and add no infrastructure or API cost. [Railway rates][pricing]

## Manual ChatGPT acceptance

### Phase 1

1. In Safari, use the same ChatGPT account and workspace as the successful onboarding control. Open [ChatGPT Plugins][plugins], select **+** and choose **Add custom MCP server**.
2. Enter **Japanese Listening Skybridge Phase 1** as the name and **Japanese phrase card with a phrase change button** as the description. Enter `https://japanese-listening-skybridge-production.up.railway.app/mcp` under **Connection** and choose **No authentication**. Review the confirmation and select **Create as a plugin**. Verify that `show_diagnostic_card` and `change_phrase` were discovered, then install it. [OpenAI connection guide][connection]
3. Start a new conversation, type `@` and select **Japanese Listening Skybridge Phase 1**. Send `Call show_diagnostic_card and display the Japanese phrase widget.`
4. Confirm the widget shows **ふたご座流星群は** and only one **Byt fras** button. Click it twice. Confirm each click updates the visible phrase, first to **ふたご座流星群です。** and then back to **ふたご座流星群は**. Record inline or panel placement and any error.
5. Repeat in a new conversation on iPhone with the same account and workspace. Record plugin availability separately from tool execution, widget rendering and the button response.

On December 6, 2026, the product owner accepted Phase 1 in ChatGPT on macOS Safari. The Japanese phrase rendered, **Byt fras** changed the displayed phrase through the server tool call, and no initialization timeout occurred. ChatGPT displayed the widget in a side panel rather than inline. iPhone acceptance remains pending. The tag `phase-1-skybridge-verified` marks the accepted revision, `74a0800`.

### Phase 1B

Test on iPhone first, then in ChatGPT on macOS Safari. Typing the request that opens the widget is setup. The playback steps must not need speech, typing or a manual send.

1. In Safari, open [ChatGPT Plugins][plugins], open **Japanese Listening Skybridge Phase 1** and choose **Refresh**. [OpenAI connection guide][connection]
2. In the ChatGPT iPhone app, use the same account and workspace and start a new conversation. Type `@`, select **Japanese Listening Skybridge Phase 1** and send `Call show_diagnostic_card and display the Japanese phrase widget.` Record rendering, placement, both buttons and any initialization error.
3. Without Live, press **Byt fras** twice and check that the phrase changes each time. Press **Läs upp**. Record whether the instruction ending in the displayed phrase appears as your message and whether ChatGPT answers.
4. In the same conversation, start Live and do not speak. Record whether the widget stays visible and can be pressed. Press **Läs upp** and record separately whether the message reaches the transcript, whether ChatGPT speaks, and whether it speaks only the displayed phrase. Note any approval prompt or error.
5. Press **Läs upp** again and record whether the phrase is spoken again. Press **Byt fras**, then **Läs upp**, and record whether you hear **ふたご座流星群です。**
6. Start a new conversation and start Live first. Without speaking, type the request from step 2, if Live accepts typed input. Record whether the widget opens during Live, then repeat steps 4 and 5.
7. Repeat steps 2–6 in ChatGPT on macOS Safari, where Live is available.

Record each criterion separately for iPhone and macOS Safari:

- The widget renders in standard ChatGPT.
- **Byt fras** still changes the phrase.
- **Läs upp** submits the instruction with the displayed phrase.
- The widget opens, or stays accessible, during an active Live session.
- The message reaches the active Live conversation.
- ChatGPT produces spoken Japanese.
- The speech matches the displayed phrase.
- Repeated presses repeat the pronunciation.
- Playback needs no speech or typing.
- Playback needs no manual message submission.
- No external audio API is used.
- No initialization timeout occurs.

Live voice integration is reported as working only after spoken playback has been heard in a manual test.

On December 6, 2026, the product owner accepted Phase 1B in the native ChatGPT iPhone app. **Läs upp** triggered native Live speech, and repeated presses repeated the phrase. After **Byt fras**, the next press spoke the new phrase. No spoken or typed input was needed, and the widget stayed accessible during the active Live session. Whether ChatGPT consistently speaks only the Japanese phrase, without commentary, is unverified. Desktop behavior was less reliable, and the exact desktop limitation has not been established. The widget also scrolled away as Live turns accumulated in the conversation. The tag `phase-1b-live-verified` marks the accepted revision, `07119ca`.

### Phase 2

The native ChatGPT iPhone app is the acceptance platform. Typing the request that opens the lesson is setup. Everything after it must work without speech or typing. The Phase 2 user experience is accepted only after the persistent-controls checks in steps 5–7 pass manually.

1. Deploy the Phase 2 commit. In ChatGPT, open [ChatGPT Plugins][plugins], open **Japanese Listening Skybridge Phase 1** and choose **Refresh**. Check that the only discovered tool is `show_listening_lesson`.
2. In the iPhone app, start a new conversation. Type `@`, select the plugin and send `Call show_listening_lesson and display the Japanese listening lesson.` Record any initialization error, the placement, and what ChatGPT says after opening it. Check for **ふたご座流星群は、**, *Sentence 1/3 · Phrase 1/3* in the ChatGPT language if it is English or Swedish, a disabled **Previous** and no automatic speech.
3. Before starting Live, check the visual controls. Turn **Furigana** off and on, show **Translation** and **Romaji**, tap several words to read their meanings, and switch **EN** and **SV**. Record whether any of these posted a message in the conversation, which they should not.
4. Start Live and do not speak. Press **Next** through the whole lesson. Record whether ChatGPT speaks each new phrase, whether progress and the last complete sentence update, and whether **Next** is disabled at the end. Then press **Repeat phrase**, **Repeat sentence** and **Previous**, and record what is spoken each time.
5. With Live still active and the lesson inline, record whether the lesson scrolls away as Live turns accumulate.
6. Press the expand button. Record whether ChatGPT opens the lesson fullscreen and whether the phrase and position are kept. Record whether Live keeps running and stays audible, and whether the overlaid composer covers any control. Go through the lesson again with **Previous**, **Next** and both repeat controls without scrolling, and record each spoken output. Press the button again and record whether the lesson returns to the chat.
7. In a new conversation, open the lesson from the app's sidebar entry, which ChatGPT opens fullscreen. Then start Live and repeat step 6.
8. For every spoken output in steps 4–7, note whether ChatGPT added any words before or after the Japanese.

Record each criterion separately:

- The lesson renders without an initialization timeout.
- **Next** and **Previous** move one phrase and speak it, and stop at the lesson boundaries.
- **Repeat phrase** and **Repeat sentence** speak the current phrase and sentence, as often as pressed.
- Progress and the last complete sentence match the position.
- Reading assistance, word meanings and the language switch post no messages.
- Interface labels, translations and meanings follow **EN** and **SV**.
- Controls are comfortable to use one-handed in light and dark mode.
- Fullscreen keeps Live speech working.
- Fullscreen keeps the current phrase and controls reachable for the whole lesson without scrolling.
- Switching display modes keeps the position.
- The lesson needs no speech or typing after it is opened.
- ChatGPT speaks only the requested Japanese.

The product owner reported on December 6, 2026 that Phase 2, deployed from `926c5ef`, passed manual acceptance in the native ChatGPT iPhone app. Results by criterion:

- **Verified:** correct widget rendering.
- **Verified:** **Next** and **Previous** with automatic native Live speech. Disabling at the lesson boundaries was not reported separately.
- **Verified:** **Repeat phrase** and **Repeat sentence**.
- **Verified:** translations, word meanings, furigana and romaji. Whether these controls posted no messages was not reported separately.
- **Verified:** support-language switching.
- **Verified:** fullscreen presentation, and native Live speech in fullscreen.
- **Verified:** the learning controls stay reachable without scrolling through the conversation.
- **Verified:** the position is kept when the display mode changes.
- **Not reported separately:** progress and the last complete sentence, one-handed use in light and dark mode, and the absence of speech or typing after opening.
- **Unverified:** whether ChatGPT consistently speaks only the requested Japanese, without commentary. This does not block Phase 3.

The tag `phase-2-verified` marks the accepted revision, `926c5ef`.

## Rollback

The tags keep each accepted revision:

- `phase-2-verified` (`926c5ef`, branch `skybridge-phase-2`) keeps the accepted Phase 2.
- `phase-1b-live-verified` (`07119ca`, branch `skybridge-phase-1b`) keeps the accepted Phase 1B.
- `phase-1-skybridge-verified` (`74a0800`, branch `skybridge-phase-1`) keeps the accepted Phase 1.

To restore Phase 1B after a Phase 2 deployment, roll the Railway service back to its previous deployment in the Railway dashboard, or redeploy `07119ca` through the Railway connector. Alternatively, upload the tagged revision from a clean checkout.

```sh
git switch --detach phase-1b-live-verified
railway up --ci --project 763920e6-087f-4174-a3c7-0f6d44aa3a2c --environment 77e16904-e1cc-4f57-97ab-c9512a460323 --service c8e5b9f9-c54a-4271-b33a-55d0e9459d25
```

Confirm that `tools/list` shows `show_diagnostic_card` and `change_phrase` again, and refresh the ChatGPT connection. The production smoke suite on the restored revision's own branch then applies. The `?v=` value is not a reliable revision check, because it depends on the build environment.

## License

MIT. [License](LICENSE)

[reference]: https://github.com/EmCarlss/chatgpt-mcp-app-controls/tree/f56c04e928a3dc7fb0e08d16dc3aeb1bc4d8f84a/skybridge-onboarding
[release]: https://github.com/alpic-ai/skybridge/releases/tag/v2.1.2
[railway]: https://railway.com/project/763920e6-087f-4174-a3c7-0f6d44aa3a2c/service/c8e5b9f9-c54a-4271-b33a-55d0e9459d25?environmentId=77e16904-e1cc-4f57-97ab-c9512a460323
[plugins]: https://chatgpt.com/plugins
[connection]: https://developers.openai.com/plugins/deploy/connect-chatgpt
[basic-host]: https://github.com/modelcontextprotocol/ext-apps/tree/87bcdc8cb626d214917f7485595169d1540db61d/examples/basic-host
[pricing]: https://docs.railway.com/pricing/plans
[adaptor]: https://github.com/alpic-ai/skybridge/blob/v2.1.2/packages/core/src/web/bridges/adaptor.ts
[follow-up]: https://docs.skybridge.tech/api-reference/use-send-follow-up-message
[chatgpt-ui]: https://developers.openai.com/plugins/build/chatgpt-ui
[apps-spec]: https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx
[voice-faq]: https://help.openai.com/en/articles/8400625-voice-mode-faq
[openai-extensions]: https://github.com/openai/mcp-extensions/blob/main/docs/spec.md
[ui-guidelines]: https://developers.openai.com/plugins/concepts/ui-guidelines
[display-mode]: https://docs.skybridge.tech/api-reference/use-display-mode
