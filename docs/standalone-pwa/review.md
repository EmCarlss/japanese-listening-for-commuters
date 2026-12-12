# Review: spaced, silent retrieval

Status on 2026-12-12: **implemented and verified with automated tests (mock voice). It has not been used by a learner,
so whether the reviews are pleasant and effective is unknown.** Code: `pwa/shared/learner/review.ts`,
`pwa/src/screens/review.tsx`, `pwa/src/app/learner.ts`.

## Scheduler

**FSRS through [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs)** version 6.0.1 (MIT), the reference
TypeScript implementation by the open-spaced-repetition project. It runs with its default parameters, desired
retention 0.9, and **no fuzz**, so schedules are reproducible. No scheduling algorithm was written here. The app only
maps its ratings onto the library's ratings and stores the card fields per sense and dimension (`ReviewCard`).

- **One card per dimension.** A reading review never postpones a listening review.
- **A card is created only by a retrieval attempt** (or by *Tomorrow*, which only sets a due date). Observations
  during lessons never create or change cards.
- **Assistance.** If help was used before the answer (a slow replay, the sentence shown), a *Good* or *Easy* rating is
  scheduled as *Hard*. The card records `lastAssisted`, so the attempt never counts as unaided recall. The rating
  buttons say "Counts as Hard" when this applies.
- **Postponing.** *Tomorrow* moves the due date by one day and changes nothing else. It records no evidence.
  *Skip* moves the item to the end of the session.

## What gets reviewed

`reviewQueue` puts **due reviews** first, most overdue first. Then come **first tests of possible difficulties**:
dimensions whose observations reached "possible", strongest first, at most 8 per session (2 in a quick review). Each
sense appears once before any sense appears twice, so answering one dimension does not prime another. Reading and
pronunciation tests are skipped for words written only in kana.

**Kanji checks.** A kanji shared by two or more words with reading or pronunciation difficulties (`sharedKanji`) is
offered in the full session when its own check is due or has never been made: "How is 経 read in these words?". Kanji
cards and kanji evidence are stored apart from word cards.

## Activities

The learner never speaks or types. They retrieve silently, then reveal the answer and rate themselves.

| Dimension | Activity | Prompt | Help before the answer (marks the attempt as assisted) |
| --- | --- | --- | --- |
| listening | Auditory recognition | The word is played as said in its sentence (cut from the recording), no text | *Slowly* (Slow word) |
| connected | Connected speech | A sentence containing the word is played, no text | *Show the sentence* |
| reading | Orthographic recognition | The written word, no furigana | *Show it in its sentence* |
| pronunciation | Pronunciation retrieval | The written word | none (any hint would be the answer). The answer reveals the furigana and plays the word |
| meaning | Meaning recall | The written word with its reading | *Show it in its sentence* |

For connected speech the app prefers an occurrence in which **no difficulty was observed**. When it uses one, the item
is marked *New context* and the review event records `novelContext: true`. Checking a practice lesson always uses
the new sentences the lesson just introduced (transfer).

The answer shows the written form, the reading, the meaning in the support language, the simple Japanese definition,
and the sentence with its translation. The word can be replayed.

Every attempt appends a review event (`kind: "review"`, `source: "self-assessed"`, dimension, rating, assisted,
activity, novelContext, lesson, sentence, word) in the same transaction as the card update. These events are the raw
material for retention measures (see `experiments.md`). **Self-assessment is not objective measurement**, and the
documents and the interface do not present it as such.

## When reviews appear

- **Library.** "N to review" when anything is waiting, with a link to practice material.
- **Review (rail and route `/review`).** A full session of up to 20 items.
- **Between sentences.** After five sentences in one sitting, if at least two items are waiting, a quiet line under
  the sentence offers "Quick review: 3 words, about a minute" with *Review* and *Not now*. It appears at most once
  per sitting and never interrupts audio. *Review* opens a three-item session and returns to the lesson, whose
  position is kept.
- **After practice material.** "Check the review words" tests the included words in the lesson's own new sentences.

## Open questions for evaluation

- Whether the five activities feel distinct and worthwhile on a commute, or whether some should be merged.
- Whether one card per dimension produces too many reviews, and whether `newLimit` (8 per session) is right.
- Whether learners rate themselves consistently enough for FSRS's default parameters. Optimizing parameters from the
  learner's own history (which FSRS supports) needs a few hundred reviews first.
