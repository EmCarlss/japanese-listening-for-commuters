# Mini-stories and individual lexical challenge

Phase 2 of Discover (2026-12-13). Fiction written for this learner, chosen from a list like news, played in the same
player. This document covers the narrative variation engine, the two-stage generation, and the individual lexical
challenge. The shared catalogue (rows, states, navigation, jobs, budget, privacy) is in [discover.md](discover.md) and
is not repeated here. Status and tests: [stories-report.md](stories-report.md). Research:
[research-discover.md](research-discover.md#phase-2-individual-challenge-and-narrative-variety).

## 1. What the learner sees

Discover has two tabs, News and Mini-stories, with the same rows, state indicators, title-language switch and player.
The Mini-stories tab shows a genre filter (only when the batch has more than one genre; local, free), the time of the
last suggestions with **New suggestions**, a quiet line saying the collection is fiction, and one row per proposal:

```
The Bookseller in Kyoto
Mystery · Kyoto · 1932 · Ready
```

The metadata is genre, the form when it is not ordinary narration (Dialogue, Monologue, Letter, Diary, Interview),
place and time, on one line. The internal premise, plan, protagonist's motives and resolution are never shown. A tap
writes the story (once) or opens it; the player labels it *Fiction*; its end offers *Back to Mini-stories* and the
optional level question. Nothing is written on launch, tab or filter changes, reloads, reconnecting, time passing or
completion: only New suggestions writes proposals, and only a tap writes a story.

## 2. The narrative taxonomy (`shared/stories/taxonomy.ts`, version `stories-1`)

| Dimension | Values (examples) | Shapes |
| --- | --- | --- |
| Genre (14) | mystery, thriller, adventure, historical, science fiction, psychological and social drama, comedy, philosophical, slice of life, fantasy, speculative, romance, literary realism | premise, allowed tones and realism |
| Realism (4) | realistic, speculative, fantasy, surreal | plausibility rules |
| Era (11) | antiquity … Edo-period early modern … present … far future, timeless | anachronism checks, displayed time |
| Region (28) and environment (12) | Japan, Scandinavia, Antarctica, the open sea, a Mars settlement, an invented island or realm; city, village, polar, station | setting; some regions limit eras, environments or realism |
| Social setting (30) | home, archive, hospital (from the 19th century), radio station (from 1900), temple, bathhouse, mountain hut | situation, anachronism checks |
| Protagonist | 39 roles (retired engineer, archivist, farmer, astronaut from 1945, scribe until 1900 …), 5 age groups, competence weighted towards ordinary (4:2:2:1 ordinary, novice, skilled, expert), 12 temperaments, goals, moral outlook, agency, transformation | character, sampled independently of each other: no demographic stereotype is encoded |
| Cast and relationship | 1–3 main characters (4 only from 14 sentences); strangers, colleagues, family, rivals … | how many voices a listener must follow |
| Form (12) | narration, mixed, dialogue, conversation between strangers or acquaintances, interview, monologue, diary, letter, internal reflection, radio report (from 1900), testimony | speech distribution, vocabulary, register |
| Perspective (7) | first person, close third, observer, retrospective, witness, unreliable first person, two perspectives (≥ 14 sentences) | allowed per form |
| Conflict and motivation | person against person, nature, society, self; dilemma; misunderstanding; loss; discovery; scientific uncertainty; cooperation … / knowledge, justice, belonging, duty … | plot |
| Structure and ending | 12 structures (classical, escalation, mystery–revelation, reversal, circular, dilemma–choice, small event with consequences, retrospective reinterpretation, open but meaningful …), 11 endings, with a compatibility table | shape; twists are one option among many |
| Opening, tone, pace | 10 openings, 12 tones (per genre), 4 paces | texture |
| Techniques | 18 (foreshadowing, setup–payoff, dramatic irony, subtext, red herring, flashback, symbolism, callback, quiet characterization …), one or two, each with a complexity cost | must be realized, not named |
| Themes | 20 (memory, trust, work, humans and nature, historical change …), one or two | never limited by level |

Compatibility (`shared/stories/compatibility.ts`) is a set of rules, not templates: genre with realism, era and tone;
region with era, realism and environment; social setting and role with era (no radio station in the Edo period, no
programmer in 1880); form with perspective, cast, situation and relationship; structure with ending; techniques with
perspective, genre and opening; cast with length; and a complexity budget (structural devices cost points; 2 for ten
sentences, one less at N5–N4). The level limits structure, never themes: an N5 story can still be about memory and
mortality.

## 3. The variation engine (`shared/stories/sampler.ts`)

Seeded weighted sampling (mulberry32), dimension by dimension, each candidate filtered by the rules against what is
already chosen; a dead end restarts the specification. Weight = base × novelty × interest × batch penalty × pair
penalty (constants in `samplerSettings`):

- **novelty**: values offered less often before are favoured, (1 + mean) / (1 + offered), between 0.3 and 2.5; offered
  counts decay by 0.85 per batch;
- **interest**: values of stories the learner chose get at most 1.5×; proposals not chosen are never treated as
  dislikes;
- **batch penalty**: 0.3 per repetition in the batch for genre, region, era, form, tone, structure, role, conflict;
  0.65 for the others;
- **pair penalty**: a genre–region, genre–era or region–era pair already in the batch 0.25; a recent genre–region–era
  combination 0.6;
- **genre preference**: when the genre filter is set, about half the batch is in that genre.

History is local (kv `story-history`): decayed offered and selected counts, the last 64 combinations and 60 titles.
Choosing a story records its values as selected; it never records knowledge.

**Synthetic evaluation** (`npm run measure-stories`, [measurements/story-diversity.json](measurements/story-diversity.json),
30 batches of 16, ten sentences, N3), against a naive baseline (each dimension uniform and independent, incompatible
combinations rejected):

| Measure (per batch, mean unless stated) | Engine | Naive |
| --- | --- | --- |
| Pairwise distance over 14 key dimensions | 0.934 | 0.901 |
| Minimum pairwise distance | 0.714 | 0.659 |
| Repeated genre–region–era combinations | 0 | 0.067 |
| Repeated genre–era pairs (share) | 0.021 | 0.154 |
| Repeated genre–tone pairs (share) | 0.054 | 0.225 |
| Distinct genres / eras / forms | 12.5 / 9.9 / 10.9 | 9.3 / 7.7 / 8.4 |
| Worst batch, largest share of one genre / era / form | 19% / 25% / 19% | 38% / 63% / 38% |
| Long-run largest share of one genre / era / form (480 plans) | 8% / 13% / 11% | 14% / 17% / 21% |
| Compatibility violations | 0 | 0 |

These measure plans, not stories. A varied plan can still be written dully or repetitively; theoretical combination
counts and these metrics say nothing about narrative quality, which needs reading real output (live acceptance).

## 4. Two-stage generation

**Stage 1, proposals** (`POST /api/stories/proposals`, a job of kind `story`): the device sends 16 specifications
(ids it assigned), the support language, the current level, the length and up to 30 recent titles. One Luna request
without tools returns, per id, a title and Japanese title, a place and a time to display, and an internal premise,
four to six beats and the resolution (English). The server checks every specification against the taxonomy and the
rules, matches answers only by the ids it sent, and drops proposals with invalid fields, titles that fail the title
checks or repeat a recent one, times outside the era (a year must fall in it), or a premise that nearly repeats
another (content-word Jaccard ≥ 0.5, an indicator, not a judgment of meaning). A partial batch is stored and the
note says some could not be used; a failed batch keeps everything already on the device. Only proposals actually
stored count as offered in the history.

**Stage 2, the story** (`POST /api/lessons`, `source: "story"`): on selection the device sends the proposal (title,
specification, premise, plan, resolution), the **current** level, length and lexical target and a profile computed
**now** (§5). The writer gets the specification as a brief and the rules in `server/stories/prompts.ts`: deliver the
title's premise and the plan, realize the form and techniques, stay understandable by ear in one voice (who speaks is
made clear by the words, never by labels), natural turns and register in dialogue, fiction only. The output schema adds
a `speaker` per sentence (shown above the sentence in the reading stage only, never spoken; a sentence that starts with
its speaker label is rejected) and up to three `key_sentences` essential to the plot. Validation, learning aids and
one validation repair are the existing ones. The lesson keeps the proposal's title, `origin { kind: "story" }` and, on
the device, a `story` plan with the predictions (§6). A saved story is never rewritten because the profile changed
later. Specifications are checked again at lesson time only by rules that do not depend on length or level, so a
proposal stays valid if the learner changes those settings before choosing it.

## 5. Individual lexical challenge

Three things are kept apart: **competence** (which words are probably understood: the existing familiarity
estimator, unchanged), **challenge tolerance** (how much unfamiliar language is manageable: the target below) and the
**general level** (grammar, syntax, register: the existing level controller, unchanged).

**Target.** Expected share of familiar running words, starting at 95% and moving within 92–98%
(`shared/learner/challenge.ts`). Internal; never shown; a pedagogical hypothesis, not a Japanese threshold.

**Profile** (`shared/learner/story-profile.ts`, computed at selection from both modality estimates of every word met):

| List | Chosen from (learner evidence required; grammatical words and names excluded) |
| --- | --- |
| familiar (≤ 60) | p(ear) ≥ 0.9, most recently met first |
| challenge (≤ 10) | listening: p(read) ≥ 0.8 and p(ear) < 0.65; reinforce: 0.45 ≤ p(ear) < 0.8, met before; reading: p(ear) ≥ 0.8 and p(read) < 0.6 (≤ 2); common words first, kinds interleaved |
| avoid (≤ 16) | marked or confirmed difficult, p(ear) < 0.45, not a challenge word |

Strong reading never masks weak listening: a word known in writing but not by ear is a listening challenge, not a
familiar word. Kanji analysis is recorded as a kanji event, never as help with the word, so it is never taken for a
listening failure. Prior-only estimates are not in any list. Fewer than 30 words with evidence: the profile is marked
sparse (and is usually empty), and the level alone decides.

**Budget** (`challengeBudget`): expected unfamiliar running words = sentences × typical words per sentence at the level
× (1 − target), e.g. 10 × 12 × 0.05 = 6 at N3; about two thirds from the challenge list (each may recur) and the rest as
other new words inferable from context (at least one). A guide for the writer, checked afterwards, never a quota.

**Instructions before writing**: about *target* of every 100 running words known; surrounding language from the
familiar list and words at least as common; challenge words where they fit naturally, inferable from context, ideally
recurring; at most N other new words; opening, turning point and ending lexically easy; never several new words in
one sentence or hard vocabulary with complex grammar and a plot turn together; no padding; the story comes first. A
prompt does not guarantee the outcome: the result is measured (§6).

**News** uses only the familiar list, to prefer known words for surrounding language; facts, attributions and
established terminology come first and there is no target. **Review** keeps its own policy (review words, calibration,
its revision rule); nothing here changes FSRS, review selection or retrieval.

## 6. Measurement after writing, and one revision

On the device, with the same estimator and the established coverage rules (`shared/learner/coverage.ts`, unchanged:
every running word including particles, proper nouns excluded and reported, punctuation never counted):

- expected familiarity by ear and as reading, separately, with the prior-only share and the binomial spread;
- type familiarity (distinct words) and content-word familiarity (without particles and auxiliaries), because frequent
  function words can make running coverage look easier than the vocabulary is; reported beside, never instead of, the
  established metric;
- per sentence: likely unfamiliar words that are not challenge words (p < 0.5) and the longest run of them; key
  sentences are the first, the last and those the writer marked; a **cluster** is a key sentence with three or more, or
  a run of two;
- distinct challenging words.

**Revision** (`storyRepairAdvice`), at most one, through the same job and budget path:

| Situation | Decision |
| --- | --- |
| Half or more of the running words estimated from the prior alone | none (priors cannot justify a rewrite) |
| Expected by ear ≥ 4 points below the target and ≥ 3 distinct likely unfamiliar, evidence-backed, non-challenge words | replace those words (≤ 8), ease the clustered sentences |
| A cluster in a key sentence with at least one such word | ease those sentences |
| High familiarity, or a small deviation (91.8% for 92%) | none |

The revision keeps story, plan, form, sentence count and challenge words. It replaces the original only if it is at
least as familiar by ear (within 0.5 points), has no more clusters, keeps all but at most one challenge word, and
improves familiarity or clusters (`revisionBetter`); otherwise the original is kept. A failed or refused revision
keeps the original. Diagnostics, the revision reason and outcome are stored with the lesson on the device and never
shown in the player.

## 7. Moving the target

After a story is heard (once per story; `applyStory`):

| Evidence | Signal |
| --- | --- |
| Rated too hard / too easy | +1 / −1 |
| Rated about right | 0 (counts as evidence) |
| Listening help on ≥ max(10%, 2 × expected unfamiliar share) of distinct words heard (≥ 20 heard) | +0.5 |
| Little listening help (≤ a third of the expected unfamiliar share) on a story aimed at or below the target, heard to the end (≥ 40 words) | −0.5 |
| No help on an easy story | nothing |
| Conflicting explicit and implicit signals | half the explicit one |
| Mostly prior estimates | help signals halved |
| Fewer than five sentences heard, unrated, unfinished | no evidence |

Strain ← 0.7 × strain + 0.3 × signal; the target moves 0.5 points only when |strain| ≥ 0.3 after at least three stories
with evidence, at most one step per story, then the strain is halved. When the general level changed after the same
story, the target is held, so level and vocabulary never change together. Tested: one story never moves it; 30
consistent stories reach the bound gradually; alternating feedback stays within ±0.5 points; conflicts are damped;
repeat recording is ignored. Completion is never taken as comprehension, and selection never as knowledge.

**Diagnostics kept for later study** (local, bounded): per story the target, predictions by ear and as reading before
listening, prior-only share, distribution, revision; per heard story in the challenge history the signal and its
reason (last 30). Predictions and later observations are stored separately; nothing from after listening enters a
prediction. These allow asking later whether predicted coverage relates to help rates, by modality, without claiming
that it does.

## 8. Dialogue and speech

Dialogue stories must be understandable through one voice: speaker identity is carried by the words (names, forms of
address, speech style) and kept as metadata (`Sentence.speaker`) for the written view. Multi-speaker playback was
investigated and not built: ElevenLabs offers a dialogue endpoint for its v3 model, priced by third-party sources at
about $0.10 per 1,000 characters (official pricing not confirmed), and it needs several configured voices, a new
provider path and the owner's authorization. The production voice configuration is unchanged.

## 9. Storage, backup and cost

IndexedDB 7 adds the `stories` store (proposals); kv `story-history` and `challenge-state`; the lesson carries
`origin`, `keySentences`, speakers and the local `story` plan. Unselected proposals are removed after 45 days or beyond
160, never one with a lesson; housekeeping is local. Backup version 5 adds the proposals lessons were made from, the
history and the challenge state; unselected proposals are not backed up; versions 1–4 import; on import, local history
and challenge state are kept and imported ones fill only what is missing.

Costs (Luna; reservations computed by the code; actual estimated): a batch of 16 proposals reserves $0.0085 (≈ $0.005
actual); a ten-sentence story reserves $0.0385 (≈ $0.013–0.020 actual), the same as a news lesson; a revision, when
advised, is a second story request; 30 titles in another language reserve $0.0021. Speech is unchanged
(≈ $0.04 per speed heard for ten sentences). See [stories-report.md](stories-report.md) for monthly scenarios.

## 10. Known limits

- Mock tests verify orchestration, rules, calculations and storage, not stories: premise delivery, technique
  realization, naturalness, interest and correct annotations need real output and a qualified reader.
- The target range and the help thresholds are hypotheses; whether predicted coverage relates to actual understanding
  of this learner is unmeasured.
- Key sentences are the writer's own marking; plot-essential vocabulary is approximated by them.
- With little evidence (a new learner) stories are level-only; individualization grows only as evidence accumulates.
- Recurring protagonists and series are not implemented; ids and the specification version leave room for them.
