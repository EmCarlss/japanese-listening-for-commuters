import { defineConfig } from "vitest/config";

// Unit and server integration tests. No test makes a network request to a paid provider: every provider is called
// through a fake fetch. The SQLite flag is needed on Node 22.12; later versions accept and ignore it.
export default defineConfig({
  test: {
    include: ["test/unit/**/*.test.ts"],
    environment: "node",
    pool: "forks",
    execArgv: ["--experimental-sqlite", "--disable-warning=ExperimentalWarning"],
    testTimeout: 20_000,
  },
});
