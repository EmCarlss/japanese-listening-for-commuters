# Review

Status on 2026-12-13: **implemented and verified with automated tests (mock voice and mock lessons, Chromium and
WebKit). No learner has used it, and no review lesson has been written by a real model**, so whether it is pleasant
and effective is unknown. Code: `pwa/src/screens/review.tsx`, `pwa/src/learner/review-lesson.ts`,
`pwa/src/ui/review-moments.tsx`, `pwa/shared/learner/{review,targets}.ts`.

## The default: one button

**Review** (rail, library) shows how many words are ready and one primary action, **Start review**. Behind the options
button are length (default 10 sentences), form (automatic, story, separate sentences) and focus (automatic, listening,
reading). They are remembered (`prefs.review`) and never asked again. **Word exercises · N** is a quiet link.
**Study kanji** opens [standalone reading practice](kanji-course.md) even before the first lesson.
It shares per-character cards with word exercises and leaves the lesson and vocabulary queues alone.

Start review prepares everything on the device, then has the existing practice pipeline write the text
(`practice.md`), then opens the lesson in the ordinary player:

1. **Which words.** FSRS due dates, forgetting risk, confirmed and possible difficulties, lapses, the dimensions the
   focus practises, few contexts, usefulness (frequency band) and recency. Grammatical words are left to word
   exercises, and words that failed last time take at most half the places, so a few hard words cannot crowd out
   everything else. One sense per word. (`targets.ts`)
2. **How many.** Enough for about 95% of running words to stay familiar: sentences × typical words per sentence at the
   level × 5%. Ten sentences at N3 give 6 review words. With few words waiting, the lesson is shorter (at least three
   sentences).
3. **One calibration word**, two with eight or more review words: one that is not difficult, checked like the others
   (`familiarity.md`).
4. **Form.** Automatic means a story from six sentences up, otherwise separate sentences.
5. **Level.** The current level (`difficulty.md`).
6. **Profile for the writer.** Up to 60 confidently familiar words to build the text from, and up to 20 known
   difficulties to avoid. Never the vocabulary or any history.
7. After generation, the device estimates the lesson's lexical familiarity. If it is far too unfamiliar, it asks once
   for a revision (`familiarity.md`).

While it is being written, the screen says so and the button is disabled. The lesson opens by itself when ready. An
unfinished review from the last two days turns the button into **Continue review**, with **New review** as a quiet
link. Other states:

| State | Shown |
| --- | --- |
| Nothing due, words known | "Nothing is due right now" and **Practise anyway**: words that have been reviewed, least likely remembered first. Nothing is called a difficulty |
| No words yet | "Words you meet in lessons will appear here" and **New lesson** |
| Offline or lessons unavailable | The reason, and **Word exercises** as the primary action (they work offline) |
| Failed | The message and **Try again**, which recreates the same review |

## In the review lesson

The familiar cycle: **Listen → Read → Listen again → Next**, with every listening aid (one word slowly, Spell, its
definition) available as in any lesson.

- **While listening, nothing identifies a review word.** It is not highlighted, marked or announced, so the first
  hearing is an unaided attempt.
- **When reading,** review words are underlined. Under the sentence, one optional question per review word appears,
  one at a time: *Did you catch 金融緩和 the first time?* **No · Partly · Yes**. It names the word, so the task is never
  ambiguous, and it asks only about the first hearing, before the text was shown. Next works without answering.
  Unanswered words are simply not rated.
- Each word is asked about **once per lesson**, also after reloading (`kv: review-checks:<lesson>`).
- **Help during the first listening** (tapping the word, Slow word, Spell or any aid on it) makes the answer
  **assisted**: Yes is scheduled as Hard and never counts as unaided recall.
- At the end, a screen of its own: **Review complete**, the number of words practised, **Done**, and a quiet **Back
  to the lesson**. No scores or charts.

The brief between-sentence review offer is not shown inside review lessons.

## What a check updates

The check is a connected-speech retrieval (`lessonCheckCards`):

- It always updates the sense's **connected** card.
- **Yes** also updates the **listening** and **meaning** cards when the word was chosen for them, because
  understanding a word in a new sentence by ear contains recognizing it and knowing its meaning.
- **No** and **Partly** update only the connected card: the learner may know the meaning but not have caught the word.
- Reading and pronunciation cards are never updated by a listening check.

One review event is recorded (`activity: "lesson-check"`, `novelContext: true`, `implied`: the extra cards,
`selectedAs`: review or the calibration reason), together with the estimator's inputs from before the outcome.

A calibration word without a recorded sense gets one from its occurrence in the lesson, joining by literally identical
meaning or as a new provisional sense, as for any word.

## Word exercises

Word exercises are targeted retrieval of single words, from `/review/words`, the options sheet, or as the offline
path. They are also the three-item **quick review** offered between sentences of ordinary lessons, at most once per
sitting.

| Dimension | Prompt | Shown before the answer | Hint (makes the attempt assisted) |
| --- | --- | --- | --- |
| listening | Listen. What does the word mean? | A play button | *Slowly* |
| connected | **Listen. What does the marked word mean?** | The sentence obscured, **with the tested word outlined** (position and length only), and a play button | *The word slowly* |
| reading | What does this word mean? | The written word, no furigana | *Show it in its sentence* |
| pronunciation | How is this word read? | The written word | none |
| meaning | What does this word mean? | The written word with its reading | *Show it in its sentence* |

The connected-speech task used to ask "Do you catch the word?" without saying which word. It now outlines the word in
the obscured sentence, so the learner knows exactly what is asked and nothing reveals the answer. It is offered only
when the sentence's lesson is still on the device.

After *Show the answer*, three answers: **Missed · Unsure · Knew it**. *Skip* moves the item to the end of the session
and records nothing. The former *Tomorrow* (postpone) button was removed from the interface to keep one decision per
screen. Its function remains in code and data.

## Ratings: the decision

| Answer | FSRS grade |
| --- | --- |
| Missed (No) | Again |
| Unsure (Partly) | Hard |
| Knew it (Yes) | Good |

**Easy is not offered.** It only lets trivially easy items grow their intervals faster, and the words that reach
review are, by selection, not trivially easy. A fourth button on every review is not worth that. Easy ratings already
stored or imported keep their meaning.

**Help before the answer.** The hints offered stay in the tested modality: the word again more slowly, or a written
word in its sentence. Success after such a hint is a retrieval with difficulty, so it is scheduled as **Hard** and
marked assisted. A hint that changed the modality, such as showing the text of a sentence in a listening test, would
mean the tested retrieval failed, so it would have to be scheduled as **Again**. No such hint is offered, which is why
the former *Show the sentence* hint for connected speech was removed.

## Scheduler

FSRS through [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) 6.0.1 (MIT), with default parameters,
desired retention 0.9 and no fuzz. There is one card per sense and dimension. Cards are created only by retrieval
attempts. Encounters and help requests never create or change a card, and neither does the familiarity estimator,
which never schedules anything.

## Open questions for evaluation

- Whether one optional check per review word is light enough on a commute, or whether learners skip it, which would
  leave the cards unrated.
- Whether "the first time" is understood as intended, and answered honestly after reading.
- Whether review lessons feel natural and at the right level with real Luna output (`luna-linguistic-acceptance.md`).
- Whether three answers give FSRS enough to work with. Optimizing its parameters from the learner's history needs a
  few hundred reviews first.
