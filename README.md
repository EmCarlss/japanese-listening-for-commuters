# Japanese Listening for Commuters

Japanese listening practice for commuters who want to use graphical controls without speaking. The long-term plan includes short Japanese phrases, contextual Swedish translations, configurable lessons, and separate validation of ChatGPT Live audio.

## Phase 1

The production MCP endpoint is `https://japanese-listening-mcp-production.up.railway.app/mcp`. `show_diagnostic_card` opens a widget with **ふたご座流星群は** and one **Byt fras** button. The button calls the tool through the MCP Apps bridge and toggles the phrase between **ふたご座流星群は** and **ふたご座流星群です。**

The widget requests inline mode and sets `_meta.ui.prefersBorder: false` on the versioned resource `ui://japanese-listening/diagnostic-v3.html`. The Japanese text and button sit on a transparent surface with no outer card styling. Host colors and fonts use MCP Apps style variables when available. The control has a 44 px minimum touch height and wraps with the phrase on narrow screens. ChatGPT controls the final placement. [OpenAI UI guidelines](https://developers.openai.com/plugins/concepts/ui-guidelines) · [OpenAI resource reference](https://developers.openai.com/plugins/reference)

### Comparison and recovery

| Revision | Result and architecture |
| --- | --- |
| `be40dd8` · `phase-1-static-card-baseline` | The static HTML had no iframe handshake. Safari timed out after the tool call. |
| `214cf12` · `phase-1-sdk-bridge-baseline` | The Vite-bundled `App.connect()` initialized in the official Basic Host. ChatGPT still timed out in Safari and the iPhone app. The server used the split v2 SDK and its HTTP adapter. |
| `1a5fcb8` · Quickstart rebuild | The inline widget initialized in Basic Host. ChatGPT reported that `2026-07-28` was unsupported. The rebuild shared the official control's monolithic SDK and legacy HTTP transport. |
| Verified OpenAI Quickstart control | The unmodified Todo sample rendered inline and its Add button worked in the user's Safari test. It uses a single HTML file with the explicit `postMessage` lifecycle, the monolithic TypeScript SDK, and stateless Streamable HTTP with JSON responses. |
| Verified compatibility control | The Japanese phrase and button rendered in the Safari side panel. The phrase matched the alternate value. Widget state persistence remains unverified. |

The missing handshake explains why the static revision could not initialize in the official Basic Host. The exact cause of the later ChatGPT timeout remains unverified. The successful controls are evidence that Safari and the Railway-hosted custom app setup can render an app in the user's environment.

The widget uses the Quickstart's explicit `ui/initialize` → `ui/notifications/initialized` lifecycle. It renders two fixed read-only results from `structuredContent`. The single HTML file has inline JavaScript and CSS, with no widget build step or external assets. [OpenAI Quickstart](https://developers.openai.com/plugins/build/app-quickstart)

### MCP protocol compatibility

The Quickstart rebuild and the official control had identical versions and integrity hashes for every runtime dependency, including `@modelcontextprotocol/sdk` 1.32.2 and `@modelcontextprotocol/ext-apps` 1.7.5. Both used the same stateless JSON transport. Both negotiated `2025-11-25` in `initialize` and returned HTTP 400 for valid `2026-07-28` requests. The earlier `214cf12` revision successfully handled modern discovery and resource retrieval when replayed locally, so the protocol error does not establish the cause of the earlier timeout.

The endpoint now uses the split v2 SDK with the official request classifier, Node adapter, and `createMcpHandler` for modern traffic. `2026-07-28` uses per-request metadata and matching routing headers, with optional `server/discover` and no `initialize` or MCP session. The standalone GET stream is replaced by request-scoped responses and explicit subscriptions for change notifications. Legacy requests keep the Quickstart's JSON response mode. Both routes use the same tool and resource registrations. The iframe bridge is separate from the server protocol, and the HTML remains unchanged. [MCP Streamable HTTP specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) · [SDK migration guide](https://ts.sdk.modelcontextprotocol.io/v2/migration/support-2026-07-28)

The two control apps remain available in the separate [ChatGPT MCP App Controls project](https://railway.com/project/88ba2f57-322d-4b07-a56d-00ab92b20ba6). The previous revisions are available for comparison. Re-pinning to `1a5fcb8` restores the Quickstart rebuild and its legacy-only protocol support. Refresh the ChatGPT connection after changing the deployed revision.

## Local development and tests

Use Node.js 22.12 or later within Node 22.x.

```sh
npm ci
npm test
npm start
```

`npm test` type-checks the server and tests both protocol versions, including modern discovery, direct tool invocation without a session, malformed requests, and legacy negotiation and JSON responses. It also checks the resource metadata and phrase results. The default endpoints are `http://127.0.0.1:8787/mcp` and `http://127.0.0.1:8787/health`.

With the server running, use MCP Inspector to check the advertised UI resource and tool result.

```sh
inspector() {
  npx --yes --package=node@22.23.5 --package=@modelcontextprotocol/inspector@2.18.0 mcp-inspector --cli "$@"
}
mcp_url=http://127.0.0.1:8787/mcp
inspector "$mcp_url" --method tools/list
inspector "$mcp_url" --method resources/list
inspector "$mcp_url" --method resources/read --uri ui://japanese-listening/diagnostic-v3.html
inspector "$mcp_url" --method tools/call --tool-name show_diagnostic_card
inspector "$mcp_url" --method tools/call --tool-name show_diagnostic_card --tool-arg alternate=true
inspector "$mcp_url" --protocol-era modern --method tools/call --tool-name show_diagnostic_card
```

The resource MIME type is `text/html;profile=mcp-app`. The official Basic Host can check iframe initialization and the button's `tools/call` round trip. ChatGPT acceptance requires the separate tests below. [Official Basic Host](https://github.com/modelcontextprotocol/ext-apps/tree/main/examples/basic-host)

Production deployment `782b745` passed `/health`, discovery, resource retrieval, and tool invocation in both protocol eras. The direct `2026-07-28` tool call succeeded without a session. The `2025-11-25` handshake returned JSON. All 15 automated tests passed from a clean install. The deployed widget also initialized and toggled in Basic Host in Chrome and a narrow WebKit viewport. Manual Safari and iPhone acceptance remains pending.

## Railway and self-hosting

Reuse the [Japanese Listening Railway project](https://railway.com/project/763920e6-087f-4174-a3c7-0f6d44aa3a2c). The service uses Railpack, `npm run build`, `npm start`, and `/health` for the deployment health check. Set `HOST=0.0.0.0` and `MCP_PUBLIC_HOSTNAME` to the bare public hostname. Railway supplies `PORT`. For another host, use the same commands and serve `/mcp` through a public HTTPS reverse proxy that preserves the configured hostname. The project needs one Node process.

## ChatGPT acceptance

1. In Safari on macOS, open **ChatGPT Plugins** in the workspace with the installed Japanese Listening connection. Open **Japanese Listening for Commuters** and choose **Refresh**. Confirm that `show_diagnostic_card` appears. If the tool metadata is shown, check that its resource ends in `diagnostic-v3.html`. [OpenAI connection and refresh guide](https://developers.openai.com/plugins/deploy/connect-chatgpt)
2. For a first installation, choose **+ → Add custom MCP server**, enter the production endpoint above and select **No authentication**. Create and install the plugin in a workspace that allows custom MCP connections.
3. In a new chat, select the plugin with `@` and send `Call show_diagnostic_card with no arguments and display the Japanese Listening widget.`
4. Check for an inline, borderless widget displaying **ふたご座流星群は**. Click **Byt fras** and check for **ふたご座流星群です。** Click again to return to the first phrase. Record placement and any initialization error separately from successful tool invocation.
5. In the native iPhone app, use the same account and workspace, select the refreshed plugin in a new chat, and repeat the prompt and button checks. Record separately if the plugin cannot be selected. Phase 2 starts after manual approval of Phase 1.

## Privacy

The tool accepts an optional boolean selecting a fixed phrase. The server keeps no lesson or user state. The currently displayed phrase is held in the widget while it is open. The server logs startup and the class of unexpected MCP errors. ChatGPT and Railway process their respective request metadata under their own policies.

[MIT license](LICENSE)
