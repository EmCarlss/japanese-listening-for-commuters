import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright-core";

// Mocked MCP Apps hosts for the built widget. They cannot establish ChatGPT, Live voice or iPhone behavior.
const modern = "2026-07-28";
const phrases = [
  "ふたご座流星群は、", "毎年12月に", "見られる流星群です。",
  "空の暗い場所では、", "たくさんの流れ星が", "見えることもあります。",
  "観察するときは、", "暖かい服を着て、", "空を広く見渡しましょう。",
];
const sentences = [
  "ふたご座流星群は、毎年12月に見られる流星群です。",
  "空の暗い場所では、たくさんの流れ星が見えることもあります。",
  "観察するときは、暖かい服を着て、空を広く見渡しましょう。",
];
const speechRequest = text => ({
  role: "user",
  content: [{
    type: "text",
    text: "Speak only this Japanese text, with natural Japanese pronunciation, clearly and at a calm pace for a " +
      "language learner. Do not add an introduction, translation, confirmation or any other words: " + text,
  }],
});
let origin = process.env.MCP_TEST_ORIGIN;
let server;

before(async () => {
  if (origin) {
    origin = new URL(origin).origin;
    return;
  }
  server = fork(fileURLToPath(new URL("../dist/__entry.js", import.meta.url)), {
    env: { ...process.env, NODE_ENV: "production", __PORT: "0", SKYBRIDGE_TELEMETRY_DISABLED: "1" },
  });
  const [message] = await once(server, "message", { signal: AbortSignal.timeout(10000) });
  assert.equal(message.type, "skybridge:listening");
  origin = "http://127.0.0.1:" + message.port;
});

after(async () => {
  if (server && server.exitCode === null && server.signalCode === null) {
    const stopped = once(server, "exit");
    server.kill();
    await stopped;
  }
});

async function result(method, params = {}) {
  const headers = {
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
    "MCP-Protocol-Version": modern,
    "Mcp-Method": method,
  };
  if (method === "resources/read") headers["Mcp-Name"] = params.uri;
  if (method === "tools/call") headers["Mcp-Name"] = params.name;
  const response = await fetch(new URL("/mcp", origin), {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": modern,
          "io.modelcontextprotocol/clientInfo": { name: "japanese-listening-widget-tests", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": {
            extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
          },
        },
      },
    }),
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, 200);
  const message = await response.json();
  assert.equal(message.error, undefined);
  return message.result;
}

// Answers the view's MCP Apps requests over postMessage and records every message. window.messageResult is
// the host's ui/message reply. Display-mode requests are granted unless window.grantDisplayModes is false,
// and fail when window.displayModeError is set.
const hostPage = `<!doctype html>
<meta charset="utf-8">
<style>html, body { margin: 0; block-size: 100%; } iframe { display: block; inline-size: 100%; block-size: 100%; border: 0; }</style>
<iframe sandbox="allow-scripts"></iframe>
<script>
  const iframe = document.querySelector("iframe");
  window.received = [];
  window.messageResult = {};
  window.grantDisplayModes = true;
  window.currentMode = "inline";
  const post = message => iframe.contentWindow.postMessage({ jsonrpc: "2.0", ...message }, "*");
  window.addEventListener("message", ({ source, data }) => {
    if (source !== iframe.contentWindow) return;
    window.received.push(data);
    if (data?.jsonrpc !== "2.0") return;
    if (data.method === "ui/notifications/initialized") {
      post({ method: "ui/notifications/tool-input", params: { arguments: {} } });
      post({ method: "ui/notifications/tool-result", params: window.toolResult });
    }
    if (data.id === undefined) return;
    if (data.method === "ui/initialize") {
      post({ id: data.id, result: {
        protocolVersion: data.params.protocolVersion,
        hostInfo: { name: "mock-host", version: "1.0.0" },
        hostCapabilities: { serverTools: {}, message: { text: {} } },
        hostContext: { ...window.hostContext, displayMode: window.currentMode },
      } });
    } else if (data.method === "ui/message") {
      post({ id: data.id, result: window.messageResult });
    } else if (data.method === "ui/request-display-mode") {
      if (window.displayModeError) {
        post({ id: data.id, error: { code: -32000, message: "Display mode change denied" } });
        return;
      }
      if (window.grantDisplayModes && data.params.mode !== window.currentMode) {
        window.currentMode = data.params.mode;
        post({ method: "ui/notifications/host-context-changed", params: { displayMode: window.currentMode } });
      }
      post({ id: data.id, result: { mode: window.currentMode } });
    } else {
      post({ id: data.id, error: { code: -32601, message: "Method not found" } });
    }
  });
</script>`;

// ChatGPT also injects window.openai. Skybridge routes string prompts to its sendFollowUpMessage, which this
// stub records, and content blocks to ui/message. The getter counts reads to prove Skybridge saw the stub.
const openaiStub = `<script>
  window.openaiReads = 0;
  const openai = {
    view: { mode: "inline" },
    widgetState: null,
    sendFollowUpMessage: async args => parent.postMessage({ openaiFollowUp: args }, "*"),
  };
  Object.defineProperty(window, "openai", { get: () => (window.openaiReads++, openai) });
</script>`;

async function openLesson(browserType, { chatgpt = false, locale = "en-US", theme = "light", width = 390, height = 800 } = {}) {
  const { tools: [opener] } = await result("tools/list");
  const { contents: [resource] } = await result("resources/read", { uri: opener._meta.ui.resourceUri });
  const open = await result("tools/call", { name: opener.name, arguments: {} });
  const browser = await browserType.launch();
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(hostPage);
  await page.evaluate(([html, toolResult, hostContext]) => {
    window.toolResult = toolResult;
    window.hostContext = hostContext;
    document.querySelector("iframe").srcdoc = html;
  }, [(chatgpt ? openaiStub : "") + resource.text, open, {
    theme, locale, platform: "mobile", availableDisplayModes: ["inline", "fullscreen"],
  }]);
  const view = await (await page.$("iframe")).contentFrame();
  const withoutReadings = selector => view.evaluate(selector => {
    const element = document.querySelector(selector)?.cloneNode(true);
    element?.querySelectorAll("rt").forEach(reading => reading.remove());
    return element?.textContent;
  }, selector);
  const requests = method => page.evaluate(
    method => window.received.filter(message => message.method === method).map(message => message.params), method);
  const lesson = {
    browser,
    page,
    view,
    button: name => view.getByRole("button", { name, exact: true }),
    phrase: () => withoutReadings("p.phrase"),
    completed: () => withoutReadings(".completed p[lang=ja]"),
    progress: () => view.locator(".progress-text").textContent(),
    messages: () => requests("ui/message"),
    displayModeRequests: () => requests("ui/request-display-mode"),
    waitForRequests: (method, count) => page.waitForFunction(
      ([method, count]) => window.received.filter(message => message.method === method).length === count,
      [method, count]),
    host: values => page.evaluate(values => Object.assign(window, values), values),
  };
  await view.locator("p.phrase").waitFor();
  return lesson;
}

const progress = step => `Sentence ${Math.floor(step / 3) + 1}/3 · Phrase ${(step % 3) + 1}/3`;

for (const browserType of [chromium, webkit]) {
  const browserName = browserType.name();

  for (const chatgpt of [false, true]) {
    const host = chatgpt ? "a host with window.openai" : "an MCP Apps host";
    test(`${browserName}: navigation and repetition speak the displayed Japanese through ui/message in ${host}`, async () => {
      const lesson = await openLesson(browserType, { chatgpt });
      try {
        const methods = await lesson.page.evaluate(() => window.received.map(message => message.method));
        assert.ok(methods.includes("ui/initialize"));
        assert.ok(methods.includes("ui/notifications/initialized"));
        assert.equal(await lesson.phrase(), phrases[0]);
        assert.equal(await lesson.progress(), progress(0));
        assert.ok(await lesson.button("Previous").isDisabled());
        assert.equal(await lesson.view.locator(".completed").count(), 0);
        assert.deepEqual(await lesson.messages(), []);

        const expected = [];
        for (let step = 1; step < phrases.length; step++) {
          await lesson.button("Next").click();
          expected.push(speechRequest(phrases[step]));
          await lesson.waitForRequests("ui/message", expected.length);
          assert.equal(await lesson.phrase(), phrases[step]);
          assert.equal(await lesson.progress(), progress(step));
          const completed = step % 3 === 2 ? Math.floor(step / 3) : Math.floor(step / 3) - 1;
          assert.equal(await lesson.completed(), sentences[completed]);
        }
        assert.ok(await lesson.button("Next").isDisabled());

        await lesson.button("Previous").click();
        await lesson.button("Repeat Phrase").click();
        await lesson.button("Repeat Phrase").click();
        await lesson.button("Repeat Sentence").click();
        expected.push(...[phrases[7], phrases[7], phrases[7], sentences[2]].map(speechRequest));
        await lesson.waitForRequests("ui/message", expected.length);
        assert.equal(await lesson.progress(), progress(7));

        for (let step = 6; step >= 0; step--) {
          await lesson.button("Previous").click();
          expected.push(speechRequest(phrases[step]));
        }
        await lesson.button("Repeat Sentence").click();
        expected.push(speechRequest(sentences[0]));
        await lesson.waitForRequests("ui/message", expected.length);
        assert.ok(await lesson.button("Previous").isDisabled());
        assert.equal(await lesson.phrase(), phrases[0]);
        assert.deepEqual(await lesson.messages(), expected);

        assert.equal(await lesson.page.evaluate(() => window.received.some(message => message.openaiFollowUp)), false);
        if (chatgpt) assert.ok(await lesson.view.evaluate(() => window.openaiReads) > 0);
      } finally {
        await lesson.browser.close();
      }
    });
  }

  test(`${browserName}: reading assistance, word meanings and the support language change without messages`, async () => {
    const lesson = await openLesson(browserType, { locale: "sv-SE" });
    try {
      const { view } = lesson;
      assert.equal(await lesson.progress(), "Mening 1/3 · Fras 1/3");
      assert.equal(await lesson.button("SV").getAttribute("aria-pressed"), "true");
      assert.equal(await view.locator(".current .translation").count(), 0);
      assert.equal(await view.locator(".romaji").count(), 0);
      assert.deepEqual(await view.locator("p.phrase rt").allTextContents(), ["ざ", "りゅうせいぐん"]);

      await lesson.button("Furigana").click();
      assert.equal(await view.locator("p.phrase rt").count(), 0);
      await lesson.button("Furigana").click();
      assert.equal(await view.locator("p.phrase rt").count(), 2);

      await lesson.button("Översättning").click();
      assert.equal(await view.locator(".current .translation").textContent(), "Geminiderna");
      await lesson.button("Romaji").click();
      assert.equal(await view.locator(".romaji").textContent(), "futagoza ryūseigun wa,");

      await view.locator("button.word").first().click();
      assert.equal(
        await view.locator(".meaning p").textContent(),
        "ふたご座流星群 (ふたござりゅうせいぐん) futagoza ryūseigun: " +
          "Geminiderna, en meteorskur uppkallad efter stjärnbilden Tvillingarna",
      );

      await lesson.button("EN").click();
      assert.equal(await lesson.progress(), "Sentence 1/3 · Phrase 1/3");
      assert.equal(await view.locator(".current .translation").textContent(), "The Geminids");
      assert.match(await view.locator(".meaning p").textContent(), /: the Geminids, a meteor shower named after the constellation Gemini$/u);
      assert.ok(await lesson.button("Next").isVisible());

      await view.locator("button.word").nth(1).click();
      assert.match(await view.locator(".meaning p").textContent(), /^は wa: topic particle/u);
      await lesson.button("Close").click();
      assert.equal(await view.locator(".meaning").count(), 0);
      assert.deepEqual(await lesson.messages(), []);

      await view.locator("button.word").first().click();
      await lesson.button("Next").click();
      await lesson.button("Next").click();
      await lesson.waitForRequests("ui/message", 2);
      assert.equal(await view.locator(".meaning").count(), 0);
      assert.equal(await view.locator(".current .translation").textContent(), "are a meteor shower that can be seen.");
      assert.equal(
        await view.locator(".completed .translation").textContent(),
        "The Geminids are a meteor shower that can be seen every December.",
      );
    } finally {
      await lesson.browser.close();
    }
  });

  test(`${browserName}: a failed speech request is reported and the next request recovers`, async () => {
    const lesson = await openLesson(browserType);
    try {
      const status = lesson.view.getByRole("status");
      await lesson.host({ messageResult: { isError: true } });
      await lesson.button("Next").click();
      await lesson.waitForRequests("ui/message", 1);
      await status.waitFor();
      assert.equal(await status.textContent(), "The speech request could not be sent. Try again.");
      assert.equal(await lesson.phrase(), phrases[1]);
      assert.equal(await lesson.progress(), progress(1));

      await lesson.host({ messageResult: {} });
      await lesson.button("Repeat Phrase").click();
      await lesson.waitForRequests("ui/message", 2);
      await status.waitFor({ state: "detached" });
      assert.deepEqual(await lesson.messages(), [speechRequest(phrases[1]), speechRequest(phrases[1])]);
    } finally {
      await lesson.browser.close();
    }
  });

  test(`${browserName}: fullscreen requests follow the mode the host applies and keep the position`, async () => {
    const lesson = await openLesson(browserType);
    try {
      const { view } = lesson;
      await lesson.button("Next").click();
      await lesson.waitForRequests("ui/message", 1);

      await lesson.host({ grantDisplayModes: false });
      await lesson.button("Open fullscreen").click();
      await lesson.waitForRequests("ui/request-display-mode", 1);
      assert.ok(await lesson.button("Open fullscreen").isVisible());
      assert.equal(await view.locator("main").getAttribute("data-mode"), "inline");

      await lesson.host({ grantDisplayModes: true });
      await lesson.button("Open fullscreen").click();
      await lesson.button("Show in chat").waitFor();
      assert.equal(await view.locator("main").getAttribute("data-mode"), "fullscreen");
      assert.equal(await lesson.phrase(), phrases[1]);
      assert.equal(await lesson.progress(), progress(1));
      await lesson.button("Next").click();
      await lesson.waitForRequests("ui/message", 2);

      await lesson.button("Show in chat").click();
      await lesson.button("Open fullscreen").waitFor();
      assert.deepEqual(await lesson.displayModeRequests(),
        [{ mode: "fullscreen" }, { mode: "fullscreen" }, { mode: "inline" }]);

      await lesson.host({ displayModeError: true });
      await lesson.button("Open fullscreen").click();
      const status = view.getByRole("status");
      await status.waitFor();
      assert.equal(await status.textContent(), "The display mode could not be changed.");
      assert.equal(await lesson.progress(), progress(2));
      assert.deepEqual(await lesson.messages(), [speechRequest(phrases[1]), speechRequest(phrases[2])]);
    } finally {
      await lesson.browser.close();
    }
  });

  test(`${browserName}: the lesson fits narrow and wide layouts in light and dark mode`, async () => {
    for (const [width, theme, mode] of [[320, "light", "inline"], [390, "dark", "inline"], [390, "dark", "fullscreen"], [768, "light", "inline"]]) {
      const lesson = await openLesson(browserType, { width, theme, height: 900 });
      try {
        if (mode === "fullscreen") {
          await lesson.button("Open fullscreen").click();
          await lesson.button("Show in chat").waitFor();
        }
        // The tallest state: a completed sentence, translation, romaji and a word meaning.
        await lesson.button("Next").click();
        await lesson.button("Next").click();
        await lesson.button("Translation").click();
        await lesson.button("Romaji").click();
        await lesson.view.locator("button.word").first().click();
        const layout = await lesson.view.evaluate(() => {
          const box = element => element.getBoundingClientRect();
          return {
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            height: box(document.querySelector("main")).bottom,
            controlsBottom: box(document.querySelector(".controls")).bottom,
            colorScheme: getComputedStyle(document.querySelector("main")).colorScheme,
            targets: [...document.querySelectorAll("main button:not(.word)")].map(button => ({
              name: button.getAttribute("aria-label") ?? button.textContent,
              width: box(button).width,
              height: box(button).height,
            })),
          };
        });
        const context = `${width}px ${theme} ${mode}`;
        assert.equal(layout.overflow, 0, context);
        assert.equal(layout.colorScheme, theme, context);
        for (const target of layout.targets) {
          assert.ok(target.width >= 44 && target.height >= 44, `${context}: ${target.name} ${target.width}×${target.height}`);
        }
        assert.ok(layout.controlsBottom <= 360, `${context}: controls end at ${layout.controlsBottom}px`);
        assert.ok(layout.height <= 640, `${context}: lesson height ${layout.height}px`);
      } finally {
        await lesson.browser.close();
      }
    }
  });
}
