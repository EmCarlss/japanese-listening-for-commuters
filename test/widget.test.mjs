import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright-core";

// Mocked MCP Apps hosts for the built widget. They cannot establish ChatGPT or Live voice behavior.
const modern = "2026-07-28";
const initial = "ふたご座流星群は";
const alternate = "ふたご座流星群です。";
const speakRequest = phrase => ({
  role: "user",
  content: [{
    type: "text",
    text: "Speak only the following phrase in Japanese, without any introduction, translation, explanation or additional commentary: " + phrase,
  }],
});
let origin = process.env.MCP_TEST_ORIGIN;
let server;

before(async () => {
  if (origin) {
    origin = new URL(origin).origin;
    return;
  }
  server = fork(fileURLToPath(new URL("../dist/__entry.js", import.meta.url)), {
    env: { ...process.env, NODE_ENV: "production", __PORT: "0", SKYBRIDGE_TELEMETRY_DISABLED: "1" },
  });
  const [message] = await once(server, "message", { signal: AbortSignal.timeout(10000) });
  assert.equal(message.type, "skybridge:listening");
  origin = "http://127.0.0.1:" + message.port;
});

after(async () => {
  if (server && server.exitCode === null && server.signalCode === null) {
    const stopped = once(server, "exit");
    server.kill();
    await stopped;
  }
});

async function result(method, params = {}) {
  const headers = {
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
    "MCP-Protocol-Version": modern,
    "Mcp-Method": method,
  };
  if (method === "resources/read") headers["Mcp-Name"] = params.uri;
  if (method === "tools/call") headers["Mcp-Name"] = params.name;
  const response = await fetch(new URL("/mcp", origin), {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": modern,
          "io.modelcontextprotocol/clientInfo": { name: "japanese-listening-widget-tests", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": {
            extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
          },
        },
      },
    }),
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, 200);
  const message = await response.json();
  assert.equal(message.error, undefined);
  return message.result;
}

// Answers the view's MCP Apps requests over postMessage, proxies tools/call to the real server and records
// every message. window.messageResult is the host's ui/message reply.
const hostPage = `<!doctype html>
<meta charset="utf-8">
<iframe sandbox="allow-scripts" style="inline-size: 390px; block-size: 200px; border: 0"></iframe>
<script>
  const iframe = document.querySelector("iframe");
  window.received = [];
  window.messageResult = {};
  const post = message => iframe.contentWindow.postMessage({ jsonrpc: "2.0", ...message }, "*");
  window.addEventListener("message", async ({ source, data }) => {
    if (source !== iframe.contentWindow) return;
    window.received.push(data);
    if (data?.jsonrpc !== "2.0") return;
    if (data.method === "ui/notifications/initialized") {
      post({ method: "ui/notifications/tool-input", params: { arguments: {} } });
      post({ method: "ui/notifications/tool-result", params: window.toolResult });
    }
    if (data.id === undefined) return;
    if (data.method === "ui/initialize") {
      post({ id: data.id, result: {
        protocolVersion: data.params.protocolVersion,
        hostInfo: { name: "mock-host", version: "1.0.0" },
        hostCapabilities: { serverTools: {}, message: { text: {} } },
        hostContext: { theme: "light", displayMode: "inline", availableDisplayModes: ["inline"], locale: "en-US" },
      } });
    } else if (data.method === "tools/call") {
      post({ id: data.id, result: await window.callServerTool(data.params) });
    } else if (data.method === "ui/message") {
      post({ id: data.id, result: window.messageResult });
    } else {
      post({ id: data.id, error: { code: -32601, message: "Method not found" } });
    }
  });
</script>`;

// ChatGPT also injects window.openai. Skybridge routes string prompts to its sendFollowUpMessage, which this
// stub records, and content blocks to ui/message. The getter counts reads to prove Skybridge saw the stub.
const openaiStub = `<script>
  window.openaiReads = 0;
  const openai = {
    view: { mode: "inline" },
    widgetState: null,
    sendFollowUpMessage: async args => parent.postMessage({ openaiFollowUp: args }, "*"),
  };
  Object.defineProperty(window, "openai", { get: () => (window.openaiReads++, openai) });
</script>`;

for (const browserType of [chromium, webkit]) {
  for (const chatgpt of [false, true]) {
    const host = chatgpt ? "a host with window.openai" : "an MCP Apps host";
    test(`${browserType.name()}: Läs upp sends the displayed phrase through ui/message in ${host}`, async () => {
      const { tools: [opener] } = await result("tools/list");
      const { contents: [resource] } = await result("resources/read", { uri: opener._meta.ui.resourceUri });
      const open = await result("tools/call", { name: "show_diagnostic_card", arguments: {} });
      const browser = await browserType.launch();
      try {
        const page = await browser.newPage();
        await page.exposeFunction("callServerTool", ({ name, arguments: args }) =>
          result("tools/call", { name, arguments: args }));
        await page.setContent(hostPage);
        await page.evaluate(([html, toolResult]) => {
          window.toolResult = toolResult;
          document.querySelector("iframe").srcdoc = html;
        }, [(chatgpt ? openaiStub : "") + resource.text, open]);
        const view = await (await page.$("iframe")).contentFrame();
        const phraseIs = phrase => view.waitForFunction(
          expected => document.querySelector("p[lang=ja]")?.textContent === expected, phrase);
        const requests = () => page.evaluate(() => window.received.filter(message => message.method === "ui/message"));
        const pressSpeak = async count => {
          await view.getByRole("button", { name: "Läs upp" }).click();
          await page.waitForFunction(
            n => window.received.filter(message => message.method === "ui/message").length === n, count);
        };
        const status = view.getByRole("status");

        await phraseIs(initial);
        const methods = await page.evaluate(() => window.received.map(message => message.method));
        assert.ok(methods.includes("ui/initialize"));
        assert.ok(methods.includes("ui/notifications/initialized"));

        await pressSpeak(1);
        await view.getByRole("button", { name: "Byt fras" }).click();
        await phraseIs(alternate);
        await pressSpeak(2);
        await pressSpeak(3);
        assert.deepEqual((await requests()).map(request => request.params),
          [speakRequest(initial), speakRequest(alternate), speakRequest(alternate)]);

        await page.evaluate(() => { window.messageResult = { isError: true }; });
        await pressSpeak(4);
        await status.waitFor();
        assert.equal(await status.textContent(), "Uppläsningsbegäran kunde inte skickas. Försök igen.");
        await phraseIs(alternate);
        await page.evaluate(() => { window.messageResult = {}; });
        await pressSpeak(5);
        await status.waitFor({ state: "detached" });
        assert.deepEqual((await requests()).at(-1).params, speakRequest(alternate));

        await view.getByRole("button", { name: "Byt fras" }).click();
        await phraseIs(initial);
        await pressSpeak(6);
        assert.deepEqual((await requests()).at(-1).params, speakRequest(initial));

        assert.equal(await page.evaluate(() => window.received.some(message => message.openaiFollowUp)), false);
        if (chatgpt) assert.ok(await view.evaluate(() => window.openaiReads) > 0);
      } finally {
        await browser.close();
      }
    });
  }
}
