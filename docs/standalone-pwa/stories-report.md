# Phase 2 report: mini-stories, individual lexical challenge, and deployment readiness

Branch `discover-content`, continuing Phase 1 (`ef43515`). Not deployed and not merged; Phases 1 and 2 are meant to be
reviewed and deployed together. No paid provider call was made: every test used mock providers. Design:
[stories.md](stories.md) (Phase 2) and [discover.md](discover.md) (Phase 1, shared catalogue). Phase 1 report:
[discover-report.md](discover-report.md). Index of all documentation: [README.md](README.md).

## 1. Status

Kinds of verification: **automated** (Vitest unit and server tests; Playwright in Chromium as Pixel 7 and WebKit as
iPhone 14 Pro against the real server with mock providers), **synthetic** (generated data with a known truth),
**real-source / real-provider** (real news or OpenAI output), **learner** (the real learner's use).

| Capability | Implemented | Automated | Synthetic | Real provider | Learner |
| --- | --- | --- | --- | --- | --- |
| Discover with News and Mini-stories tabs, remembered, keyboard-operable | yes | yes | | | |
| News (Phase 1): areas, categories, manual refresh, grounding, dedup, chronology, states | yes | yes | | not verified | not verified |
| Narrative taxonomy (`stories-1`), compatibility rules, seeded sampler with history | yes | yes | yes (30 batches) | | |
| Proposals: one bounded request, ids from the device, validation, partial batches | yes | yes (mock writer) | | not verified | |
| Spoiler-free, varied titles; premise delivered by the story | prompts and checks | structure only | | **not verified** | |
| Story lessons from proposals with current level, target and profile | yes | yes | | not verified | |
| Modality-specific profile (familiar, challenge, avoid) | yes | yes (synthetic profiles) | yes | | not verified |
| Coverage by ear and as reading; type, content, clusters; one bounded revision | yes | yes | | not verified | not verified |
| Target controller 92–98% from 95%, smoothing, level coordination | yes | yes (stability, conflicts, sparse data) | yes | | not verified |
| News familiar-word preference (facts first) | yes | yes (request content) | | not verified | |
| Speakers as metadata, key sentences | yes | yes | | not verified | |
| Storage (IndexedDB 7), backup 5, import 1–5, retention | yes | yes (incl. upgrade from a version-5 database) | | | |
| Budget: proposals and titles reserved and settled; story lessons as lessons | yes | yes | | not verified | |
| Offline: cached proposals browsable, unavailable without a lesson | yes | yes (Chromium) | | | |
| Multi-speaker audio, recurring characters, regenerate at another level | no | | | | |

Nothing about narrative quality, Japanese naturalness, lexical adaptation in real output or learning benefit is
verified. The mock writer produces placeholder proposals and the mock generator reuses authored sentences: tests show
that the right instructions, profiles, checks and decisions happen, not that the result is good.

## 2. Screenshots

[`screenshots/phase7-after`](screenshots/phase7-after): Mini-stories (empty, list with ready, in-progress and new rows,
full page, a genre filter, Japanese titles), a story in the player, the News tab with tabs, and the Phase 1 Discover
screens re-rendered with the tab header; iPhone 14 Pro, 360 px, tablet and desktop, light and dark (144 images). The
state before Mini-stories is [`phase6-after`](screenshots/phase6-after).

Inspected and changed: the metadata line wrapped its state onto a line of its own on narrow phones; it is now one line
that shortens long places with an ellipsis and never wraps the state. Mock places and times were replaced by
realistic ones so that the screenshots show realistic densities. The fiction note is one quiet line.

## 3. What was built

See [stories.md](stories.md) for each part: taxonomy and rules (§2), sampler and its synthetic evaluation (§3),
two-stage generation (§4), profile, budget and instructions (§5), measurement and revision (§6), the target controller
(§7), dialogue and speech (§8), storage and cost (§9). In short:

- 29 dimensions; 14 genres, 28 regions, 11 eras, 39 roles, 12 forms, 18 techniques, 20 themes; rules prevent
  anachronisms, mismatched forms and perspectives, crowded casts and structural overload, never limiting themes.
- Engine against a naive sampler (30 batches of 16): no repeated genre–region–era combination per batch (naive 0.07);
  the largest share of one era in the worst batch 25% (naive 63%); long-run largest genre share 8% (naive 14%); zero
  compatibility violations.
- The profile is computed at selection from both modality estimates: reading-known words are never "familiar" for a
  listening story; prior-only words are never listed.
- After writing, predictions are stored with the lesson, never shown; a revision is advised only for material,
  evidence-backed shortfalls or clusters in key sentences, and replaces the original only if better by explicit rules.

## 4. Regression fixes in this phase

- The mock writer's premises shared most of their words, so the near-duplicate check dropped some (11–16 of 16 kept);
  premises are now built from each specification (16 of 16 over 40 seeds). The check itself was right.
- Story metadata wrapped its state onto a separate line on 360 px screens (CSS).
- Lessons generated before key sentences and speakers existed keep working (both are optional).
- The connection state could miss going offline: it was read at the first render, but the listeners were attached
  afterwards, so an `offline` event in between was lost and Review showed the catalogue's "Offline" instead of
  "Review lessons need a connection". Found by an intermittent WebKit failure of the offline review test in the full
  run (3 of 17 repetitions under load); the state is now read again once the listeners are attached (0 of 37 after).

Phase 1 fixes stand: preference loading (module order), the page widening on phones, the update notice placement,
backup of lessons.

## 5. Tests

| Suite | Result |
| --- | --- |
| Type check (`tsc --noEmit`) | Clean, at each code commit |
| Unit and server (Vitest) | 337 passed (19 files), also at the server commit alone |
| Browser, Chromium and WebKit (`npm run test:e2e`) | Full rerun after the last fixes: 112 passed, 0 failed, 4 skipped (the WebKit copies of the four offline service-worker tests; Playwright controls offline service workers only in Chromium, where they passed). The previous full run had one intermittent WebKit failure, the missed `offline` event (§4) |
| Empty local database (`test/e2e/smoke.spec.ts`, both browsers) | Passed: sign-in, every destination and secondary screen, an unknown lesson; no page or console errors, no paid request; IndexedDB created at version 7 with every store |
| Production mode from a fresh clone (no keys, empty data directory) | Passed: health, shell, `sw.js`, manifest and both data files 200; API 401 without a session; wrong password 401; cross-origin sign-in 403; session cookie `__Host-` with HttpOnly, SameSite=Strict and Secure; every paid endpoint 503 "not configured"; usage zero; restart on existing data; sign-out clears the session; no errors logged |
| Screenshots (`discover-screens`, `stories-screens`) | 16 passed, 144 images |
| Performance and all screenshot projects (`performance-chromium`, `performance-webkit`, `screenshots`, `screenshots-chromium`), rerun after the last fixes | 74 passed; the committed images and measurements were not replaced |
| Diversity measurement (`npm run measure-stories`) | written to measurements/story-diversity.json |
| Clean checkout build | Passed at the last code commit (`git clone`, `npm ci`, `npm run build`, start): health `{"ok":true}`; shell and `sw.js` 200; both data files in `sw.js` served (681,096 and 461,152 bytes); the catalogue reports news and stories; a news refresh accepted; an empty story request refused with 400 |

New in Phase 2: `test/unit/stories.test.ts` (31 tests: sampler reproducibility and variety, history and interest,
genre preference, compatibility rules, premise similarity, proposal validation and id matching, the mock writer,
challenge target bounds, stability, conflicts, sparse data and level coordination, the budget, synthetic profiles
including strong reading with weak listening and prior-only learners, help by modality and exposure not counted as
recall, coverage and cluster diagnostics, repair rules and the better-version rule, story lessons, the writer request
with profile and lexical policy before writing, news familiar words, HTTP endpoints and budget kind, backup version 5),
`test/e2e/stories.spec.ts` (4 scenarios: tab memory and no automatic work, varied suggestions and local filtering,
one story per tap with target, plan, predictions, challenge record and return, offline), `test/e2e/stories-screens.spec.ts`.
Updated: the Discover spec (both tabs, scoped area tabs, version-7 upgrade), the learner-model, learner export and
Phase 1 backup tests (version 5), helpers (the News tab).

## 6. Costs and monthly scenarios

Reservations are computed by the code (Luna; web search $0.01 per call; prices read 2026-12-13); actual costs are
estimates.

| Operation | Reserved | Expected actual |
| --- | --- | --- |
| News refresh, one area | $0.0434 | $0.025–0.040 |
| News lesson, 10 sentences | $0.0385 | $0.013–0.020 |
| Story suggestions, 16 | $0.0085 | ≈ $0.005 |
| Story, 10 sentences | $0.0385 | $0.013–0.020 |
| Story revision (only when advised) | $0.0385 | $0.013–0.020 |
| Titles in another language, 30 | $0.002–0.005 | ≈ $0.002 |
| Speech, 10 sentences, one speed (ElevenLabs, existing) | per request | ≈ $0.04 |

Illustrative month against the $5 limit (estimates): one news refresh a day ($1.0), suggestions twice a week ($0.04),
one lesson a day alternating news and stories ($0.5) with revisions for one story in five ($0.05), speech for every
lesson at one speed ($1.2) → about $2.8; hearing a second speed adds about $1.2 (≈ $4.0). Several areas a day, extra
speeds or replayed uncached speech quickly reach the limit, which then refuses further paid requests until the next
month; nothing is lost.

## 7. Security and privacy

The new endpoints (`POST /api/stories/proposals`, `GET /api/stories/jobs/:id`, `POST /api/stories/titles`) require a
session, same-origin requests, the AI switch and a ledger reservation; bodies are size-limited and strictly validated
against the current taxonomy and its rules. The model's ids are never trusted. Model output is data: delimited in
prompts, rendered as text. The profile sent is at most 60 + 10 + 16 lemmas with readings and short meanings; no
evidence, history, estimates or targets beyond one number. Nothing new is logged.

## 8. Deployment readiness

- **Ready to deploy after review**, as one change with Phase 1: all automated tests pass, the clean checkout builds and
  serves its data files, the server keeps its single service, volume, ledger, limits and authentication; IndexedDB and
  SQLite migrations only add stores, an index and a column.
- **On deployment**: no variable must change. The OpenAI key and Luna models already configured serve research,
  titles, proposals and stories. The first launch upgrades the learner's IndexedDB to version 7 in place.
- **Before relying on it**: run [live-acceptance.md](live-acceptance.md) (≈ $0.40 reserved worst case, likely ≈ $0.20,
  plus speech) and the physical-iPhone items in [acceptance.md](acceptance.md).
- **Rollback**: deploying the previous commit is safe for server data (the job table's extra column is ignored); the
  device's IndexedDB 7 cannot be opened by an older client (browsers do not downgrade), so a rollback would show
  lessons only after the learner exports and reimports, or a forward fix. While the app is an early prototype with one
  learner, keeping local learner data across a deployment or rollback is not a release requirement (owner's decision,
  2026-12-13); clearing the site's data gives a working, empty app. Exporting a backup first is still advisable.
- **Release priorities** (same decision): authentication, startup, core functions and an empty local database. These
  are covered by the production-mode check and the empty-database smoke test in §5.

## 9. Known limitations

- Narrative quality, premise delivery, technique realization, naturalness and annotation quality of real stories are
  unverified; so is spoiler quality of story and news titles.
- The 92–98% band and the help thresholds are hypotheses; predicted coverage is not measured comprehension.
- A new learner gets level-only stories until enough evidence exists (sparse profile).
- Key sentences are the writer's marking, not a verified classification of plot-essential vocabulary.
- One voice for dialogue; recurring protagonists and series are not implemented.
- WebKit breaks Japanese titles between characters.
- Physical iPhone, native-speaker review and the learner's real use remain to be done.
