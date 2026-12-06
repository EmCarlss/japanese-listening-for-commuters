# Japanese Listening for Commuters

Japanese Listening for Commuters is an international application for interactive Japanese listening practice, particularly for commuters who cannot or do not want to speak aloud. Japanese is the fixed target language. Each learner will choose the support language used for translations, explanations and the interface. The planned experience starts with three verified news stories from the preceding week, spoken in short Japanese phrases with optional contextual reading assistance and translations. [Product requirements](docs/product-requirements.md)

The project is in technical validation. Phase 1 displays **ふたご座流星群は** and a **Byt fras** button that toggles to **ふたご座流星群です。** and back. Its Swedish labels are fixed diagnostic strings. Phase 1 does not implement support-language selection or UI localization, and the labels do not set a default support language.

## Architecture and provenance

This branch starts from the [Skybridge v2.1.2 onboarding control][reference] that rendered inline in a manual ChatGPT Safari test. Skybridge still builds and serves the assets, negotiates MCP, registers the UI resource and manages the iframe lifecycle and sizing. The original Japanese Listening deployment and three controls remain available for comparison. The earlier Japanese Listening timeout has no confirmed root cause.

The branch changes the two demo tools to `show_diagnostic_card` and `change_phrase`. It replaces the onboarding view, demo styles, artwork and credentialed onboarding eval with the diagnostic view, a small stylesheet and deterministic MCP tests. The button uses Skybridge's typed `useCallTool` hook and requests the desired phrase explicitly. It applies the server result and retains the current phrase after a failed request. The server stores neither the selected phrase nor user data.

The widget uses the native Skybridge view registration with the global entrypoint and versioned resource derived from the built assets. It advertises `prefersBorder: false` and leaves display-mode selection to ChatGPT. The demo's Google Fonts and documentation link allowlists were removed with those features. The framework still derives the domain and asset allowlist from the public origin. The entry point, SDKs, dependency lockfile, tool metadata mechanisms, Vite integration, health marker and native transport are carried over from the verified control. [Skybridge reference release][release]

## Local development and tests

Use Node `24.23.0` and pnpm `10.34.5`.

```sh
pnpm install --frozen-lockfile
SKYBRIDGE_TELEMETRY_DISABLED=1 pnpm test
SKYBRIDGE_TELEMETRY_DISABLED=1 pnpm start
```

`pnpm test` builds the production assets and runs six MCP tests against a local Skybridge child process. The production commands use `/mcp` and `/assets/health`. The default local port is `3000`. If the checkout path contains spaces, start the official built entry directly after the build with `NODE_ENV=production __PORT=3000 SKYBRIDGE_TELEMETRY_DISABLED=1 node dist/__entry.js`. This avoids the pinned CLI's path quoting issue.

## Railway deployment

The [Phase 1 Railway service][railway] runs on its own host at `https://japanese-listening-skybridge-production.up.railway.app/mcp`. It uses Railpack, `npm run build`, `npm start`, one replica and the static health check at `/assets/health`. Set `SKYBRIDGE_TELEMETRY_DISABLED=1`. Railway injects its port and public HTTPS domain. The production smoke suite can run with `MCP_TEST_ORIGIN=https://japanese-listening-skybridge-production.up.railway.app node --test`. It covers modern discovery and the legacy fallback, the tool-to-resource link, asset delivery and both phrase results.

This diagnostic processes an optional interactive tool call containing a Boolean and returns one of two fixed strings. ChatGPT sees the tool call and result. Railway handles public endpoint routing and infrastructure logs. The app has no user accounts, database, persistent profile, application-level analytics or separate AI API usage.


## Verification

Railway deployed `74a08003f2251431809e54e31dd9e8ac96707fdc` on December 6, 2026. All six MCP tests passed locally and against the public service. The original implementation's 15 tests passed separately. MCP Inspector recognized `show_diagnostic_card` as the UI tool, linked it to `ui://views/ext-apps/diagnostic-card.html?v=00771bd7` with MIME type `text/html;profile=mcp-app`, and discovered `change_phrase` separately.

The official Basic Host ran the production build in Chrome light mode at 1280 px and WebKit dark mode at 390 px. Both observed `ui/initialize`, `ui/notifications/initialized` and a size notification. Both displayed the original phrase, the alternate phrase fetched by the button, and the original phrase fetched by a second click. No CSP violation was observed. The local browser test also checked that a failed tool call kept the original phrase and allowed a retry.

The browser runner's direct public asset requests encountered a networking error. The production Basic Host run forwarded the endpoint's MCP and asset responses while preserving the URLs, response bytes, and sandbox CSP. Independent HTTPS checks verified asset delivery. ChatGPT rendering, placement, and button behavior on Safari and iPhone still need manual verification. [Official Basic Host][basic-host]

Budget about **US$2–3/month in additional metered Railway usage** for the Phase 1 service at light traffic. This estimate assumes roughly 0.20–0.25 GB of memory and 0.005–0.02 average vCPU, with minimal egress. Early production samples are too short to establish a billing rate. Any incremental charge depends on the existing workspace plan and included usage. [Railway rates][pricing]

## Manual ChatGPT acceptance

1. In Safari, use the same ChatGPT account and workspace as the successful onboarding control. Open [ChatGPT Plugins][plugins], select **+** and choose **Add custom MCP server**.
2. Enter **Japanese Listening Skybridge Phase 1** as the name and **Japanese phrase card with a phrase change button** as the description. Enter `https://japanese-listening-skybridge-production.up.railway.app/mcp` under **Connection** and choose **No authentication**. Review the confirmation and select **Create as a plugin**. Verify that `show_diagnostic_card` and `change_phrase` were discovered, then install it. [OpenAI connection guide][connection]
3. Start a new conversation, type `@` and select **Japanese Listening Skybridge Phase 1**. Send `Call show_diagnostic_card and display the Japanese phrase widget.`
4. Confirm the widget shows **ふたご座流星群は** and only one **Byt fras** button. Click it twice. Confirm each click updates the visible phrase, first to **ふたご座流星群です。** and then back to **ふたご座流星群は**. Record inline or panel placement and any error.
5. Repeat in a new conversation on iPhone with the same account and workspace. Record plugin availability separately from tool execution, widget rendering and the button response.

On December 6, 2026, the product owner accepted Phase 1 in ChatGPT on macOS Safari. The Japanese phrase rendered, **Byt fras** changed the displayed phrase through the server tool call, and no initialization timeout occurred. ChatGPT displayed the widget in a side panel rather than inline. iPhone acceptance remains pending. The tag `phase-1-skybridge-verified` marks the accepted revision, `74a0800`.

## License

MIT. [License](LICENSE)

[reference]: https://github.com/EmCarlss/chatgpt-mcp-app-controls/tree/f56c04e928a3dc7fb0e08d16dc3aeb1bc4d8f84a/skybridge-onboarding
[release]: https://github.com/alpic-ai/skybridge/releases/tag/v2.1.2
[railway]: https://railway.com/project/763920e6-087f-4174-a3c7-0f6d44aa3a2c/service/c8e5b9f9-c54a-4271-b33a-55d0e9459d25?environmentId=77e16904-e1cc-4f57-97ab-c9512a460323
[plugins]: https://chatgpt.com/plugins
[connection]: https://developers.openai.com/plugins/deploy/connect-chatgpt
[basic-host]: https://github.com/modelcontextprotocol/ext-apps/tree/87bcdc8cb626d214917f7485595169d1540db61d/examples/basic-host
[pricing]: https://docs.railway.com/pricing/plans
