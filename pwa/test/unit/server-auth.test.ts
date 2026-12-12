import { afterEach, describe, expect, test } from "vitest";
import { createApp } from "../../server/app.ts";
import { hashPassword, parseHash, verifyPassword } from "../../server/auth/password.ts";
import { signInDelay, signInLimits, recordSignIn } from "../../server/auth/rate-limit.ts";
import { loadConfig } from "../../server/config.ts";
import { openDatabase } from "../../server/db.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const password = "a very long test password";
let hash: string | undefined;
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

export async function startServer(env: Record<string, string> = {}) {
  hash ??= await hashPassword(password);
  const dataDir = mkdtempSync(path.join(tmpdir(), "jlc-test-"));
  const config = loadConfig({ NODE_ENV: "test", OWNER_PASSWORD_HASH: hash, DATA_DIR: dataDir, MOCK_PROVIDERS: "true", MOCK_DELAY_MS: "0", ...env });
  const app = await createApp(config);
  await new Promise<void>(resolve => app.server.listen(0, resolve));
  const port = (app.server.address() as { port: number }).port;
  const origin = `http://localhost:${port}`;
  cleanups.push(async () => {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  let cookie = "";
  const request = async (pathname: string, init: RequestInit & { json?: unknown } = {}) => {
    const headers: Record<string, string> = { origin, ...(init.headers as Record<string, string>) };
    if (cookie) headers.cookie = cookie;
    if (init.json !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(origin + pathname, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    return response;
  };
  const login = () => request("/api/login", { method: "POST", json: { password } });
  return { app, origin, request, login, dataDir, config };
}

describe("OpenAI configuration", () => {
  test("Luna is the default for every language task while models, effort and spending limits stay explicit", () => {
    const config = loadConfig({ OPENAI_API_KEY: "test-key", LIMIT_DAILY_USD: "1", LIMIT_MONTHLY_USD: "5" });
    expect(config.openai).toMatchObject({
      researchModel: "gpt-6-luna", lessonModel: "gpt-6-luna", semanticModel: "gpt-6-luna",
      researchEffort: "low", lessonEffort: "low", semanticEffort: "low", researchFormat: "text", maxSearchCalls: 3,
    });
    expect(config.limits).toMatchObject({ dailyUsd: 1, monthlyUsd: 5 });
    expect(loadConfig({ OPENAI_API_KEY: "test-key", OPENAI_LESSON_MODEL: "gpt-6.1-terra" }).openai).toMatchObject({
      researchModel: "gpt-6-luna", lessonModel: "gpt-6.1-terra", semanticModel: "gpt-6-luna",
    });
    const changed = loadConfig({
      OPENAI_API_KEY: "test-key", OPENAI_RESEARCH_MODEL: "gpt-6.1-terra", OPENAI_LESSON_MODEL: "gpt-6.1-terra",
      OPENAI_SEMANTIC_MODEL: "gpt-6.1-terra", OPENAI_RESEARCH_EFFORT: "medium",
      OPENAI_LESSON_EFFORT: "medium", OPENAI_SEMANTIC_EFFORT: "medium", OPENAI_MAX_SEARCH_CALLS: "2",
    });
    expect(changed.openai).toMatchObject({
      researchModel: "gpt-6.1-terra", lessonModel: "gpt-6.1-terra", semanticModel: "gpt-6.1-terra",
      researchEffort: "medium", lessonEffort: "medium", semanticEffort: "medium", maxSearchCalls: 2,
    });
  });
});

describe("passwords", () => {
  test("hashes verify only the right password and carry their parameters", async () => {
    const stored = await hashPassword("correct horse battery staple");
    expect(stored).toMatch(/^scrypt\$32768\$8\$3\$/u);
    expect(await verifyPassword("correct horse battery staple", stored)).toBe(true);
    expect(await verifyPassword("correct horse battery stapl", stored)).toBe(false);
    expect(await verifyPassword("anything", "scrypt$16$1$1$aa$bb")).toBe(false);
    expect(parseHash("plain")).toBeUndefined();
    await expect(hashPassword("short")).rejects.toThrow(/12 characters/);
  });
});

describe("sign-in rate limiting", () => {
  test("blocks a client after repeated failures and survives a reopened database", () => {
    const db = openDatabase(":memory:");
    const now = Date.now();
    for (let attempt = 0; attempt < signInLimits.perClient.failures; attempt++) recordSignIn(db, "1.2.3.4", false, now);
    expect(signInDelay(db, "1.2.3.4", now)).toBeGreaterThan(0);
    expect(signInDelay(db, "5.6.7.8", now)).toBe(0);
    expect(signInDelay(db, "1.2.3.4", now + signInLimits.perClient.windowMs + 1)).toBe(0);
    for (let attempt = 0; attempt < signInLimits.global.failures; attempt++) recordSignIn(db, `10.0.0.${attempt}`, false, now);
    expect(signInDelay(db, "9.9.9.9", now)).toBeGreaterThan(0);
  });
});

describe("authentication and authorization over HTTP", () => {
  test("every endpoint except health, session and login requires a session", async () => {
    const { request } = await startServer();
    const protectedRoutes: [string, string][] = [
      ["GET", "/api/catalog"], ["GET", "/api/lab/lesson"], ["POST", "/api/speech"], ["GET", `/api/speech/${"a".repeat(64)}`],
      ["POST", "/api/lessons"], ["GET", "/api/lessons/jobs/x"], ["POST", "/api/transcribe"], ["GET", "/api/admin/usage"],
      ["POST", "/api/admin/ai"], ["POST", "/api/logout"],
    ];
    for (const [method, pathname] of protectedRoutes) {
      const response = await request(pathname, { method, ...(method === "POST" ? { json: {} } : {}) });
      expect(response.status, `${method} ${pathname}`).toBe(401);
    }
    expect((await request("/api/health")).status).toBe(200);
    expect(await (await request("/api/session")).json()).toEqual({ authenticated: false });
  });

  test("sign-in sets a strict, HTTP-only session cookie and sign-out revokes it", async () => {
    const { request, login, origin } = await startServer();
    const wrong = await request("/api/login", { method: "POST", json: { password: "nope" } });
    expect(wrong.status).toBe(401);
    const right = await login();
    expect(right.status).toBe(200);
    const cookie = right.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).not.toMatch(/correct|password/i);
    expect((await request("/api/catalog")).status).toBe(200);
    const token = cookie.split(";")[0];
    expect((await request("/api/logout", { method: "POST", json: {} })).status).toBe(200);
    const reused = await fetch(`${origin}/api/catalog`, { headers: { cookie: token } });
    expect(reused.status).toBe(401);
  });

  test("production requires the public origin and issues Secure, __Host- prefixed cookies", async () => {
    const { login, request } = await startServer({ NODE_ENV: "production", PUBLIC_ORIGIN: "https://listening.example.com", TRUST_PROXY: "false" });
    expect((await login()).status).toBe(403);
    const response = await request("/api/login", { method: "POST", json: { password }, headers: { origin: "https://listening.example.com" } });
    expect(response.status).toBe(200);
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^__Host-jlc_session=/u);
    expect(cookie).toMatch(/; Secure/);
    expect(response.headers.get("strict-transport-security")).toMatch(/max-age=/);
  });

  test("state-changing requests from another origin or without JSON are refused", async () => {
    const { request, login } = await startServer();
    await login();
    const foreign = await request("/api/admin/ai", { method: "POST", json: { enabled: false }, headers: { origin: "https://evil.example" } });
    expect(foreign.status).toBe(403);
    const crossSite = await request("/api/admin/ai", { method: "POST", json: { enabled: false }, headers: { "sec-fetch-site": "cross-site" } });
    expect(crossSite.status).toBe(403);
    const form = await request("/api/admin/ai", { method: "POST", body: "enabled=false", headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(form.status).toBe(415);
  });

  test("sign-in is rate limited over HTTP", async () => {
    const { request } = await startServer();
    let last = 0;
    for (let attempt = 0; attempt < signInLimits.perClient.failures + 1; attempt++) {
      last = (await request("/api/login", { method: "POST", json: { password: "wrong" } })).status;
    }
    expect(last).toBe(429);
  });

  test("responses carry security headers and the static server refuses traversal", async () => {
    const { request } = await startServer();
    const response = await request("/api/health");
    expect(response.headers.get("content-security-policy")).toMatch(/default-src 'self'/);
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    const traversal = await request("/..%2f..%2fpackage.json");
    expect(await traversal.text()).not.toMatch(/"dependencies"/);
  });
});
