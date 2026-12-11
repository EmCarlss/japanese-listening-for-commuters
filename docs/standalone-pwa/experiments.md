# Experiment and iteration log

A lightweight record of the design, implementation and measurement cycles behind the standalone app, newest last.
Each entry: the problem, the baseline, the alternatives, the change, the result and what remains.

## 1. Server runtime without a build step

- **Problem.** A server build adds tooling and a second artifact to deploy.
- **Alternatives.** esbuild bundle; `tsx` at runtime; Node's own type stripping.
- **Change.** Run `server/main.ts` directly with `--experimental-strip-types --experimental-sqlite`, using only
  erasable TypeScript syntax (enforced by `erasableSyntaxOnly`).
- **Result.** Verified on Node 22.12.0 and 24.22.3 (both flags accepted on both). No server build, no runtime loader.
- **Remaining.** The flags print experimental warnings, silenced with `--disable-warning=ExperimentalWarning`.

## 2. Reading aids without layout movement or uneven spacing

- **Problem.** The plugin reserved each word's width for its widest guide, so words sat apart with visible gaps even
  with no guide shown, which is unnatural for Japanese.
- **Change.** Annotations are absolutely positioned in the half-leading that a line height of 2.15–2.25 reserves above
  the text. Furigana is placed over the kanji segment its reading belongs to.
- **Result.** Words keep natural spacing; an end-to-end test confirms that the text's bounding box is identical
  before, during and after a guide is shown, in Chromium and WebKit.
- **Remaining.** A very wide romaji over a very short word near a screen edge could overflow horizontally; not seen in
  the authored material.

## 3. The meaning card moved the text (found in screenshots)

- **Problem.** Tapping a word inserted the meaning card below the stage, shrinking it, so the vertically centred
  Japanese jumped about 70 points upwards.
- **First change.** A fixed 132-point region below the stage held the status line, with the card overlaying it. No
  movement, but screenshots of sentence mode then showed a long sentence's translation clipped above an empty region.
- **Final change.** The card overlays the lower stage itself; a static bottom inset keeps short phrases slightly above
  the geometric centre; long content starts at the top (`align-content: safe center`) and fades at the scroll edge.
- **Result.** No movement (same bounding-box test, both engines); in phrase mode the card sits in the free space below
  the phrase, and in sentence mode the full sentence and translation fit on an iPhone 14 Pro screen.

## 4. Text overflowing its card while highlighted (WebKit and Chromium)

- **Problem.** In the lab, the sentence card overflowed the screen while a word was highlighted.
- **Investigation.** Measured in WebKit: the paragraph's min-content width jumped from 315 to 522 px during playback.
  Toggling the spoken-state attributes by hand did not reproduce it; the cause was the absolutely positioned
  `::after` underline on a word inside a `nowrap` span, combined with grid items' automatic minimum width.
- **Change.** Text grids use `minmax(0, 1fr)` columns; the underline is a real `text-decoration`.
- **Result.** No overflow in either engine. The same latent problem in the player's sentence mode was fixed with it.

## 5. Rapid presses collapsed into one step

- **Problem.** An end-to-end test pressing *Next* six times within one task advanced only one phrase: each press read
  the position from the last render, and React had not rendered between presses.
- **Change.** Each press advances a ref immediately, before dispatching the state change.
- **Result.** Six presses move six phrases (end-to-end test, both engines). Presses still supersede playback, so only
  the last phrase plays; the controller's unit tests prove that late-arriving audio for an earlier press never starts.

## 6. The service worker did not run (found by the offline test)

- **Problem.** The offline test timed out waiting for the service worker. Registration failed with "script evaluation
  failed": the build replaced the first occurrence of each placeholder, which was in a comment, leaving
  `const PRECACHE = __PRECACHE__;` undefined.
- **Change.** The build replaces the declarations exactly and fails if any placeholder survives.
- **Result.** The offline test passes in Chromium: after a reload with the network off, the lesson opens from
  IndexedDB and previously played audio plays.

## 7. Restoring the previous session

- **Problem.** The first version restored any last screen on a cold start, including Settings.
- **Change.** Only an open lesson is restored, at its saved position and mode; a direct load of any page records
  where the app is.
- **Result.** End-to-end test: after reopening, the player shows the same phrase.

## 8. Japanese line breaking in sentence mode

- **Problem.** Lines could start with a particle (を), breaking meaningful units for a learner.
- **Alternatives.** Chrome-only `word-break: auto-phrase`; a client-side segmenter (a heuristic, which the project
  avoids); the model's own phrase boundaries.
- **Change.** `word-break: keep-all` with `<wbr>` after each phrase, so lines break at the model's phrase boundaries and
  fall back to word boundaries only when one phrase is wider than the line.
- **Remaining.** Visual review with long real lessons.

## 9. Responsiveness baseline

Measured with `npm run perf`: headless Playwright engines on the development Mac, mock voice. **Not an iPhone.**

| Metric | Chromium (Pixel 7 profile) | WebKit (iPhone 14 Pro profile) | Target |
| --- | --- | --- | --- |
| First contentful paint (warm, local) | 20 ms | 31 ms | – |
| Tap → next frame painted (median / p95) | 13 / 13 ms | 29 / 31 ms | ≈100 ms |
| Mode switch → painted (median) | 11 ms | 19 ms | ≈100 ms |
| Cached tap → audio scheduled (median / p95) | 1 / 2 ms | 2 / 3 ms | ≈100 ms incl. output |
| Reported output latency | 32 ms | 16 ms | – |
| Decode a 532 kB sentence WAV (median) | 16 ms | 6 ms | – |

- The paint measurement waits two animation frames, so its floor is one to two frame intervals; the app's own work is
  well under one frame.
- Cached playback stays far inside the target because decoded buffers are kept in memory (about four minutes) and the
  current and next sentences are prefetched and decoded ahead.
- **Remaining.** Repeat on the iPhone 14 Pro with real voices, including MP3 decoding and Bluetooth output (excluded by
  definition). The lab's *Responsiveness on this device* panel shows the same metrics on the device itself.

## 10. Open experiments that need real providers or a device

- Generated slow speech against pitch-preserving playback rate (lab, blinded rounds).
- Phrase cuts from sentence recordings against separately generated phrases, especially at cut points.
- ElevenLabs timing accuracy for Japanese, and whether `alignment.characters` reproduce kanji input exactly.
- Gemini text fidelity under style instructions (lab transcription).
- Lesson quality across economics, science, technology, history and international news (Milestone B evaluation).
- Lock-screen behaviour of the HTML audio engine and Media Session controls on iOS.
