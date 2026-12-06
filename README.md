# Japanese Listening for Commuters

Japanese listening practice with graphical controls for commuters. Phase 1 displays **ふたご座流星群は** and a **Byt fras** button that toggles to **ふたご座流星群です。** and back. The planned experience starts with three verified news stories from the preceding week, spoken in short Japanese phrases with optional contextual reading assistance and Swedish translations. [Product requirements](docs/product-requirements.md)

## Architecture and provenance

This branch starts from the [Skybridge v2.1.2 onboarding control][reference] that rendered inline in the user's manual ChatGPT Safari test. Skybridge still builds and serves the assets, negotiates MCP, registers the UI resource and manages the iframe lifecycle and sizing. The original Japanese Listening deployment and three controls remain available for comparison. The earlier Japanese Listening timeout has no confirmed root cause.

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

## Manual ChatGPT acceptance

1. In Safari, use the same ChatGPT account and workspace as the successful onboarding control. Open [ChatGPT Plugins][plugins], select **+** and choose **Add custom MCP server**.
2. Enter **Japanese Listening Skybridge Phase 1** as the name and **Japanese phrase card with a phrase change button** as the description. Enter `https://japanese-listening-skybridge-production.up.railway.app/mcp` under **Connection** and choose **No authentication**. Review the confirmation and select **Create as a plugin**. Verify that `show_diagnostic_card` and `change_phrase` were discovered, then install it. [OpenAI connection guide][connection]
3. Start a new conversation, type `@` and select **Japanese Listening Skybridge Phase 1**. Send `Call show_diagnostic_card and display the Japanese phrase widget.`
4. Confirm the widget shows **ふたご座流星群は** and only one **Byt fras** button. Click it twice. Confirm each click updates the visible phrase, first to **ふたご座流星群です。** and then back to **ふたご座流星群は**. Record inline or panel placement and any error.
5. Repeat in a new conversation on iPhone with the same account and workspace. Record plugin availability separately from tool execution, widget rendering and the button response.

Phase 1 acceptance is pending. The diagnostic has no lesson or voice functionality.

## License

MIT. [License](LICENSE)

[reference]: https://github.com/EmCarlss/chatgpt-mcp-app-controls/tree/f56c04e928a3dc7fb0e08d16dc3aeb1bc4d8f84a/skybridge-onboarding
[release]: https://github.com/alpic-ai/skybridge/releases/tag/v2.1.2
[railway]: https://railway.com/project/763920e6-087f-4174-a3c7-0f6d44aa3a2c/service/c8e5b9f9-c54a-4271-b33a-55d0e9459d25?environmentId=77e16904-e1cc-4f57-97ab-c9512a460323
[plugins]: https://chatgpt.com/plugins
[connection]: https://developers.openai.com/plugins/deploy/connect-chatgpt
