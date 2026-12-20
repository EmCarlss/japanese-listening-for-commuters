# Recovering generated lessons

## Before model repair

The server trims surrounding whitespace in token metadata and converts hiragana in a model-supplied pronunciation
to katakana. It never substitutes a reading or derives a pronunciation. The mora check still applies.
If every phrase joins to the sentence exactly, a duplicate trailing Japanese comma or period can be removed
from punctuation-only tokens when that reconstructs the exact phrase. The writer's sentence and phrase stay
unchanged. Intentional repetitions, other punctuation, decimals, signs and words are never edited this way.
The complete validator runs on the resulting draft. Previous lessons, their identities and stored audio are untouched.

## Diagnosis

Each OpenAI lesson job emits one structured `lesson_generation` event. Use its job ID to correlate with the
job status request. It contains elapsed time, cost (including conservative charges), call count, delivery status,
omitted aid count, and per-attempt counts with up to 25 example paths per list. The event excludes generated
content, issue messages, model input, credentials and user identities. Existing server job retention is unchanged.

## Model corrections

A validation problem names a field in the parsed draft. The server builds a single strict response schema
with at most 25 numbered targets. The model supplies values, never destination paths. The input includes
the current sentence, the affected phrase and word, and the relevant validator feedback. Core problems
take precedence over optional aids. A byte cap bounds the context passed to the repair prompt.

- Only invalid word fields are writable. Additional keys and unknown targets are rejected.
- When child texts disagree with a parent, matching prefix and suffix units are retained. The model may
  segment only the uncovered substring. New parts must reconstruct it character for character. If this
  would require a blind deletion, stop. The parent text, numbers, sources and title remain locked.
- Recheck everything after applying corrections. If a valid draft exists, an invalid repair or unavailable
  optional correction cannot discard it. Omit unresolved aids. Without a valid core the job fails.
- A wrong sentence count or unreadable JSON has no usable complete draft. The existing bounded full
  retry covers these cases. Personalised practice coverage is a separate, intentional revision.
- Every call stays inside the existing model, repair limit and cost reservation. No background retries.
  The original job and ledger account for all calls, including a failed patch.
- These checks detect changes between representations. They cannot establish that the writer's original
  sentence was factually correct or that a pronunciation is natural. Those require language evaluation.

## Measurement

Run `node --experimental-strip-types scripts/measure-lessons.ts < events.jsonl` in pwa with one raw event
per line from Railway. Duplicate job IDs count once. Compare equivalent prompt versions, sources and lengths.
Delivery measures completed jobs, not distinct people or first taps. Manual retries are separate jobs.
Unreported costs stay unknown. A failed provider call may carry the full conservative reservation.
Mean repair cost uses reported correction and rewrite attempts, excluding coverage revisions.

The deterministic test matrix combines three source labels, five levels, three support-language settings
and five lengths for 225 reconstruction checks. It reuses authored Japanese examples. It checks structure,
not the linguistic quality, latency, success rate or price of a real model.

For live evaluation start with a single explicitly budgeted lesson and inspect the first response and ledger
before authorizing further work. Follow [live acceptance](live-acceptance.md) and sample economy, politics,
science, culture and everyday topics, including rates, dates, counters, proper names and abbreviations.
Track structural fidelity, omission rate, elapsed time, cost per delivered lesson including failures and
repair costs. Targets for comparison are at least 99% first-try delivery, exact reconstruction, no altered
numbers, no technical messages in the lesson UI, at least 50% lower mean repair cost and no increase
in cost per delivered lesson. No target is a claim about production results.

## Rollback

Deploy the preceding commit for field-only corrections or the parent of the normalization change for both
stages. This requires the owner's deployment approval. Neither change needs a database migration.

## Branch experiment: editing before language analysis

Only the `experiment-locked-lessons` branch has the `lockedExperiment` constructor option. It defaults
to false. It is absent from both the app configuration and HTTP interface. Run the offline comparison with
`npm test -- test/unit/locked.test.ts`. Production uses the single writer and targeted repairs.

The editor receives the same grounded brief, topic or story request. It returns an ordered, fixed-length list
of Japanese sentences, title and source or plot metadata. Invalid lengths, empty prose or unknown source
indexes stop the experiment before analysis. The second call gets the locked sentence list. Its strict response
only supplies translations and lists of annotated words grouped into phrases. Server code derives phrase text
from the words, checks exact reconstruction against the first call and reuses bounded local and targeted repairs.
A mismatch can never cause a new editorial draft. No factual or semantic accuracy is inferred from exact equality.
The existing practice coverage workflow stays on the single writer.

The experiment reserves the additional editorial call in advance and uses a separate prompt version. Account
limits and the generation switch remain unchanged. An ordinary valid lesson costs one additional model call.
Compare matched samples on correctness, time and total cost including rejected jobs before considering rollout.
No paid comparison has been authorized. A synthetic comparison only tests the data flow.
