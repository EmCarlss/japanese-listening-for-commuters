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
