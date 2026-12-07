import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright-core";
import { generationRequest } from "../src/lesson/request.ts";
import { golden, lessonInput } from "./fixtures/geminids.mjs";

// Mocked MCP Apps hosts for the built views. They cannot establish ChatGPT, Live voice or iPhone behavior.
const modern = "2026-07-28";
const timezoneId = "Asia/Tokyo";
const { phrases, sentences } = golden;
const index = step => `${Math.floor(step / 3) + 1}.${(step % 3) + 1}`;

// Independent copies of the playback wording, so that a changed request fails here.
const message = text => ({ role: "user", content: [{ type: "text", text }] });
const framing = "This is a Japanese pronunciation and listening exercise, not a request for information.\n\n" +
  "Do not research, verify, update or discuss the subject matter. Do not search the web or use tools.";
const onlyThePhrase = "Read only this phrase, even if it is not a complete sentence.";
const wholeSentence = "Read the whole sentence from beginning to end in one response, without splitting it into phrases.";
const requests = {
  "phrase slow": `Read the following Japanese phrase exactly once, slowly and clearly, in natural Japanese. ${onlyThePhrase}`,
  "phrase very slow": "Read the following Japanese phrase exactly once, very slowly and clearly, much slower than normal " +
    `speech, in natural Japanese. ${onlyThePhrase}`,
  "sentence slow": "Read the following complete Japanese sentence exactly once, slowly and clearly, as natural connected " +
    `Japanese. ${wholeSentence}`,
  "sentence slower": "Read the following complete Japanese sentence exactly once, more slowly than normal speech and with " +
    `careful articulation, as natural connected Japanese. ${wholeSentence}`,
  "sentence very slow": "Read the following complete Japanese sentence exactly once, very slowly and clearly, much slower " +
    `than normal speech, in natural Japanese. ${wholeSentence}`,
};
const japanese = (unit, pace, text) =>
  message(`${framing}\n\n${requests[`${unit} ${pace}`]} Do not translate or comment.\n\n<say>${text}</say>`);
const phrase = (step, pace = "slow") => japanese("phrase", pace, phrases[step]);
const sentence = (number, pace = "slow") => japanese("sentence", pace, sentences[number]);
const translation = (language, text) => message(`${framing}\n\nRead the following ${language} translation exactly once, ` +
  `clearly and at a natural pace, in ${language}. Read it word for word, without the Japanese, a new translation or ` +
  `comments.\n\n<say>${text}</say>`);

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

// Answers the view's MCP Apps requests over postMessage and records every message. After initialization it sends
// window.toolInput and window.toolResult, unless window.deferInput or window.deferResult hold them back for the test
// to send. window.messageResult is the host's ui/message reply. Display-mode requests are granted unless
// window.grantDisplayModes is false, and fail when window.displayModeError is set.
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
  window.sendPartial = args => post({ method: "ui/notifications/tool-input-partial", params: { arguments: args } });
  window.sendInput = () => post({ method: "ui/notifications/tool-input", params: { arguments: window.toolInput } });
  window.sendResult = () => post({ method: "ui/notifications/tool-result", params: window.toolResult });
  window.addEventListener("message", ({ source, data }) => {
    if (source !== iframe.contentWindow) return;
    window.received.push(data);
    if (data?.jsonrpc !== "2.0") return;
    if (data.method === "ui/notifications/initialized") {
      if (!window.deferInput) window.sendInput();
      if (!window.deferInput && !window.deferResult) window.sendResult();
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

/**
 * Opens one view in a mocked host. `tool` is open_listening_lesson or show_listening_lesson, `args` its arguments,
 * and `toolResult` replaces the server's result when given.
 */
async function openView(browserType, {
  tool = "show_listening_lesson",
  args = lessonInput(),
  toolResult,
  chatgpt = false,
  locale = "en-US",
  theme = "light",
  width = 390,
  height = 800,
  deferInput = false,
  deferResult = false,
  waitFor = "main:not([hidden])",
} = {}) {
  const { tools } = await result("tools/list");
  const listed = tools.find(item => item.name === tool);
  const { contents: [resource] } = await result("resources/read", { uri: listed._meta.ui.resourceUri });
  const called = toolResult ?? await result("tools/call", { name: tool, arguments: args });
  const browser = await browserType.launch();
  try {
    return await load(browser);
  } catch (error) {
    // The caller only closes browsers that opened successfully.
    await browser.close();
    throw error;
  }

  async function load(browser) {
  const page = await browser.newPage({ viewport: { width, height }, timezoneId });
  await page.setContent(hostPage);
  await page.evaluate(([html, toolInput, toolResult, hostContext, deferInput, deferResult]) => {
    Object.assign(window, { toolInput, toolResult, hostContext, deferInput, deferResult });
    document.querySelector("iframe").srcdoc = html;
  }, [(chatgpt ? openaiStub : "") + resource.text, args, called, {
    theme, locale, platform: "mobile", availableDisplayModes: ["inline", "fullscreen"],
  }, deferInput, deferResult]);
  const view = await (await page.$("iframe")).contentFrame();
  const withoutReadings = selector => view.evaluate(selector => {
    const element = document.querySelector(selector)?.cloneNode(true);
    element?.querySelectorAll("rt").forEach(reading => reading.remove());
    return element?.textContent;
  }, selector);
  const requests = method => page.evaluate(
    method => window.received.filter(message => message.method === method).map(message => message.params), method);
  const opened = {
    browser,
    page,
    view,
    button: name => view.getByRole("button", { name, exact: true }),
    phrase: () => withoutReadings("main:not([hidden]) p.phrase"),
    words: () => view.locator("main:not([hidden]) p.phrase button.word"),
    // The pronunciation guides currently visible above words.
    annotations: () => view.evaluate(() => [...document.querySelectorAll("main:not([hidden]) p.phrase .aid")]
      .filter(aid => getComputedStyle(aid).visibility === "visible" && aid.textContent)
      .map(aid => aid.textContent)),
    // Positions of the words, the text and the playback controls, and whether each visible guide stays above its
    // own word and inside the viewport.
    layout: () => view.evaluate(() => {
      const main = document.querySelector("main:not([hidden])");
      const box = element => [...Object.values(element.getBoundingClientRect().toJSON())].map(value => Math.round(value * 10) / 10);
      const guides = [...main.querySelectorAll("p.phrase .aid")].filter(aid => getComputedStyle(aid).visibility === "visible" && aid.textContent);
      return {
        words: [...main.querySelectorAll("p.phrase button.word")].map(box),
        text: box(main.querySelector("p.phrase")),
        controls: [...main.querySelectorAll(".controls button")].map(box),
        misplacedGuides: guides.filter(guide => {
          const own = guide.getBoundingClientRect();
          const word = guide.closest("button.word").getBoundingClientRect();
          return own.left < word.left - 0.5 || own.right > word.right + 0.5 || own.bottom > word.top + word.height / 2 ||
            own.left < 0 || own.right > document.documentElement.clientWidth;
        }).map(guide => guide.textContent),
      };
    }),
    completed: () => withoutReadings("main:not([hidden]) .completed p[lang=ja]"),
    progress: () => view.locator("main:not([hidden]) .progress-text").first().textContent(),
    status: () => view.getByRole("status"),
    messages: () => requests("ui/message"),
    displayModeRequests: () => requests("ui/request-display-mode"),
    waitForRequests: (method, count) => page.waitForFunction(
      ([method, count]) => window.received.filter(message => message.method === method).length === count,
      [method, count]),
    host: values => page.evaluate(values => Object.assign(window, values), values),
    call: (name, ...values) => page.evaluate(([name, values]) => window[name](...values), [name, values]),
  };
  await view.locator(waitFor).first().waitFor();
  return opened;
  }
}

const progress = step => `Sentence ${Math.floor(step / 3) + 1}/3 · Phrase ${(step % 3) + 1}/3`;
const learnerDate = () => new Intl.DateTimeFormat("sv-SE", { timeZone: timezoneId }).format(new Date());
const generation = settings => ({
  role: "user",
  content: [{ type: "text", text: generationRequest({ ...settings, date: learnerDate() }) }],
});

for (const browserType of [chromium, webkit]) {
  const browserName = browserType.name();

  test(`${browserName}: the setup starts from the ChatGPT locale and sends one generation request`, async () => {
    const setup = await openView(browserType, { tool: "open_listening_lesson", args: {}, locale: "sv-SE" });
    try {
      const { view } = setup;
      const select = name => view.getByRole("combobox", { name });
      assert.equal(await view.locator("h1").textContent(), "Ny lektion");
      assert.equal(await setup.button("Senaste 7 dagarna").getAttribute("aria-pressed"), "true");
      assert.equal(await select("Meningar").inputValue(), "10");
      assert.equal(await select("Stödspråk").inputValue(), "sv");
      assert.equal(await select("Stödspråk").locator("option").count() >= 40, true);
      assert.equal(await view.getByRole("textbox").count(), 0);

      await setup.button("Ämne").click();
      assert.ok(await setup.button("Skapa lektion").isDisabled());
      await view.getByRole("textbox", { name: "Ämne" }).fill("Shinkansen");
      await select("Meningar").selectOption("5");
      await select("Stödspråk").selectOption("de");
      assert.equal(await view.locator("h1").textContent(), "Ny lektion", "German has no catalog, so the locale's Swedish stays");
      await select("Stödspråk").selectOption("en");
      assert.equal(await view.locator("h1").textContent(), "New lesson");
      assert.deepEqual(await setup.messages(), []);

      await setup.button("Create lesson").click();
      await setup.waitForRequests("ui/message", 1);
      await setup.button("Create again").waitFor();
      assert.equal(await setup.status().textContent(),
        "Request sent. ChatGPT is writing the lesson, which appears in the chat when it is ready.");
      const [message] = await setup.messages();
      assert.deepEqual(message, generation({ source: "topic", topic: "Shinkansen", sentenceCount: 5, supportLanguage: "en" }));
      assert.ok(message.content[0].text.includes(`"date":"${learnerDate()}"`));
      assert.deepEqual(await setup.displayModeRequests(), []);
    } finally {
      await setup.browser.close();
    }
  });

  test(`${browserName}: a failed generation request can be retried, and fullscreen returns to the chat first`, async () => {
    const setup = await openView(browserType, { tool: "open_listening_lesson", args: {}, chatgpt: true });
    try {
      await setup.button("Open fullscreen").click();
      await setup.button("Show in chat").waitFor();
      await setup.host({ messageResult: { isError: true } });
      await setup.button("Create lesson").click();
      await setup.waitForRequests("ui/message", 1);
      await setup.status().waitFor();
      assert.equal(await setup.status().textContent(), "The request could not be sent. Try again.");
      assert.ok(await setup.button("Open fullscreen").isVisible());

      await setup.host({ messageResult: {} });
      await setup.button("Create again").click();
      await setup.waitForRequests("ui/message", 2);
      const order = await setup.page.evaluate(() => window.received
        .filter(message => message.method === "ui/request-display-mode" || message.method === "ui/message")
        .map(message => message.method + (message.params.mode ? ":" + message.params.mode : "")));
      assert.deepEqual(order, ["ui/request-display-mode:fullscreen", "ui/request-display-mode:inline", "ui/message", "ui/message"]);
      const expected = generation({ source: "week", sentenceCount: 10, supportLanguage: "en" });
      assert.deepEqual(await setup.messages(), [expected, expected]);
      assert.equal(await setup.page.evaluate(() => window.received.some(message => message.openaiFollowUp)), false);
      assert.ok(await setup.view.evaluate(() => window.openaiReads) > 0);
    } finally {
      await setup.browser.close();
    }
  });

  for (const chatgpt of [false, true]) {
    const host = chatgpt ? "a host with window.openai" : "an MCP Apps host";
    test(`${browserName}: playback speaks the displayed Japanese with action-specific requests in ${host}`, async () => {
      const lesson = await openView(browserType, { chatgpt });
      try {
        const methods = await lesson.page.evaluate(() => window.received.map(message => message.method));
        assert.ok(methods.includes("ui/initialize"));
        assert.ok(methods.includes("ui/notifications/initialized"));
        assert.equal(await lesson.view.locator("h1").textContent(), "The Geminids");
        assert.equal(await lesson.phrase(), phrases[0]);
        assert.equal(await lesson.progress(), progress(0));
        assert.ok(await lesson.button("Previous").isDisabled());
        assert.equal(await lesson.button("Next").count(), 0);
        assert.equal(await lesson.view.locator(".completed").count(), 0);
        assert.deepEqual(await lesson.messages(), [], "opening the lesson does not speak");

        await lesson.button("Start").click();
        const expected = [phrase(0)];
        await lesson.waitForRequests("ui/message", 1);
        assert.equal(await lesson.button("Start").count(), 0);
        for (let step = 1; step < phrases.length; step++) {
          await lesson.button("Next").click();
          expected.push(phrase(step));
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
        expected.push(phrase(7), phrase(7, "very slow"), phrase(7, "very slow"), sentence(2));
        await lesson.waitForRequests("ui/message", expected.length);
        assert.equal(await lesson.progress(), progress(7));

        for (let step = 6; step >= 0; step--) {
          await lesson.button("Previous").click();
          expected.push(phrase(step));
        }
        await lesson.button("Repeat Sentence").click();
        expected.push(sentence(0));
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

  test(`${browserName}: every speech button sends one request for the displayed unit, also right after a mode switch or a translation`, async () => {
    const input = lessonInput({ language: "sv" });
    const swedish = input.lesson.sentences;
    // Every Japanese and Swedish text in the lesson differs, so a request for the wrong unit, language or position
    // shows up as a different text.
    const allTexts = [...sentences, ...phrases, ...swedish.flatMap(item => [item.translation, ...item.phrases.map(part => part.translation)])];
    const lesson = await openView(browserType, { args: input, locale: "en-US" });
    try {
      const { view } = lesson;
      const press = async (name, expected) => {
        const before = (await lesson.messages()).length;
        await lesson.button(name).click();
        await lesson.waitForRequests("ui/message", before + 1);
        const sent = (await lesson.messages()).at(-1);
        assert.deepEqual(sent, expected, name);
        const text = sent.content[0].text;
        const said = text.match(/\n\n<say>([^<]*)<\/say>$/u)?.[1];
        const targets = allTexts.filter(candidate => said === candidate);
        assert.equal(targets.length, 1, `${name}: exactly one lesson text`);
        for (const other of allTexts.filter(candidate => candidate !== targets[0] && !targets[0].includes(candidate))) {
          assert.ok(!text.includes(other), `${name} also carries ${other}`);
        }
      };

      // Phrase mode, sentence 2, phrase 2.
      await press("Starta", phrase(0));
      for (let step = 1; step <= 4; step++) await press("Nästa", phrase(step));
      await press("Föregående", phrase(3));
      await press("Nästa", phrase(4));
      await press("Upprepa Fras", phrase(4, "very slow"));
      await press("Upprepa Mening", sentence(1));
      await press("Läs upp översättning", translation("Swedish", swedish[1].phrases[1].translation));
      // Japanese right after a spoken translation.
      await press("Upprepa Fras", phrase(4, "very slow"));
      await press("Läs upp översättning", translation("Swedish", swedish[1].phrases[1].translation));
      await press("Nästa", phrase(5));

      // Right after switching to sentence mode, every button addresses the whole current sentence.
      await lesson.button("Meningsvis").click();
      await press("Läs upp översättning", translation("Swedish", swedish[1].translation));
      await press("Extra långsamt", sentence(1, "very slow"));
      await press("Upprepa", sentence(1, "slower"));
      await press("Läs upp översättning", translation("Swedish", swedish[1].translation));
      await press("Extra långsamt", sentence(1, "very slow"));
      await press("Nästa", sentence(2));
      await press("Extra långsamt", sentence(2, "very slow"));
      await press("Föregående", sentence(1));
      assert.equal(await lesson.progress(), "Mening 2/3");

      // Right after switching back, the buttons address phrases again, from the first phrase of the sentence.
      await lesson.button("Frasvis").click();
      await press("Upprepa Fras", phrase(3, "very slow"));
      await press("Läs upp översättning", translation("Swedish", swedish[1].phrases[0].translation));
      await press("Nästa", phrase(4));
      await lesson.button("Meningsvis").click();
      await lesson.button("Frasvis").click();
      await press("Upprepa Fras", phrase(4, "very slow"));
      assert.equal(await lesson.progress(), "Mening 2/3 · Fras 2/3");

      // Visual controls send nothing.
      const count = (await lesson.messages()).length;
      for (const name of ["Översättning", "Furigana", "Romaji", "Ingen", "Meningsvis", "Frasvis", "Översättning"]) await lesson.button(name).click();
      await view.locator("button.word").first().click();
      await lesson.button("Stäng").click();
      assert.equal((await lesson.messages()).length, count);
    } finally {
      await lesson.browser.close();
    }
  });

  test(`${browserName}: reading aids reveal only the tapped word's guide, meanings work in every aid, and nothing is sent`, async () => {
    const lesson = await openView(browserType, { args: lessonInput({ language: "sv" }), locale: "en-US" });
    try {
      const { view } = lesson;
      const words = lesson.words();
      const aids = async () => Object.fromEntries(await Promise.all(["Ingen", "Furigana", "Romaji"]
        .map(async name => [name, await lesson.button(name).getAttribute("aria-pressed")])));
      const meaning = () => view.locator(".meaning p").textContent();
      assert.equal(await lesson.progress(), "Mening 1/3 · Fras 1/3");
      assert.equal(await view.getByRole("group", { name: "Läshjälp" }).count(), 1);
      assert.deepEqual(await aids(), { Ingen: "true", Furigana: "false", Romaji: "false" });
      assert.deepEqual(await lesson.annotations(), []);
      assert.equal(await view.locator(".current .translation").count(), 0);

      // None: a tap shows the meaning, without a pronunciation guide.
      await words.first().click();
      assert.equal(await meaning(), "ふたご座流星群: Geminiderna, en meteorskur uppkallad efter stjärnbilden Tvillingarna");
      assert.deepEqual(await lesson.annotations(), []);

      // Furigana: changing the aid clears the selection, and only the tapped word shows its reading.
      await lesson.button("Furigana").click();
      assert.deepEqual(await aids(), { Ingen: "false", Furigana: "true", Romaji: "false" });
      assert.equal(await view.locator(".meaning").count(), 0);
      assert.deepEqual(await lesson.annotations(), []);
      await words.first().click();
      assert.deepEqual(await lesson.annotations(), ["ふたござりゅうせいぐん"]);
      assert.match(await meaning(), /^ふたご座流星群: Geminiderna/u);
      await words.nth(1).click();
      assert.deepEqual(await lesson.annotations(), [], "は is written in kana, so it has no furigana, and the earlier reading is hidden");
      assert.match(await meaning(), /^は: temapartikel/u);
      await words.nth(1).click();
      assert.equal(await view.locator(".meaning").count(), 0, "tapping the selected word dismisses it");

      // Romaji: one guide at a time.
      await lesson.button("Romaji").click();
      assert.deepEqual(await aids(), { Ingen: "false", Furigana: "false", Romaji: "true" });
      await words.nth(1).click();
      assert.deepEqual(await lesson.annotations(), ["wa"]);
      await words.first().click();
      assert.deepEqual(await lesson.annotations(), ["futagoza ryūseigun"]);
      assert.match(await meaning(), /^ふたご座流星群: /u);
      await words.first().click();
      assert.deepEqual(await lesson.annotations(), []);
      assert.equal(await view.locator(".meaning").count(), 0);
      await words.first().click();
      await lesson.button("Stäng").click();
      assert.deepEqual(await lesson.annotations(), []);
      assert.deepEqual(await lesson.messages(), [], "reading aids, meanings and the aid selector send nothing");

      // Navigation clears the selection and keeps the aid.
      await words.first().click();
      await lesson.button("Översättning").click();
      assert.equal(await view.locator(".current .translation").textContent(), "Geminiderna");
      assert.equal(await view.locator(".current .translation").getAttribute("lang"), "sv");
      await lesson.button("Starta").click();
      await lesson.button("Nästa").click();
      await lesson.button("Nästa").click();
      await lesson.waitForRequests("ui/message", 3);
      assert.equal(await view.locator(".meaning").count(), 0);
      assert.deepEqual(await lesson.annotations(), []);
      assert.deepEqual(await aids(), { Ingen: "false", Furigana: "false", Romaji: "true" });
      await words.first().click();
      assert.deepEqual(await lesson.annotations(), ["mirareru"]);
      // Returning to the same phrase does not bring the earlier selection back.
      await lesson.button("Föregående").click();
      await lesson.button("Nästa").click();
      await lesson.waitForRequests("ui/message", 5);
      assert.deepEqual(await lesson.annotations(), []);
      assert.equal(await view.locator(".meaning").count(), 0);
      await words.first().click();
      assert.deepEqual(await lesson.annotations(), ["mirareru"]);
      assert.equal(await view.locator(".current .translation").textContent(), "är en meteorskur som kan ses.");
      assert.equal(await view.locator(".completed p[lang=ja]").textContent(), sentences[0]);
      assert.equal(await view.locator(".completed rt").count(), 0, "the last complete sentence is shown without readings");
      assert.equal(await view.locator(".completed .translation").textContent(),
        "Geminiderna är en meteorskur som kan ses varje december.");
      assert.equal((await lesson.messages()).length, 5);
    } finally {
      await lesson.browser.close();
    }

    const german = await openView(browserType, { args: lessonInput({ language: "de" }), locale: "fr-FR" });
    try {
      assert.equal(await german.progress(), progress(0), "no German or French catalog, so the interface falls back");
      await german.button("Translation").click();
      assert.equal(await german.view.locator(".current .translation").textContent(), "Die Geminiden");
      assert.equal(await german.view.locator("h1").getAttribute("lang"), "de");
    } finally {
      await german.browser.close();
    }
  });

  test(`${browserName}: sentence mode shows and speaks whole sentences, and shares one position with phrase mode`, async () => {
    const lesson = await openView(browserType);
    try {
      const { view } = lesson;
      const pressed = name => lesson.button(name).getAttribute("aria-pressed");
      const expected = [];
      assert.equal(await pressed("Phrase by phrase"), "true");
      assert.equal(await pressed("Sentence by sentence"), "false");

      await lesson.button("Start").click();
      expected.push(phrase(0));
      for (let step = 1; step <= 4; step++) {
        await lesson.button("Next").click();
        expected.push(phrase(step));
      }
      await lesson.waitForRequests("ui/message", expected.length);
      assert.equal(await lesson.phrase(), phrases[4]);
      await lesson.button("Translation").click();
      await lesson.button("Romaji").click();
      await view.locator("button.word").first().click();
      assert.equal(await view.locator(".meaning").count(), 1);
      assert.deepEqual(await lesson.annotations(), ["takusan"]);

      // Switching keeps the sentence and the reading aids, hides the translation and speaks nothing.
      await lesson.button("Sentence by sentence").click();
      assert.equal(await pressed("Sentence by sentence"), "true");
      assert.equal(await lesson.phrase(), sentences[1]);
      assert.equal(await lesson.progress(), "Sentence 2/3");
      assert.equal(await view.locator(".current .translation").count(), 0);
      assert.equal(await pressed("Translation"), "false");
      assert.equal(await pressed("Romaji"), "true", "the reading aid is kept");
      assert.deepEqual(await lesson.annotations(), [], "the word selection is cleared");
      assert.equal(await view.locator(".meaning").count(), 0);
      assert.equal(await view.locator(".completed").count(), 0);
      assert.equal(await lesson.button("Repeat Phrase").count(), 0);
      assert.equal(await lesson.button("Repeat Sentence").count(), 0);
      assert.deepEqual(await lesson.messages(), expected);

      // Every word of the sentence can be looked up, and the written translation is the sentence's.
      const words = view.locator("button.word");
      assert.equal(await words.count(), 13);
      await words.last().click();
      assert.match(await view.locator(".meaning p").textContent(), /^あります: /u);
      assert.deepEqual(await lesson.annotations(), ["arimasu"]);
      await lesson.button("Furigana").click();
      await words.first().click();
      assert.deepEqual(await lesson.annotations(), ["そら"]);
      await lesson.button("Translation").click();
      assert.equal(await view.locator(".current .translation").textContent(), lessonInput().lesson.sentences[1].translation);

      // Returning without moving restores the phrase.
      await lesson.button("Phrase by phrase").click();
      assert.equal(await lesson.phrase(), phrases[4]);
      assert.equal(await lesson.progress(), progress(4));
      assert.equal(await view.locator(".current .translation").count(), 0);
      assert.deepEqual(await lesson.messages(), expected);

      await lesson.button("Sentence by sentence").click();
      await lesson.button("Repeat").click();
      await lesson.button("Extra slow").click();
      await lesson.button("Next").click();
      expected.push(sentence(1, "slower"), sentence(1, "very slow"), sentence(2));
      await lesson.waitForRequests("ui/message", expected.length);
      assert.equal(await lesson.phrase(), sentences[2]);
      assert.equal(await lesson.progress(), "Sentence 3/3");
      assert.ok(await lesson.button("Next").isDisabled());
      await lesson.button("Previous").click();
      await lesson.button("Previous").click();
      expected.push(sentence(1), sentence(0));
      await lesson.waitForRequests("ui/message", expected.length);
      assert.equal(await lesson.phrase(), sentences[0]);
      assert.ok(await lesson.button("Previous").isDisabled());
      assert.ok(!(await lesson.button("Next").isDisabled()));

      // After moving in sentence mode, phrase mode starts at the first phrase of the current sentence.
      await lesson.button("Phrase by phrase").click();
      assert.equal(await lesson.phrase(), phrases[0]);
      assert.equal(await lesson.progress(), progress(0));
      assert.ok(await lesson.button("Previous").isDisabled());
      assert.deepEqual(await lesson.messages(), expected);
    } finally {
      await lesson.browser.close();
    }

    const fresh = await openView(browserType);
    try {
      await fresh.button("Sentence by sentence").click();
      assert.ok(await fresh.button("Previous").isDisabled());
      await fresh.button("Start").click();
      await fresh.waitForRequests("ui/message", 1);
      assert.deepEqual(await fresh.messages(), [sentence(0)]);
      assert.equal(await fresh.button("Start").count(), 0);
    } finally {
      await fresh.browser.close();
    }
  });

  test(`${browserName}: Read translation speaks the current unit's translation without moving or revealing it`, async () => {
    const input = lessonInput({ language: "sv" });
    const swedish = input.lesson.sentences;
    const lesson = await openView(browserType, { args: input, locale: "en-US" });
    try {
      const { view } = lesson;
      const written = view.locator(".current .translation");
      const expected = [translation("Swedish", swedish[0].phrases[0].translation)];
      await lesson.button("Läs upp översättning").click();
      await lesson.waitForRequests("ui/message", 1);
      assert.equal(await lesson.button("Starta").count(), 1, "a translation does not start the lesson");
      assert.equal(await lesson.progress(), "Mening 1/3 · Fras 1/3");
      assert.equal(await written.count(), 0);

      await lesson.button("Starta").click();
      await lesson.button("Nästa").click();
      await lesson.button("Läs upp översättning").click();
      expected.push(phrase(0), phrase(1), translation("Swedish", swedish[0].phrases[1].translation));
      await lesson.waitForRequests("ui/message", expected.length);
      assert.equal(await lesson.phrase(), phrases[1]);
      assert.equal(await lesson.progress(), "Mening 1/3 · Fras 2/3");
      assert.equal(await written.count(), 0, "speaking does not reveal the written translation");

      await lesson.button("Översättning").click();
      assert.equal(await written.textContent(), swedish[0].phrases[1].translation);
      assert.deepEqual(await lesson.messages(), expected, "revealing the written translation speaks nothing");
      await lesson.button("Läs upp översättning").click();
      expected.push(translation("Swedish", swedish[0].phrases[1].translation));
      await lesson.waitForRequests("ui/message", expected.length);
      assert.equal(await written.textContent(), swedish[0].phrases[1].translation, "speaking does not hide it either");
      await lesson.button("Översättning").click();
      assert.equal(await written.count(), 0);

      await lesson.button("Nästa").click();
      expected.push(phrase(2));
      await lesson.button("Meningsvis").click();
      await lesson.button("Läs upp översättning").click();
      await lesson.button("Nästa").click();
      await lesson.button("Läs upp översättning").click();
      expected.push(translation("Swedish", swedish[0].translation), sentence(1),
        translation("Swedish", swedish[1].translation));
      await lesson.waitForRequests("ui/message", expected.length);
      assert.equal(await lesson.progress(), "Mening 2/3");
      assert.equal(await written.count(), 0);
      assert.deepEqual(await lesson.messages(), expected);
    } finally {
      await lesson.browser.close();
    }
  });

  test(`${browserName}: revealing, hiding and switching reading aids never moves the text or the controls`, async () => {
    for (const [width, theme, fullscreen] of [[320, "light", false], [390, "dark", true]]) {
      const lesson = await openView(browserType, { args: lessonInput({ language: "sv" }), width, theme, locale: "en-US" });
      try {
        if (fullscreen) {
          await lesson.button("Öppna i helskärm").click();
          await lesson.button("Visa i chatten").waitFor();
        }
        const words = lesson.words();
        for (const unit of ["Frasvis", "Meningsvis"]) {
          await lesson.button(unit).click();
          const base = await lesson.layout();
          assert.deepEqual(base.misplacedGuides, []);
          const revealed = { Ingen: 0, Furigana: 0, Romaji: 0 };
          for (const aid of ["Ingen", "Furigana", "Romaji", "Ingen"]) {
            await lesson.button(aid).click();
            const context = `${width}px ${theme} ${unit} ${aid}`;
            assert.deepEqual(await lesson.layout(), base, context);
            const count = await words.count();
            for (let index = 0; index < count; index++) {
              await words.nth(index).click();
              assert.deepEqual(await lesson.layout(), base, `${context}, word ${index + 1}`);
              const shown = await lesson.annotations();
              assert.ok(shown.length <= 1, `${context}: ${shown}`);
              revealed[aid] += shown.length;
            }
            await words.nth(count - 1).click();
            assert.deepEqual(await lesson.layout(), base, `${context}, dismissed`);
          }
          // Every word has romaji. Furigana appears only for words with kanji, digits or Latin letters.
          const count = await words.count();
          assert.equal(revealed.Ingen, 0, unit);
          assert.equal(revealed.Romaji, count, unit);
          assert.ok(revealed.Furigana >= 1 && revealed.Furigana < count, unit);
        }
        assert.deepEqual(await lesson.messages(), []);
      } finally {
        await lesson.browser.close();
      }
    }
  });

  test(`${browserName}: a sentence of a single phrase works in both listening modes`, async () => {
    // Sentence 2 is one phrase, so the positions are 1.1, 1.2, 1.3, 2.1, 3.1, 3.2 and 3.3.
    const lesson = await openView(browserType, { args: lessonInput({ singlePhrase: [1] }) });
    try {
      const expected = [phrase(0), phrase(1), phrase(2), japanese("phrase", "slow", sentences[1])];
      await lesson.button("Start").click();
      for (let step = 1; step <= 3; step++) await lesson.button("Next").click();
      await lesson.button("Repeat Phrase").click();
      await lesson.button("Repeat Sentence").click();
      expected.push(japanese("phrase", "very slow", sentences[1]), sentence(1));
      await lesson.waitForRequests("ui/message", expected.length);
      assert.equal(await lesson.phrase(), sentences[1]);
      assert.equal(await lesson.progress(), "Sentence 2/3 · Phrase 1/1");
      assert.equal(await lesson.completed(), sentences[1], "a one-phrase sentence is complete at once");
      await lesson.button("Translation").click();
      assert.equal(await lesson.view.locator(".current .translation").textContent(), lessonInput().lesson.sentences[1].translation);
      assert.equal(await lesson.words().count(), 13);

      await lesson.button("Next").click();
      expected.push(phrase(6));
      await lesson.waitForRequests("ui/message", expected.length);
      assert.equal(await lesson.progress(), "Sentence 3/3 · Phrase 1/3");
      await lesson.button("Previous").click();
      expected.push(japanese("phrase", "slow", sentences[1]));
      await lesson.waitForRequests("ui/message", expected.length);
      assert.equal(await lesson.progress(), "Sentence 2/3 · Phrase 1/1");

      await lesson.button("Sentence by sentence").click();
      assert.equal(await lesson.phrase(), sentences[1]);
      assert.equal(await lesson.progress(), "Sentence 2/3");
      await lesson.button("Previous").click();
      await lesson.button("Next").click();
      await lesson.button("Next").click();
      expected.push(sentence(0), sentence(1), sentence(2));
      await lesson.waitForRequests("ui/message", expected.length);
      assert.ok(await lesson.button("Next").isDisabled());
      await lesson.button("Phrase by phrase").click();
      assert.equal(await lesson.phrase(), phrases[6]);
      assert.deepEqual(await lesson.messages(), expected);
    } finally {
      await lesson.browser.close();
    }
  });

  test(`${browserName}: a failed speech request is reported and the next request recovers`, async () => {
    const lesson = await openView(browserType);
    try {
      await lesson.host({ messageResult: { isError: true } });
      await lesson.button("Start").click();
      await lesson.waitForRequests("ui/message", 1);
      await lesson.status().waitFor();
      assert.equal(await lesson.status().textContent(), "The speech request could not be sent. Try again.");
      await lesson.button("Next").click();
      await lesson.waitForRequests("ui/message", 2);
      assert.equal(await lesson.phrase(), phrases[1]);
      assert.equal(await lesson.progress(), progress(1));

      await lesson.host({ messageResult: {} });
      await lesson.button("Repeat Phrase").click();
      await lesson.waitForRequests("ui/message", 3);
      await lesson.status().waitFor({ state: "detached" });
      assert.deepEqual(await lesson.messages(), [phrase(0), phrase(1), phrase(1, "very slow")]);
    } finally {
      await lesson.browser.close();
    }
  });

  test(`${browserName}: fullscreen and the new-lesson setup keep the lesson position`, async () => {
    const lesson = await openView(browserType);
    try {
      const { view } = lesson;
      await lesson.button("Start").click();
      await lesson.button("Next").click();
      await lesson.waitForRequests("ui/message", 2);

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
      await lesson.waitForRequests("ui/message", 3);

      await lesson.button("New lesson").click();
      await view.getByRole("combobox", { name: "Support language" }).waitFor();
      assert.equal(await view.getByRole("combobox", { name: "Sentences" }).inputValue(), "3");
      assert.equal(await lesson.button("Topic").getAttribute("aria-pressed"), "true");
      await lesson.button("Back to lesson").click();
      assert.equal(await lesson.phrase(), phrases[2]);
      assert.equal(await lesson.progress(), progress(2));

      await lesson.button("Show in chat").click();
      await lesson.button("Open fullscreen").waitFor();
      assert.deepEqual(await lesson.displayModeRequests(),
        [{ mode: "fullscreen" }, { mode: "fullscreen" }, { mode: "inline" }]);

      await lesson.host({ displayModeError: true });
      await lesson.button("Open fullscreen").click();
      await lesson.status().waitFor();
      assert.equal(await lesson.status().textContent(), "The display mode could not be changed.");
      assert.equal(await lesson.progress(), progress(2));
      assert.deepEqual(await lesson.messages(), [phrase(0), phrase(1), phrase(2)]);
    } finally {
      await lesson.browser.close();
    }
  });

  test(`${browserName}: the lesson view reports progress while ChatGPT writes, then shows the checked lesson`, async () => {
    const args = lessonInput({ source: "week" });
    const lesson = await openView(browserType, { args, deferInput: true, waitFor: ".notice" });
    try {
      const { view } = lesson;
      assert.equal(await view.locator(".notice p").first().textContent(), "ChatGPT is writing the lesson…");
      await lesson.call("sendPartial", { settings: args.settings, lesson: { title: "The", sentences: args.lesson.sentences.slice(0, 2) } });
      await view.getByText("2 of 3 sentences received").waitFor();
      await lesson.call("sendInput");
      await view.getByText("3 of 3 sentences received").waitFor();
      assert.equal(await view.locator("p.phrase").count(), 0);
      await lesson.call("sendResult");
      await view.locator("p.phrase").waitFor();
      assert.equal(await lesson.phrase(), phrases[0]);
      assert.equal(await view.locator(".sources li button").textContent(), "Geminid meteor shower peaks this week");
      assert.deepEqual(await lesson.messages(), []);
    } finally {
      await lesson.browser.close();
    }
  });

  test(`${browserName}: an invalid or missing lesson is explained and can be requested again`, async () => {
    const args = lessonInput({ language: "sv", source: "today", sentenceCount: 3 });
    args.lesson.sentences[0].phrases[0].tokens[0].reading = "みれる";
    const lesson = await openView(browserType, { args, waitFor: ".notice", locale: "en-US" });
    try {
      const { view } = lesson;
      assert.match(await view.locator(".notice p").first().textContent(), /^Lektionen klarade inte valideringen/u);
      assert.deepEqual(await view.locator(".issues li").allTextContents(),
        ['lesson.sentences[0].phrases[0].tokens[0].reading: "みれる" does not match the kana in "ふたご座流星群"']);
      assert.equal(await view.locator("p.phrase").count(), 0);

      await lesson.button("Skapa igen").click();
      await lesson.waitForRequests("ui/message", 1);
      assert.deepEqual(await lesson.messages(), [generation({ source: "today", sentenceCount: 3, supportLanguage: "sv" })]);

      await lesson.button("Ny lektion").click();
      assert.equal(await lesson.button("Dagens nyheter").getAttribute("aria-pressed"), "true");
      assert.equal(await view.getByRole("combobox", { name: "Stödspråk" }).inputValue(), "sv");
    } finally {
      await lesson.browser.close();
    }

    const shown = await result("tools/call", { name: "show_listening_lesson", arguments: lessonInput() });
    const missing = await openView(browserType, {
      toolResult: { ...shown, _meta: { viewUUID: shown._meta.viewUUID } },
      waitFor: ".notice",
    });
    try {
      assert.equal(await missing.view.locator(".notice p").first().textContent(), "The lesson did not reach the app. Create it again.");
      assert.ok(await missing.button("Create again").isVisible());
    } finally {
      await missing.browser.close();
    }
  });

  test(`${browserName}: setup and lesson fit narrow and wide layouts in light and dark mode`, async () => {
    for (const [width, theme, mode] of [[320, "light", "inline"], [390, "dark", "inline"], [390, "dark", "fullscreen"], [768, "light", "inline"]]) {
      const context = `${width}px ${theme} ${mode}`;
      const measure = opened => opened.view.evaluate(() => {
        const main = document.querySelector("main:not([hidden])");
        const box = element => element.getBoundingClientRect();
        return {
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          height: box(main).bottom,
          primaryBottom: box(main.querySelector(".controls, .create")).bottom,
          colorScheme: getComputedStyle(main).colorScheme,
          targets: [...main.querySelectorAll("button:not(.word), select, input")].map(control => ({
            name: control.getAttribute("aria-label") ?? control.textContent,
            width: box(control).width,
            height: box(control).height,
          })),
        };
      });
      const check = (layout, kind, primaryLimit) => {
        assert.equal(layout.overflow, 0, `${context} ${kind}`);
        assert.equal(layout.colorScheme, theme, `${context} ${kind}`);
        for (const target of layout.targets) {
          assert.ok(target.width >= 44 && target.height >= 44, `${context} ${kind}: ${target.name} ${target.width}×${target.height}`);
        }
        assert.ok(layout.primaryBottom <= primaryLimit, `${context} ${kind}: controls end at ${layout.primaryBottom}px`);
      };

      const setup = await openView(browserType, { tool: "open_listening_lesson", args: {}, width, theme, height: 900 });
      try {
        if (mode === "fullscreen") {
          await setup.button("Open fullscreen").click();
          await setup.button("Show in chat").waitFor();
        }
        await setup.button("Topic").click();
        check(await measure(setup), "setup", 420);
      } finally {
        await setup.browser.close();
      }

      const lesson = await openView(browserType, { args: lessonInput({ source: "week" }), width, theme, height: 900 });
      try {
        if (mode === "fullscreen") {
          await lesson.button("Open fullscreen").click();
          await lesson.button("Show in chat").waitFor();
        }
        // The tallest state: a completed sentence, translation, romaji, a word meaning and a source.
        await lesson.button("Start").click();
        await lesson.button("Next").click();
        await lesson.button("Next").click();
        await lesson.button("Translation").click();
        await lesson.button("Romaji").click();
        await lesson.view.locator("button.word").first().click();
        const layout = await measure(lesson);
        check(layout, "lesson", 440);
        assert.ok(layout.height <= 900, `${context}: lesson height ${layout.height}px`);

        await lesson.button("Sentence by sentence").click();
        await lesson.button("Translation").click();
        await lesson.view.locator("button.word").last().click();
        const sentenceLayout = await measure(lesson);
        check(sentenceLayout, "sentence lesson", 520);
        assert.ok(sentenceLayout.height <= 900, `${context}: sentence lesson height ${sentenceLayout.height}px`);
        console.log(`${browserName} ${context}: controls end at ${layout.primaryBottom} and ${sentenceLayout.primaryBottom}px, ` +
          `lesson ${layout.height} and ${sentenceLayout.height}px tall`);
      } finally {
        await lesson.browser.close();
      }
    }
  });
}
