import { adjacentStep, clampStep, type Lesson, type ListeningMode, locate } from "../../shared/lesson/model.ts";

// The learner's position and per-sentence learning state in one lesson, as a pure reducer.
//
// Carried over from the plugin: one position (the phrase step) serves both listening modes; navigating clears the
// selected word; changing the mode keeps the position and hides a revealed translation.
//
// The listening-first cycle (Listen → Read and understand → Listen again → Next):
// - Every phrase of a newly entered sentence starts in listening: its words are on screen but obscured.
// - "Read" reveals the current unit (the phrase, or every phrase in sentence mode). "Listen" obscures it again; a unit
//   that was read and is obscured again is being listened to again.
// - Moving to another phrase of the same sentence keeps what was revealed; entering another sentence starts over.
// - In reading, a visible word's assistance progresses one deliberate step per tap: first the reading above the word
//   and a simple Japanese definition (level 1), then the meaning in the support language (level 2). Tapping the
//   selected word at level 2 closes it. A word remembers the level it reached for as long as the learner stays in
//   the sentence, and each word progresses independently.
// No action here plays audio: playback is a separate, explicit step taken by the controls.

export type Stage = "listen" | "read";
export type AssistLevel = 1 | 2;

export type SessionState = {
  readonly step: number;
  readonly mode: ListeningMode;
  /** The sentence the per-sentence state below belongs to. */
  readonly sentenceIndex: number;
  /** Phrases of the current sentence whose text is revealed (read) or was read and is obscured again (again). */
  readonly phrases: Readonly<Record<string, "read" | "again">>;
  readonly translationShown: boolean;
  /** The selected word: the target of word articulation and, when visible, of reading assistance. */
  readonly selectedWordId: string | undefined;
  /** The assistance level each word of the current sentence has reached. */
  readonly assist: Readonly<Record<string, AssistLevel>>;
};

export type SessionAction =
  | { readonly type: "move"; readonly direction: 1 | -1 }
  | { readonly type: "goto"; readonly step: number }
  | { readonly type: "mode"; readonly mode: ListeningMode }
  | { readonly type: "stage"; readonly stage: Stage }
  | { readonly type: "translation" }
  /** Selects a word as the articulation target without changing its assistance. */
  | { readonly type: "target"; readonly wordId: string | undefined }
  /** A deliberate tap on a visible word in reading: advances its assistance. */
  | { readonly type: "assist"; readonly wordId: string }
  /** The explicit request for the support-language meaning of the selected word, from the explanation panel. */
  | { readonly type: "reveal-meaning"; readonly wordId: string }
  | { readonly type: "clearSelection" };

export function initialSession(lesson: Lesson, saved?: { step?: unknown; mode?: unknown }): SessionState {
  const step = clampStep(lesson, saved?.step);
  return {
    step,
    mode: saved?.mode === "sentence" ? "sentence" : "phrase",
    sentenceIndex: locate(lesson, step).sentenceIndex,
    phrases: {},
    translationShown: false,
    selectedWordId: undefined,
    assist: {},
  };
}

/** The phrase ids of the unit the learner is on: the current phrase, or the whole sentence in sentence mode. */
export function unitPhraseIds(lesson: Lesson, state: SessionState): string[] {
  const { sentence, phrase } = locate(lesson, state.step);
  return state.mode === "phrase" ? [phrase.id] : sentence.phrases.map(item => item.id);
}

/** Whether a phrase's text is visible. */
export function phraseVisible(state: SessionState, phraseId: string) {
  return state.phrases[phraseId] === "read";
}

/** The stage of the current unit: read only when all of it is revealed. */
export function unitStage(lesson: Lesson, state: SessionState): Stage {
  return unitPhraseIds(lesson, state).every(id => state.phrases[id] === "read") ? "read" : "listen";
}

/** Whether the current unit has been read and is now being listened to again. */
export function listeningAgain(lesson: Lesson, state: SessionState) {
  return unitStage(lesson, state) === "listen" && unitPhraseIds(lesson, state).some(id => state.phrases[id] === "again");
}

function moveTo(lesson: Lesson, state: SessionState, step: number): SessionState {
  if (step === state.step) return state;
  const { sentenceIndex } = locate(lesson, step);
  if (sentenceIndex !== state.sentenceIndex) {
    return { ...state, step, sentenceIndex, phrases: {}, assist: {}, selectedWordId: undefined, translationShown: false };
  }
  // Another phrase of the same sentence: what was revealed stays revealed. The translation belonged to the old unit.
  return { ...state, step, selectedWordId: undefined, translationShown: state.mode === "sentence" ? state.translationShown : false };
}

export function reduceSession(lesson: Lesson, state: SessionState, action: SessionAction): SessionState {
  switch (action.type) {
    case "move": {
      const target = adjacentStep(lesson, state.step, state.mode, action.direction);
      return target === undefined ? state : moveTo(lesson, state, target);
    }
    case "goto":
      return moveTo(lesson, state, clampStep(lesson, action.step));
    case "mode":
      if (action.mode === state.mode) return state;
      return { ...state, mode: action.mode, selectedWordId: undefined, translationShown: false };
    case "stage": {
      const ids = unitPhraseIds(lesson, state);
      const phrases = { ...state.phrases };
      for (const id of ids) {
        if (action.stage === "read") phrases[id] = "read";
        else if (phrases[id] === "read") phrases[id] = "again";
      }
      // The written translation belongs to reading; it is hidden again for listening.
      return { ...state, phrases, translationShown: action.stage === "read" ? state.translationShown : false };
    }
    case "translation":
      return { ...state, translationShown: !state.translationShown };
    case "target":
      return state.selectedWordId === action.wordId ? state : { ...state, selectedWordId: action.wordId };
    case "assist": {
      const level = state.assist[action.wordId];
      if (state.selectedWordId !== action.wordId) {
        // Selecting a word starts its own sequence, or shows what it already reached.
        return { ...state, selectedWordId: action.wordId, assist: level ? state.assist : { ...state.assist, [action.wordId]: 1 } };
      }
      if (level === undefined) return { ...state, assist: { ...state.assist, [action.wordId]: 1 } };
      if (level === 1) return { ...state, assist: { ...state.assist, [action.wordId]: 2 } };
      return { ...state, selectedWordId: undefined };
    }
    case "reveal-meaning":
      if (state.selectedWordId !== action.wordId || state.assist[action.wordId] !== 1) return state;
      return { ...state, assist: { ...state.assist, [action.wordId]: 2 } };
    case "clearSelection":
      return state.selectedWordId === undefined ? state : { ...state, selectedWordId: undefined };
  }
}
