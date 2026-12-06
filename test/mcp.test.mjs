import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { request } from "node:http";
import { after, before, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createHttpServer } from "../src/server.ts";

const toolName = "show_diagnostic_card";
const resourceUri = "ui://japanese-listening/diagnostic-v3.html";
const mimeType = "text/html;profile=mcp-app";
const phrase = "ふたご座流星群は";
const alternatePhrase = "ふたご座流星群です。";
const modernVersion = "2026-07-28";
const appCapabilities = { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [mimeType] } } };
const publicHostname = "diagnostic.example";
const server = createHttpServer(publicHostname);
const client = new Client({ name: "diagnostic-tests", version: "1.0.0" }, {
  capabilities: appCapabilities,
  versionNegotiation: { mode: "legacy" },
});
let baseUrl;

before(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  baseUrl = new URL(`http://127.0.0.1:${server.address().port}`);
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseUrl)));
});

after(async () => {
  await client.close();
  if (server.listening) {
    server.close();
    await once(server, "close");
  }
});

test("the listed read-only tool links to the listed UI resource", async () => {
  const { tools } = await client.listTools();
  const { resources } = await client.listResources();

  assert.equal(tools.length, 1);
  assert.equal(resources.length, 1);
  assert.equal(tools[0].name, toolName);
  assert.equal(tools[0].annotations.readOnlyHint, true);
  assert.equal(tools[0]._meta.ui.resourceUri, resourceUri);
  assert.equal(resources[0].uri, tools[0]._meta.ui.resourceUri);
  assert.equal(resources[0].mimeType, mimeType);
});

test("resources/read returns the inline borderless widget with one button", async () => {
  const { contents } = await client.readResource({ uri: resourceUri });

  assert.equal(contents.length, 1);
  assert.equal(contents[0].uri, resourceUri);
  assert.equal(contents[0].mimeType, mimeType);
  assert.equal(contents[0]._meta.ui.prefersBorder, false);
  assert.deepEqual(contents[0]._meta["openai/ui"].availableDisplayModes, ["inline"]);
  const { text } = contents[0];
  const source = await readFile(new URL("../public/japanese-widget.html", import.meta.url), "utf8");
  assert.equal(text, source);

  const scripts = [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/giu)];
  assert.equal(scripts.length, 1);
  assert.doesNotMatch(scripts[0][0], /^<script[^>]*\bsrc\s*=/iu);
  assert.match(scripts[0][1], /ui\/initialize/u);
  assert.match(scripts[0][1], /ui\/notifications\/initialized/u);
  assert.match(scripts[0][1], /tools\/call/u);
  assert.doesNotMatch(scripts[0][1], /window\.openai/u);

  const markup = text.replace(scripts[0][0], "");
  assert.equal([...markup.matchAll(/<button\b/giu)].length, 1);
  assert.match(markup, /<p id="phrase" lang="ja"/u);
  assert.doesNotMatch(markup, /<(?:link|iframe)\b|\bsrc\s*=/iu);
});

test("the tool returns the initial phrase in text and structured content", async () => {
  const result = await client.callTool({ name: toolName });

  assert.notEqual(result.isError, true);
  assert.equal(result.content[0].type, "text");
  assert.equal(result.content[0].text, phrase);
  assert.deepEqual(result.structuredContent, { phrase, alternate: false });
});

test("the button can request either phrase without changing other viewers' initial phrase", async () => {
  const changed = await client.callTool({ name: toolName, arguments: { alternate: true } });
  assert.deepEqual(changed.structuredContent, { phrase: alternatePhrase, alternate: true });
  const initial = await client.callTool({ name: toolName });
  assert.deepEqual(initial.structuredContent, { phrase, alternate: false });
  const reset = await client.callTool({ name: toolName, arguments: { alternate: false } });
  assert.deepEqual(reset.structuredContent, initial.structuredContent);
});

test("the tool rejects unexpected arguments", async () => {
  const result = await client.callTool({ name: toolName, arguments: { extra: true } });
  assert.equal(result.isError, true);
});

test("unregistered resources cannot be retrieved", async () => {
  await assert.rejects(client.readResource({ uri: "ui://japanese-listening/missing.html" }));
});

test("the two prior card URIs are no longer registered", async () => {
  await assert.rejects(client.readResource({ uri: "ui://japanese-listening/diagnostic-v1.html" }));
  await assert.rejects(client.readResource({ uri: "ui://japanese-listening/diagnostic-v2.html" }));
});

test("initialization follows the Quickstart's stateless JSON response mode", async () => {
  for (const [offered, expected] of [
    ["2025-11-25", "2025-11-25"],
    ["2025-06-18", "2025-06-18"],
    [modernVersion, "2025-11-25"],
  ]) {
    const response = await postMcp("initialize", {
      protocolVersion: offered, capabilities: {}, clientInfo: { name: "test", version: "1" },
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^application\/json/u);
    assert.equal(response.headers.get("mcp-session-id"), null);
    assert.equal((await response.json()).result.protocolVersion, expected);
  }
});

test("the 2026-07-28 SDK client discovers, reads and calls the widget without falling back", async (t) => {
  const modern = new Client({ name: "modern-diagnostic-test", version: "1.0.0" }, {
    capabilities: appCapabilities,
    versionNegotiation: { mode: { pin: modernVersion } },
  });
  t.after(() => modern.close());
  await modern.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseUrl)));

  assert.equal(modern.getProtocolEra(), "modern");
  assert.ok(modern.getServerCapabilities().tools);
  const { tools } = await modern.listTools();
  assert.equal(tools[0]._meta.ui.resourceUri, resourceUri);
  const { resources } = await modern.listResources();
  assert.equal(resources[0].mimeType, mimeType);
  const { contents } = await modern.readResource({ uri: resourceUri });
  assert.equal(contents[0]._meta.ui.prefersBorder, false);
  assert.equal(contents[0].text, await readFile(new URL("../public/japanese-widget.html", import.meta.url), "utf8"));
  const result = await modern.callTool({ name: toolName, arguments: { alternate: true } });
  assert.deepEqual(result.structuredContent, { phrase: alternatePhrase, alternate: true });
});

test("a valid 2026-07-28 tool request needs no prior discovery or session", async () => {
  const response = await postMcp("tools/call", {
    name: toolName, arguments: {}, _meta: modernEnvelope(),
  }, {
    "MCP-Protocol-Version": modernVersion,
    "Mcp-Method": "tools/call",
    "Mcp-Name": toolName,
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("mcp-session-id"), null);
  const { result } = await response.json();
  assert.deepEqual(result.structuredContent, { phrase, alternate: false });
});

test("2026-07-28 validation rejects missing metadata and mismatched transport headers", async () => {
  const versionHeader = { "MCP-Protocol-Version": modernVersion };
  const headerOnly = await postMcp("tools/list", {}, versionHeader);
  assert.equal(headerOnly.status, 400);
  assert.equal((await headerOnly.json()).error.code, -32602);

  const mismatchedVersion = await postMcp("tools/list", { _meta: modernEnvelope() }, {
    "MCP-Protocol-Version": "2025-11-25", "Mcp-Method": "tools/list",
  });
  assert.equal(mismatchedVersion.status, 400);
  assert.equal((await mismatchedVersion.json()).error.code, -32020);

  const wrongName = await postMcp("resources/read", {
    uri: resourceUri, _meta: modernEnvelope(),
  }, { ...versionHeader, "Mcp-Method": "resources/read", "Mcp-Name": "ui://wrong/resource.html" });
  assert.equal(wrongName.status, 400);
  assert.equal((await wrongName.json()).error.code, -32020);
});

test("unsupported modern versions return the supported version without executing the tool", async () => {
  const futureVersion = "2099-01-01";
  const response = await postMcp("tools/call", {
    name: toolName, arguments: {}, _meta: modernEnvelope(futureVersion),
  }, {
    "MCP-Protocol-Version": futureVersion,
    "Mcp-Method": "tools/call",
    "Mcp-Name": toolName,
  });
  assert.equal(response.status, 400);
  const { error } = await response.json();
  assert.equal(error.code, -32022);
  assert.equal(error.data.requested, futureVersion);
  assert.ok(error.data.supported.includes(modernVersion));
});

test("the health check is reachable and unrelated routes return 404", async () => {
  const health = await fetch(new URL("/health", baseUrl));
  assert.equal(health.status, 200);
  assert.equal(await health.text(), "ok\n");
  assert.equal((await fetch(new URL("/missing", baseUrl))).status, 404);
});

test("MCP rejects an untrusted Origin and accepts the configured public hostname", async () => {
  const url = new URL("/mcp", baseUrl);
  const response = await fetch(url, { headers: { Origin: "https://untrusted.example" } });
  assert.equal(response.status, 403);
  await response.text();

  assert.equal(await mcpPreflightStatus(url, publicHostname), 204);
  assert.equal(await mcpPreflightStatus(url, "untrusted.example"), 403);
});

test("MCP preflight allows the required modern request headers", async () => {
  const response = await fetch(new URL("/mcp", baseUrl), {
    method: "OPTIONS", headers: { Origin: "https://chatgpt.com" },
  });
  assert.equal(response.status, 204);
  const allowed = response.headers.get("access-control-allow-headers").split(/,\s*/u);
  for (const header of ["mcp-protocol-version", "mcp-method", "mcp-name"]) {
    assert.ok(allowed.includes(header));
  }
});

function modernEnvelope(version = modernVersion) {
  return {
    "io.modelcontextprotocol/protocolVersion": version,
    "io.modelcontextprotocol/clientInfo": { name: "wire-test", version: "1.0.0" },
    "io.modelcontextprotocol/clientCapabilities": appCapabilities,
  };
}

function postMcp(method, params, headers = {}) {
  return fetch(new URL("/mcp", baseUrl), {
    method: "POST",
    headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(5000),
  });
}

function mcpPreflightStatus(url, host) {
  return new Promise((resolve, reject) => {
    request(url, { method: "OPTIONS", headers: { Host: host, Origin: "https://chatgpt.com" } }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on("error", reject).end();
  });
}
