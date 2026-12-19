# Discover and the news catalogue

How the content-discovery home screen works: what it shows, where the news comes from, how a title becomes a lesson,
and what is stored, sent and paid for. Phase 1 (2026-12-13) implements News; Phase 2 adds Mini-stories to the same
catalogue ([stories.md](stories.md)): both tabs share rows, states, title language, player and return. Research behind the design: [research-discover.md](research-discover.md). Status, tests and handover:
[discover-report.md](discover-report.md).

## 1. Navigation

Four destinations, in a bottom tab bar on phones and tablets and in the navigation rail on wide screens:

| Destination | Route | What it is |
| --- | --- | --- |
| Discover | `/` | The home screen: content to listen to. News now; Mini-stories in Phase 2. |
| Review | `/review` | Systematic review of the learner's words (unchanged). |
| Lessons | `/library` | Every saved lesson, the Continue row, lesson creation progress, and **New lesson** (custom topic and news by period). |
| Words | `/words` | The learner's vocabulary, export and import (unchanged). |

Settings is the gear in Discover's header and in the rail; the speech lab is in the rail and in Settings. The tab bar
is hidden in lessons, settings, the lab and exercises. Switching destinations replaces the history entry, so the back
gesture leaves a screen instead of cycling tabs. Deep links keep working: `/lesson/:id`, `/new`, `/review/*`, `/words`,
`/settings`, `/lab`; `/settings/news` is new. A cold start at `/` still reopens a lesson that was open when the app
closed.

## 2. The Discover screen

```
News                                   あ  ⚙
[Global] [Sweden] [Uppsala län] [Bålsta] [Japan] [+]
Updated Today · 07:30                    ↻ Refresh
Economy
  New policy rate decision from the Bank of …     ›
  Today · 08:15
  New figures on global trade                     ◔
  Yesterday · 4/10
  New outlook for the world economy               ✓
  10 Dec · Completed
  Show older news
Science and technology
  …
```

- **Header.** The tabs News and Mini-stories (arrow keys move between them; the choice is remembered), the title-language
  switch (あ: Japanese titles, remembered) and Settings. No welcome text, slogans, statistics or decoration.
- **Areas.** One chip per geographical view, horizontally scrollable; **+** opens Settings → News. Switching areas never
  searches.
- **Refresh line.** The last successful refresh of this area (`Updated 11 Dec · 07:30`), or `Not refreshed yet`, and
  the Refresh button. While another area refreshes, it says which.
- **Notes,** one line each and only when relevant: the result of the last refresh, a failure (the earlier news is
  kept), offline, AI paused, mock news, titles not prepared in the support language.
- **Categories** in the learner's order; empty categories are not shown. Three rows each; **Show older news** reveals
  five more at a time, per category and area.
- **Rows.** The title (two lines at most), a quiet time stamp, and the state (§9). No summary, source headline or
  outcome is shown before listening.
- An empty area says so and offers Refresh, rather than filling itself.

Returning from a lesson restores the area, the expanded categories and the opened row at the same height on screen
(local storage key `jlc:discover`).

## 3. Shared catalogue model (news now, mini-stories next)

| Module | Contents |
| --- | --- |
| [`shared/catalog/state.ts`](../../pwa/shared/catalog/state.ts) | `LessonOrigin`, `LessonPosition`, `LessonSummary`, `EntryState`, `entryState()`, `lessonsByEntry()`, `validOrigin()`. Kind `news` or `story`. |
| [`shared/news/model.ts`](../../pwa/shared/news/model.ts) | News types and limits: categories, `NewsScope`, `NewsSource`, `NewsReport`, `NewsEntry`, refresh, title and lesson inputs. |
| [`shared/news/geography.ts`](../../pwa/shared/news/geography.ts) | Places, canonical keys, the views derived from the home location, labels, country list. |
| [`shared/news/catalog.ts`](../../pwa/shared/news/catalog.ts) | Merging a refresh, known events, chronology, grouping, retention, time stamps. |
| [`src/ui/catalog.tsx`](../../pwa/src/ui/catalog.tsx) | `CatalogRow`, `StateIndicator`, `ProgressRing`, state texts. |
| [`src/news/catalog.ts`](../../pwa/src/news/catalog.ts) | Entries in IndexedDB, the refresh job on the device, housekeeping, title preparation, lesson summaries, replay. |
| [`src/screens/discover.tsx`](../../pwa/src/screens/discover.tsx) | The screen: tabs, areas, refresh line, notes, categories, rows, selection and return. |

The only link between an entry and a lesson is the lesson's own `origin` (`{ kind, entryId, scopeId, headline }`),
saved with the lesson. There is no separate link table, so deleting a lesson cannot leave a dangling link, and the
association travels with the lesson through export and import. IndexedDB version 6 indexes lessons by
`origin.entryId`, so Discover reads only catalogue lessons.

## 4. Geography

Geography is independent of topic, support language and target language. Settings → News holds:

- **Where you live**: country (a list from the platform's ISO 3166-1 names), region, municipality and town, typed in.
  It derives three views: the country, the region and the town (or municipality).
- **Also follow**: further countries, regions or towns, each with an optional name shown.
- **News areas**: every view, shown or hidden, in the learner's order.
- **Categories**: shown or hidden, in the learner's order, with Restore defaults.

A place's identity is a canonical key of its structured fields: `SE`, `SE/uppsala län`,
`SE/uppsala län/håbo/bålsta` (normalized: NFKC, trimmed, lower case). Two towns with the same name in different
regions are different places; the name shown can change without changing the identity. Each view has its own cached
entries and last refresh time. Changing the home location adds or removes views only: existing entries, lessons and
learner history stay. Entries of a removed view expire under the ordinary retention rule.

**No location is detected**: no GPS, no position API, no inference from the network address. A refresh sends only
the coarse names of the one area being refreshed, never an address.

**Lookup.** Considered and not added in Phase 1: GeoNames (free, CC BY 4.0, needs an account and sends the typed name
to a third party), OpenStreetMap Nominatim (usage policy limits automated use, sends the typed name, needs an
identifying client) and Wikidata (heavy queries). Three short fields do the job without a dependency, a third party
or a privacy cost. A lookup could later fill the fields; the identity rule would not change.

## 5. Source strategy

| Approach | Coverage | Dates | Cost | Complexity | Decision |
| --- | --- | --- | --- | --- | --- |
| OpenAI web search (Responses API `web_search`) | Any area, any language, through `user_location` and local-language queries | Read by the model from retrieved pages; no time filter in the API | $0.01 per search call plus search content at model rates | Already in the app, grounding exists | **Chosen** |
| RSS feeds | Only areas with a known, licensed feed; local feeds must be configured per place | Machine-readable `pubDate` | No model cost for retrieval | A fetcher with SSRF protection, per-place feed lists, licence review | Not now |
| Hybrid | Both | Both | Both | Both | Not before a need is shown |

Web search generalizes to any town the learner types without configuring sources, and it reuses the existing,
tested research and grounding code. The documented `user_location` (`type: approximate`, `country`, `region`, `city`,
`timezone`) refines results by geography but does not guarantee local results, so relevance is checked per event
(§6). `filters.allowed_domains` exists but is not used: a fixed publisher list would be a hardcoded judgment of
sources per area. The API offers no publication-date filter, which is why dates are verified after retrieval. RSS
would give machine-readable dates and may be worth adding for an area whose web results prove poorly dated in the
live acceptance; it would need an SSRF-safe fetcher (resolved-address checks, no redirects to private addresses,
size, time and content-type bounds), which is not built.

**Bounds per refresh:** one research request with at most `OPENAI_MAX_SEARCH_CALLS` searches (3 by default),
`search_context_size: medium`, at most 12 stories asked for, at most 40 known events sent, 12,000 output tokens; then
one title request without tools for the new events only. Only the categories shown are searched. The publication
window is 7 days for global and national views and 14 days for regional and local ones, where news is sparser.

## 6. Grounding and provenance

The research answer is untrusted. Deterministically ([`server/news/validate.ts`](../../pwa/server/news/validate.ts)):

- A source counts only if its address is among those the search tool reported consulting or citing, and it is a
  plain http(s) address. Duplicate addresses within a story are dropped.
- **Dates.** The page date the model read is accepted only in ISO form (a date, or a date and time with an offset).
  When the address contains a date (`/2026/12/11/`, `/20261211`), it corroborates (`page+url`) or, if it disagrees by
  more than a day, replaces the page date (`url`). A source dated outside the window or in the future is dropped. A
  story needs at least one dated source or an event date; undated stories are dropped. Update times are kept only
  when stated and not before publication. Retrieval time is recorded separately and never used as publication time.
- **Geography.** For regional and local views a story needs a stated relation (`located`, `affects` or `nearby`) with
  evidence; national news with no relation is dropped. Fewer stories are returned rather than filling a quota.
- Categories must be one of the seven; summaries and facts are required and bounded; text is clipped and whitespace
  normalized.

Each accepted story becomes a **report**: internal English summary, facts, claims, event date, geography, sources
with publication and update times and date basis, retrieval time, scope and model. The server signs each report with
HMAC-SHA256 under a key generated on first use and kept in its SQLite `settings` table on the durable volume
([`server/news/signing.ts`](../../pwa/server/news/signing.ts)). The catalogue lives on the device; when a lesson is
requested, every report sent back must verify, so a client cannot add a source, a date or a fact that was never
retrieved. The server stores no copy of the catalogue. If its database were replaced, older reports would stop
verifying and the learner would be asked to refresh.

## 7. Identity and deduplication

- Within one refresh, stories that share a source address are one event (the second's sources join the first).
- An event's id is derived from its first verified address (`n` + 20 hex characters of SHA-256) and then stays fixed.
- Against the device's catalogue: the refresh sends up to 40 known events (id, a 200-character summary, a date and up
  to three normalized addresses). A story **continues** a known event when it shares an address with it, or when the
  model names it as the same event **and** their dates are within three days. Otherwise it is new: precision over
  merging, so a new decision by the same bank, new figures or a new finding is a new event.
- A continuation adds a report to the known entry; it never gets a new title, so no title is paid for twice.
- On the device, a new entry that shares an address with an existing one (for example the same event found in another
  area's view) merges into it: the existing id, category, titles and lesson associations stay, and the view is added.
  The same event therefore has one id and one lesson across views. Merging is idempotent.
- Reports per entry are bounded (the first and the three newest).

## 8. Spoiler-free titles

The title request ([`server/news/prompts.ts`](../../pwa/server/news/prompts.ts)) asks, for each new event, for the
subject, the withheld outcome (both in English, internal) and the title in the support language and in Japanese.
Writing down what is withheld makes the rule explicit to the model. The policy: name the actual, specific subject
(institution, place, field); do not disclose the central outcome, decision, number or finding; do not invent a
mystery, exaggerate or use clickbait; keep the context needed to choose. The brief's four examples are given as
illustrations.

Deterministic checks ([`checkTitle`](../../pwa/server/news/validate.ts)) can only catch structural failures: length
(12–120 characters; 6 for Japanese), a single line, no address, the right script (no kana in a support-language
title; Japanese script in the Japanese one) and no repetition of a source's own headline, which usually states the
outcome. An event without both valid titles is left out and counted; the refresh is then reported as partial.
Whether a title actually withholds the outcome is a semantic judgment: the mock tests only exercise the contract, and
the quality must be checked in the live acceptance (§16 of the report).

Titles are cached per language. Titles in another support language are prepared only when the learner presses
**Prepare titles**, which says it uses AI and counts toward the limit; until then the Japanese titles are shown, and
the note says how many are missing. Changing a preference never translates or searches.

The lesson keeps the title as its own title. The writer is told to resolve what the title leaves open, with the
outcome early as a news report would, not saved for the last sentence, and its one-line topic must not state the
outcome either. Source headlines are shown only behind **Show sources** in the lesson's display sheet, with a note
that they may give the outcome away; Lessons does not show a news lesson's topic line.

## 9. Lesson states

| State | Derived from | Row shows | Tap |
| --- | --- | --- | --- |
| Not prepared | no lesson with this origin | chevron | prepares the lesson |
| Preparing | a creation for this entry is running (this tab or another) | spinner, "Preparing…" | nothing |
| Failed | the last creation for this entry failed | retry icon, "Failed · tap to try again" | tries again with the same request |
| Unavailable | no lesson, and offline or generation off | cloud icon, "Unavailable offline" | nothing |
| Ready | a lesson exists, not started | play icon, "Ready" | opens it |
| In progress | the position has `startedAt` | progress ring, "4/10" (the saved sentence) | resumes at the saved sentence and stage |
| Completed | the position has `completedAt` | check mark, subdued title, "Completed" | replays from the start |

- **Started** means the learner played audio, read or moved in the lesson. Opening it is not starting it.
- **Completed** uses the player's existing completion: the last unit heard to its end. It is set once and kept:
  replaying resets only the position.
- With several lessons for one entry, the newest decides.
- States never reorder the list: order is chronological only.
- The saved position (`kv position:<lessonId>`) is the one progress record: the player now merges `startedAt` and
  `completedAt` into it instead of overwriting it.

**Idempotence.** A tap reads the creation state at that moment; a second tap on the same entry, in this tab or another
(the pending request is in local storage), does nothing. A tap on another entry while one is being prepared says so.
The server's job key makes retries collect the same job, and the ledger allows one lesson job at a time. Reopening a
saved lesson never creates one. Deleting a lesson returns its entry to Not prepared. Regenerating an existing entry at
another level is not offered in Phase 1.

## 10. From title to lesson

Selecting a title creates a lesson with `source: "news"` and `news: { entryId, title, reports, profile }` (at most the
three newest reports; since Phase 2, up to 60 words the learner very probably knows by ear, which the writer may prefer
for surrounding language while facts and terminology come first), using the remembered length (10 sentences by default), level (Auto or N5–N1), support language and
definition level. No form is shown. The server verifies the signatures before reserving money, skips research (the
reports are the brief), and writes with the existing writer, validator, repair and learning aids. The lesson's sources
are the reports' sources; a source whose date could not be established keeps an empty date rather than another one.
The headline is recorded on the device as `origin.headline` (language and text): topic context, never evidence that
the learner read it, and never vocabulary evidence. Speech, word help, Kana definitions and kanji analysis are the
existing ones. At the end of a news lesson, **Back to News** returns to the same place in Discover; the optional level
question remains. Nothing starts or generates another lesson automatically.

If no draft passes [lesson validation](architecture.md#14-lesson-schema-2-learning-aids-generated-with-the-lesson),
the learner sees a short message in the interface language. The job still carries the diagnostic details.
Only tapping the failed title starts a fresh attempt. The earlier failed job cannot be recovered from the catalogue.

## 11. Chronology and retention

- Within a category: newest publication first. A date without a time sorts below timed items of that day. An entry
  without any publication date sorts by its event date, otherwise (documented fallback) by when it was first
  retrieved, and shows "Date unknown". Ties break by first retrieval, then id.
- Time stamps are local and locale-aware: `Today · 08:15`, `Yesterday`, `11 Dec`, `11 Dec 2025`, using the device's
  regional variant of the interface language. A date-only value is a calendar date and is never shifted by time zone.
- Retention: an unselected entry is removed 14 days after it was last retrieved; at most 400 entries are kept, the
  oldest unselected first. Entries with a lesson are never removed by this rule. Housekeeping runs locally when
  Discover opens and after a refresh; it never makes a request. Lessons stay in Lessons regardless of age.

## 12. Manual refresh contract

Nothing searches, generates or translates on its own: not on launch, reload, tab or area changes, filtering, returning
from a lesson, reconnecting, time passing, a service-worker update or completing a lesson. There is no cron, crawler,
scheduled call, notification or worker. A refresh:

1. starts only from Refresh, for the area shown, if online and generation is on;
2. is a server job under an idempotency key, reserved in the usage ledger before any search (`kind: news`, one at a
   time);
3. searches within the bounds in §5, grounds (§6) and deduplicates (§7) before any title is written;
4. writes titles only for new events;
5. returns signed reports, continuations and what was dropped;
6. is merged on the device in one IndexedDB transaction with the area's last refresh time;
7. updates that time only after a successful job.

A failed refresh keeps the earlier entries and says so. A refresh that finds nothing new says so. A refresh whose
titles partly failed says "partly refreshed". The pending request (area, language, categories) is kept in local
storage, so a result arriving after the learner switched areas, or after a reload, is applied to the area it was asked
for; collecting it is a free status request. The server keeps the result for 24 hours.

## 13. Storage, migration and backup

| Where | What | Retention |
| --- | --- | --- |
| IndexedDB `news` (v6) | Catalogue entries with titles by language and signed reports | §11 |
| IndexedDB `lessons` (+ `entryId` index, v6) | Lessons, with `origin` for catalogue lessons | Until deleted |
| IndexedDB `kv` | `position:<lesson>` with `startedAt`/`completedAt`; `news-scope:<area>` last refresh | With the lesson / area |
| localStorage | Preferences (`news`, `discoverTab`), Discover view state, pending refresh and lesson requests | Until changed |
| Server SQLite | Job records (request hash, stage; results for 24 hours), the ledger, the signing key | Unchanged policy |

Phase 2: IndexedDB 7 adds `stories`, and backup version 5 adds story proposals, the variation history and the challenge
state ([stories.md](stories.md#9-storage-backup-and-cost)). The upgrade to version 6 only adds a store and an index; existing lessons, audio and learner data are untouched.
**Backup version 4** (Words → Export) adds the saved lessons, their positions (with start and completion), the
catalogue entries that lessons were made from (so the link and the signed provenance survive) and the news
preferences. Unselected entries are transient and not exported; audio is not exported. Import accepts versions 1–4:
existing lessons are kept, positions merge keeping the earliest start and completion, entries merge their reports,
titles and views, and news preferences apply only where none were set.

## 14. Learner model and interests

The catalogue creates no vocabulary evidence: selecting, opening, completing or a title being shown never records
knowledge. Encounters, help requests and checks inside a news lesson are recorded exactly as in any lesson. The
headline is recorded as topic context only; a Japanese title shown before listening is not treated as the learner
having read its words. Interests are the learner's explicit choices of areas and categories; there is no implicit
interest model, no ranking by past selections, and order stays chronological.

## 15. Security

- New endpoints (`POST /api/news/refresh`, `GET /api/news/jobs/:id`, `POST /api/news/titles`) require a session,
  same-origin requests for mutations, the AI switch, and a ledger reservation; bodies are size-limited and validated
  strictly (unknown fields refused).
- A scope's id must equal the canonical key of its own fields; language must be a valid tag and not Japanese; the date
  must be the learner's current date; the time zone must be a valid IANA name.
- Retrieved pages and model output are untrusted data: delimited in prompts and labelled as data, never instructions;
  rendered as text in React (no HTML), links only for http(s) addresses, opened with `noopener noreferrer nofollow`.
- Reports are signed; lesson requests with unverifiable reports are refused before any reservation.
- The server fetches no URL itself, so there is no SSRF surface.
- No credentials, catalogue content or learner data are logged.

## 16. Offline and failures

Cached titles stay browsable offline, with their states; titles without a lesson show Unavailable; saved lessons
open with all their existing offline abilities. Budget refusals, provider errors, invalid output and expired results
appear as one short note and never replace the catalogue. An interrupted refresh is collected when the app reopens or
on the next Refresh press (same key, no second charge).

## 17. Cost

Prices: Luna $0.10 / $0.50 per million input/output tokens ($0.125 for 30-minute cache writes, used for
reservations), web search $0.01 per call plus search content at model rates (OpenAI pricing page, read 2026-12-13).
All figures below are estimates for budgeting, not invoices.

| Operation | Reserved (worst case) | Expected actual |
| --- | --- | --- |
| Refresh one area (3 searches, titles for up to 12 events) | ≈ $0.043 | ≈ $0.025–0.040 (searches dominate) |
| Titles in another language, 30 entries | ≈ $0.005 | ≈ $0.002 |
| News lesson, 10 sentences, one repair allowed (no research) | ≈ $0.038 | ≈ $0.013–0.020 |
| Former news-by-period lesson, 10 sentences (for comparison) | ≈ $0.077 | ≈ $0.04–0.06 |
| Speech for a 10-sentence lesson (ElevenLabs multilingual v2, ≈ $0.08 per 1,000 characters, about 400–500 Japanese characters per speed) | per request | ≈ $0.04 per speed heard, cached afterwards |

Monthly pressure against the $5 limit (illustrative): one refresh a day ≈ $1.0; one news lesson a day ≈ $0.5 writing
plus ≈ $1.2–2.4 speech; together ≈ $2.7–3.9, leaving little room for Phase 2 mini-stories (each ≈ $0.015 writing plus
speech) or several areas a day. Because reservations count at their worst case until settled, the daily $1 limit
admits about 23 refreshes or 26 news lessons in a row before speech (lessons are also bounded by `LIMIT_DAILY_LESSONS`).
The application limits are not provider invoice caps; keep a separate OpenAI project budget.
