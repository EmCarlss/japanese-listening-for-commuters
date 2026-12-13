# Adaptive learning engine and minimal-friction review: report

13 December 2026. Branch `adaptive-review`, based on `standalone-pwa` at `0cd68f6`. **Not deployed, and not pushed to
`standalone-pwa`**, which Railway deploys automatically. **No paid provider was called.** Every lesson, voice and
check in the tests was a mock.

## Status

| | Status |
| --- | --- |
| Implemented | All five milestones (below) |
| Verified with automated tests | 267 unit tests, and 87 end-to-end tests in Chromium and WebKit (one Chromium-only test skipped, as before). Type check clean. See *An intermittent failure, fixed* |
| Evaluated with synthetic data | Training, chronological evaluation, activation rule, numerical stability, speed and storage |
| Verified with real learner data | **Nothing.** No real outcomes exist yet |
| Verified with real language providers | **Nothing.** No review lesson, level or revision has been written by Luna |
| Not yet verified | Linguistic quality at each level, real coverage and familiarity, usefulness of the learned model on a real learner, physical iPhone behaviour, and learning outcomes |

## Milestones

**A. Minimal review experience.**
- Review has one primary action, Start review. A remembered options sheet holds length, form and focus.
- Personalized review lessons play in the ordinary player. Review words are unmarked while listening and checked once,
  optionally, after reading, by name: *Did you catch 金融緩和 the first time?*
- Word exercises remain, with an unambiguous connected-speech task: the tested word is outlined in the obscured
  sentence.
- Three answers (Again, Hard, Good). A completion screen with one Done.
- The old practice section and the broken library entry are gone.

**B. Learner evidence.**
- Encounters: words heard to the end and words shown for reading, per lexeme, once per occurrence. None from unopened
  lessons or unplayed audio.
- Repeated requests are deduplicated.
- Each review outcome is stored with the estimator's inputs from just before it.
- Calibration words in review lessons.
- IndexedDB version 5 and export/import version 3.

**C. Familiarity estimator.**
- A transparent frequency-and-level baseline.
- A per-modality logistic regression regularized towards it.
- Snapshot inputs, so nothing leaks from the future.
- Prequential evaluation with an explicit activation rule, and shadow mode.
- Fallback to the baseline on any missing or corrupted state.
- Training in a Web Worker.
- Diagnostics in *Speech lab → Learner model*.

**D. Adaptive generation.**
- Target selection with frequency, a cap on failed words and supportive context for repeatedly missed words.
- Target count from length and level.
- A bounded learner profile for the writer.
- Lexical familiarity of each review lesson computed on the device, with at most one revision when far too
  unfamiliar.

**E. Level selection.**
- One control: Auto · N5–N1, on every new lesson type, remembered.
- Level-specific writing rules that keep ideas, orthography, speed and reading aids unchanged.
- Gradual adaptive adjustment with an optional rating.

## Research basis

See [`research-adaptive-review.md`](research-adaptive-review.md). It separates findings from this app's choices:

- Spacing helps L2 learning.
- About 95% coverage sufficed for most listeners in an English study. That is not a Japanese threshold, and coverage
  is not comprehension.
- Word-focused activities are effective, so context is not always better.
- Comprehension now is not retention.
- The learned model must earn its use on the learner's own data.

## Review interaction design

See [`review.md`](review.md). Before and after:

| Before (`screenshots/phase5-before`) | After (`screenshots/phase5-after`) |
| --- | --- |
| Review opened straight into flashcards. The connected-speech card asked "Do you catch the word?" without naming it, with two equally prominent buttons and a card inside a card | A count and Start review. The review is a lesson; the check names its word and comes after the first hearing |
| Four rating buttons with sub-labels | Three answers: Missed, Unsure, Knew it |
| Practice was a section of New lesson: five kinds, a theme, a list of words with reasons | Practice is created by Start review; options behind one button |
| Library review entry squeezed into a narrow column at iPhone width | One row: *Review · 3 words ready* |
| New lesson: register, explanation level, length and language always visible | Content, topic, one level control; the rest behind More options |

Screens were inspected in WebKit at iPhone 14 Pro, 360 px, tablet and desktop sizes, light and dark. The inspection
led to these fixes:

- The obscured sentence in word exercises had no silhouettes outside the player.
- The level caption was too prominent.
- The options stepper did not sit on one row.
- On a 1280 × 800 desktop, the check was clipped behind the stage controls, so it now has its own row.
- The completion was squeezed above the transport and competed with Replay, so it is now a screen of its own.

The review lesson's Read stage still shows the player's chips and transport around the check. That is the player as
it is; it fits on all sizes, but a physical iPhone check is needed (below).

## Vocabulary evidence model

See [`learning-model.md`](learning-model.md). Unchanged:

- lexeme, sense and occurrence identity;
- five dimensions;
- append-only evidence;
- possible difficulties from observations, confirmation from retrieval.

Added:

- encounters, as aggregates;
- one event for a repeated request;
- outcome snapshots;
- `selectedAs` (review or calibration stratum) and `implied` cards on lesson checks.

A help request informs the modality it was made in. Furigana informs reading and pronunciation, never listening.

## Baseline, model, features, cold start, training, evaluation, selection bias

All in [`familiarity.md`](familiarity.md), with exact feature definitions and the origin of every constant:

- Prior: σ((ln V(level) − ln rank)/0.7), with V from the old official JLPT vocabulary sizes and rank from JMdict
  newspaper bands.
- Baseline: a Beta update worth two observations.
- Model: 14 features, regularized towards the baseline, fitted by damped Newton.
- Training: in a worker after review sessions, every 10 new outcomes.
- Evaluation: prequential. The model is used only when it beats the baseline by more than two standard errors over at
  least 100 outcomes.
- Selection bias: calibration words, a review-independent prior, and outcome records that keep why each word was
  checked.

On synthetic data the rule activated the model at 3,000 outcomes but not at 1,000, and never when outcomes followed
the baseline. Expect a real learner to stay on the baseline for a long time.

## Adaptive generation and lexical coverage

See [`practice.md`](practice.md) and [`familiarity.md`](familiarity.md). Two measures are kept apart:

- **Target coverage**: review words used in their meaning, checked by the existing sense check, aiming for 80–90%.
- **Expected lexical familiarity**: C = Σp/N over running words.

Counting rules for C:
- punctuation never counts;
- function words count;
- proper nouns are excluded;
- repeats count each time;
- review words are reported apart.

A revision is advised only far below the 95% goal, for at least three unfamiliar words, and never from priors alone.
It is kept only if it is better.

## Difficulty selection

See [`difficulty.md`](difficulty.md). JLPT names are reference points only. Auto starts from the former register (N1
for natural Japanese) or a fixed choice. It moves at most half a level per lesson, on a rating, listening help or
check results. Grammar knowledge is not modelled.

## Storage growth and performance

All figures are from a development Mac, not an iPhone (`measurements/learner-scale-*.json`,
`measurements/familiarity-node.json`). The long-term scale is 3,000 words with senses, 100,000 evidence events, 30,000
encountered words and 5,000 outcomes.

| | Chromium | WebKit |
| --- | ---: | ---: |
| Storage | 16.9 MB | 56.3 MB (WebKit's estimate counts differently) |
| First opening of Review after launch | 837 ms | 488 ms |
| Opening Review again in the same session | 61 ms | 64 ms |
| Preparing a review | 240 ms | 236 ms |

In Node, training with its evaluation takes 71 ms at 1,000 outcomes and 829 ms at 10,000, which is why it runs in a
worker. Player responsiveness is unchanged (`npm run perf`).

## Data migrations

IndexedDB version 5 adds `exposures`, `examples` and an evidence index. Nothing is converted and nothing invented.
Earlier outcomes get rebuilt inputs with encounters marked unknown. Preferences gain `level` (default Auto, starting
from the former register) and `review`, merged with defaults. Export version 3 is accepted alongside versions 2 and 1.

## API cost

Planned reservations with Luna, from the server's estimator:

| Lesson | Reservation |
| --- | ---: |
| 10-sentence review lesson | $0.040 |
| The same, with the rare revision | $0.080 |
| 3-sentence review | $0.016 |
| 10-sentence topic lesson | $0.039 |
| 10-sentence news lesson | $0.077 |

The estimator, training and evaluation cost nothing. Spending limits are unchanged ($1 a day, $5 a month), as are
the 200 MB audio cache, the Railway service, authentication and credentials.

## What still needs a person

**Language (a reader of Japanese, with the owner's budget):**

1. Review lessons with Luna: natural, at the level, clearly fiction, the review words in their meaning.
2. The same topic at N4 and at N1: simpler language, same ideas, kanji kept.
3. A revision (if one happens): better and not worse.

**On a physical iPhone** (checklist in [`acceptance.md`](acceptance.md), *Review and level*):

1. One-handed review and checks.
2. The completion screen.
3. Offline word exercises.
4. The IndexedDB version 5 upgrade keeping all existing data.
5. Opening Review with the owner's real data.

## An intermittent failure, fixed

Two full end-to-end runs each had one different test fail, and the same tests passed when repeated alone. The cause
was a reload, older than this phase. On a first visit, the service worker taking control of the page triggered a
reload, at a moment that depends on how long installing the worker takes. Quick lesson creation now looks up the level
asynchronously first, so a tap in that moment could be lost. Now only a replaced worker (an update the learner
applies) reloads, and a level that cannot be read falls back to the starting level. Full runs pass since. This also
removes a surprise reload for real first-time users.

## Found after deployment: the bundled data was never committed

After `268d211` was deployed, production returned 404 for `/data/frequency-20261212.json`, and also for
`/data/kanji-2026-346.json`, which phase 3 added. The `pwa/.gitignore` rule `data/`, meant for the server's local
data directory, also matched `pwa/public/data/`. Tests passed because the files existed on the development machine.
Neither failure crashes anything:
- kanji analysis shows that its data is unavailable;
- the familiarity estimate uses the level-only prior, as designed when the data cannot be loaded.

Both features were degraded in production all the same. The documents also said the data was precached for offline
use, which was not true: the service worker precached only the app shell.

The fix (`fix-bundled-data`, awaiting authorization to deploy):
- anchors the rule to `/data/`;
- commits both files;
- adds them to the precache list.

A new end-to-end test loads both files and opens kanji analysis with the network off.

## Known limitations## Known limitations

- Frequency bands are newspaper-based, per written form, and underrate inflecting words. The prior is weak because of
  this.
- The level is steered by instructions only; nothing validates it.
- Self-assessment is not measurement. Calibration words are a small share of outcomes for a long time.
- The first opening of Review after launch reads all evidence: about 0.5–0.8 s at years of heavy use on a Mac, more
  on a phone.
- Encounters are per lexeme, not per sense.
- Reading-focused reviews still play audio first; their checks rate connected speech, and reading is practised in
  word exercises.
- The learned model has never seen a real outcome. No claim is made that it improves learning.
