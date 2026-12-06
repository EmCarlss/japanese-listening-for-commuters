import "@/index.css";

import { useState } from "react";
import { useSendFollowUpMessage, useUser } from "skybridge/web";
import { useCallTool, useToolInfo } from "@/helpers.js";

const speakInstruction =
  "Speak only the following phrase in Japanese, without any introduction, translation, explanation or additional commentary: ";

export default function DiagnosticCard() {
  const { theme } = useUser();
  const { output } = useToolInfo<"show_diagnostic_card">();
  const { callTool, isPending, isError, data } = useCallTool("change_phrase");
  const sendFollowUpMessage = useSendFollowUpMessage();
  const [changed, setChanged] = useState<typeof output>();
  const [speakFailed, setSpeakFailed] = useState(false);
  const current = changed ?? output;

  return (
    <main className="phrase-card" data-theme={theme}>
      <div className="phrase-row">
        <p lang="ja" aria-live="polite">{current?.phrase}</p>
        <div className="phrase-actions">
          <button
            type="button"
            disabled={!current || isPending}
            onClick={() => {
              if (!current) return;
              callTool({ alternate: !current.alternate }, {
                onSuccess(result) {
                  if (!result.isError) setChanged(result.structuredContent);
                },
              });
            }}
            lang="sv"
          >
            Byt fras
          </button>
          <button
            type="button"
            disabled={!current}
            onClick={() => {
              if (!current) return;
              setSpeakFailed(false);
              // Content blocks use the MCP Apps ui/message request in every host, including ChatGPT.
              sendFollowUpMessage([{ type: "text", text: speakInstruction + current.phrase }])
                .catch(() => setSpeakFailed(true));
            }}
            lang="sv"
          >
            Läs upp
          </button>
        </div>
      </div>
      {(isError || data?.isError) && (
        <p className="phrase-error" lang="sv" role="status">
          Det gick inte att byta fras. Försök igen.
        </p>
      )}
      {speakFailed && (
        <p className="phrase-error" lang="sv" role="status">
          Uppläsningsbegäran kunde inte skickas. Försök igen.
        </p>
      )}
    </main>
  );
}
