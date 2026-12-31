# Kanji analysis: data, licensing and limits

Status on 2026-12-12: **implemented with bundled reference data. No language model is involved.** Code:
`pwa/scripts/build-kanji-data.ts`, `pwa/shared/learner/kanji.ts`, `pwa/src/ui/kanji.tsx`.

## Principle

The word is the unit of learning. Many words cannot be read or understood by combining their kanji (今日, 大人,
手紙), so the app first teaches the whole word: its meaning, contextual pronunciation, written form and sentence.
**Analyze kanji** is optional, offered from the reading card and the Words list, and only for a word the learner met.

## What is shown, and from where

| Information | Source | Notes |
| --- | --- | --- |
| Meanings | KANJIDIC2 (English) | Shown as English even when the support language is another one: KANJIDIC2 has no Swedish meanings. Labelled "English, KANJIDIC2". |
| On and kun readings | KANJIDIC2 | At most 5 on and 6 kun readings, in KANJIDIC2's order. |
| Reading in this word | The lesson's segmentation | Known for one kanji only when the lesson put a reading over that kanji alone. A reading over a group (金融 きんゆう) is shown for the group, never split. Classified as on, kun, or neither (a sound change such as 日 → にっ, or a special reading) by exact comparison with KANJIDIC2. |
| Official radical | KANJIDIC2 classical (Kangxi) radical number | Shown as the radical's base form (66 → 攴), whose variant (攵) may be what appears in the glyph. |
| Visible components | KRADFILE | Shapes in the glyph, for recognition. **Not an etymology, and not semantic or phonetic components.** KRADFILE writes some elements with a stand-in kanji (艾 for the grass element). The build maps those to proper Unicode radical forms using the table in KRADFILE's own header. |
| Strokes, school grade, former JLPT level, newspaper frequency rank | KANJIDIC2 | |
| Other words containing the kanji | The learner's own words (the `lexemes` store) | Words already met are the most relevant examples. The standalone [course pilot](kanji-course.md) is separate and never populates the learner’s own words. |
| Semantic or phonetic components, historical etymology | **Not available** | No source with reliable data and a compatible licence was verified, so none is shown, and the panel says so. Language-model "decompositions" are never shown as etymology. |
| Mnemonics | **Not implemented** | If they are added, they must be labelled as mnemonics. |

## Possible kanji sources of difficulty

When **two or more different words** with a possible or confirmed reading or pronunciation difficulty share a kanji
(経済, 経営, 経験), the Words list offers that kanji under **Possible kanji sources**. It is worded as a hypothesis ("a
possible source, not a conclusion"). The words may be hard for unrelated reasons: different readings, rare words, or
meaning rather than script. The kanji is never marked difficult by itself. Kanji-level evidence (each opening of an
analysis, and kanji reviews) is stored separately from word evidence. Confirming a kanji difficulty needs a targeted
check (milestone C).

## Licence and obligations

KANJIDIC2 and KRADFILE are © James William Breen and the Electronic Dictionary Research and Development Group (EDRDG).
They are used under the Creative Commons Attribution-ShareAlike 4.0 licence:
<https://www.edrdg.org/edrdg/licence.html>. Licence page read on 2026-12-12. Its conditions and how the app meets them:

| Condition | How it is met |
| --- | --- |
| Acknowledge the use and source in the documentation | This file, `pwa/README.md` and the root `README.md`. |
| For an app, acknowledge it on a separate screen such as "About" or "Sources" | **Settings → Data sources**, with links to the KANJIDIC project and the licence. |
| For on-screen display of data from the files, acknowledge it on each display | A line under every kanji analysis: "Kanji data: KANJIDIC2 and KRADFILE, © EDRDG, CC BY-SA 4.0." with a link. |
| Share alike | The derived file `pwa/public/data/kanji-<version>.json` is distributed under CC BY-SA 4.0 (stated in the file and here). |
| Do not claim copyright over the material | No such claim is made. |
| Keep the data up to date ("a procedure for regular updating") | See the procedure below. The product owner is responsible for running it about monthly. |

## Update procedure

```sh
cd pwa
npm run kanji-data            # downloads kanjidic2.xml.gz and kradfile.gz from the EDRDG
# or, with files downloaded by hand:
npm run kanji-data -- path/to/kanjidic2.xml.gz path/to/kradfile.gz
npm test                      # the kanji data test checks the structure
git add public/data src/kanji/source.ts && git commit -m "Update kanji data"
```

The output file name includes KANJIDIC2's database version (for example `kanji-2026-346.json`). A new version
therefore gets a new URL, and the service worker precaches it in the next build. Bundled: 2,999 kanji (jōyō grades
1–8 and jinmeiyō 9–10), 460 KB, 136 KB compressed, loaded only when an analysis is opened.
