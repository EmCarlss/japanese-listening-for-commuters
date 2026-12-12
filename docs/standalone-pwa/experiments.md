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

## 11. Obscuring the sentence while listening (listening-first phase, 2026-12-12)

- **Problem.** The learner should perceive the sentence's length, word positions, boundaries and the progress of
  speech without being able to read it, and switching to reading must not move anything.
- **Alternatives.** Hiding the text entirely (the previous *Hidden* mode); blurred glyphs (`text-shadow` on transparent
  text); word-shaped silhouettes; abstract placeholders sized by character count.
- **Change.** Both remaining candidates draw the real glyphs transparent, so every word is exactly where reading will
  put it. Rendered side by side at iPhone size, light and dark.
- **Result.** Silhouettes are the default: they show word boundaries and leak no glyph shapes. The blur, even at
  0.42 em, leaves simple kana guessable, shows the kanji/kana density pattern and loses word boundaries; it remains an
  opt-in display setting. Silhouette contrast was raised after the first dark-mode screenshots (quiet phrases were
  nearly invisible).

## 12. Silhouettes ran together (found in screenshots)

- **Problem.** Japanese has no spaces, so word backgrounds touched and a phrase looked like one bar.
- **Change.** The silhouette is a `::before` inset by 0.07 em on each side (and vertically), leaving a visible gap
  between words without changing any glyph position.

## 13. A line began with 、 (found in screenshots)

- **Problem.** `長く続いた金融緩和を見直し、` broke before its comma when the phrase was wider than the line.
- **Change.** Closing punctuation is glued to the word before it (and opening punctuation to the word after) in a
  `nowrap` group. Pure presentation of the token order.

## 14. The explanation covered the sentence (found in screenshots)

- **Problem.** With the whole sentence on screen, the explanation card overlaid the last lines of long sentences.
- **Alternatives.** Push the sentence up when the card opens (movement); place the card above the sentence (the
  card would jump with the selected word); shrink the card.
- **Change.** A constant reserve below the sentence holds the card, the beats and the translation, so the sentence
  never moves when any of them appears. The card was made compact (its actions moved to its top corner). On screens too
  short for a long sentence, the stage scrolls the selected word clear of the card. Revealing the sentence translation
  closes a word's card, since they share the reserve.
- **Result.** At the installed app's usable height on an iPhone 14 Pro (393 × 759 pt: 852 pt less the safe areas,
  simulated in WebKit, not a device) a four-line sentence and an open card fit without overlap. In Playwright's shorter
  660 pt Safari-with-toolbars viewport, the last line needs a scroll while a card is open.
- **Also found.** A fading box-shadow ring on an inline word left a sliver unrepainted in WebKit; the ring no longer
  transitions.

## 15. Readings spread their kanji apart in explanations

- **Problem.** Native ruby distributes a base when its reading is wider (中 央 for ちゅうおう).
- **Change.** `ruby-align: center` in explanations: the kanji stay together and the reading overhangs symmetrically.

## 16. Measuring layout stability honestly

- **Problem.** The first WebKit run reported moved words after readings appeared. The words had not moved: the stage
  had scrolled to keep the selected word clear of the card, which changes viewport coordinates.
- **Change.** The test compares every word's box relative to the sentence, and the sentence's size, before and after:
  listening to reading, four readings revealed, a translation revealed, back to listening.
- **Result.** Identical in Chromium and WebKit.

## 17. Keeping installed clients' offline audio

- **Problem.** Adding the units form to the catalog version would have changed it for every installed client, which
  would then look up its saved audio under new identities and report it as not downloaded until reconnecting.
- **Change.** The units form is part of the request's own key (absent forms add nothing to existing keys) but not of
  the catalog version. Whoever changes a unit-form preset must change the version deliberately (noted in the code).

## 18. Desktop and tablet refinements (found in screenshots)

- The library's own Words and Settings buttons duplicated the rail on desktop: hidden there.
- On a tall tablet the explanation sat far below the sentence: on tall portrait screens the sentence now rests just
  above the reserve.
- "Listen again" did not fit half of the stage switch: the switch keeps "Listen" and the cycle indicator above the
  sentence names the step.
- The library's Continue card previewed the next sentence in Japanese, revealing it before listening: it now shows
  the lesson's topic instead.

## 19. Responsiveness of the learning interactions

Measured with `npm run perf` (learning interactions test): headless Playwright engines on the development Mac, mock
voice. **Not an iPhone.** Paint measurements wait for the DOM change and two animation frames.

| Metric (median / p95) | Chromium (Pixel 7 profile) | WebKit (iPhone 14 Pro profile) | Target |
| --- | --- | --- | --- |
| Listen ↔ read switch → painted | 14 / 16 ms | 24 / 41 ms | ≈100 ms |
| First tap → furigana and Japanese definition painted | 10 / 24 ms | 19 / 49 ms | ≈100 ms |
| Second tap → translation painted | 25 / 26 ms | 50 / 67 ms | ≈100 ms |
| Difficult word stored in IndexedDB | 2 / 7 ms | 4 / 9 ms | – |
| Cached word articulation: tap → first sound scheduled | 1 / 1 ms | 3 / 6 ms | ≈100 ms incl. output |
| Highlight lag behind the audio clock | 6 / 11 ms | 11 / 20 ms | under one word |
| Tap → next frame (navigation, unchanged) | 12 / 13 ms | 29 / 36 ms | ≈100 ms |
| Cached sentence: tap → audio scheduled (unchanged) | 1 / 2 ms | 2 / 4 ms | ≈100 ms incl. output |

The first articulation of a word with a real voice is not measured: it depends on generating up to one short
recording per mora (at most two at a time). Later plays are cached, and the mora inventory is shared by every word.

## 20. Phase 3, milestone A: speech normalization and word help while listening

**Normalizer trials before writing the tests.** A first version removed `%`, because `%` is Unicode punctuation and
unknown punctuation was removed. Marks that are read as words (`% ‰ # & @ ′ ″ §`) are now always kept. It also put a
pause after a closing parenthesis (`日本銀行（日銀）、は`), which is not how the text is read aloud. A parenthetical now
gets a pause before it and none after it. A third trial dropped slashes from dates in isolated words. A slash between
digits or Latin letters is now always kept.

**The card clipped its definition (found in screenshots).** On an iPhone in dark appearance, the listening card with
both the definition and the meaning open was taller than the reserve below the sentence. The second line of the
definition was cut off with no sign it could scroll. The aid buttons became 6 px shorter, and while the definition or
meaning is open the reserve grows (252 px; 224 px on short screens; unchanged on desktop, where the card is a column).
The stage scrolls again so the selected word stays above the card.

**The word pair's grouping.** The first version drew an outline around the Slow word and Spell discs. On phones it read
as a stray arc. It became a thin rule above both discs, interrupted by the target's name.

**A bug caught end to end.** After *Hide word*, the word stayed readable while its definition or meaning was open,
because the sentence was told about the peek rather than about the written form. Only `peek.written` now reveals the
word. The test that found it checks that exactly one word, and no punctuation, is ever readable.

| Metric (median / p95), headless, mock voice, not an iPhone | Chromium | WebKit |
| --- | --- | --- |
| *Show word* while listening → painted | 22 / 25 ms | 38 / 40 ms |
| Cached Slow word: tap → first sound scheduled | 1 / 1 ms | 2 / 4 ms |
| Cached Spell: tap → first sound scheduled | 1 / 1 ms | 3 / 4 ms |
| Listen ↔ read switch → painted (unchanged) | 14 / 15 ms | 22 / 29 ms |
| First tap in reading → furigana and definition painted (unchanged) | 11 / 25 ms | 21 / 49 ms |

## 21. Phase 3, milestone B: the learner model

**Removing a word did not remove it (found end to end).** After the learner removed a word from the collection, it
stayed in the Difficult list: its evidence still said "possible difficulty". Removal now records `dismissedAt`, and
observations made before that moment stop counting. Reviews still count, and so do later observations.

**A kanji reading test was wrong, not the code.** A test expected 金 read がね to be classified as a sound change.
KANJIDIC2 lists the suffix form `-がね` as a kun reading, so "kun" is correct. The test now uses 日 read にっ (日本)
as the sound-change example.

**Kanji panel layout (found in screenshots).** The radical number wrapped onto its own line, and the note about missing
etymology appeared in body-size type. Both were fixed. KRADFILE's stand-in characters (艾 for the grass element) were
mapped to Unicode radical forms using the table in KRADFILE's own header. WebKit on macOS renders them, including the
Extension B forms (𠆢, 𠂉). Rendering on iOS is to be checked on the device.

**Migration tested on a real database.** An end-to-end test creates a version 2 IndexedDB with one old record, then
opens the app. It checks the lexeme, the legacy totals, the removed `vocabulary` store and that no evidence event was
created.

## 22. Phase 3, milestone C: review and practice material

**The cost section was first written from a mental estimate, and it was wrong.** The generator's own estimator gives
worst-case reservations of $0.74 for a 10-sentence topic lesson and $0.80 for a practice story with 20 review words,
both with one repair. The earlier figure was $0.11 for writing alone. `practice.md` now quotes the computed values.

**Screenshots found two problems.** The answer repeated the word already shown above it, so the written form now
appears in the answer only for listening activities. The practice word list had no inner padding, and its hint used
body-size type. A general `.hint` style was added; there was none.

**The library's review entry shared the `.words-card` class**, so two elements matched the screenshot script's selector.
The entry now has its own class and shares the styles through the selector list.

## 23. Phase 3, milestone D: images and outcomes

**An image with zero height (found end to end).** The figure had `overflow: hidden` for its rounded corners. In the
stage's grid, an item that clips has an automatic minimum height of zero, and on a short screen the row shrank to
nothing: the image was in the DOM but invisible. The corners moved to the image itself, and the figure no longer clips.

**A race (found by WebKit).** The comparison's assignment of sentences is computed asynchronously (a hash per
sentence). An image could be shown, and recorded as shown, before the assignment said it should be withheld. Nothing
is now shown or recorded until the assignment is known.

**A test bug, not an app bug.** The comparison test read "the last event" from IndexedDB. Events are keyed by random
UUIDs, so their order is arbitrary. The test now sorts by time.

**The image was scrolled out of view (found in screenshots).** The stage kept its scroll position from the previous
sentence. Each new sentence now starts the stage at the top, and the image is at most 20% of the screen's height on
phones.

