# Vocabulary familiarity: what the device estimates about the learner's words

Status on 2026-12-13: **implemented and verified with automated tests and synthetic data. It has not been evaluated
on a real learner's data, and no learned model has been trained on real outcomes.** Until a learner has enough
outcomes and the learned model beats the baseline on them, every estimate comes from the transparent baseline
described here. Code: `pwa/shared/learner/{familiarity,snapshot,coverage,exposure,frequency,synthetic}.ts`,
`pwa/src/learner/{estimator,train-worker}.ts`. Research basis: `research-adaptive-review.md`.

## Purpose and limits

FSRS schedules reviews and estimates forgetting for words that have been reviewed. The familiarity estimator answers a
different question: **how likely is the learner to understand this word without help, heard or written, now?** This
includes the many words that have never been reviewed. It is used for two things only:

1. Choosing the language around review words: the learner profile sent to the writer, and calibration words.
2. Estimating how familiar a generated review lesson's words are, which can trigger one revision.

It never schedules a review, never changes a card, never decides a level and never appears in the learning interface.
Diagnostics are in **Speech lab → Learner model**.

## The observable outcome

The estimator is trained on a self-rated retrieval attempt with no help visible, in an activity of one modality:

| Modality | Activities |
| --- | --- |
| Heard (`auditory`) | Word exercises: the word heard alone; the marked word in a heard sentence. Review lessons: the check after first hearing a review word |
| Written (`orthographic`) | Word exercises: the written word's meaning; its meaning with the reading shown; its pronunciation |

The label is **1 for Knew it (FSRS Good, or Easy in older or imported data), 0 for Missed (Again) or Unsure (Hard)**.
FSRS treats Hard as a pass, but the question here is whether the word is reliably understood without help, and Unsure
is not that. Attempts made with help visible are not outcomes at all. Encounters and help requests are inputs, never
labels. Latent knowledge is not observed: the outcome is a self-assessment, with all the error that implies.

## Inputs (a snapshot)

When an outcome is recorded, its inputs are computed from everything known just before it and stored with it
(`examples` store), so nothing that happened later can leak into them. FSRS retrievability comes from the card's state
before this outcome updated it. For outcomes recorded before this version, the inputs are rebuilt from the evidence:
earlier events only, FSRS cards replayed from the recorded ratings. Encounters are marked **unknown** for those
outcomes, because they were not tracked then.

| Field | Definition |
| --- | --- |
| `level` | The level the learner started from (their fixed choice, else N1 if they used natural Japanese, else N3). Never moved by outcomes, so outcomes cannot leak into the prior |
| `band` | JMdict newspaper frequency band of the dictionary form and reading: 1 is the 500 most frequent, 0 is common without a rank, null when not listed |
| `pos` | Part of speech, from the lesson |
| `morae`, `kanji` | Morae in the dictionary form's reading; kanji characters in its written form |
| `exposures`, `contexts` | Distinct occurrences heard (or shown for reading) and distinct sentences they were in; null when unknown |
| `daysSinceExposure` | Days since the last such encounter; null when there was none or it is unknown |
| `help` | Distinct occurrences with any request for help in this modality's stage (listening for heard, reading for written), excluding requests made before the learner removed the word from the collection |
| `successes`, `partial`, `failures` | Earlier unaided outcomes in this modality: Knew it or Easy, Unsure, Missed |
| `daysSinceSuccess`, `daysSinceAttempt` | Since the last unaided success and the last attempt in this modality |
| `lastFailed` | Whether the last attempt was Missed |
| `fsrs` | Retrievability of the tested card (or, for a word not being tested, the most specific reviewed card: connected, listening, meaning for heard; reading, meaning, pronunciation for written); null when never reviewed |

## Cold start: the prior

`p0 = σ((ln V(level) − ln rank) / 0.7)`, bounded to 3–97%.

- **V(level)** is an approximate vocabulary size: N5 800, N4 1,500, N3 3,000, N2 6,000, N1 10,000. The old official JLPT
  specification gave about 800, 1,500, 6,000 and 10,000 words for the levels N5, N4, N2 and N1 roughly correspond to.
  N3 has no official figure; 3,000 is the geometric mean of the two levels it bridges, an assumption.
- **rank** is the middle of the word's band (band 10 gives 4,750). It is 2,000 for common words without a rank, which
  are often basic words whose inflected forms were counted separately (する, 続く). It is 50 for particles and
  auxiliaries, and 30,000 for words not listed.
- **0.7** sets the softness of the boundary: a word ten times more frequent than the boundary is about 96% likely known,
  one ten times rarer about 4%. This is a judgment, not a fitted value.

An unseen word is therefore not assumed unknown: a frequent word gets a high prior at any level.

## The baseline (always available)

A Beta–Bernoulli update of the prior, worth two observations:

```
successes = successes + 0.5·partial + min(1, 0.1 × max(0, contexts − help))
failures  = failures + 0.5·partial + 0.5·help
p = (2·p0 + successes) / (2 + successes + failures)
```

Each number has a stated reason. A prior worth two observations is a conventional weak prior. A request for help
counts as half a failure, because it may mean difficulty, curiosity or checking. Unsure counts half each way. An
encounter without help counts a tenth of a success, and all of them together at most one, because passive exposure is
weak evidence. The baseline ignores time. FSRS covers forgetting for reviewed words, and the learned model can use
time.

## The learned model

One L2-regularized logistic regression per modality, over 14 features:

| # | Feature | Scale |
| --- | --- | --- |
| 1 | bias | – |
| 2 | logit of the baseline (bounded to ±8) | as is; **prior weight 1** |
| 3 | logit of FSRS retrievability (bounded), 0 when absent | as is |
| 4 | FSRS available (0/1) | as is |
| 5 | log(1 + encounters) | standardized |
| 6 | encounters unknown (0/1) | standardized |
| 7 | log(1 + days since the last encounter) | standardized |
| 8 | log(1 + days since the last success) | standardized |
| 9 | never succeeded (0/1) | standardized |
| 10 | last attempt failed (0/1) | standardized |
| 11 | log(1 + help requests) | standardized |
| 12 | log(1 + morae) | standardized |
| 13 | log(1 + kanji) | standardized |
| 14 | verb or i-adjective (0/1): newspaper ranks underrate inflecting words | standardized |

Skewed counts are log-transformed. Missing values have explicit indicators instead of being imputed silently.

**Regularization towards the baseline.** Weights have a Gaussian prior centred on 1 for the baseline logit and 0 for
everything else. The precision is 2 per standardized weight (standard deviation about 0.7), and 0.5 for the bias. With
no data, the model is exactly the baseline (unit-tested). With few outcomes it stays close to it. It moves away only as
far as the learner's outcomes justify.

**Fitting.** Damped Newton's method on the penalized log likelihood: each step is halved until the objective
decreases, for at most 50 iterations over a 14 × 14 system, solved by Cholesky. It is deterministic: the same outcomes
in the same order give the same weights. It is stable on constant or perfectly separable outcomes and on extreme
inputs, which the unit tests cover. Information is shared across words through the features; there are no per-word
parameters.

**When it trains.** After a review session ends (word exercises, or Done after a review lesson), and only if at least
10 new outcomes have been recorded since the last training. At least 30 outcomes are needed in a modality. Training
runs in a **Web Worker**, because measurements showed it would otherwise stall the interface at a few thousand outcomes
(below). It runs on the main thread only where workers are unavailable. Nothing runs in the background otherwise, and
no data leaves the device.

**State.** One record in `kv` (`familiarity-model`) with the version, feature version, weights, standardization,
training size and evaluation. It is validated on every load. A missing, corrupted or outdated state, or one from
another feature version, means the baseline is used. The state can always be rebuilt from the stored outcomes.

## Evaluation and when the learned model is used

**Prequential evaluation** (Dawid 1984). Outcomes are taken in time order, and each is predicted by a model fitted only
on the outcomes before it. The model is refitted every 20 outcomes, or 1/50 of a long history, so the cost grows
linearly. Outcomes are never split at random, so repeated outcomes of one word cannot leak from the future into
training. A unit test changes every later outcome and checks that no earlier prediction changes.

**Metrics** for the baseline, the learned model and FSRS (on the outcomes where FSRS had a card, next to the baseline
on the same outcomes):

- log loss and Brier score;
- AUC (discrimination);
- calibration in five bins.

**Activation rule** (`evaluationRules`). The learned model is used only when, over at least 100 predicted outcomes,
its mean log loss beats the baseline's by more than **two standard errors of the paired difference**. That is roughly a
one-sided test at the 2.5% level; a smaller or noisier advantage is not evidence. Until then it runs in **shadow mode**:
it predicts, its predictions are stored with each outcome (`predictions.model`), and it is evaluated, but the baseline
is what selection uses. Each modality is decided separately. Metrics are not reported from fewer than 30 outcomes.

**On synthetic data** (`npm run measure-familiarity`). The simulated learner knows more words than its level suggests,
finds longer words harder, and gains more from encounters than the baseline assumes:

| Outcomes | Baseline log loss | Model log loss | Used |
| ---: | ---: | ---: | --- |
| 300 | 0.474 | 0.474 | no (not better) |
| 1,000 | 0.425 | 0.412 | no (better, but within two standard errors) |
| 3,000 | 0.450 | 0.402 | yes |
| 10,000 | 0.458 | 0.410 | yes |

With outcomes generated from the baseline's own probabilities, the model is correctly not activated. These runs
verify the algorithms. **They say nothing about how well the model predicts a real learner**, and they suggest that a
real learner may need thousands of outcomes before the model is used.

## Selection bias and calibration words

Outcomes come mostly from words chosen because they seemed difficult, so a model trained on them alone would
underestimate everything else. Three measures counter this:

- **Calibration words.** Each review lesson includes one word that is not marked difficult (two in lessons with eight
  or more review words), checked exactly like the review words. It is drawn in rotation from words estimated familiar
  (≥ 80%), moderate (50–80%) or uncertain (below 50%, or resting on the prior alone), deterministically by day. Its
  reason is recorded with the outcome (`selectedAs: "calibration:familiar"` etc.). The learner is not told which word
  is which, and there is no separate test.
- The **baseline prior** is independent of the review sample.
- **Evaluation is about time, not words**, and it can be broken down by `selectedAs`, since every stored outcome keeps
  it. With enough calibration outcomes, calibration on them shows how biased the review-word sample is. Not enough
  exist yet to report this.

Remaining bias: calibration words are one or two per lesson, so they are a minority of outcomes for a long time.
Calibration curves (Brier score, bins) should be read with this in mind.

## Lexical familiarity of a lesson

For a lesson with N counted running words, **C = (sum of each word's probability of being understood without help) /
N**, in the lesson's modality: heard, unless the review focus is reading. `lexicalFamiliarity` in `coverage.ts`
counts as follows:

| Token | Counted |
| --- | --- |
| Punctuation | Never |
| Particles, auxiliaries | Yes: running-word coverage in the research includes function words |
| Proper nouns | No; reported separately as excluded |
| Fixed expressions the writer kept as one token | One word |
| Repeated occurrences | Each occurrence, with the same estimate (same lexeme, and same sense when its meaning matches) |
| Inflected forms | Counted under their dictionary form and reading, as the writer established them |
| Review words | Counted with their own estimate and reported separately |

The report keeps apart:

- review words;
- familiar words (≥ 80%), uncertain words and likely unfamiliar words (< 50%);
- words resting only on the prior (no evidence from this learner);
- the densest sentence's share of likely unfamiliar non-review words;
- the binomial spread of C given the estimates.

It is computed on the device after generation and stored with the review lesson (`Lesson.review.familiarity`).
**C is a prediction about words, not comprehension, and the 95% goal is a hypothesis** (`research-adaptive-review.md`).

**Repair, at most once.** One revision is advised only when C is more than 10 points below the goal, at least three
distinct non-review words are likely unfamiliar, and fewer than half of the estimates rest on the prior alone. Priors
cannot justify paying for a rewrite. The revision asks the writer to replace exactly those words with more familiar
expressions and change nothing else. It is kept only if it is more familiar and drops at most one review word.
Otherwise, or if it fails, the original lesson is kept. A slightly less familiar but natural lesson is never rewritten.

## Encounters

Encounters (`exposures` store, one compact record per lexeme) count words **heard** in audio that played through, or up
to the word when stopped and its timing is known, and words **shown** in the reading stage. Each occurrence counts once
per modality, however often it is replayed. A generated lesson that is never opened, or audio that is never played,
creates nothing (browser-tested). A record stores counts, the first and last time, and the last 12 occurrence keys (two
short hashes), not an event per encounter.

## Data: frequency bands

Frequency bands come from **JMdict** (EDRDG), © James William Breen and the Electronic Dictionary Research and
Development Group, used under **CC BY-SA 4.0**, with attribution in Settings → Data sources. The extract is under the
same licence. The JMdict DTD defines the fields used: `nfXX` is the 500-word rank band in a word-frequency file
compiled from the Mainichi Shimbun, and news1, ichi1, spec1 and gai1 mark common words. 32,931 written forms are
listed, 24,475 of them with a rank band. The file is 681 KB, 260 KB gzipped, and is precached for offline use.

**Limits.** The bands come from 1990s newspaper text, not speech. They were counted per written form, so homographs
share a band (市場 いちば and しじょう are both band 1). Inflecting words rank lower than they should. The prior is
therefore weak, and the learned model can reweight it.

**Update procedure.** Like KANJIDIC2, refresh monthly: `npm run frequency-data` downloads `JMdict_e.gz` from the
EDRDG, or takes a local copy as an argument. It rewrites `public/data/frequency-<date>.json` and
`src/learner/frequency-source.ts`. Commit both.

## Storage and speed

All measurements are on a development Mac with headless engines, not an iPhone (`measurements/`). Training happens in
the worker after a session and is not felt; first opening of Review after launch at this scale is the visible cost.

**Computation** (Node 22, synthetic outcomes):

| Outcomes | Training with its evaluation | Fitting alone |
| ---: | ---: | ---: |
| 1,000 | 71 ms | 2.5 ms |
| 3,000 | 234 ms | 9 ms |
| 10,000 | 829 ms | 31 ms |

Predicting 30,000 words takes 7 ms, and a 160-word lesson's familiarity under 1 ms.

**On the device**, at long-term scale: 3,000 words with senses, 100,000 evidence events (years of heavy use), 30,000
encountered words and 5,000 stored outcomes, all synthetic.

| | Chromium | WebKit |
| --- | ---: | ---: |
| Storage added | 16.9 MB | 56.3 MB (WebKit's estimate counts differently) |
| First opening of Review after launch (empty store: 40–65 ms) | 837 ms | 488 ms |
| Opening Review again in the same session | 61 ms | 64 ms |
| Preparing a review (until the request is sent) | 240 ms | 236 ms |
| Training on 1,500 outcomes in the page (lab) | 115 ms | 147 ms |

The first opening reads every evidence event. After that, the model is kept in memory and only the words that changed
are reread through an index (`evidence.lexemeId`), so a tap in a lesson no longer rereads everything. Compacting or
archiving old events was not needed at this scale and was not built.


## Use in mini-stories (2026-12-13)

Mini-stories use these estimates in both modalities, unchanged: a profile chosen at selection, the target coverage by
ear, type and content-word coverage beside the established metric, clusters in key sentences and one revision at
most. The estimator itself, its training, evaluation and activation rules did not change. See
[stories.md](stories.md#5-individual-lexical-challenge).
