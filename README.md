# Japanese Listening for Commuters

An open-source listening practice project for commuters. The planned weekly lesson covers three significant international news stories from the preceding seven days, with 10–15 Japanese sentences per story. Learners will control playback in short segments and selectively reveal Swedish translations. The project starts with Japanese and Swedish and is designed to support other language pairs later.

## Phase 1 status

The server exposes one read-only tool, `show_diagnostic_card`, whose static card contains **ふたご座流星群は**. The card has no JavaScript and needs no external assets. Lessons, host messaging, and audio belong to later phases.

The Phase 1 diagnostic is live at `https://japanese-listening-mcp-production.up.railway.app/mcp`. Railway production is pinned to source commit `be40dd8`.

| Check | Result |
| --- | --- |
| TypeScript build and local HTTP integration | Seven automated tests passed on Node.js 22.12.0. |
| MCP Inspector 2.18.0 | Initialization, tool and resource discovery, tool call, UI metadata probe, and HTML retrieval passed against the public endpoint. |
| Railway production | Deployment succeeded with one service. Public HTTPS `/health` returned HTTP 200 and `ok` on December 6, 2026. |
| ChatGPT rendering | Pending a visual check in ChatGPT. Phase 2 starts after the actual card is visible. |
| ChatGPT Live and native playback | Deferred to the dedicated voice experiment. |

The earlier Sites rendering failure has no confirmed root cause. The official interactive example initializes a host bridge in JavaScript. This diagnostic intentionally uses static HTML so the visual check can establish whether ChatGPT displays a card without that handshake.

## Local development and tests

Use Node.js 22.12 or later and npm. Open the repository root in VS Code or run these commands from a terminal.

```sh
npm ci
npm test
npm start
```

`npm test` builds the TypeScript and exercises the server over HTTP with the official MCP client. Use `npm run build` on its own when you only need to compile. The default endpoints are `http://127.0.0.1:8787/mcp` and `http://127.0.0.1:8787/health`.

### MCP Inspector

With the server running, use the commands below in another terminal. Inspector 2.18.0 has a newer Node.js requirement than the app. These commands run it with Node.js 22.23.5 without adding it to the project dependencies.

```sh
inspector() {
  npx --yes --package=node@22.23.5 --package=@modelcontextprotocol/inspector@2.18.0 mcp-inspector --cli "$@"
}
mcp_url=http://127.0.0.1:8787/mcp
inspector "$mcp_url" --method tools/list --strict
inspector "$mcp_url" --method resources/list
inspector "$mcp_url" --method resources/read --uri ui://japanese-listening/diagnostic-v1.html
inspector "$mcp_url" --method tools/call --tool-name show_diagnostic_card
inspector "$mcp_url" --protocol-era modern --method tools/list --advertise-apps --app-info
```

Check that `_meta.ui.resourceUri` matches the listed and returned resource URI, the MIME type is `text/html;profile=mcp-app`, and the retrieved HTML contains the exact Japanese phrase. The tool result provides a short status message. These are protocol checks. [MCP Inspector](https://github.com/modelcontextprotocol/inspector)

## Railway deployment

1. Push the project to a public GitHub repository. In Railway, create a service from that repository and use its root as the source directory.
2. In the service settings, use Railpack, set the build command to `npm run build`, the start command to `npm start`, and the health check path to `/health`.
3. Generate a public domain under **Networking**. In the service variables, set `HOST` to `0.0.0.0` and `MCP_PUBLIC_HOSTNAME` to the generated bare hostname, such as `your-service.up.railway.app`. Railway supplies `PORT`.
4. Deploy the settings and wait for a successful deployment. Request `https://<domain>/health` and confirm it returns `ok`. Run the Inspector checks above with `mcp_url=https://<domain>/mcp` to confirm that the public endpoint also serves MCP traffic.

[Railway build configuration](https://docs.railway.com/builds/build-configuration) · [Public networking](https://docs.railway.com/networking/public-networking) · [Health checks](https://docs.railway.com/deployments/healthchecks)

To self-host elsewhere, build with `npm ci` and `npm run build`. On the runtime machine, keep `dist/` and `public/` alongside `package.json` and `package-lock.json`, run `npm ci --omit=dev`, then `npm start`. Serve `/mcp` through a public HTTPS reverse proxy that preserves the configured hostname and supports streamed responses. Set `MCP_PUBLIC_HOSTNAME` to the public hostname. Set `HOST` and `PORT` for the network interface and port used by the proxy. The default loopback bind also works with a proxy on the same machine.

## Verify the card in ChatGPT

1. On the web, open **ChatGPT Plugins**, select **+** and **Add custom MCP server**. Name the connection `Japanese Listening for Commuters`, enter `https://japanese-listening-mcp-production.up.railway.app/mcp`, and select **No authentication**. Create and install the plugin in a workspace that allows custom MCP servers. [OpenAI connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt)
2. Open a new chat, type `@`, select the installed plugin, and send `Use Japanese Listening for Commuters to show the Japanese diagnostic card.`
3. Confirm that ChatGPT calls `show_diagnostic_card`. The visual pass condition is a distinct app card in the conversation showing exactly `ふたご座流星群は`. A phrase in a plain chat reply or in tool output does not satisfy this condition.
4. Record the date, platform, browser or app version, and whether the card appeared. Test Safari on macOS and repeat on iOS if the installed plugin is available there. Record an unavailable plugin separately from a blank or missing card after a successful tool call.
5. If the card is absent, recheck the deployed resource in Inspector. If you have updated the server metadata, refresh the plugin connection and retry in a new chat. Record any visible host error and whether the tool call succeeded. If the tool succeeds and the card still fails to render, compare with the official quickstart in the same ChatGPT client and workspace. Keep its MCP Apps initialization bridge intact and use the same test phrase. Keep Phase 1 open until the visual pass condition is observed.

## Architecture and dependencies

The design follows the [OpenAI TypeScript quickstart](https://developers.openai.com/plugins/build/app-quickstart) and [official MCP Apps reference server](https://github.com/modelcontextprotocol/ext-apps/blob/main/examples/quickstart/server.ts). `registerAppTool` and `registerAppResource` from `@modelcontextprotocol/ext-apps` link the tool and resource through the standard URI and MIME type. This project serves a single HTML file in place of the interactive widget in the examples. [MCP Apps specification](https://modelcontextprotocol.io/docs/extensions/apps)

The HTTP entry point uses Node's built-in server and the split v2 SDK packages, `@modelcontextprotocol/server` and `@modelcontextprotocol/node`. The SDK handler serves stateless Streamable HTTP and supports the legacy handshake and the 2026-07-28 protocol. SDK middleware validates the MCP request's Host and Origin headers. `/health` supports deployment checks. [TypeScript SDK HTTP reference](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/http.md)

`zod` defines the empty tool input schema. `@modelcontextprotocol/client` is an MCP Apps peer dependency and drives the integration tests. `typescript` and `@types/node` support compilation and type checking. Exact versions are recorded in `package.json` and `package-lock.json`.

## Privacy

The app receives MCP connection and request metadata and returns the fixed card and tool status. The tool takes no user input. The app keeps no user profiles or lesson state and has no analytics or tracking. It logs startup and the class of unexpected MCP errors without logging request bodies or conversations. The hosting provider may process traffic metadata and retain process logs. ChatGPT processes the conversation and the MCP exchange under its own policies.

## License

[MIT](LICENSE)
