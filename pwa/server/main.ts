import { createApp } from "./app.ts";
import { configProblems, loadConfig } from "./config.ts";

// Server entry point. Configuration problems are printed by name only; secret values are never logged.

const config = loadConfig();
for (const problem of configProblems(config)) console.warn(`Configuration: ${problem}`);
if (config.production && !config.publicOrigin) {
  console.error("Refusing to start in production without PUBLIC_ORIGIN.");
  process.exit(1);
}
if (config.production && config.mockProviders) console.warn("Configuration: MOCK_PROVIDERS is enabled in production. Mock voices and lessons are labelled as such.");

const app = await createApp(config);
app.server.listen(config.port, () => {
  const providers = app.speech.providers().map(provider => provider.id).join(", ") || "none";
  console.log(`Japanese Listening PWA listening on port ${config.port} (speech providers: ${providers}; lesson generator: ${config.openai ? "openai" : config.mockProviders ? "mock" : "none"})`);
});

let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    console.log(`Received ${signal}, shutting down.`);
    void app.close().then(() => process.exit(0));
    setTimeout(() => process.exit(1), 25_000).unref();
  });
}
