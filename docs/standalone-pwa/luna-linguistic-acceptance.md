# Luna linguistic acceptance set (prepared, not run)

This is a small **human evaluation of model output**, separate from deterministic unit tests. No paid call has been made. Run it only after the owner approves a testing budget and the dedicated OpenAI key is configured. Keep `gpt-6-luna` and `low` effort for research, writing and semantic checks; keep the existing $1 daily and $5 monthly application limits. Do not retry or select Terra automatically after a failure.

## Requests and budget

1. Create **one three-sentence custom-topic lesson** in natural Japanese with Swedish support language. Topic: “Explain in a short, natural account how a person visiting a fish market experiences a 市場 (いちば), then reads about the 株式市場 (しじょう) during a 30-minute train ride. Keep the two meanings of 市場 clear and use 30分 only if it fits naturally.” This is a linguistic probe, not news. Its Luna reservation is about **$0.016** with one possible repair.
2. Create **one one-sentence current-news lesson** with a fresh idempotency key. Its Luna reservation is about **$0.047** with up to three search calls and one possible repair. Check only that its factual claim is supported by a retrieved source within the date window; source URL, publication date and event date where known must survive. Do not turn this into a separate broad news-research exercise.
3. Submit **one sense-comparison request** for 手 below through the authenticated semantic endpoint. Its Luna reservation is below **$0.001** with the present estimator. Do this only after checking the first two settled costs. A small allowance for one sentence and one word through the existing ElevenLabs voice is about **$0.08 per 1,000 characters**. Combined planned allowance is about **$0.15**, including speech; search-content usage makes this an estimate, not a hard invoice cap.

```json
{
  "lexemes": [{
    "lexemeId": "lemma:手|て",
    "lemma": "手",
    "lemmaReading": "て",
    "senses": [
      { "id": "lemma:手|て#hand1", "gloss": "hand", "language": "en", "example": "手を洗う。" },
      { "id": "lemma:手|て#hand2", "gloss": "hand", "language": "en", "example": "手が冷たい。" },
      { "id": "lemma:手|て#worker", "gloss": "help or workers", "language": "en", "example": "手が足りない。" }
    ]
  }]
}
```

Expected partition: `hand1` and `hand2` together; `worker` separate. The response must include each requested ID exactly once. Repeating the same written word is insufficient evidence of the same sense.

## Review sheet

Save the generated lesson JSON and actual provider usage for the reviewer without recording the API key. A proficient Japanese reviewer should mark each line **pass, fail or not covered**, cite the exact sentence and token, and note the first incorrect field. Do not count “not covered” as a pass.

| Check | Expected evidence |
| --- | --- |
| Natural Japanese | The three sentences form a coherent account in idiomatic polite Japanese, fit listening, and do not sound like words were forced into the story. The ideas remain adult-level. |
| Segmentation | Phrase boundaries follow spoken units; particles stay with their construction, compounds are not split arbitrarily, and word and phrase tokens reconstruct the original sentence exactly and in order. |
| Contextual Kanji readings | 市場 in the fish-market context is **いちば**; 市場 in 株式市場 is **しじょう**. If both are represented as standalone 市場 tokens, their readings and lexical identities must remain distinct. A compound token must retain its correct whole-word reading. Check any other ambiguous Kanji against its actual context. |
| Pronunciation | A particle は is pronounced **ワ**, を **オ**, and へ **エ** if present. In the 30-minute context, the spoken 30分 expression should reconstruct as **サンジュップン**, whether it is one token or adjacent tokens. Check any long vowel and geminate consonant in the returned Katakana pronunciation. Written readings and spoken pronunciation may differ for particles. |
| Kana definitions | Each selected word has a short, natural, sense-appropriate Japanese definition easier than the word, displayed entirely in Hiragana/Katakana plus punctuation. The fish-market and financial-market definitions must differ in meaning. A reading annotation must support every converted Kanji or digit. |
| Translations | Swedish sentence, phrase and word meanings preserve the intended sense, agents, negation, numbers and uncertainty; no translation appears automatically on the first listening tap. |
| Semantic identity | Identical surface tokens with the two 市場 readings remain distinct lexical identities. The 手 assessment groups two physical-hand contexts and separates the worker/help context. No sense is dropped or duplicated. |
| News grounding | The news sentence attributes uncertainty and uses only facts in the retrieved brief. Its source URL and publication date are present, with event date when known. Fictional practice is never labelled as factual news. |

If the generated lesson omits a target construction, record **not covered** and use one separately approved targeted probe later. If a critical reading, pronunciation, translation, definition or identity check fails, keep Luna as the configured model while diagnosing the prompt and metadata; propose Terra for that specific role only with an explicit revised reservation and a repeat of the failed case. A passing schema validation alone is not a linguistic pass.
