# Live acceptance: news and mini-stories on the deployed app

Real-provider acceptance runs on the deployed Railway app (one learner, so production is the acceptance
environment). It is prepared, not run: it needs the owner's authorization for the deployment and for the paid calls.
Local development and automated tests use mock providers and need no credentials. Physical-iPhone checks are in
[acceptance.md](acceptance.md); this list covers content quality and behaviour with real providers.

**Budget.** Everything below reserves about **$0.40** in the worst case (likely about $0.20 settled), plus speech for
two lessons heard once at slow speed (≈ $0.08–0.16). Reservations count against `LIMIT_DAILY_USD=1` until settled, so
run Parts A and B on one day and Part C on another if the day's usage is already above $0.30. Stop at the first error
and compare reserved and settled costs in **Settings → Usage** after each step. The limits are application controls,
not provider invoice caps.

**Before starting.** Settings → Usage shows today's and this month's spend; AI generation is on; note the time. Use the
learner's normal browser profile unless a step says otherwise.

## Part A: news (Phase 1)

| # | Step | Reserved | Check and record |
| --- | --- | --- | --- |
| A1 | Settings → News: home Sweden / Uppsala län / Håbo / Bålsta; add Japan | free | Areas appear in order; nothing is fetched (Usage unchanged) |
| A2 | Refresh Global | $0.043 | Dates plausible and not later than today; publishers reliable; one event per row; categories sensible; every title names the subject and does **not** give the outcome away (list any that do); time to finish |
| A3 | Refresh Sweden, then Uppsala län, then Bålsta | 3 × $0.043 | Local rows really concern the area (no national news filling the list); sparse areas show fewer rows rather than unrelated ones; "nothing new" is said honestly |
| A4 | Refresh Global again | $0.043 | New events or continuations; no duplicates of A2 |
| A5 | Tap one economics or science title; listen to the lesson | $0.0385 + speech | Natural Japanese at the chosen level; the outcome stated early, not saved for the end; facts match **Show sources** (opened after listening); terminology correct, not simplified wrongly; readings, Kana definitions and translations correct |
| A6 | Support language German, press Prepare titles once | ≈ $0.005 | German titles spoiler-free; nothing else is translated; switch back |

## Part B: mini-stories (Phase 2)

| # | Step | Reserved | Check and record |
| --- | --- | --- | --- |
| B1 | Mini-stories → New suggestions | $0.0085 | 14–16 proposals; titles specific, intriguing, not clickbait, not repetitive, no resolution given away; metadata (genre · form · place · time) consistent and plausible; variety of genre, place, era and form within the batch |
| B2 | Choose one **dialogue** story and listen | $0.0385 + speech | Mostly conversational turns; who speaks is clear by ear alone; speaker labels never spoken; register and discourse markers natural for the speakers |
| B3 | Choose one **monologue, diary or letter** story | $0.0385 | Plausible speaker and reason to speak; the form really shapes the text |
| B4 | Choose one story with a serious theme; if the level is N5–N4, best | $0.0385 | The idea stays intelligent in simple Japanese; coherent and satisfying in ten sentences; the premise promised by the title is delivered; the named technique is really used |
| B5 | New suggestions again | $0.0085 | Meaningfully different premises and titles; not the same few rotated |

For each story also note: naturalness, grammar, coherence, interest, whether the ending satisfies, readings, Kana
definitions, translations, pronunciation. A native speaker or qualified reader should repeat this for at least three
stories ([evaluation.md](evaluation.md)).

## Part C: individual lexical challenge

The app keeps its predictions per story on the device (not shown in the player). After each story, open
**Speech lab → Learner model** or export a backup (Words → Export) to read `story.auditory.expected`,
`story.orthographic.expected`, `story.diagnostics` and `story.revision` of that lesson.

| # | Step | Reserved | Check and record |
| --- | --- | --- | --- |
| C1 | Level-only baseline: in a **new browser profile** (no learner data), sign in and write one story from a fresh batch | $0.0085 + $0.0385 | No profile is sent (cold start); predicted coverage rests mostly on the prior; no revision |
| C2 | In the learner's own profile, write one story of a comparable specification (same genre and form if offered) | $0.0385 (+ $0.0385 if revised) | A profile was sent (familiar and challenge words); predicted coverage by ear near the target (95% at first); challenge words used in inferable contexts; no cluster of new words in the first, last or key sentences; if revised, why, and whether the kept version is better |
| C3 | Compare C1 and C2 | free | Vocabulary differences between the two; prediction by ear versus as reading; distinct challenging words. Do not draw causal conclusions from one pair |
| C4 | Rate stories honestly with the optional level question over several days | free | The target moves at most 0.5 points per story and only after three stories with consistent evidence; never after one story |

Predicted coverage is not measured comprehension. Whether it relates to how much help the learner actually needs can
only be judged over many stories, and native-speaker review cannot establish this learner's optimal coverage.

## Part D: no automatic work

Over the whole session, Settings → Usage must list only the operations started above: no refresh, suggestion, title or
lesson entry from opening the app, switching tabs, areas or genres, reloading, reconnecting or finishing a lesson.
