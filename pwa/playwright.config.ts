import { defineConfig, devices } from "@playwright/test";

// End-to-end tests against the real server and built app, with mock providers only: no network, no cost.
// Chromium and WebKit run the same tests. WebKit here is Playwright's build, not Safari on an iPhone: it verifies
// layout and behaviour, not iOS audio, installation or background playback, which need manual acceptance.

export const testPassword = "e2e-test-password-123";
const testHash = "scrypt$32768$8$3$MOPi7LcRFrqtlTt6zCfp_w$gK078halaL23VXnvmmlvnr_5i6L-3z2XzCoHKO_kGBk";
const port = 8790;

export default defineConfig({
  testDir: "test/e2e",
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${port}`, trace: "retain-on-failure" },
  globalSetup: "./test/e2e/global-setup.ts",
  projects: [
    { name: "chromium", testIgnore: /(screens|performance)\.spec/, use: { ...devices["Pixel 7"], browserName: "chromium" } },
    { name: "webkit", testIgnore: /(screens|performance)\.spec/, use: { ...devices["iPhone 14 Pro"], browserName: "webkit" } },
    { name: "screenshots", testMatch: /screens\.spec/, use: { ...devices["iPhone 14 Pro"], deviceScaleFactor: 2, browserName: "webkit" } },
    { name: "screenshots-chromium", testMatch: /screens\.spec/, use: { ...devices["Pixel 7"], browserName: "chromium" } },
    { name: "performance-chromium", testMatch: /performance\.spec/, use: { ...devices["Pixel 7"], browserName: "chromium" } },
    { name: "performance-webkit", testMatch: /performance\.spec/, use: { ...devices["iPhone 14 Pro"], browserName: "webkit" } },
  ],
  webServer: {
    command: "node --experimental-strip-types --experimental-sqlite --disable-warning=ExperimentalWarning server/main.ts",
    url: `http://localhost:${port}/api/health`,
    reuseExistingServer: false,
    env: {
      PORT: String(port),
      DATA_DIR: "test-results/e2e-data",
      MOCK_PROVIDERS: "true",
      MOCK_DELAY_MS: "120",
      OWNER_PASSWORD_HASH: testHash,
      STATIC_DIR: "dist",
      LIMIT_DAILY_LESSONS: "500",
    },
  },
});
