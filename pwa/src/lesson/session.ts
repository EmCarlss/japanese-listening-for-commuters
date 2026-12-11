import { adjacentStep, clampStep, type Lesson, type ListeningMode } from "../../shared/lesson/model.ts";

// The learner's position and per-unit view state in one lesson, as a pure reducer. Rules carried over from the
// plugin: one position (the phrase step) serves both listening modes; changing the mode keeps the position, clears
// the selected word and hides a revealed translation; navigating clears the selected word and keeps the reading aid.
// No action here plays audio: playback is a separate, explicit step taken by the controls.

export type SessionState = {
  readonly step: number;
  readonly mode: ListeningMode;
  readonly translationShown: boolean;
  readonly selectedWordId: string | undefined;
  /** In hidden-text mode, whether the learner has revealed the current unit. */
  readonly revealed: boolean;
};

export type SessionAction =
  | { readonly type: "move"; readonly direction: 1 | -1 }
  | { readonly type: "goto"; readonly step: number }
  | { readonly type: "mode"; readonly mode: ListeningMode }
  | { readonly type: "translation" }
  | { readonly type: "select"; readonly wordId: string | undefined }
  | { readonly type: "reveal" }
  | { readonly type: "clearSelection" };

export function initialSession(lesson: Lesson, saved?: { step?: unknown; mode?: unknown }): SessionState {
  return {
    step: clampStep(lesson, saved?.step),
    mode: saved?.mode === "sentence" ? "sentence" : "phrase",
    translationShown: false,
    selectedWordId: undefined,
    revealed: false,
  };
}

export function reduceSession(lesson: Lesson, state: SessionState, action: SessionAction): SessionState {
  switch (action.type) {
    case "move": {
      const target = adjacentStep(lesson, state.step, state.mode, action.direction);
      if (target === undefined) return state;
      return { ...state, step: target, selectedWordId: undefined, revealed: false };
    }
    case "goto": {
      const step = clampStep(lesson, action.step);
      return step === state.step ? state : { ...state, step, selectedWordId: undefined, revealed: false };
    }
    case "mode":
      if (action.mode === state.mode) return state;
      return { ...state, mode: action.mode, selectedWordId: undefined, translationShown: false, revealed: false };
    case "translation":
      return { ...state, translationShown: !state.translationShown };
    case "select":
      return { ...state, selectedWordId: action.wordId };
    case "clearSelection":
      return state.selectedWordId === undefined ? state : { ...state, selectedWordId: undefined };
    case "reveal":
      return { ...state, revealed: true };
  }
}
