import { Skybridge } from "skybridge/server";
import { z } from "zod";

const initialPhrase = "ふたご座流星群は";
const alternatePhrase = "ふたご座流星群です。";

function phraseResult(alternate: boolean) {
  const phrase = alternate ? alternatePhrase : initialPhrase;
  return {
    structuredContent: { phrase, alternate },
    content: [{ type: "text" as const, text: phrase }],
    isError: false,
  };
}

export const app = new Skybridge({
  name: "japanese-listening-for-commuters",
  version: "0.1.0",
  handler: (server) =>
    server
      .registerTool(
        {
          name: "show_diagnostic_card",
          description: "Open the Japanese listening widget with its first phrase.",
          annotations: {
            title: "Show Japanese practice phrase",
            readOnlyHint: true,
            destructiveHint: false,
            openWorldHint: false,
          },
          _meta: {
            "openai/toolInvocation/invoking": "Opening the Japanese phrase…",
            "openai/toolInvocation/invoked": "Japanese phrase ready.",
          },
          view: {
            component: "diagnostic-card",
            description: "Japanese practice phrase with a button to change it.",
            prefersBorder: false,
          },
          openai: { entrypoints: [{ type: "global" }] },
        },
        async () => phraseResult(false),
      )
      .registerTool(
        {
          name: "change_phrase",
          description: "Return the requested practice phrase for the widget's Byt fras button.",
          inputSchema: {
            alternate: z.boolean().describe("Whether to return the alternate phrase."),
          },
          annotations: {
            title: "Change Japanese practice phrase",
            readOnlyHint: true,
            destructiveHint: false,
            openWorldHint: false,
          },
          _meta: {
            "openai/toolInvocation/invoking": "Changing the Japanese phrase…",
            "openai/toolInvocation/invoked": "Japanese phrase changed.",
          },
        },
        async ({ alternate }) => phraseResult(alternate),
      ),
});

export type AppType = typeof app;
