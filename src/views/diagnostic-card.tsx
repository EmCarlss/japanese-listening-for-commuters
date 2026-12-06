import "@/index.css";

import { useState } from "react";
import { useUser } from "skybridge/web";
import { useCallTool, useToolInfo } from "@/helpers.js";

export default function DiagnosticCard() {
  const { theme } = useUser();
  const { output } = useToolInfo<"show_diagnostic_card">();
  const { callTool, isPending, isError, data } = useCallTool("change_phrase");
  const [changed, setChanged] = useState<typeof output>();
  const current = changed ?? output;

  return (
    <main className="phrase-card" data-theme={theme}>
      <div className="phrase-row">
        <p lang="ja" aria-live="polite">{current?.phrase}</p>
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
      </div>
      {(isError || data?.isError) && (
        <p className="phrase-error" lang="sv" role="status">
          Det gick inte att byta fras. Försök igen.
        </p>
      )}
    </main>
  );
}
