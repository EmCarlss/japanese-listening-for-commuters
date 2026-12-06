import { Skybridge } from "skybridge/server";

const lessonId = "geminids";

// Shown to the model with the tool result. Speech formatting remains model behavior and is not guaranteed.
const guidance =
  "The learner's Japanese listening lesson is open in the widget, and the learner controls it with its buttons. " +
  "When a message asks you to speak Japanese text, say only that text in natural Japanese, clearly and at a calm " +
  "pace, with nothing before or after it.";

export const app = new Skybridge({
  name: "japanese-listening-for-commuters",
  version: "0.2.0",
  handler: (server) =>
    server.registerTool(
      {
        name: "show_listening_lesson",
        description: "Open the interactive Japanese listening lesson, a fixed example lesson about the Geminid meteor shower.",
        annotations: {
          title: "Show Japanese listening lesson",
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
        _meta: {
          "openai/toolInvocation/invoking": "Opening the Japanese lesson…",
          "openai/toolInvocation/invoked": "Japanese lesson ready.",
        },
        view: {
          component: "listening-lesson",
          description: "Japanese listening lesson with spoken phrase navigation, repetition and reading assistance.",
          prefersBorder: false,
        },
        openai: { entrypoints: [{ type: "global" }] },
      },
      async () => ({
        structuredContent: { lessonId },
        content: [{ type: "text" as const, text: guidance }],
        isError: false,
      }),
    ),
});

export type AppType = typeof app;
