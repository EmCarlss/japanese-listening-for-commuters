# Manual acceptance on an iPhone

Automated tests run in Playwright's Chromium and WebKit builds on a Mac. They verify behaviour and layout, but they
cannot hear audio, install the app, lock the screen or exercise iOS audio sessions. These checks need the product
owner on a real iPhone (reference: iPhone 14 Pro). Record the iOS version and results in this file or an issue.

## Setup

1. Deploy the `pwa` service on Railway as described in [the README](../../pwa/README.md), with at least one real voice.
2. Open the service URL in Safari, sign in, then **Share → Add to Home Screen**. Open the app from the home screen and
   sign in again (the installed app has its own cookies).

## Installation and shell

- [ ] The icon, name *Listening* and splash look right; the app opens without the Safari address bar.
- [ ] Safe areas: nothing hides under the Dynamic Island or the home indicator, in light and dark appearance.
- [ ] Rotating or using larger text sizes does not break the player.
- [ ] Settings → Storage shows *Protected from automatic removal* (or tap *Keep*).

## Speech evaluation (Milestone A decision)

In the Speech lab, for each candidate voice (ElevenLabs Multilingual v2, Flash v2.5, v3; Gemini 3.8 Flash):

- [ ] Play every material sentence at natural, slow and very slow. Note pronunciation errors, wrong readings
      (日本銀行 should be にっぽんぎんこう; 30分 さんじゅっぷん), unnatural pitch accent, shortened long vowels, robotic
      pauses inside words.
- [ ] Compare generated *Slow* with *Natural ×0.8*, and *Very slow* with *Natural ×0.65*. Which helps comprehension,
      and which sounds more natural?
- [ ] For voices with timing, play phrases *Cut from sentence* and *Generated separately*. Listen at the cut points.
- [ ] Watch the highlighting while playing: does the red line and the highlighted word stay with the voice?
- [ ] Run at least five blind rounds per speed and export the ratings.
- [ ] Use *Transcribe* on a few samples; note the error rates.
- [ ] Approve one provider, model and voice for production, or none.

## Learning flow (listening first, from 2026-12-12)

- [ ] Create a lesson with one tap from the library (*This week*). Note how long generation takes now that every word
      carries a Japanese definition and a pronunciation.
- [ ] A new sentence opens in **Listen**: word shapes are visible, the text is not. Nothing readable shows through in
      light or dark appearance, at larger text sizes, or when long-pressing a word (no selection, no Look Up).
- [ ] *Play*: the spoken word lights up and stays unreadable. Note whether the highlight keeps pace with the real voice.
- [ ] Tap a hidden word: only that word becomes readable in place, its Kana-only Japanese definition appears, and it
      is spoken slowly and continuously. The sentence stops without overlap; *Continue* resumes from that word. The
      selected ring and the spoken-word highlight look clearly different.
- [ ] Tap a word for slow audio and double-tap it for Spell in all three stages. Check the visible Spell button too.
      Listen for clipped starts, overlapping sound, or an accidental translation. Try adjacent short particles.
- [ ] At 320, 360, 393 and 430 px check Swedish and English in both themes. Play remains centred. The labels fit.
- [ ] Replay stays on the same phrase. Set 2, 3 and 5 total plays, then continuous. Try 1 and 5 second pauses.
      Stop during a pause, change units, interrupt with word help and exit. No stale audio may start afterwards.
- [ ] The selected word's card shows the Kana definition immediately. *Reading* puts furigana above the selected word;
      the support-language meaning remains optional. Close the card or select another word to conceal the previous
      word. Reach all of it with one hand.
- [ ] With a real ElevenLabs voice in phrase mode, listen for punctuation read aloud (for example "ten" after 、, or a
      sound for 「」). Note the provider and model. Repeat with *Always generate phrases* in Settings.
- [ ] *Read* reveals the current unit in place. A word tap gives slow audio, reading and Japanese help.
      Use the meaning button for the translation. A second tap on the word must never show a translation.
- [ ] The upper stage control switches directly between *Listen*, *Read* and *Listen again*. The latter obscures the
      sentence; after listening, *Next* is gently suggested. The lower transport has no separate Listen/Read control.
- [ ] Phrase mode: only the current phrase is emphasized and revealed; moving to the next phrase keeps what was read.
- [ ] Switching Phrase/Sentence in Settings and changing any display setting never starts audio. The playback choice
      survives another lesson and an app restart without changing the current position.
- [ ] Written and spoken translations are offered only in reading, and only on request.
- [ ] Rapid tapping of words, *Slow word*, *Spell*, *Play* and *Next* never overlaps audio, and the last tap wins.
- [ ] *Words* (bookmark icon in the library) lists the words whose meaning was revealed, with their sentences; remove,
      undo, export and import work. Close the app fully and reopen: the words are still there.
- [ ] Rotate to landscape and back during playback: nothing resets.
- [ ] An older lesson (created before this version) still opens, plays, shows furigana and its meanings, and says that
      it has no Japanese explanations.

## Learner model, review and practice (phase 3)

- [ ] After a week of normal use, open *Words*: do the states (possible difficulty, difficult, learning, recalled)
      match your own sense of which words are hard, and in which way (listening, reading, meaning)?
- [ ] *Review* on the iPhone, one-handed: play, show the answer, rate. Every control is reachable with the thumb, and
      nothing of the answer shows before *Show the answer*.
- [ ] Use help before an answer (*Slowly*, *The word slowly*), then answer *Knew it*: the button says "Counts as
      Unsure".
- [ ] During a lesson, after five sentences with words waiting, the quick review is offered once; *Not now* hides it
      for the sitting; *Review* returns to the same place in the lesson.
- [ ] Create a practice story with a real model (counts against the limits). Judge whether it is natural,
      interesting, at the right level and clearly fiction. Compare the reported coverage with what you see; spot-check
      that "used in their meaning" is right.
- [ ] *Compare meanings* with a real model on a word with two genuinely different senses and on one with two
      translations of the same sense.
- [ ] Open a kanji analysis on the iPhone: the components (including ⺡, 𠆢, 𠂉) render, and the attribution line is
      visible.

## Review and level (from 2026-12-13)

- [ ] *Review* on the iPhone, one-handed: the count and **Start review** are the only things asking for attention. The
      button is in thumb reach, and nothing needs reading before starting.
- [ ] Start review with a real model (counts against the limits): the screen says it is writing, and the lesson opens
      by itself. Judge whether the review words appear naturally, whether the rest is familiar, and whether the text
      is at your level and clearly fiction.
- [ ] While listening, nothing shows which words are review words. When reading, the question names one word at a time.
      *No · Partly · Yes* are easy to hit, and *Next* works without answering.
- [ ] Tap a review word while listening, then answer *Yes* when reading: in *Words* its connected-speech review counts
      as assisted, not recalled.
- [ ] The end of a review: one *Done*, no scores. *Back to the lesson* returns to the last sentence.
- [ ] Word exercises: the marked-word task shows an outlined, unreadable word. The three answers fit a 360 px screen.
- [ ] Offline: Review says lessons need a connection and offers word exercises, which work.
- [ ] New lesson: the level control fits one row. *Auto* shows "Now about …". The level is remembered, and speech speed
      does not change with it. Create the same topic at N4 and at N1 with a real model and judge whether the N4
      version simplifies the language without dropping the ideas or replacing kanji with hiragana.
- [ ] After an adaptive lesson, *Too hard* lowers the level by half a step (*Speech lab → Learner model*).
- [ ] After a review, *Speech lab → Learner model*: counts and storage look plausible, and the model is "baseline
      only" or "shadow mode" (it should not be active before hundreds of outcomes).
- [ ] After the update installs, your existing words, reviews and lessons are all still there (IndexedDB version 5).

## Discover and news (from 2026-12-13, physical iPhone)

- [ ] The app opens on Discover. The tab bar sits above the home indicator and every tab is reachable with one thumb.
- [ ] Nothing is fetched on opening, switching areas, returning from a lesson or reconnecting: Settings → Usage shows
      no new news or lesson entry until Refresh or a title is pressed.
- [ ] Settings → News: home country, region, municipality and town; one extra country. The areas appear in order and
      scroll sideways; the chosen one stays in view.
- [ ] Refresh one area: titles name the subject and do not give the outcome away; dates and local relevance are right
      (check against Show sources after making a lesson). Note every title that spoils or misleads.
- [ ] Tap a title: one lesson is prepared; tapping twice does not prepare two. Ready, in progress (sentence) and
      completed appear as expected; replay keeps Completed.
- [ ] Back from a lesson returns to the same area, the same expanded categories and the same row.
- [ ] Japanese titles: readable, wrapped sensibly (iOS Safari may break between characters).
- [ ] Flight mode: the cached news is browsable, titles without a lesson say Unavailable, ready lessons open.

## Mini-stories (from 2026-12-13, physical iPhone)

- [ ] Both Discover tabs reachable with one thumb; the chosen tab is remembered after closing the app.
- [ ] New suggestions writes a batch once; the genre filter and the title language change nothing in Usage.
- [ ] A story opens in the player labelled Fiction; who speaks in a dialogue is clear by ear; speaker names appear only
      when reading.
- [ ] Back to Mini-stories returns to the same row; Completed stays after replay.
- Content quality and lexical adaptation: [live-acceptance.md](live-acceptance.md), Parts B and C.

## Images (only after an image provider is authorized)

- [ ] With the mock (development only): images appear on the first listening of planned sentences, captioned, and
      disappear after *Read*. *Show image* and *Hide image* work one-handed. A long sentence with an image still lets
      you reach every word.
- [ ] With a real provider: are the images relevant, calm and free of text? Do they reveal words you are meant to
      hear? Are news illustrations clearly not photographs of the event?

## Punctuation in speech (per provider and model)

Follow [speech-normalization.md](speech-normalization.md#speech-lab-punctuation-experiments):

- [ ] In the Speech lab → *Punctuation*, for each configured provider and model, hear every item *As written* and
      *Normalized* (and *Cut from sentence* for phrases). Mark whether punctuation was spoken and rate naturalness.
- [ ] Record whether Eleven v4 Turbo returns timing (the lab's alignment inspector shows it). Without timing, phrases
      are always generated on their own and highlighting is unavailable.
- [ ] Export the ratings and keep them with the decision.

## Word articulation (native-speaker evaluation, required before approval)

Follow the protocol in [articulation.md](articulation.md#evaluation-protocol-required-before-approval). In short:

- [ ] In the Speech lab → *Word articulation*, rate all six variants blind for each candidate voice on at least
      政策金利, 日本銀行, 30分, は, エネルギー, 示しました, 研究 and 個人情報.
- [ ] A native speaker rates at least the two best variants (check *Rated by a native speaker*). Export the ratings.
- [ ] Listen for a spoken っ or glottal stop instead of silence, ー read as a dash or swallowed, ン distorted, は as "ha",
      clicks at clip edges, and whole words cut too short or with a neighbour.
- [ ] Approve one technique, unit policy and pause pair (and record it in articulation.md), or none.
- [ ] Note the first-play delay of a new word with a real voice, and of the same word the second time.

## Japanese explanations (native-speaker or teacher review)

- [ ] On a few real lessons at each learner level, check that definitions are correct for the context, clearly easier
      than the word, not circular, and readable at the chosen level; that every kanji has the right reading; and that
      particles are explained in plain words.
- [ ] Check contextual pronunciations (ー for long vowels, は as ワ, numbers) on the same lessons.

## Audio on iOS

- [ ] With the ringer switch on silent, audio still plays (Audio Session `playback`).
- [ ] Settings → Responsiveness in the lab: note the cached tap-to-start median and p95.
- [ ] Web Audio engine: lock the screen during a sentence. (Expected: audio stops.)
- [ ] HTML audio engine: lock the screen during a sentence. Does it continue? Do the lock-screen and headphone
      next/previous controls step through phrases?
- [ ] AirPods or other Bluetooth output: is the start delay acceptable?

## Offline and restore

- [ ] Play part of a lesson, enable flight mode, close the app fully, reopen it: the same lesson and position appear,
      and played audio replays. Unplayed audio says it is not on the device.
- [ ] After an update is deployed, the app offers *Update* on the library screen and never reloads mid-lesson.

## Security and cost

- [ ] A private browser window cannot reach any lesson or API without the password.
- [ ] Settings shows today's and this month's costs after real use, and they match the providers' dashboards roughly.
- [ ] Turning off *AI generation* blocks new lessons and new audio, while saved lessons and cached audio still play.
