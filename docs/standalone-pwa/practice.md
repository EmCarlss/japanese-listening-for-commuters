# Personalized practice material

Status on 2026-12-13: **implemented and verified with mock providers only. No real practice lesson has been
generated, so the quality of the Japanese, the real coverage and the accuracy of the sense check are unknown.**
Code: `pwa/shared/learner/targets.ts`, `pwa/server/lesson/{prompts,practice,generator}.ts`,
`pwa/src/learner/review-lesson.ts`.

## What it is

Practice material is what **Review → Start review** creates (`review.md`). It is no longer a choice on the new-lesson
screen, and the former address `/new?practice` leads to Review. It writes new Japanese around the words the learner
needs to review. The review options decide the form (story or separate sentences) and the focus (listening, reading,
or both), which map onto the kinds below. The style is sent alongside, so a listening-focused review can still be a
story.

- **Short story** (default): one coherent story about economics, science, technology, history or society, with
  invented characters and situations.
- **Review sentences:** separate short scenes, so the words appear in several kinds of context.
- **Listening review:** natural spoken style, with the review words placed where a listener can catch them.
- **Reading and kanji:** written style with the kanji spellings a reader would expect.
- **Mixed review**.

Practice lessons play exactly like other lessons: listen, read, listen again. Review words are checked during
reading (`review.md`).

## Fiction, never news

- Practice material is labelled **Practice · Fiction** in the library and the player. Its `source` is `practice`
  and it has no sources.
- The prompt forbids inventing news events, statements by real people or recent actions of real organizations, and
  requires a title that makes clear it is practice.
- **Review words are never put into news or topic lessons.** The server rejects `practice` settings on any other
  source. Factual accuracy and source integrity in news lessons are therefore never traded for coverage.

## Choosing the review words

`selectTargets` scores every sense with a transparent table (documented in the code and tested). Points come from:

- due reviews (more when overdue);
- confirmed difficulty, and possible difficulty (more with more sentences);
- learning, and forgetting risk (FSRS recall probability below 0.9);
- lapses and membership of the collection;
- having been met in fewer than 3 contexts;
- being among the 5,000 most frequent words (JMdict newspaper bands, `familiarity.md`).

A word met in the last 12 hours or recalled recently loses points. Only the dimensions the focus practises count.

For review lessons: grammatical words are left out, words whose last review failed take at most half the places, and a
word that has failed repeatedly is marked `support: high`, so it gets a short, clear sentence with supportive context.

The number of words follows from the length and level: about 5% of the running words (`reviewTargetCount`).
Semantic compatibility between the words is left to the writing model, which may split the text into scenes or leave
words out.

**Learner profile.** Up to 60 words the learner very probably knows (estimated familiar on their own evidence, or
recently recalled) and up to 20 known difficulties that are not review words. The writer builds the surrounding
language from the first and uses the second sparingly. The prompt states the goal: about 95 of every 100 words should
be words the learner knows.

**Privacy and cost:** for each review word the language model receives the dictionary form, reading, meaning, simple
definition, part of speech and at most two sentences the learner met it in (so the new text can use another context).
It also receives the bounded profile. It never receives the learner's vocabulary, evidence or history. The request is
at most 48 KB.

## Coverage: aim, not obligation

The prompt asks for about **80–90% of the selected words**, only where they fit naturally. It forbids forcing a word
into an unnatural sentence or using another meaning to fit it in. Coverage counts the selected words that were used,
not the share of difficult words in the text. The rest of the vocabulary should be clearly easier.

## Verification after generation

1. **Validation** as for every lesson (text, segmentation, readings, aids).
2. **Finding uses** (structural): every token carries the lemma and lemma reading the model wrote for it, so 続いた
   counts as a use of 続く and variant spellings of one dictionary word are found. Surface strings are never
   compared.
3. **Sense check** (semantic): one strict-schema call to `OPENAI_SEMANTIC_MODEL` (default: the lesson model). It sends
   each word's intended meaning and up to three uses, each with its sentence and contextual meaning. The model answers
   per use whether the intended sense is meant. A use without a verdict counts as not verified. **A dictionary form
   that merely appears is never counted as included.**
4. **Report** on the lesson (`Lesson.practice`):
   - `included`: the words and the tokens that use them.
   - `wrongSense`: the dictionary form appears, but not in the intended sense.
   - `missed`: the word does not appear.
   - `coverage`.
   - `verification` (`model`; `lemma-only` for the mock).
   - Difficulty proxies (mean characters per sentence, kanji ratio, density of review words). These are proxies, not a
     level.
5. **One revision** if coverage is below 80% and the repair budget allows (`OPENAI_MAX_REPAIRS`, default 1). It asks
   for the missing words only where natural, keeps the same length, and is checked again. **The better version is
   kept.** If the revision fails validation, the valid first version stands.

6. **On the device, after generation:** the lesson's expected lexical familiarity for this learner
   (`familiarity.md`). If it is more than 10 points below the 95% goal, with at least three distinct likely unfamiliar
   non-review words, and the estimates rest mostly on the learner's own evidence, **one revision** is requested. It is
   a second request with the earlier sentences and the words to replace (`practice.revise`, bounded). The revision is
   kept only if it is more familiar and keeps the review words. If it fails or is refused (for example by the daily
   limit), the first version is kept. The learner sees only "Almost ready…".

The included tokens drive the checks in the player (`review.md`). Older practice lessons, which have a report but no
review plan, get the same checks on their included words.

## Cost

Planned reservations from the generator's own estimator with GPT-6 Luna for every role (production default since
`0cd68f6`), at most three search calls for news and one repair. All figures are USD:

| Sentences | Review words | Review lesson | With the rare revision | Topic lesson | News lesson |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 3 | 2 | 0.016 | 0.033 | 0.016 | 0.054 |
| 5 | 4 | 0.023 | 0.046 | 0.022 | 0.060 |
| 10 | 7 | 0.040 | 0.080 | 0.039 | 0.077 |
| 20 | 14 | 0.074 | 0.147 | 0.071 | 0.109 |

A review lesson costs a topic lesson plus at most two sense checks. A revision is a second lesson request, reserved
and settled like the first, and happens only in the conditions above. The familiarity estimator, training and
evaluation run on the device and cost nothing. The ledger reserves the planned bound and settles the reported usage,
so real costs are normally lower. With the $1 daily limit, about a dozen 10-sentence review lessons fit in a day even
at the reservation. These are planning figures from published prices, not invoices: no paid call has been made.

## Contextual diversity

Each review word carries up to two sentences the learner already met it in (`seenIn`). The prompt asks for a
different context with the same meaning (引き上げる with salaries or the retirement age after interest rates). A
lesson uses one sense per word. Words that keep failing (`support: high`) may use a familiar situation, because a new
context is harder. Deliberately introducing another sense of a known word is not implemented.

## Not yet verified (needs a real provider and a reader)

- Whether the stories are natural, interesting and at the right level.
- Real coverage, and whether the coverage revision improves it without making the text worse.
- The sense check's accuracy, which needs spot checks by a reader of Japanese.
- Whether practice material actually improves retention compared with ordinary lessons. See `experiments.md`: only
  a controlled comparison could say.
