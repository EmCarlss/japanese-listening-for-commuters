# Phase 1 report: Discover, the shared catalogue and personalized news

Branch `discover-content`, based on production `4ccd7c7`. Not deployed and not merged: Phase 2 (mini-stories) builds
on this branch, and both can be reviewed and deployed together. No paid provider call was made; every test used the
mock providers. Design reference: [discover.md](discover.md). Research: [research-discover.md](research-discover.md).

## 1. Status

| | Status |
| --- | --- |
| Discover as home; four destinations; tab bar and rail; deep links kept | Implemented, browser-tested (mock) |
| News / Mini-stories tabs | News implemented; the tab selector appears when Mini-stories become available (Phase 2). Nothing unavailable is shown as a button |
| Geography: home location, extra places, views shown and ordered, canonical identities | Implemented, unit- and browser-tested |
| Categories: seven, hidden, reordered, restored | Implemented, browser-tested |
| Manual refresh of one area: job, reservation, grounding, dedup, titles for new events | Implemented, unit-tested (fake OpenAI responses) and browser-tested (mock researcher) |
| Spoiler-free titles in the support language and Japanese; preparation in another language on request | Implemented; contract tested with mocks. **Semantic spoiler quality not verified** |
| Chronology, honest dates, retention, local housekeeping | Implemented, unit-tested |
| News lesson from a title; seven states; resume; replay keeps completion; deletion; Back to News | Implemented, browser-tested (mock) |
| Idempotent selection, one job for repeated taps | Implemented, browser-tested |
| IndexedDB v6, backup version 4, import of versions 1–4 | Implemented; backup unit-tested; upgrade of a version-5 database with a lesson and position browser-tested |
| Offline catalogue and saved lessons | Browser-tested in Chromium (Playwright controls service-worker offline mode only there) |
| Real news retrieval and title quality with OpenAI | **Not verified** (no paid call authorized); plan in §16 |
| Real learner use; physical iPhone | **Not verified** |

Kinds of verification: *unit-tested* (Vitest, deterministic or with a fake fetch), *browser-tested* (Playwright,
Chromium Pixel 7 and WebKit iPhone 14 Pro, against the real server with mock providers), *mock* (fictional fixtures:
shows the pipeline works, not that real news is good). Nothing is real-source, real-provider or learner verified.

## 2. Before and after

Before: [`screenshots/phase6-before`](screenshots/phase6-before) (home with and without a lesson, full page, settings;
iPhone 14 Pro, 360 px, tablet, desktop; light and dark). The earlier review and creation screens are in
[`phase5-after`](screenshots/phase5-after). The home screen was a dashboard: a large title and motto, a large Continue
card, a mock notice, four large news tiles, a topic tile, the lesson list and a lab link.

After: [`screenshots/phase6-after`](screenshots/phase6-after), 11 screens in the same eight size/theme combinations:
empty Discover, Discover with the four states (not prepared, ready, in progress, completed), full page, Japanese
titles, news settings (places, areas, categories), a local area before and after refresh, Lessons, the end of a news
lesson, and its sources.

Inspected and changed after looking at the renders: the add-place form is collapsed behind one button; the Lessons
Continue card became a compact row; hint text in settings was too large; the separator before a state was doubled;
the tab bar was too transparent over scrolled text; an empty area got a Refresh button within thumb reach; Japanese
titles break between phrases where the browser supports it (`word-break: auto-phrase`; WebKit still breaks between
characters); the selected area chip scrolls into view.

Remaining visual notes: at the end of a news lesson the optional level question and Back to News stack under the
status line, which is functional but busy on a phone; the desktop Discover column is wide (840 px) but plain.

## 3. Geography

Settings → News: country (platform list), region, municipality and town for the home location, which derives three
views; extra countries, regions and towns, each with an optional shown name; areas shown and ordered; categories shown,
ordered and restorable. Identity is the canonical key of the fields (`SE/uppsala län/håbo/bålsta`), so same-named
towns differ and renaming does not change identity. No location is detected; only the name of the area refreshed is
sent. Lookup services were considered and not added (discover.md §4).

## 4. Source strategy and cost

OpenAI web search through the existing Responses client, with `user_location` from the area and local-language
queries; RSS and a hybrid were considered and deferred (discover.md §5). Bounds: one search request (≤ 3 searches),
≤ 12 stories, ≤ 40 known events, one title request for new events. Estimates (discover.md §17): a refresh reserves
≈ $0.043 and should cost ≈ $0.025–0.040; a news lesson reserves ≈ $0.038 and should cost ≈ $0.013–0.020 (no research
step); titles for 30 entries in another language ≈ $0.002–0.005. Daily refreshes and lessons with speech fit the $5
month only with care; numbers are estimates, not invoices.

## 5. Identity and deduplication

Event id from the first verified address; one event per shared address within a refresh; a story continues a known
event on a shared address, or when the model says so and the dates are within three days; otherwise it is new.
Continuations add a report, never a new title. On the device, the same event found in another area merges into the
existing entry, keeping its id, title, category and lessons. Details: discover.md §7.

## 6. Headline policy

Name the specific subject; withhold the outcome; no invented mystery or clickbait; keep context; plain and short. The
title step writes down subject and withheld outcome (internal) with each title. Deterministic checks: length, one
line, script, no address, not a source headline. Events failing them are left out and the refresh says so. Source
headlines appear only behind Show sources in the lesson, with a spoiler note. The lesson states the outcome early.

## 7. Chronology and retention

Newest publication first within each category; dates only (no time) below timed items of the same day; unknown dates
shown as such and ordered by event date or first retrieval (documented fallback). States never reorder. Unselected
entries expire 14 days after their last retrieval; at most 400 are kept; entries with lessons stay; housekeeping is
local.

## 8. Manual refresh contract

Explicit, one area, online, AI on; a job with an idempotency key and a reservation; grounding and dedup before titles;
merged in one transaction with the area's last successful refresh time; failures keep the catalogue; "nothing new"
and "partly refreshed" are said; late results apply to the area requested. Browser tests record every request to the
paid endpoints and assert none on launch, reload, offline/online, area and destination switching, settings changes
and 78 hours of fast-forwarded time (discover.md §12).

## 9. Lesson states

Not prepared, preparing, failed, unavailable, ready, in progress (the saved sentence, e.g. 4/10), completed (kept on
replay), derived from lessons and positions. Started means played, read or moved; opening is not starting. Details and
idempotence: discover.md §9.

## 10. Persistence, migration and backup

IndexedDB 6 adds the `news` store and a lesson index by `origin.entryId`; nothing existing is converted. Positions gain
`startedAt` and `completedAt` (merged, never overwritten). Backup version 4 adds lessons, positions, the entries
lessons were made from and news preferences; versions 1–4 import; merging keeps the earliest start and completion.
Server: one migration adds a `kind` column to the job table; existing rows are lessons and their request hashes are
unchanged. A browser test builds a version-5 database with a lesson and its position before the app first opens it,
then checks that the app upgrades it to version 6 (the `news` store and the `entryId` index exist), that the lesson is
still listed, and that its old position still counts as progress.

**Fixed during this phase:** preferences were read at module start by a function that used constants declared later
in the file; the load threw, fell back to the defaults, and the next change would have overwritten every saved
preference. Found by the existing listening-mode tests; a unit test now loads stored preferences as the app does.

## 11. Learner integration

No vocabulary evidence from selecting, opening, completing or seeing a title. The title shown is recorded on the
lesson as topic context (`origin.headline`), not as exposure. Encounters and help inside news lessons are recorded as
in any lesson. Interests are explicit (areas, categories); order is chronological; no recommendation model. The
existing familiarity profile is not sent with news lessons in Phase 1: the level (Auto or N5–N1) applies, and news
vocabulary is not forced toward review words. Mini-stories will use the profile (Phase 2).

## 12. Security

Authenticated, same-origin, size-limited and strictly validated endpoints; AI switch and ledger on every paid
operation; signed reports verified before reservation; untrusted text delimited in prompts and rendered as text;
links only for http(s), `noopener noreferrer nofollow`; the server fetches no URLs; no secrets or content in logs.

## 13. Offline

Cached titles and their states remain browsable offline; new titles show Unavailable; saved lessons open; Refresh is
disabled. Tested in Chromium.

## 14. Tests

| Suite | Result |
| --- | --- |
| Type check (`tsc --noEmit`) | Clean, at each of the two code commits |
| Unit (Vitest) | 306 passed (18 files); the server commit alone: 304 passed |
| Browser, Chromium and WebKit (`npm run test:e2e`) | 103 passed, 3 skipped (offline tests run in Chromium only), 0 failed; afterwards the Discover spec alone (with one more assertion): 15 passed, 1 skipped |
| Discover screenshots (`npm run screenshots -- discover-screens`) | 8 passed (4 sizes × 2 appearances), 88 images in `screenshots/phase6-after` |
| Clean checkout: `git clone` of the commit, `npm ci`, `npm run build`, start, health, static data | Passed at `c7ce0f1` (the last code commit; the documentation commit after it changes no runtime file): health `{"ok":true}`; shell and `sw.js` 200; the two data files listed in `sw.js` served with 200 (681,096 and 461,152 bytes); catalogue reports the news researcher; a refresh is accepted and reserved as kind `news`. Local Node 22 (Railway uses the declared Node 24) |

New tests: `test/unit/news.test.ts` (addresses and dates, geography, grounding, titles, signatures, refresh sequence,
merging, chronology, retention, stamps, states, news lessons, OpenAI request shape, HTTP, backup),
`test/unit/prefs.test.ts`, `test/e2e/discover.spec.ts` (8 scenarios, including the version-5 upgrade and keyboard
use of the area tabs), `test/e2e/discover-screens.spec.ts`.
Updated: helpers (Discover home, tab navigation, lessons through New lesson), app, adaptive, learner (export version
4), screens, learner-performance and review-screens specs.

Found and fixed by the tests during this phase, besides the preference load (§10): on phones the compact Continue row
placed the lesson topic in an extra grid column, which widened the page and made the browser zoom out, so taps landed
beside the tab bar; and the update notice could cover the Create lesson button. The notice now appears only on the four
destinations, with room left for it. The performance and the older full-flow screenshot projects were updated for the
new navigation but not rerun.

## 15. Known limitations

- Real retrieval, dates, local relevance, dedup and spoiler quality are untested with the real provider.
- Page dates are the research model's reading of retrieved pages, corroborated only when the address contains a date.
- Japanese titles break between characters in WebKit (no `auto-phrase` support there).
- No regeneration of a news lesson at another level from Discover (delete and prepare again works).
- No geographic lookup; places are typed.
- A replaced server database invalidates earlier signed reports (refresh needed).
- One refresh at a time across all areas; one lesson creation at a time.
- Physical iPhone acceptance (tab bar with the home indicator, scroll restoration, Japanese line breaks) is pending.

## 16. Live acceptance plan (not run; needs authorization)

Estimated total about **$0.35** reserved worst case, likely ≈ $0.20, plus speech for one lesson (≈ $0.04 per speed):

1. Settings → News: home Sweden / Uppsala län / Håbo / Bålsta; add Japan.
2. Refresh Global, Sweden, Uppsala län and Bålsta, one at a time (4 × ≤ $0.043). For each: check every row's source
   (Show sources after making a lesson, or the job result) for date correctness, publisher reliability, relevance to the
   area, category, duplicates, and whether each title names the subject without the outcome. Record failures by kind.
3. Refresh Global again: expect "nothing new" or genuine new events and continuations, not duplicates.
4. Make one ten-sentence lesson from one title (≤ $0.038): natural Japanese at the chosen level, facts match the
   sources, outcome stated early, title kept, definitions and readings valid; listen once at slow speed.
5. Switch support language to German and press Prepare titles once (≈ $0.005).
6. Compare reserved and settled costs in Settings → Usage after each step; stop on any error.

Native-speaker review of the Japanese and a physical iPhone pass remain separate from this plan.

## 17. Phase 2 handover

Build on branch `discover-content` at the commit named in the hand-over message. Extend; do not fork:

- **Rows and states:** `src/ui/catalog.tsx` (`CatalogRow`, `StateIndicator`, `ProgressRing`, `stateText`,
  `stateLabel`) and `shared/catalog/state.ts` (`entryState`, `lessonsByEntry`, `LessonOrigin` with kind `story`,
  `LessonPosition`, `LessonSummary`, `CreationView`). Lesson summaries: `lessonSummaries()` in `src/news/catalog.ts`
  reads every lesson with an `origin` through the `entryId` index; filter by kind.
- **Tabs and return:** `DiscoverScreen` in `src/screens/discover.tsx` has `tabs = [news, stories]` with `available`;
  set stories available and render a `StoriesCatalog` beside `NewsCatalog`. `prefs.discoverTab` already persists the
  tab. View state (`jlc:discover`: area, expanded, anchor, scroll) and `openedFromDiscover()` / `wasOpenedFromDiscover()`
  give the return path; extend the view state with a shelf key for stories.
- **Creation:** `createLesson(settings, { origin })` and `creationView()` / `creationBusy()` in
  `src/lesson/creation.ts`; the origin is saved on the lesson. Add `source: "story"` with its own settings field the way
  `news` was added (`shared/lesson/model.ts`, `shared/lesson/settings.ts`, `server/lesson/validate.ts`, prompts,
  generator).
- **Server jobs and budget:** `server/jobs.ts` (`Jobs`, `JobSpec`, kinds); `UsageLedger` kinds (`lesson`, `news`, …);
  the `reserved()` helper in `server/app.ts` for synchronous calls. A story-proposal refresh would be a new job kind.
- **Learner profile:** the compact familiar/avoid lists for review material are built inline in `prepareReview()` in
  `src/learner/review-lesson.ts` and sent as `PracticeSettings.profile`; extract that block into a function rather
  than duplicating it for the mini-story lexical policy (92–98%, initially 95%). `lessonFamiliarity()` and
  `revisionAdvice()` measure a written lesson against the goal.
- **Local data:** IndexedDB version 6 (`news` store, `lessons.entryId` index). Add a `stories` store (or a kind field)
  in version 7; extend backup version 4 the same way linked news entries are exported.
- **Tests to extend:** `test/unit/news.test.ts` (state, merge, backup patterns), `test/e2e/discover.spec.ts`
  (paid-request recorder, states, return), `test/e2e/discover-screens.spec.ts`.
