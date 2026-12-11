import { spawn } from "node:child_process";

// Runs the API server and the Vite dev server together. Vite proxies /api to the server.
const run = (command, args, env = {}) => spawn(command, args, { stdio: "inherit", env: { ...process.env, ...env } });
const server = run("npm", ["run", "dev:server"]);
const client = run("npx", ["vite", "--host"]);
const stop = () => {
  server.kill("SIGTERM");
  client.kill("SIGTERM");
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
server.on("exit", stop);
client.on("exit", stop);
