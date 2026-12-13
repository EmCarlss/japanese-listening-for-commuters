# The learner model

How the app records what the learner meets and finds difficult, and how it decides what to review. Written for the
product owner and future agents. Status on 2026-12-12: **implemented and verified with automated tests and mock
providers. The meaning comparison has not been run against a real language model.** Code: `pwa/shared/learner/`,
`pwa/src/app/learner.ts`, `pwa/src/screens/words.tsx`.

## Research basis and what is hypothesis

| Established findings | What the app does with them | Hypothesis, not validated here |
| --- | --- | --- |
| Knowing a word has several components: spoken form, written form, meaning, use. They are learned partly separately (Nation's framework of word knowledge). | Five separate dimensions per sense, each with its own evidence and review history. | That these five dimensions are the right decomposition for this learner and this kind of content. |
| Retrieval practice strengthens memory more than re-exposure. Spaced retrieval beats massed retrieval. | Review outcomes weigh more than observations. A spaced scheduler (FSRS) is used per dimension (milestone C). | That self-rated retrieval in a commute app gives usable scheduling data. |
| Words met in varied contexts are learned more robustly (contextual diversity). | Every occurrence keeps its sentence. Personalized material reuses words in new contexts (milestone C). | The best balance of familiar and unfamiliar contexts. |
| Requests for help reveal attention, not necessarily ignorance. | Observations only make a difficulty *possible*. A test confirms it. | The weights and thresholds below, which are reasoned, not fitted. |

Nothing here is presented as a validated method. The states are deliberately coarse words, never percentages,
because nothing has been calibrated against real retention.

## Identity

| Level | Identifier | Decided by |
| --- | --- | --- |
| **Lexeme**: one dictionary word | `lemma:<dictionary form>\|<reading>`; `surface:<text>\|<reading>` for lessons before schema 2 | The lesson's language model wrote the dictionary form in its standard spelling (with the kanji that fix the meaning) and its reading. Code turns those into the id. |
| **Sense**: one meaning of a lexeme | `<lexeme id>#<random id>`: stable, and unique across devices | See below. |
| **Occurrence**: one appearance | lesson id + token id, with the character offset in the sentence | The lesson's token identities (principle 4.5). |

- **Inflection.** 示しました, 示す and 示した share the lemma 示す and are one lexeme. Each occurrence keeps its surface
  form.
- **Orthographic variation.** The model is asked for the standard written form of the lemma. Variant spellings in a
  sentence stay in the occurrence. Two different lemma spellings for one word would be two lexemes. That is a known
  limit, chosen because merging them would need a semantic judgment the app does not make silently.
- **Homographs.** Same spelling, different reading: 今日 きょう and 今日 こんにち are two lexemes. Same spelling and
  reading but different meanings become senses (below).
- **Homophones.** Same reading, different lemma: 掛ける and 欠ける are two lexemes.
- **Multiword expressions.** Where the lesson tokenized an expression as one word (part of speech `expression`), its
  lemma is the expression and it is one lexeme.

### Senses are never merged by lemma alone

When an occurrence is recorded (`attachOccurrence`):

1. If the same occurrence was recorded before, it keeps its sense.
2. If an existing sense has a literally identical contextual meaning (same support language; case, spacing and final
   punctuation aside), the occurrence joins that sense. Identical text is the only judgment made by code.
3. Otherwise the occurrence starts a new **provisional** sense, and the lexeme's previously single sense becomes
   provisional too.

Provisional senses are compared only when the learner asks (**Words → Compare meanings**). The server sends the
lexeme's senses (meaning, simple Japanese definition, one example sentence) to the language model in one strict-schema
call. A request holds at most 8 words and 24 senses. Its worst case is reserved in the usage ledger (kind `semantic`;
model `OPENAI_SEMANTIC_MODEL`, by default the lesson model). The answer must group every sense exactly once, or nothing
is applied. Senses judged to be one meaning merge into the oldest. The others stay as aliases, so their evidence still
resolves. Distinct senses become `assessed`. Over-splitting is the safe failure: it costs a redundant review, never a
wrong one. The mock used in tests joins only identical meanings and labels its result as a mock.

Rough cost per comparison with the default lesson model ($2/$10 per million tokens): about 1,500 input and 300 output
tokens, so about $0.006. The reservation is higher.

## Five dimensions

| Dimension | Question | Typical practice |
| --- | --- | --- |
| `listening` | Do I recognize the word when I hear it alone? | Auditory recognition review |
| `connected` | Do I catch and understand it in connected speech? | Listening to a sentence containing it |
| `reading` | Do I recognize the written word and its meaning? | Orthographic recognition review |
| `pronunciation` | Can I say how the written word is read? | Pronunciation retrieval review |
| `meaning` | Do I know what it means? | Any meaning-recall review |

Passing a reading review never postpones a listening review: each dimension has its own review card and its own
history.

## Evidence

Every observation is an append-only event in the `evidence` store, written in the same transaction as the occurrence.
Events record the kind, the stage (listen, read, review), the lesson, sentence and token, and the source (`observed`
or `self-assessed`).

| Observation | While listening | While reading |
| --- | --- | --- |
| Slow word | listening ○, connected ○ | pronunciation ○ |
| Spell | listening ○ | pronunciation ○ |
| Show the written form | connected ○ | – |
| Reading (furigana) | pronunciation ○ | pronunciation ○ |
| Japanese definition | meaning ○, connected ○ | meaning ○, reading ○ (the first tap in reading) |
| Meaning in the support language | meaning ●, connected ● | meaning ●, reading ○ |

○ weak (1), ● moderate (2). The first tap in reading shows the reading and the definition together, so it is recorded
once, as a definition request. A word's evidence counts **once per occurrence**: tapping the same word five times in
one sentence is one observation.

**Repeating or slowing a unit** (replay, Very slow, whole sentence, natural speed) is recorded as unit evidence, never
attributed to any word. Nothing says which word caused the repeat.

**Kanji evidence** (opening a kanji's analysis, and later kanji reviews) is stored separately from word evidence.

**The same request again is one event.** Asking for the same help with the same occurrence within six hours (tapping
a word twice, Slow word twice) records one event. Repeats add no information, and the automatic written reveal and
slow playback of a listening tap add no separate events (phase 4).

**Encounters are not evidence events** (from version 5). Words heard in audio that played through, and words shown
for reading, are counted per lexeme in the compact `exposures` store, once per occurrence and modality, and never from
a lesson that was not opened or audio that was not played. They feed the familiarity estimator as weak evidence and
never change a state or a card (`familiarity.md`).

**Review outcomes in review lessons.** The check of a review word after its first hearing is a connected-speech
review. Knew it also counts for the listening and meaning cards the word was chosen for, recorded in the event's
`implied` field (`review.md`). Every outcome records why the word was checked (`selectedAs`: review, or calibration
and its stratum).

## States

| State | Meaning | Comes from |
| --- | --- | --- |
| unknown | Nothing, or not enough, observed | Score below 2 |
| possible difficulty | Observations suggest a difficulty. A reason to test, not a conclusion | Score ≥ 2: two weak observations in different sentences, or one moderate one |
| difficult | The last retrieval attempt in this dimension failed | Review rated *Again* |
| learning | Reviewed, but not recently recalled unaided | Review rated *Hard*, an old success, or a success with help visible |
| recalled recently | Recalled unaided within the last 7 days | Review rated *Good* or *Easy*, unaided |
| due for review | Shown beside any state | The dimension's card is due |

A success with the answer or a hint visible never counts as recall (`lastAssisted`).

## The word list

**Words** lists senses, not lexemes. A word with two meanings appears twice, marked "Meaning 1 of 2".

- **Difficult** (default): senses in the collection, plus senses with a possible or confirmed difficulty in any
  dimension.
- **Listening, Reading, Pronunciation, Meaning**: a possible or confirmed difficulty in that dimension (Listening
  covers `listening` and `connected`).
- **Due**: any dimension due.
- **Recent**: met in the last 7 days.
- **Repeatedly difficult**: observations in 3 or more sentences, or 2 or more lapses in review.

Each entry shows its states as small badges and, when opened, the evidence behind them, in words ("Meaning: noticed
in 2 sentences"). The collection works as before: revealing a meaning in the support language puts the sense in it.
**Removing** the sense also records when (`dismissedAt`). Observations made before that moment stop counting, because
removal means "this is no longer difficult". Later observations and every review still count. **Forget word** deletes
the lexeme and all its evidence.

## Review cards

Each sense has, per dimension, an optional card with the field names of ts-fsrs (due, stability, difficulty, reps,
lapses, state, last review, learning steps), plus the last rating and whether help was visible. Milestone C fills them;
see `review.md`.

## Storage, migration, export

IndexedDB `japanese-listening`, version 5:

| Store | Content |
| --- | --- |
| `lexemes` | Lexemes with their senses, occurrences (12 most recent per sense), marks, aliases and review cards |
| `evidence` | Word, unit and kanji events, append-only, keyed by UUID; index `lexemeId` (version 5) |
| `exposures` | One record per lexeme: encounters heard and read (counts, distinct sentences, first and last time, the last 12 occurrence keys), the latest contextual meaning (version 5) |
| `examples` | One record per review outcome: the familiarity estimator's inputs from just before it, the outcome, and each predictor's prediction at the time (version 5) |
| `visuals` | Illustrations (version 4) |
| `lessons`, `audio`, `audioIndex`, `kv` | Unchanged; `kv` also holds the familiarity model, the adaptive level and review-check answers |

**Version 5** only adds stores and an index. Nothing is converted and no history is invented. Outcomes recorded
earlier get their estimator inputs rebuilt from the evidence when training, with encounters marked unknown.

**Migration from version 2** runs inside the upgrade transaction. If it fails, the upgrade rolls back and the old data
stays. Each `vocabulary` record becomes a lexeme. Its occurrences are grouped into senses by identical meaning
(several groups make provisional senses), and a word that was in the collection has all its senses marked. Version 2
did not record which occurrence had its meaning revealed. Version 2 kept only totals without dates, so they are kept as
`legacy` totals ("Before December 2026: heard slowly 2, explained 1, meaning 1 (no dates kept)") and **no evidence
event is created**. The old store is then deleted. An end-to-end test creates a real version 2 database and checks
the upgrade.

**Export** (`japanese-listening-learner`, version 3) contains every lexeme, every evidence event, the encounters, the
stored outcomes with their inputs and the adaptive level. The trained model is not exported: it is rebuilt from the
outcomes. **Import** accepts versions 3 and 2 and the old version 1 difficult-word export. It is idempotent:

- senses merge by id or by identical meaning, the dropped id becoming an alias;
- evidence events and outcomes merge by their unique ids;
- review cards keep the more recent review;
- encounters keep the larger counts, never summed twice;
- an imported adaptive level is used only where the device has none.

## Designed for a future server, not built for one

- Every identity is either derived from linguistic identity (lexeme) or random and globally unique (senses,
  events), so two devices never produce conflicting ids.
- Evidence is append-only, so synchronizing it is a set union.
- Lexemes merge deterministically and idempotently (`mergeLexemes`).
- The stores map one to one onto tables (lexemes as JSON documents keyed by id; evidence keyed by UUID, indexed
  by lexeme id and time) in SQLite or Postgres.

No synchronization is implemented. Learner data never leaves the device except in a meaning comparison the learner
starts: that request carries the word's senses and one example sentence each.
