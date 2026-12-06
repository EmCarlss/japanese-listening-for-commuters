import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import {
  createMcpHandler,
  isLegacyRequest,
  McpServer,
  WebStandardStreamableHTTPServerTransport,
} from "@modelcontextprotocol/server";
import { z } from "zod";

const mcpPath = "/mcp";
const mcpMethods = new Set(["POST", "GET", "DELETE"]);
const resourceUri = "ui://japanese-listening/diagnostic-v3.html";
const widgetHtml = readFileSync(new URL("../public/japanese-widget.html", import.meta.url), "utf8");
const resourceMetadata = {
  ui: { prefersBorder: false },
  "openai/ui": { availableDisplayModes: ["inline"] },
};
const phrases = ["ふたご座流星群は", "ふたご座流星群です。"] as const;

function createMcpServer() {
  const server = new McpServer({ name: "japanese-listening-for-commuters", version: "0.1.0" });

  registerAppResource(server, "Japanese listening widget", resourceUri, {
    mimeType: RESOURCE_MIME_TYPE,
  }, async () => ({
    contents: [{
      uri: resourceUri,
      mimeType: RESOURCE_MIME_TYPE,
      text: widgetHtml,
      _meta: resourceMetadata,
    }],
  }));

  registerAppTool(server, "show_diagnostic_card", {
    title: "Show Japanese practice phrase",
    description: "Open the Japanese listening widget with its first phrase, or return the alternate phrase when requested.",
    inputSchema: z.strictObject({ alternate: z.boolean().optional() }),
    outputSchema: z.object({ phrase: z.string(), alternate: z.boolean() }),
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri } },
  }, async ({ alternate = false }) => {
    const phrase = alternate ? phrases[1] : phrases[0];
    return {
      content: [{ type: "text", text: phrase }],
      structuredContent: { phrase, alternate },
    };
  });

  return server;
}

function hostname(value: string) {
  try {
    return new URL(value).hostname;
  } catch {
    return "";
  }
}

export function createHttpServer(publicHostname?: string) {
  const localHostnames = ["localhost", "127.0.0.1", "[::1]"];
  const allowedHosts = new Set(localHostnames);
  if (publicHostname) allowedHosts.add(publicHostname);
  const allowedOrigins = new Set([...localHostnames, "chatgpt.com"]);
  const reportError = (error: Error) => console.error(`MCP request failed (${error.name}).`);
  const modern = createMcpHandler(createMcpServer, { legacy: "reject", onerror: reportError });
  const handleMcp = toNodeHandler({
    async fetch(request) {
      // Route the Quickstart's legacy JSON exchanges using the SDK's era classifier.
      if (request.method !== "POST" || !await isLegacyRequest(request)) {
        return modern.fetch(request);
      }

      const server = createMcpServer();
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      try {
        await server.connect(transport);
        return await transport.handleRequest(request);
      } finally {
        await server.close();
      }
    },
  }, { onerror: reportError });

  return createServer(async (req, res) => {
    const path = req.url?.split("?", 1)[0];

    if (path === "/health" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end("ok\n");
      return;
    }

    if (path !== mcpPath) {
      res.writeHead(404).end("Not Found");
      return;
    }

    const origin = req.headers.origin;
    if (!allowedHosts.has(hostname(`http://${req.headers.host ?? ""}`)) ||
        (origin !== undefined && !allowedOrigins.has(hostname(origin)))) {
      res.writeHead(403).end("Forbidden");
      return;
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
        "Access-Control-Allow-Headers": "content-type, mcp-session-id, mcp-protocol-version, mcp-method, mcp-name",
        "Access-Control-Expose-Headers": "Mcp-Session-Id",
      }).end();
      return;
    }

    if (!req.method || !mcpMethods.has(req.method)) {
      res.writeHead(405, { Allow: "POST, GET, DELETE, OPTIONS" }).end("Method Not Allowed");
      return;
    }

    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");

    await handleMcp(req, res);
  });
}
