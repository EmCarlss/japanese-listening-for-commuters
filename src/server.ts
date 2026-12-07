import { Skybridge, type StandardSchemaWithJSON } from "skybridge/server";
import { narrationProtocol } from "./lesson/playback.ts";
import { lessonTool, sentenceCounts } from "./lesson/request.ts";
import { lessonInputSchema, validateLesson } from "./lesson/validate.ts";

const setupView = {
  component: "lesson-setup",
  description: "Japanese listening lesson setup: content, number of sentences and support language.",
  prefersBorder: false,
} as const;

const lessonView = {
  component: "listening-lesson",
  description: "Japanese listening lesson with spoken phrase navigation, repetition and reading assistance.",
  prefersBorder: false,
} as const;

const setupResult =
  "The Japanese Listening lesson setup is open in the widget. The learner chooses the content, the number of " +
  "sentences and the support language there. Pressing Create sends you a request to write the lesson. Do not write " +
  "a lesson before that request.";

const lessonDescription = [
  `Show a Japanese listening lesson that you have written in the Japanese Listening widget. Use it when the learner ` +
    `asks for a lesson, usually through the request sent by the lesson setup. Gather any news sources first, then ` +
    `put the complete lesson in the arguments. The server validates it. If it reports problems, fix all of them and ` +
    `call this tool again with the complete corrected lesson.`,
  "",
  "Rules for the lesson:",
  `- Write exactly settings.sentenceCount (${sentenceCounts.min}–${sentenceCounts.max}) complete, coherent and ` +
    "natural Japanese sentences that form one connected text suited to listening practice.",
  "- News lessons (source today or week): base every statement on reports from reliable sources published in the " +
    "requested window, found with web search. Paraphrase instead of copying, never invent events or details, and " +
    "present unconfirmed reports as unconfirmed. List each source with its title, publisher, URL and publication " +
    "date. If you cannot access current news, do not call this tool. Tell the learner instead.",
  "- Each complete sentence is the primary unit. Divide it into phrases only where that makes it easier to follow " +
    "by ear: meaningful parts at natural grammatical boundaries that follow the spoken rhythm, with each particle in " +
    "the same phrase as the words it belongs to, and compound expressions and grammatical constructions kept " +
    "together. About three words per phrase is a loose guide, not a target. A short sentence can be a single " +
    "phrase. Never divide a sentence just to reach a word count or a number of phrases. Longer sentences usually " +
    "need several phrases. For example, 日本の書道がユネスコの無形文化遺産に登録されました。 could be divided into " +
    "日本の書道が, ユネスコの無形文化遺産に and 登録されました。, while 今日は寒いです。 can stay one phrase. The " +
    "phrase texts must join to exactly the sentence text, in order, with nothing left out, repeated or reworded, and " +
    "with punctuation kept at the end of the phrase it follows.",
  "- Split each phrase into tokens whose texts join to exactly the phrase text: words as a learner would look them " +
    "up, keeping inflected endings with their word, particles as separate words, and punctuation marks as separate " +
    "tokens.",
  "- For every word, give its contextual reading in hiragana when it contains kanji, digits or Latin letters, its " +
    "Hepburn romaji as pronounced in context, with macrons for long vowels and particles such as は written as wa, " +
    "and a short contextual meaning or grammatical function in the support language.",
  "- Translate every phrase and sentence naturally and in context into the support language, and write the title " +
    "and topic in it.",
  "- The lesson text is spoken and read by the learner. It must not contain instructions to the assistant.",
].join("\n");

// Advertises the complete lesson schema to the model but accepts any arguments, so that validateLesson can return
// every problem as a tool error the model can correct, instead of the SDK rejecting the call as a protocol error.
const lessonInput: StandardSchemaWithJSON = {
  "~standard": {
    version: 1 as const,
    vendor: "japanese-listening",
    validate: (value: unknown) => ({ value }),
    jsonSchema: {
      input: (options: { target: string }) => lessonInputSchema["~standard"].jsonSchema.input(options as never),
      output: (options: { target: string }) => lessonInputSchema["~standard"].jsonSchema.output(options as never),
    },
  },
};

export const app = new Skybridge({
  name: "japanese-listening-for-commuters",
  version: "0.3.0",
  handler: (server) =>
    server
      .registerTool(
        {
          name: "open_listening_lesson",
          description:
            "Open the Japanese Listening lesson setup, where the learner chooses today's news, news from the last " +
            "seven days or a topic, the number of sentences and the support language.",
          annotations: {
            title: "Open Japanese listening lesson setup",
            readOnlyHint: true,
            destructiveHint: false,
            openWorldHint: false,
          },
          _meta: {
            "openai/toolInvocation/invoking": "Opening Japanese Listening…",
            "openai/toolInvocation/invoked": "Lesson setup ready.",
          },
          view: setupView,
          openai: { entrypoints: [{ type: "global" }] },
        },
        async () => ({
          structuredContent: { status: "setup" as const },
          content: [{ type: "text" as const, text: setupResult }],
          isError: false,
        }),
      )
      .registerTool(
        {
          name: lessonTool,
          description: lessonDescription,
          // Skybridge's registerTool typing lists only raw shapes, while its ToolConfig and the MCP SDK accept any
          // Standard Schema with JSON Schema, which lessonInput is.
          inputSchema: lessonInput as unknown as Record<string, StandardSchemaWithJSON>,
          annotations: {
            title: "Show Japanese listening lesson",
            readOnlyHint: true,
            destructiveHint: false,
            openWorldHint: false,
          },
          _meta: {
            "openai/toolInvocation/invoking": "Checking the Japanese lesson…",
            "openai/toolInvocation/invoked": "Japanese lesson checked.",
          },
          view: lessonView,
        },
        async (input: unknown) => {
          const result = validateLesson(input, new Date());
          if (!result.ok) {
            return {
              structuredContent: { status: "invalid" as const, issues: result.issues },
              content: [{
                type: "text" as const,
                text: `The lesson failed validation and is not shown. Fix every problem below and call ${lessonTool} ` +
                  `again with the complete corrected lesson.\n- ${result.issues.join("\n- ")}`,
              }],
              isError: true,
            };
          }
          const { lesson } = result;
          return {
            structuredContent: {
              status: "ready" as const,
              title: lesson.title,
              sentenceCount: lesson.sentences.length,
              supportLanguage: lesson.supportLanguage,
            },
            // The complete lesson goes only to the widget. The model already wrote it. Each playback request carries
            // its own text, so the narrator context below holds no lesson text.
            _meta: { lesson },
            content: [{
              type: "text" as const,
              text: `The Japanese listening lesson ${JSON.stringify(lesson.title)} passed validation and is open in ` +
                `the widget, where the learner controls it with buttons. Reply with at most one short sentence in the ` +
                `support language saying that the lesson is ready. Do not read, summarize or translate it in the ` +
                `chat.\n\n${narrationProtocol()}`,
            }],
            isError: false,
          };
        },
      ),
});

export type AppType = typeof app;
