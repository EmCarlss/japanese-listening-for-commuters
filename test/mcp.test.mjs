import assert from "node:assert/strict";
import { once } from "node:events";
import { get } from "node:http";
import { after, before, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createHttpServer } from "../dist/server.js";

const toolName = "show_diagnostic_card";
const resourceUri = "ui://japanese-listening/diagnostic-v1.html";
const mimeType = "text/html;profile=mcp-app";
const phrase = "ふたご座流星群は";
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

test("resources/read returns the Japanese phrase in static HTML", async () => {
  const { contents } = await client.readResource({ uri: resourceUri });

  assert.equal(contents.length, 1);
  assert.equal(contents[0].uri, resourceUri);
  assert.equal(contents[0].mimeType, mimeType);
  assert.ok(contents[0].text.includes(`<main>${phrase}</main>`));
  assert.doesNotMatch(contents[0].text, /<(?:script|button|a|form|input|textarea|select)\b|\bon\w+\s*=/iu);
});

test("the tool call returns text independently of the card", async () => {
  const result = await client.callTool({ name: toolName });

  assert.notEqual(result.isError, true);
  assert.equal(result.content[0].type, "text");
  assert.ok(result.content[0].text.length > 0);
  assert.ok(!result.content[0].text.includes(phrase));
  assert.equal(result.structuredContent, undefined);
});

test("the tool rejects unexpected arguments", async () => {
  const result = await client.callTool({ name: toolName, arguments: { extra: true } });
  assert.equal(result.isError, true);
});

test("unregistered resources cannot be retrieved", async () => {
  await assert.rejects(client.readResource({ uri: "ui://japanese-listening/missing.html" }));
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

  // The stateless transport returns 405 for standalone GET requests.
  assert.equal(await mcpGetStatus(url, publicHostname), 405);
  assert.equal(await mcpGetStatus(url, "untrusted.example"), 403);
});

function mcpGetStatus(url, host) {
  return new Promise((resolve, reject) => {
    get(url, { headers: { Host: host, Accept: "text/event-stream" } }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on("error", reject);
  });
}
