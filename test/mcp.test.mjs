import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { request } from "node:http";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createHttpServer } from "../src/server.ts";

const toolName = "show_diagnostic_card";
const resourceUri = "ui://japanese-listening/diagnostic-v3.html";
const mimeType = "text/html;profile=mcp-app";
const phrase = "ふたご座流星群は";
const alternatePhrase = "ふたご座流星群です。";
const publicHostname = "diagnostic.example";
const server = createHttpServer(publicHostname);
const client = new Client({ name: "diagnostic-tests", version: "1.0.0" }, {
  capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [mimeType] } } },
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
  const response = await fetch(new URL("/mcp", baseUrl), {
    method: "POST",
    headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } },
    }),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^application\/json/u);
  assert.equal(response.headers.get("mcp-session-id"), null);
  assert.equal((await response.json()).result.protocolVersion, "2025-11-25");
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

function mcpPreflightStatus(url, host) {
  return new Promise((resolve, reject) => {
    request(url, { method: "OPTIONS", headers: { Host: host, Origin: "https://chatgpt.com" } }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on("error", reject).end();
  });
}
