import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import {
  hostHeaderValidation,
  originValidation,
  toNodeHandler,
} from "@modelcontextprotocol/node";
import {
  createMcpHandler,
  localhostAllowedHostnames,
  localhostAllowedOrigins,
  McpServer,
} from "@modelcontextprotocol/server";
import { z } from "zod";

const resourceUri = "ui://japanese-listening/diagnostic-v1.html";
const cardHtml = readFileSync(new URL("../public/diagnostic-card.html", import.meta.url), "utf8");

function createMcpServer() {
  const server = new McpServer({ name: "japanese-listening-for-commuters", version: "0.1.0" });

  registerAppTool(server, "show_diagnostic_card", {
    title: "Show Japanese diagnostic card",
    description: "Open the static Japanese listening card to check whether the host renders MCP Apps UI.",
    inputSchema: z.strictObject({}),
    annotations: {
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: { ui: { resourceUri } },
  }, () => ({
    content: [{ type: "text", text: "The diagnostic resource contains a fixed Japanese phrase. Check the app card for the phrase." }],
  }));

  registerAppResource(server, "Japanese listening diagnostic", resourceUri, {
    mimeType: RESOURCE_MIME_TYPE,
  }, () => ({
    contents: [{ uri: resourceUri, mimeType: RESOURCE_MIME_TYPE, text: cardHtml }],
  }));

  return server;
}

export function createHttpServer(publicHostname?: string) {
  const allowedHosts = localhostAllowedHostnames();
  if (publicHostname) allowedHosts.push(publicHostname);

  const validateHost = hostHeaderValidation(allowedHosts);
  const validateOrigin = originValidation([...localhostAllowedOrigins(), "chatgpt.com"]);
  const reportError = (error: Error) => console.error(`MCP request failed (${error.name}).`);
  const handler = createMcpHandler(createMcpServer, { onerror: reportError });
  const handleMcp = toNodeHandler(handler, { onerror: reportError });

  return createServer((request, response) => {
    const path = request.url?.split("?", 1)[0];

    if (path === "/health" && request.method === "GET") {
      response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end("ok\n");
      return;
    }

    if (path === "/mcp") {
      if (validateHost(request, response) && validateOrigin(request, response)) {
        void handleMcp(request, response);
      }
      return;
    }

    response.writeHead(404).end();
  });
}
