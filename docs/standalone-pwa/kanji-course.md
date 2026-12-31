# Kanji reading course — phase 1

The course is local reference material. There is no study screen, scheduling change, automatic enrolment, audio
generation, writing practice or lesson modification in this phase. The existing analysis panel still uses words
the learner has actually met. No provider, account or extra service is needed.

## Scope and ordering

In `pwa/src/kanji/course.ts`, `loadKanjiCourse()` reads the versioned pilot and reuses the kanji reference
loader. Both JSON files are precached by the existing Vite service worker after installation. A failed load can
be retried. `shared/learner/course.ts` exposes two lists:

- `entries` contains exactly one record per reference character. The first 100 are ordered by hand, covering
  numbers, dates, people, directions, nature, commuting, school, shopping, work and news. The remaining jōyō
  characters follow by KANJIDIC2 newspaper rank, then the optional extension in the same order. Missing ranks
  come last within each track, with Unicode code point as the tie breaker. Stage endpoints are 100, 300, 600,
  1,000, 1,500, 2,136 and 2,999. These are product choices, not JLPT boundaries or evidence of reading proficiency.
- `study` contains only the first 100 with 209 authored word examples. Never use unreviewed candidates as
  answers. On expanding the pilot, update the edition, validation and tests together. Keep identities
  independent of positions, stages and changing frequency ranks.

Use the character itself for existing kanji cards. Examples are whole dictionary forms with a reading,
a short Japanese explanation and optional glosses by language. Each has the same lexeme ID as in lessons.
A matching ID does not establish a shared sense. Do not manufacture lesson occurrences, infer individual
readings from a compound, count preview as unaided listening, or credit several characters for one answer.

## Linguistic review

The written forms and readings are checked against the local JMdict bands. The Japanese explanations and
English and Swedish glosses are original pilot drafts, not dictionary quotations or native-speaker approvals.
Before release check meaning, register, reading and alternative interpretations in context. The pilot models
a selected sense, e.g. 市場 as しじょう in economics. Even a sense cue can leave multiple valid readings
(毎年). `courseReadingPrompt` separates a meaning cue from a self-assessed example reading.
Do not turn a single listed reading into an exact-match quiz. `courseGloss` returns undefined for unsupported
languages. Keep the Japanese definition available, never substitute an unrequested translation.

## Maintenance

From `pwa/`, run:

```sh
npm run check-kanji-course
npm run check-kanji-course -- 経市𠮟
npm test -- test/unit/kanji-course.test.ts
npm run type-check
```

The command checks the filename digest and all example pairs, reports possible ambiguities and missing
coverage, and optionally prints up to eight candidate pairs per character. It does not generate glosses or
select readings. A band applies to the spelling, so the first candidate need not be the most appropriate.
The December 12 JMdict extract has candidates for 2,112/2,136 core characters and 349/863 extension characters.
Missing candidates require other verified sources. Recheck after the monthly [kanji](kanji.md) and
[frequency](familiarity.md) refresh. Preserve the original source date unless intentionally rebasing the pilot.
After an edit rename the pilot using the first 12 hex characters of its SHA-256, remove the old file and update
`courseDataUrl`. A changed name invalidates the app's precache. The unit test enforces this.

KANJIDIC2, KRADFILE and JMdict are © James William Breen and the Electronic Dictionary Research and
Development Group ([source terms](https://www.edrdg.org/edrdg/licence.html)). The pilot data, including
the original glosses, is distributed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
Code remains MIT. When adding the study UI, show credits and licence links on each data display and in
Settings → Data sources, using the course and reference metadata.
