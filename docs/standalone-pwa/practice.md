# Personalized practice material

Status on 2026-12-12: **implemented and verified with mock providers only. No real practice lesson has been
generated, so the quality of the Japanese, the real coverage and the accuracy of the sense check are unknown.**
Code: `pwa/shared/learner/targets.ts`, `pwa/server/lesson/{prompts,practice,generator}.ts`,
`pwa/src/screens/new-lesson.tsx`.

## What it is

**New lesson → Practice** writes new Japanese around the words the learner finds difficult. There are five kinds:

- **Short story** (default): one coherent story about economics, science, technology, history or society, with
  invented characters and situations.
- **Review sentences:** separate short scenes, so the words appear in several kinds of context.
- **Listening review:** natural spoken style, with the review words placed where a listener can catch them.
- **Reading and kanji:** written style with the kanji spellings a reader would expect.
- **Mixed review**.

An optional theme steers the subject. Practice lessons play exactly like other lessons: listen, read, listen again.

## Fiction, never news

- Practice material is labelled **Practice · Fiction** in the library and the player. Its `source` is `practice`
  and it has no sources.
- The prompt forbids inventing news events, statements by real people or recent actions of real organizations, and
  requires a title that makes clear it is practice.
- **Review words are never put into news or topic lessons.** The server rejects `practice` settings on any other
  source. Factual accuracy and source integrity in news lessons are therefore never traded for coverage.

## Choosing the review words

`selectTargets` scores every sense with a transparent table (documented in the code and tested). Points come from:
due reviews (more when overdue), confirmed difficulty, possible difficulty (more with more sentences), learning,
forgetting risk (FSRS recall probability below 0.9), lapses, membership of the collection, and having been met in
fewer than 3 contexts. A word met in the last 12 hours or recalled recently loses points. Only the dimensions the kind
practises count (listening review: listening, connected speech and meaning; reading review: reading, pronunciation and
meaning). One sense per word is chosen, at most 10–20 words depending on the kind (story 20). The new-lesson screen
lists the chosen words with the reasons for each.

**Not used:** word frequency and practical usefulness, because no licensed word-frequency list is bundled. Semantic
compatibility between the words is left to the writing model, which may split the text into scenes or leave words
out.

**Privacy and cost:** the language model receives only the selected words. For each word it gets the dictionary form,
reading, meaning, simple definition, part of speech and at most two sentences the learner met it in (so the new text
can use another context). It never receives the learner's whole vocabulary or evidence. The request is at most 48 KB.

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

The player shows the report at the end ("16 of 20 review words used in their meaning"), with **Check the review
words**. That check is a connected-speech review of the included words in the new sentences (transfer to a new
context).

## Cost

Worst-case reservations, computed with the generator's own estimator and default prices (lesson model $2/$10 per
million input/output tokens), for 10 sentences:

| Lesson | No repair allowed | One repair (default) |
| --- | --- | --- |
| Topic lesson | $0.34 | $0.74 |
| News lesson (with web research) | $0.51 | $0.91 |
| Practice, 20 review words | $0.40 | $0.80 |

A practice lesson costs a topic lesson plus at most two sense checks, about $0.03 each at worst (60 uses: about 5,400
input and 1,900 output tokens). These are reservations: the ledger reserves the worst case before generation and
settles the real cost afterwards. The real cost is usually far lower, because the output budget is rarely used in
full. With the production daily limit of $1, a second 10-sentence lesson can start only after the first has settled.
Shorter lessons reserve proportionally less.

## Contextual diversity

Each review word carries up to two sentences the learner already met it in (`seenIn`). The prompt asks for a
different context with the same meaning (引き上げる with salaries or the retirement age after interest rates). A
lesson uses one sense per word. Deliberately introducing another sense of a known word is not implemented.

## Not yet verified (needs a real provider and a reader)

- Whether the stories are natural, interesting and at the right level.
- Real coverage, and whether the coverage revision improves it without making the text worse.
- The sense check's accuracy, which needs spot checks by a reader of Japanese.
- Whether practice material actually improves retention compared with ordinary lessons. See `experiments.md`: only
  a controlled comparison could say.
