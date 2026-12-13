import { Check } from "lucide-react";
import type { Answer } from "../../shared/learner/review.ts";
import type { Word } from "../../shared/lesson/model.ts";
import { format, type Labels } from "../app/i18n.ts";

// The few moments of a review lesson that are not listening: one optional question per review word, asked only after
// the learner has heard the sentence and can now read it, and a short completion. No scores, no charts.

/** Did the learner understand the review word the first time they heard it? Optional: Next works without an answer. */
export function LessonCheck({ word, labels, onAnswer }: { word: Word; labels: Labels; onAnswer: (answer: Answer) => void }) {
  return (
    <div className="lesson-check" role="group" aria-label={format(labels.checkQuestionPlain, { word: word.text })}>
      <p className="lesson-check-question">
        {labels.checkQuestionBefore}<span lang="ja" className="lesson-check-word">{word.text}</span>{labels.checkQuestionAfter}
      </p>
      <div className="lesson-check-answers">
        <button type="button" className="answer-button" data-answer="missed" onClick={() => onAnswer("missed")}>{labels.answerNo}</button>
        <button type="button" className="answer-button" data-answer="unsure" onClick={() => onAnswer("unsure")}>{labels.answerPartly}</button>
        <button type="button" className="answer-button" data-answer="knew" onClick={() => onAnswer("knew")}>{labels.answerYes}</button>
      </div>
    </div>
  );
}

/** The end of a review lesson: a screen of its own with one action. Staying returns to the lesson's last sentence. */
export function ReviewComplete({ labels, count, onDone, onStay }: { labels: Labels; count: number; onDone: () => void; onStay: () => void }) {
  return (
    <div className="review-complete" role="dialog" aria-modal="true" aria-labelledby="review-complete-title">
      <div className="review-done">
        <span className="review-complete-mark" aria-hidden="true"><Check /></span>
        <strong id="review-complete-title">{labels.reviewComplete}</strong>
        {count > 0 && <span>{count === 1 ? labels.wordsPractisedOne : format(labels.wordsPractised, { count })}</span>}
      </div>
      <div className="review-home-actions">
        <button type="button" className="button primary block large" onClick={onDone} autoFocus>{labels.done}</button>
        <button type="button" className="link-button" onClick={onStay}>{labels.stayInLesson}</button>
      </div>
    </div>
  );
}

/** How the level felt: optional, once per lesson, only for lessons written at the adaptive level. */
export function LevelFeedback({ labels, onRate }: { labels: Labels; onRate: (rating: "too-easy" | "right" | "too-hard") => void }) {
  return (
    <div className="level-feedback" role="group" aria-label={labels.levelQuestion}>
      <span>{labels.levelQuestion}</span>
      <button type="button" className="chip" onClick={() => onRate("too-easy")}>{labels.levelTooEasy}</button>
      <button type="button" className="chip" onClick={() => onRate("right")}>{labels.levelRight}</button>
      <button type="button" className="chip" onClick={() => onRate("too-hard")}>{labels.levelTooHard}</button>
    </div>
  );
}
