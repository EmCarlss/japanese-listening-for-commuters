# iOS home-screen web app: capabilities and limits

What an installed PWA can and cannot be expected to do on an iPhone, as far as could be established on 2026-12-11.
Sources are a mix of WebKit documentation and developer reports; anything marked *to verify* needs the manual
acceptance test on a real iPhone.

| Capability | Expectation | Basis |
| --- | --- | --- |
| Install to home screen, standalone display, icon | Works without the Apple Developer Program | Manifest, `apple-touch-icon`, `apple-mobile-web-app-capable` |
| Offline app shell | Works through the service worker | Standard since iOS 11.3 |
| Lessons and audio offline | Stored in IndexedDB; plays without a connection | Implemented and tested offline in Chromium; *to verify on iPhone* |
| Storage quota | Since Safari 17, a standalone web app gets the same quota as the site in Safari | [WebKit storage policy](https://webkit.org/?p=14403) |
| Eviction | The system may evict data under pressure; persistent mode spares it. The app requests persistence after sign-in, and Settings shows whether it was granted | Same post; WebKit grants persistence heuristically, favouring home-screen apps |
| Seven-day cap | Applies to JavaScript-created cookies, not to server-set cookies or IndexedDB for home-screen apps; the session cookie is server-set and HttpOnly | [WebKit bug 237350](https://bugs.webkit.org/show_bug.cgi?id=237350) comment by John Wilander |
| Ringer switch | Web Audio follows the ringer switch unless `navigator.audioSession.type = "playback"` (Safari 17+), which the app sets | WebKit Audio Session API; *to verify* |
| Audio with the screen locked | **Web Audio stops**: the AudioContext is suspended on lock or background. A plain `<audio>` element keeps playing. Use the HTML audio engine for listening with the screen off | [WebKit bug 198277](https://bugs.webkit.org/show_bug.cgi?id=198277) and developer reports, for example [feishin #2769](https://github.com/jeffvli/feishin/issues/2769); *to verify* |
| Lock-screen and headphone controls | Media Session metadata and play, pause, next and previous handlers are set; iOS shows them for media-element playback. Next/previous step through phrases | Developer reports; *to verify* |
| Custom lock-screen widgets | Not available to web apps | Native-only |
| Background playback of a whole lesson | Not designed for: every unit is a separate, learner-triggered playback | Product design |
| Autoplay | Audio starts only from a tap; the engine is unlocked synchronously in the gesture | Safari policy |
| Push notifications | Possible since iOS 16.4 but not used | Not needed |
| Separate cookie jar | A home-screen app has its own storage and cookies, so sign in once inside the installed app | iOS behaviour |

## Consequences for the design

- **Foreground learning** (screen on, tapping through phrases) uses Web Audio by default: lowest latency, exact phrase
  cuts and an exact clock for highlighting.
- **Pocket listening** (screen locked, headphone buttons) needs the HTML audio engine. It is one switch in Settings.
  Phrase cuts in that engine stop on `timeupdate` when animation frames are paused, which can overshoot by up to a
  quarter of a second; for pocket use, separately generated phrases (Settings, *Phrase audio*) avoid cuts entirely.
- Whether to make the engine switch automatic, based on visibility, is a decision for after the iPhone test.
- A Capacitor wrapper would give real background audio and lock-screen control if the product needs them; the client
  and API would carry over unchanged.
