import { rmSync } from "node:fs";

// Each run starts with an empty server data directory: no sessions, usage or cached audio from earlier runs.
export default function globalSetup() {
  rmSync("test-results/e2e-data", { recursive: true, force: true });
}
