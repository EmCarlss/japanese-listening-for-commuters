import type { ModelInfo } from "../../shared/api.ts";
import type { SpeechRequest, SpeechSpeed, VoiceRef } from "../../shared/audio/speech.ts";
import { type Lesson, type ListeningMode, locate, type Phrase } from "../../shared/lesson/model.ts";

// What to play for a learner action, decided deterministically from the lesson position, the listening mode and the
// preferences. The application, never a model, chooses the unit, the language, the speed and the exact text.
//
// | Action        | Phrase mode                        | Sentence mode                 |
// | play          | the phrase at the chosen speed     | the sentence at chosen speed  |
// | next/previous | the new phrase at the chosen speed | the new sentence              |
// | very-slow     | the phrase, very slow              | the sentence, very slow       |
// | sentence      | the whole sentence, chosen speed   | (not offered)                 |
// | natural       | (not offered)                      | the sentence at natural speed |
// | translation   | the phrase's translation           | the sentence's translation    |
//
// Translations are spoken at natural speed in the lesson's support language and only on request.

export type PlayerAction = "play" | "next" | "previous" | "very-slow" | "sentence" | "natural" | "translation";

export type PlanPreferences = {
  readonly speed: SpeechSpeed;
  readonly slowing: "generated" | "rate";
  readonly phraseAudio: "auto" | "separate";
};

export type AudioPlan = {
  readonly kind: "japanese" | "translation";
  /** The recording to fetch. */
  readonly request: SpeechRequest;
  /** The phrases in the recording, for word timing. Null for translations, which are not timed. */
  readonly phrases: readonly Phrase[] | null;
  /** The phrase to cut from the recording when it is a whole sentence, by index into phrases. */
  readonly cut: number | null;
  /** Used when the recording's timing cannot be mapped and a phrase was to be cut from it. */
  readonly fallback: SpeechRequest | null;
  /** Playback rate; below 1 means natural speech slowed with pitch preserved. */
  readonly rate: number;
  /** The speed the learner hears, for display. */
  readonly speed: SpeechSpeed;
  /** An explicit time range of the recording to play, for inspection tools. */
  readonly range?: { readonly start: number; readonly end: number };
  /** Start at this word when its timing is known, to continue after hearing it slowly; otherwise from the start. */
  readonly startAtToken?: string;
};

export function actionSpeed(action: PlayerAction, chosen: SpeechSpeed): SpeechSpeed {
  if (action === "very-slow") return "very-slow";
  if (action === "natural" || action === "translation") return "natural";
  return chosen;
}

/** Whether the voice produces this speed itself, or it must come from slowing natural speech. */
export function speedSource(model: ModelInfo | undefined, speed: SpeechSpeed, slowing: PlanPreferences["slowing"]) {
  if (speed === "natural") return { requestSpeed: "natural" as const, rate: 1 };
  if (slowing === "generated" && model?.generatedSpeeds.includes(speed)) return { requestSpeed: speed, rate: 1 };
  return { requestSpeed: "natural" as const, rate: speed === "slow" ? 0.8 : 0.65 };
}

export function planFor(options: {
  lesson: Lesson;
  step: number;
  mode: ListeningMode;
  action: PlayerAction;
  prefs: PlanPreferences;
  voice: VoiceRef;
  model: ModelInfo | undefined;
  translationVoice?: VoiceRef;
}): AudioPlan {
  const { lesson, step, mode, action, prefs, voice, model } = options;
  const { sentence, phrase, phraseIndex } = locate(lesson, step);
  if (action === "translation") {
    return {
      kind: "translation",
      request: {
        text: mode === "phrase" ? phrase.translation : sentence.translation,
        language: lesson.supportLanguage,
        voice: options.translationVoice ?? voice,
        speed: "natural",
      },
      phrases: null,
      cut: null,
      fallback: null,
      rate: 1,
      speed: "natural",
    };
  }
  const speed = actionSpeed(action, prefs.speed);
  const { requestSpeed, rate } = speedSource(model, speed, prefs.slowing);
  const sentenceRequest: SpeechRequest = { text: sentence.text, language: "ja", voice, speed: requestSpeed };
  const wholeSentence = mode === "sentence" || action === "sentence";
  if (wholeSentence) {
    return { kind: "japanese", request: sentenceRequest, phrases: sentence.phrases, cut: null, fallback: null, rate, speed };
  }
  // A phrase generated on its own is normalized as a phrase: punctuation at its edges is not sent to the provider.
  const phraseRequest: SpeechRequest = { text: phrase.text, language: "ja", voice, speed: requestSpeed, utterance: "phrase" };
  const single = sentence.phrases.length === 1;
  const cutFromSentence = !single && prefs.phraseAudio === "auto" && model?.alignment === true;
  if (single || cutFromSentence) {
    return {
      kind: "japanese",
      request: sentenceRequest,
      phrases: sentence.phrases,
      cut: single ? null : phraseIndex,
      fallback: single ? null : phraseRequest,
      rate,
      speed,
    };
  }
  return { kind: "japanese", request: phraseRequest, phrases: [phrase], cut: null, fallback: null, rate, speed };
}

/**
 * Recordings worth loading ahead for a position: the current unit's recording and the next sentences'. Phrases cut
 * from sentence recordings need only the sentences; separately generated phrases need each phrase.
 */
export function prefetchRequests(options: {
  lesson: Lesson;
  step: number;
  mode: ListeningMode;
  prefs: PlanPreferences;
  voice: VoiceRef;
  model: ModelInfo | undefined;
  sentencesAhead: number;
}): SpeechRequest[] {
  const { lesson, step, mode, prefs, voice, model, sentencesAhead } = options;
  const { sentenceIndex } = locate(lesson, step);
  const requests: SpeechRequest[] = [];
  const { requestSpeed } = speedSource(model, prefs.speed, prefs.slowing);
  const separate = !(prefs.phraseAudio === "auto" && model?.alignment === true);
  for (let index = sentenceIndex; index <= Math.min(lesson.sentences.length - 1, sentenceIndex + sentencesAhead); index++) {
    const sentence = lesson.sentences[index];
    if (mode === "phrase" && separate && sentence.phrases.length > 1) {
      const start = index === sentenceIndex ? locate(lesson, step).phraseIndex : 0;
      for (const item of sentence.phrases.slice(start)) requests.push({ text: item.text, language: "ja", voice, speed: requestSpeed, utterance: "phrase" });
    } else {
      requests.push({ text: sentence.text, language: "ja", voice, speed: requestSpeed });
    }
  }
  return requests;
}
