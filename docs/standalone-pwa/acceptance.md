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

## Learning flow

- [ ] Create a lesson with one tap from the library (*This week*). Note how long generation takes.
- [ ] The first phrase plays on *Play*; *Next* moves and plays; *Previous* returns; *Very slow* and *Sentence* work.
- [ ] Tapping a word shows its meaning; with Furigana or Romaji, the reading appears above the word and nothing moves.
- [ ] Switching Phrase/Sentence keeps the position and never starts audio. Changing any display setting never starts
      audio.
- [ ] Written and spoken translations work separately and only on request.
- [ ] Rapid tapping of *Next* never overlaps audio and never skips more than one phrase per tap.
- [ ] Hidden, Reveal, Highlight and Full text modes behave as described.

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
