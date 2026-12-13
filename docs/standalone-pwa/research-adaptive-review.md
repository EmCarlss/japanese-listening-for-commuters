# Research basis for adaptive review

13 December 2026. A short note on what research says and what this app decides on its own. It is for developers and
the product owner, and is never shown to learners. The sources were checked this session against their publisher or
index pages. Where only an abstract or a secondary citation could be read, this note says so.

## Findings this design relies on

| Topic | Finding | Source |
| --- | --- | --- |
| Spacing in L2 learning | A meta-analysis of 98 effect sizes from 48 experiments (N = 3,411) found a medium-to-large benefit of spaced over massed practice for second-language learning. Shorter spacing matched longer spacing on immediate posttests, but was weaker on delayed ones. (Read from the abstract.) | Kim & Webb (2022), *Language Learning* 72(1), 269–319 |
| Lexical coverage in listening | In English, with informal spoken narratives and factual comprehension questions, most of the 40 non-native listeners reached adequate comprehension at 90% and at 95% coverage. Against the 98% figure carried over from reading, the authors conclude that about 95% is a reasonable listening target, needing 2,000–3,000 word families. (Read from the abstract and later citations.) | van Zeeland & Schmitt (2013), *Applied Linguistics* 34(4), 457–479 |
| Intentional vocabulary activities | Decontextualized, word-focused activities (flashcards, word lists, writing, fill-in-the-blanks) produce substantial learning on immediate and delayed tests, and their efficacy varies widely by activity. (Read from the abstract.) | Webb, Yanagisawa & Uchihara (2020), *Modern Language Journal* 104(4) |
| Contextual diversity | Studies compare repeated exposure to words in varied versus identical contexts while holding frequency constant. Diversity tends to help generalizing a meaning to new contexts. Effects differ between measures, and frequency and diversity do not have the same effects. | e.g. Frances, Martin & Duñabeitia (2020), *Scientific Reports* |
| Trainable memory models | Half-life regression combines a psycholinguistic forgetting model with a log-linear model trained on learners' review logs. It was trained and evaluated on Duolingo data. Code and data are MIT-licensed. | Settles & Meeder (2016), ACL, 1848–1858 |
| Logistic knowledge tracing | Logistic regression expresses many learner models in one framework, using counts of prior successes and failures, recency and item features. Across 6 datasets and 12 models, no single model was best everywhere. Recency (memory) terms mattered for fact learning. | Pavlik, Eglington & Harrell-Williams (2021), *IEEE TLT* 14(5), 624–639 |
| Bayesian knowledge tracing | A hidden Markov model of a learned/unlearned state per skill, with parameters for initial knowledge, learning, slip and guess. It is fitted per skill from many students' sequences. | Corbett & Anderson (1994/1995), *User Modeling and User-Adapted Interaction* 4(4), 253–278 |
| FSRS | The scheduler behind ts-fsrs descends from a stochastic-shortest-path spaced-repetition scheduler published at KDD 2022 and deployed in MaiMemo. Its memory model has since evolved (open-spaced-repetition project). | Ye, Su & Cao (2022), KDD, 4381–4390 |
| Evaluating forecasts | Prequential evaluation judges a forecaster by predicting each observation from the data before it, which suits sequential learner data. | Dawid (1984), *JRSS A* 147(2), 278–292 |
| JLPT vocabulary | The pre-2010 test content specification set Levels 4–1 at about 800, 1,500, 6,000 and 10,000 words. Since 2010 no official vocabulary lists are published. N5, N4, N2 and N1 correspond roughly to the old Levels 4, 3, 2 and 1, and N3 bridges the old Levels 3 and 2. | JLPT official FAQ and guides; Japan Foundation and JEES |
| Word frequency | JMdict marks entries found in a Mainichi Shimbun word-frequency file. `nfXX` is the 500-word rank band, and news1/2, ichi1/2, spec1/2 and gai1/2 mark common words. | JMdict DTD (EDRDG), read from the file itself |

## What the evidence does not establish

- **95% is not a Japanese threshold.** The coverage findings come from English, from word families, and from
  particular texts and tests. Japanese lexical units, kanji and the app's segmentation differ. The app's 95% is a
  starting hypothesis, configurable in code (`familiarityGoal`).
- **95% familiar words is not 95% comprehension.** Coverage predicts comprehension only loosely. A sentence can contain
  only known words and still be misunderstood because of grammar, references or speed.
- **Context is not always better than isolated retrieval.** Word-focused activities are effective (Webb et al.), and
  contextual diversity helps some outcomes more than others. The app therefore keeps both: review lessons in new
  contexts by default, and word exercises for targeted retrieval and for words that keep failing in context.
- **Comprehending a sentence now is not retention.** A word understood in a review lesson minutes after reading it
  says little about the word next month. Retention figures use outcomes grouped by time since the last contact
  (`retentionByContact`), not time since first meeting.
- **A learned model is a hypothesis until evaluated.** Half-life regression and logistic knowledge tracing were
  validated on large multi-learner datasets. This app has one learner and starts with no data. Its model must beat a
  transparent baseline on that learner's own outcomes, predicted in time order, before it influences anything.

## Decisions specific to this app

| Decision | Reason | Where |
| --- | --- | --- |
| Logistic regression whose prior is the baseline, one per modality, L2-regularized towards it | Fits one learner's small, growing data. Equals the baseline with no data. Interpretable. Shares information across words through features rather than per-word parameters | `familiarity.md` |
| BKT not used | It needs per-skill parameters fitted from many learners' sequences. With one learner and thousands of words that each have a few outcomes, its parameters are not identifiable | this note |
| No neural model, no embeddings, no server | One learner's data cannot support it. It must run offline on a phone at no cost | `familiarity.md` |
| FSRS still schedules every review | One scheduler. The estimator never decides when a card is due | `review.md` |
| Frequency from JMdict's newspaper bands as a cold-start prior only | Licensed, compact and aligned with dictionary forms. It is newspaper text, not speech, so it gets a weak prior and the learned model can reweight it | `familiarity.md` |
| JLPT names as approximate levels only, with vocabulary sizes from the old official specification for the prior | No official per-word list exists, so the app makes no per-word JLPT claim and does not certify any level | `difficulty.md` |
| Calibration words in review lessons | Reviews are biased towards difficult words, and training on them alone would bias every estimate downwards | `familiarity.md` |
| Activation needs over 100 time-ordered outcomes and an improvement greater than two standard errors | A smaller or noisier advantage is not evidence for one learner | `familiarity.md` |

## Sources

- Kim, S. K. & Webb, S. (2022). The effects of spaced practice on second language learning: A meta-analysis.
  *Language Learning* 72(1), 269–319.
- van Zeeland, H. & Schmitt, N. (2013). Lexical coverage in L1 and L2 listening comprehension: The same or different
  from reading comprehension? *Applied Linguistics* 34(4), 457–479.
- Webb, S., Yanagisawa, A. & Uchihara, T. (2020). How effective are intentional vocabulary-learning activities? A
  meta-analysis. *The Modern Language Journal* 104(4). doi:10.1111/modl.12671.
- Frances, C., Martin, C. D. & Duñabeitia, J. A. (2020). The effects of contextual diversity on incidental vocabulary
  learning in the native and a foreign language. *Scientific Reports*.
- Settles, B. & Meeder, B. (2016). A trainable spaced repetition model for language learning. *Proceedings of ACL*,
  1848–1858. doi:10.18653/v1/P16-1174.
- Pavlik, P. I., Eglington, L. G. & Harrell-Williams, L. M. (2021). Logistic knowledge tracing: A constrained framework
  for learner modeling. *IEEE Transactions on Learning Technologies* 14(5), 624–639. doi:10.1109/TLT.2021.3128569.
- Corbett, A. T. & Anderson, J. R. (1994/1995). Knowledge tracing: Modeling the acquisition of procedural knowledge.
  *User Modeling and User-Adapted Interaction* 4(4), 253–278. doi:10.1007/BF01099821.
- Ye, J., Su, J. & Cao, Y. (2022). A stochastic shortest path algorithm for optimizing spaced repetition scheduling.
  *KDD 2022*, 4381–4390. doi:10.1145/3534678.3539081.
- Dawid, A. P. (1984). Statistical theory: The prequential approach. *Journal of the Royal Statistical Society A*
  147(2), 278–292.
- JLPT, official FAQ and the 2010 revision guides (jlpt.jp). JMdict, EDRDG (edrdg.org), document type definition in
  `JMdict_e`.
