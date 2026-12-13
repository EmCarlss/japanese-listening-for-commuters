# Linguistic level of new lessons

Status on 2026-12-13: **implemented and verified with automated tests and mock lessons. No lesson has been written by
a real model at any level, so whether the levels produce appropriate Japanese is unverified.** Code:
`pwa/shared/lesson/levels.ts`, `pwa/server/lesson/prompts.ts` (`levelRules`), `pwa/shared/learner/level.ts`,
`pwa/src/learner/level-choice.ts`, `pwa/src/screens/new-lesson.tsx`.

## Not a JLPT assessment

The levels are named **N5 to N1 as approximate reference points** that learners recognize. The application does not
assess, predict or certify anyone's JLPT level. It does not classify words by official JLPT level either: no official
word list has existed since 2010. "Now about N3" under Adaptive describes where the app pitches lessons, not the
learner.

## The choice

New lesson has one compact control: **Auto · N5 · N4 · N3 · N2 · N1**, with a one-line caption ("Intermediate", or
"Now about N3, intermediate" under Auto). The choice is remembered (`prefs.level`) and applies to every new lesson:

- this week's news, today's news, Japan, science and technology;
- custom topics;
- the quick tiles in the library;
- review lessons, which use the current level automatically.

Length, support language and the level of the Japanese explanations sit behind **More options** and are remembered
too.

Kept separate on purpose:

- **Speech speed and slowing** (Display, Settings) do not change with the level.
- **Japanese explanation level** (very simple, simple, standard) stays a separate setting.
- **Furigana, romaji and kanji display** are reading aids, not difficulty.

The former choice between natural and gentler Japanese is replaced by the level. It is still sent to the server for
compatibility: N1 is natural, everything else gentler. Without a level, as from an older client, the server uses the
register as before.

## What the level changes

The writing instructions (`levelRules`) set the following for each level: vocabulary, grammar patterns, sentence
length, clause nesting, information density, idioms, register, and references across sentences.

| Level | Vocabulary | Grammar | Sentences | Density, idioms, references |
| --- | --- | --- | --- | --- |
| N5 | most common everyday words | です・ます, present and past, basic particles | one idea, usually under 20 characters; a simple noun modifier at most | one new fact per sentence; no idioms; subject repeated, no inferred references |
| N4 | common everyday | て-form, から/ので, simple conditionals and modifiers | 15–30 characters, one subordinate clause | low density; no idioms; explicit references |
| N3 | everyday and common general, plus the subject's key words | ため, ように, ながら, passive and causative where natural | up to about 40 characters, one level of embedding | moderate; common set phrases only; obvious references |
| N2 | general and some specialized | written patterns such as に対して, によって, わけ | up to about 55 characters, up to two clauses | normal; some idioms; clear references |
| N1 | the previous "natural" rule: sophisticated native Japanese | unrestricted | as a native speaker explaining aloud | full |

At every level the instructions also say:

- **Keep the ideas.** A complex subject (monetary policy, say) is explained through simpler constructions at N4, not
  left out. Slow down the language, not the ideas.
- **Keep standard orthography.** Words Japanese writes in kanji stay in kanji; simplifying by writing them in hiragana
  is forbidden. The learner has readings and definitions on demand.
- Speech speed and reading aids are not the text's business.

Character counts are guides for the writer, not validated limits. Validation checks structure, never level. Whether a
lesson matches its level is for a human reader to judge (see the acceptance checks).

## Adaptive

The adaptive level is a value from 1 (N5) to 5 (N1), stored on the device (`kv: level-state`) with its last 30 changes
and their reasons. Lessons use the value rounded. It starts from the learner's fixed level if they had one, else N1 for
learners who used natural Japanese, else N3. That starting point is also the reference of the familiarity prior and
never moves.

It changes only after a lesson written at the adaptive level, at most once per lesson, by at most half a level:

| Signal at the end of the lesson | Change |
| --- | --- |
| The learner rates the level: Too easy / About right / Too hard (optional, shown once) | +0.5 / 0 / −0.5 |
| Words with listening help ≥ 15% of distinct words heard | −0.25 |
| No help at all over at least 5 sentences and 40 words heard | +0.25 |
| Review-word checks: under 50% known / at least 90% known (at least 5 checks) | −0.25 / +0.25 |

These are explicit, interpretable rules. Grammar knowledge is **not** modelled: no per-construction evidence exists,
so grammar difficulty is steered only through the writing instructions. The vocabulary estimator informs review
material, not the level. Manual levels are never changed by the app.

## Not yet verified

- Whether Luna's Japanese actually differs appropriately between levels, and whether N4 versions of complex subjects
  stay accurate and interesting. This needs a reader of Japanese, using the acceptance set.
- Whether the adaptive thresholds move the level sensibly over weeks of real use.


## Level and lexical challenge (2026-12-13)

The level steers grammar, syntax and register. The individual lexical challenge of mini-stories (the share of familiar
words, 92–98%) is a separate, slower controller; it is held when the level changed after the same story, so the two
never move together. See [stories.md](stories.md#7-moving-the-target).
