# Evaluating whether the method works

Status on 2026-12-13: **foundations only. The app records the data and shows simple figures. No evaluation has been
run on a real learner, and no result exists.** Code: `pwa/shared/learner/outcomes.ts`, *Words → Retention so far*,
*Speech lab → Learner model*. The familiarity estimator's own evaluation is in [`familiarity.md`](familiarity.md).

## Four things are kept apart

| Measure | What it shows | Where it comes from |
| --- | --- | --- |
| Engagement | That a feature is used | Evidence counts (Slow word, reveals, translations, replays) |
| Immediate comprehension | That a sentence was understood now | Not measured objectively. Help requests are only a weak, indirect sign |
| **Retention** | That a word is recalled later, **unaided** | Review events rated Good/Easy without help visible, by time since the word was first met: 1–6 days, 7–29 days, 30 days or more |
| **Transfer** | Recognition in an unfamiliar context | Connected-speech reviews in a sentence where no difficulty was observed (`novelContext`), and checks of practice material, whose sentences are new by construction |

**Time since what.** Recall by time since a word was first met (*Words*) overstates retention when the word was heard
again yesterday. From version 5 every outcome stores the time since the last encounter and since the last attempt, and
*Speech lab → Learner model* shows unaided recall by the time since the **most recent contact** (encounter or attempt):
under a day, 1–6, 7–29, 30 days or more. Outcomes with no earlier contact, and outcomes recorded before encounters
were tracked, are counted apart, never guessed. Only this measure separates delayed recall from recent exposure.

Reviews with help visible are excluded from recall figures. Dependence on translation is shown separately, as the
number of meanings revealed in the support language. No rate is shown for fewer than 5 reviews.

## What the data can and cannot show

Everything is **self-rated** and almost everything is **observational**. Words are not assigned to conditions at
random, so a difference between, say, words heard with Slow word and words without it may reflect which words the
learner found hard in the first place, not the effect of Slow word. The figures describe what happened. They do not
show that a feature causes better retention, and the interface says so.

The one exception is the optional **image comparison** (`visuals.md`). Helpful sentences are assigned to "with image"
or "image withheld" by a hash, independent of the learner. A difference in later unaided recall between the two groups
would be weak causal evidence for this learner, provided there are enough reviews. A single learner's few dozen words
are noisy: treat differences under roughly 15 percentage points, or with fewer than 30 reviews per group, as no
evidence.

## Comparisons the data supports, and how to run them properly

| Comparison | Available now | What a controlled version needs |
| --- | --- | --- |
| Audio with image vs audio alone | Yes, with the comparison switched on (randomized by sentence) | Weeks of use, enough reviews per group |
| Same context vs varied contexts | Partly: novel vs familiar contexts in connected-speech reviews | Assigning words at random to practice material in new contexts or not |
| Continuous Slow word vs Spell | Usage only | Assigning words at random to one technique; native-speaker ratings first (`articulation.md`) |
| Whole word vs kanji analysis | Usage only (kanji evidence) | Assigning words at random to receive kanji analysis |
| Different assistance sequences | No | A deliberate study design |

Running any of these properly is a product decision, because random assignment withholds help from some words. Keep it
unobtrusive and reversible, and never present a result as general proof: it would describe one learner.
