import { App } from "@modelcontextprotocol/ext-apps";

const app = new App({ name: "Japanese listening diagnostic", version: "2.0.0" });

console.info("[Japanese listening diagnostic] MCP Apps initialization started");
try {
  await app.connect();
  console.info("[Japanese listening diagnostic] MCP Apps initialization complete");
} catch (error) {
  const reason = error instanceof Error ? error.message : "Unknown error";
  console.error("[Japanese listening diagnostic] MCP Apps initialization failed", reason);
}
