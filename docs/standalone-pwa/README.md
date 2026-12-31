# Japanese Listening (standalone PWA): documentation index

The maintained reference for the app in `pwa/`. Read this page first: it says which document is authoritative for
what, so a new requirement can refer to these instead of restating them. When code and a document disagree, the code
and its tests are the fact and the document must be corrected. Principles that bind all work are in the repository's
`AGENTS.md` (engineering principles 4.1–4.17 and the product-owner decisions, newest last).

## Product and design

| Topic | Document | Status |
| --- | --- | --- |
| Overall architecture, numbered decisions 1–40 | [architecture.md](architecture.md) | maintained |
| Lesson validation, recovery and diagnostics | [lesson-repair.md](lesson-repair.md) | maintained |
| Discover, navigation, the shared catalogue, news (Phase 1) | [discover.md](discover.md) | maintained |
| Mini-stories, the narrative engine, individual lexical challenge (Phase 2) | [stories.md](stories.md) | maintained |
| Player, same-unit repetition, word gestures and learning cycle | [listening-first.md](listening-first.md) | maintained |
| Learner model (lexemes, senses, dimensions, evidence) | [learning-model.md](learning-model.md) | maintained |
| Vocabulary familiarity estimator and lesson coverage | [familiarity.md](familiarity.md) | maintained |
| Language level (N5–N1, Auto) | [difficulty.md](difficulty.md) | maintained |
| Review, FSRS, review lessons | [review.md](review.md), [practice.md](practice.md) | maintained |
| Word articulation, speech normalization | [articulation.md](articulation.md), [speech-normalization.md](speech-normalization.md) | maintained |
| Kanji analysis, images | [kanji.md](kanji.md), [visuals.md](visuals.md) | maintained |
| Kanji reading course, pilot data, scheduling and checks | [kanji-course.md](kanji-course.md) | phase 2, standalone practice |
| iOS installation and audio | [ios-pwa.md](ios-pwa.md) | maintained |
| Providers, models, prices | [provider-research.md](provider-research.md), [production-ai-and-ui.md](production-ai-and-ui.md) | prices re-read 2026-12-13 |

## Research (design rationale, not product copy)

| Topic | Document |
| --- | --- |
| Curiosity, compelling input, autonomy, topic familiarity, coverage, extensive input; Phase 2: coverage thresholds, context, desirable difficulty | [research-discover.md](research-discover.md) |
| Spaced retrieval, estimation of familiarity, evaluation | [research-adaptive-review.md](research-adaptive-review.md) |

## Reports, acceptance and evaluation

| Topic | Document |
| --- | --- |
| Phase 2 report: status, tests, costs, deployment readiness | [stories-report.md](stories-report.md) |
| Phase 1 report and Phase 2 handover | [discover-report.md](discover-report.md) |
| Live acceptance on the deployed app (news and stories, combined) | [live-acceptance.md](live-acceptance.md) |
| Physical-device checklist | [acceptance.md](acceptance.md) |
| Linguistic and learning evaluation methods | [evaluation.md](evaluation.md), [experiments.md](experiments.md), [luna-linguistic-acceptance.md](luna-linguistic-acceptance.md) |
| Earlier phase reports | [adaptive-review.md](adaptive-review.md), [adaptive-learning.md](adaptive-learning.md) |
| Measurements | [measurements/](measurements) |
| Screenshots by phase | [screenshots/](screenshots) (`phase6-*`: Discover; `phase7-after`: Mini-stories) |

## Standing constraints (summary; details in AGENTS.md)

- One Railway service and volume; production autodeploys `standalone-pwa`; develop on another branch and never push to
  `standalone-pwa`, change Railway settings or production variables without the owner's explicit authorization.
- `LIMIT_DAILY_USD=1`, `LIMIT_MONTHLY_USD=5`: never raised. Every paid operation reserves its worst case in the
  SQLite ledger first. No paid provider call without authorization; tests use mock providers.
- Learner data and catalogues live on the device (IndexedDB); the server keeps sessions, the ledger, job records
  (results for a day) and a signing key. No new infrastructure.
- Nothing searches or generates automatically: news refresh, story suggestions, titles and lessons are explicit.
- Testing: real-provider acceptance runs on the deployed app ([live-acceptance.md](live-acceptance.md)); local work uses
  mocks and needs no provider credentials.

## Where things are in the code

| Area | Code |
| --- | --- |
| Shared catalogue states and origins | `pwa/shared/catalog/state.ts`, `pwa/src/ui/catalog.tsx` |
| News | `pwa/shared/news/*`, `pwa/server/news/*`, `pwa/src/news/catalog.ts`, `pwa/src/screens/discover.tsx`, `pwa/src/screens/news-settings.tsx` |
| Stories | `pwa/shared/stories/*`, `pwa/server/stories/*`, `pwa/src/stories/catalog.ts`, `pwa/src/screens/stories.tsx`, `pwa/src/learner/story-lesson.ts` |
| Lexical challenge | `pwa/shared/learner/{challenge,story-coverage,story-profile,coverage,familiarity}.ts`, `pwa/src/learner/estimator.ts` |
| Jobs and budget | `pwa/server/jobs.ts`, `pwa/server/usage/{ledger,pricing}.ts` |
| Lesson generation | `pwa/server/lesson/{generator,prompts,schemas,validate,normalize,patch,diagnostics,jobs}.ts` |
| Storage, backup | `pwa/src/app/db.ts` (IndexedDB 7), `pwa/shared/learner/transfer.ts` (backup 5) |
