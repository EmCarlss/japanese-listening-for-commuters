import { createHttpServer } from "./server.ts";

const host = process.env.HOST ?? "127.0.0.1";
const port = Number(process.env.PORT ?? "8787");
const server = createHttpServer(process.env.MCP_PUBLIC_HOSTNAME);

server.listen(port, host, () => {
  const address = server.address();
  if (address && typeof address !== "string") {
    console.log(`MCP server listening on ${host}, port ${address.port}, path /mcp`);
  }
});
