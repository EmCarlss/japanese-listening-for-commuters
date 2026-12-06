import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const modern = "2026-07-28";
const legacy = "2025-11-25";
const mimeType = "text/html;profile=mcp-app";
const clientInfo = { name: "japanese-listening-tests", version: "1.0.0" };
const capabilities = { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [mimeType] } } };
const initial = { phrase: "ふたご座流星群は", alternate: false };
const alternate = { phrase: "ふたご座流星群です。", alternate: true };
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

async function rpc(method, params = {}, version = modern) {
  const headers = { Accept: "application/json, text/event-stream", "Content-Type": "application/json" };
  if (version === modern) {
    headers["MCP-Protocol-Version"] = modern;
    headers["Mcp-Method"] = method;
    if (method === "resources/read") headers["Mcp-Name"] = params.uri;
    if (method === "tools/call") headers["Mcp-Name"] = params.name;
    params = {
      ...params,
      _meta: {
        "io.modelcontextprotocol/protocolVersion": modern,
        "io.modelcontextprotocol/clientInfo": clientInfo,
        "io.modelcontextprotocol/clientCapabilities": capabilities,
      },
    };
  } else if (method !== "initialize") {
    headers["MCP-Protocol-Version"] = legacy;
  }

  const response = await fetch(new URL("/mcp", origin), {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("mcp-session-id"), null);
  const type = response.headers.get("content-type");
  assert.match(type, version === modern ? /^application\/json/u : /^text\/event-stream/u);
  const text = await response.text();
  const data = version === modern ? text : text.split("\n").find(line => line.startsWith("data: ")).slice(6);
  return JSON.parse(data);
}

async function result(method, params, version) {
  const message = await rpc(method, params, version);
  assert.equal(message.error, undefined);
  return message.result;
}

test("the native production server is healthy and discoverable over modern MCP", async () => {
  const health = await fetch(new URL("/assets/health", origin));
  assert.equal(health.status, 200);
  assert.equal(await health.text(), "ok\n");
  const discovery = await result("server/discover");
  assert.ok(discovery.supportedVersions.includes(modern));
  assert.ok(discovery.capabilities.tools);
  assert.ok(discovery.capabilities.resources);
});

test("only the opener links to the registered, versioned and borderless widget", async () => {
  const { tools } = await result("tools/list");
  const { resources } = await result("resources/list");
  assert.deepEqual(tools.map(tool => tool.name), ["show_diagnostic_card", "change_phrase"]);
  assert.ok(tools.every(tool => tool.annotations.readOnlyHint));
  const [opener, changer] = tools;
  const uri = opener._meta.ui.resourceUri;
  assert.equal(opener._meta["ui/resourceUri"], uri);
  assert.equal(changer._meta?.ui?.resourceUri, undefined);
  assert.match(uri, /^ui:\/\/views\/ext-apps\/diagnostic-card\.html\?v=[0-9a-f]{8}$/u);
  assert.equal(resources.length, 1);
  assert.equal(resources[0].uri, uri);
  assert.equal(resources[0]._meta.ui.domain, origin);
  assert.equal(resources[0]._meta.ui.prefersBorder, false);

  const { contents: [resource] } = await result("resources/read", { uri });
  assert.equal(resource.uri, uri);
  assert.equal(resource.mimeType, mimeType);
  assert.deepEqual(resource._meta.ui, resources[0]._meta.ui);
  assert.equal(resource._meta["openai/ui"]?.availableDisplayModes, undefined);

  const oldUri = uri.replace(/\?v=.*/u, "?v=00000000");
  const { contents: [old] } = await result("resources/read", { uri: oldUri });
  assert.equal(old.uri, oldUri);
  assert.equal(old.text, resource.text);
});

test("the production HTML loads both Skybridge assets from its advertised HTTPS or loopback origin", async () => {
  const { resources: [{ uri }] } = await result("resources/list");
  const { contents: [resource] } = await result("resources/read", { uri });
  assert.deepEqual(resource._meta.ui.csp.resourceDomains, [origin]);
  const script = resource.text.match(/import\('([^']+)'\)/u)?.[1];
  const stylesheet = resource.text.match(/rel="stylesheet"[^>]+href="([^"]+)"/u)?.[1];
  for (const [url, type] of [[script, /javascript/u], [stylesheet, /text\/css/u]]) {
    assert.ok(url);
    const asset = new URL(url);
    assert.equal(asset.origin, origin);
    assert.match(asset.pathname, /^\/assets\/assets\//u);
    const response = await fetch(asset, { headers: { Origin: "https://sandbox.example" } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), type);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.ok((await response.text()).length);
  }
});

test("the button requests a specific phrase and retries do not advance shared state", async () => {
  const open = await result("tools/call", { name: "show_diagnostic_card", arguments: {} });
  assert.deepEqual(open.structuredContent, initial);
  assert.deepEqual(open.content, [{ type: "text", text: initial.phrase }]);

  for (const expected of [alternate, alternate, initial]) {
    const change = await result("tools/call", { name: "change_phrase", arguments: { alternate: expected.alternate } });
    assert.equal(change.isError, false);
    assert.deepEqual(change.structuredContent, expected);
    assert.deepEqual(change.content, [{ type: "text", text: expected.phrase }]);
  }
  const fresh = await result("tools/call", { name: "show_diagnostic_card", arguments: {} });
  assert.deepEqual(fresh.structuredContent, initial);
});

test("the change tool rejects a non-boolean phrase selection", async () => {
  const message = await rpc("tools/call", { name: "change_phrase", arguments: { alternate: "true" } });
  assert.ok(message.error || message.result?.isError);
  assert.equal(message.result?.structuredContent, undefined);
});

test("legacy initialization and tool calls use Skybridge's native SSE responses", async () => {
  const init = await result("initialize", { protocolVersion: legacy, capabilities, clientInfo }, legacy);
  assert.equal(init.protocolVersion, legacy);
  const change = await result("tools/call", { name: "change_phrase", arguments: { alternate: true } }, legacy);
  assert.deepEqual(change.structuredContent, alternate);
});
