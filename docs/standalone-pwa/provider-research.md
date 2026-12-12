# Provider research (2026-12-11)

This is the historical provider survey. Current Luna-first defaults, prices and cost reservations are documented in
[the production AI update](production-ai-and-ui.md); its [linguistic acceptance set](luna-linguistic-acceptance.md)
has not yet been run against a real provider.

What the official documentation said on 2026-12-11, what the implementation relies on, and what is still unverified.
**No provider was called.** No API keys were available and no paid test budget was authorized, so every statement
below comes from documentation, and every adapter is tested only against fake responses shaped like the docs.

## OpenAI (language generation)

Read: [models](https://developers.openai.com/api/docs/models), [web search guide](https://developers.openai.com/api/docs/guides/tools-web-search),
[Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs), [pricing](https://developers.openai.com/api/docs/pricing),
[speech to text](https://developers.openai.com/api/docs/guides/speech-to-text). (The platform.openai.com pages redirect here.)

| Model | Input / output per 1M tokens | Notes from the Models page |
| --- | --- | --- |
| `gpt-6.2-astra` | $8 / $40 | Flagship for complex reasoning and coding; web search |
| `gpt-6.2-sol` | $2 / $10 | "Balance intelligence and cost"; web search |
| `gpt-6.1-terra` | $1 / $5 | "Clear, natural writing"; web search |
| `gpt-6-luna` | $0.10 / $0.50 | Cost-sensitive, high volume; web search |

- **Web search** is the `web_search` tool in the Responses API. Citations arrive as `url_citation` annotations (`url`,
  `title`, offsets); `include: ["web_search_call.action.sources"]` lists every URL consulted. `max_tool_calls` bounds
  searches. Price: $10 per 1,000 calls plus search content billed as input tokens. **Publication dates are not
  returned**, which is why the research step reports them and the grounding step checks them.
- **Structured Outputs**: `text.format` with `type: "json_schema"` and `strict: true`; every property required,
  `additionalProperties: false`, optional values as `["type", "null"]`; up to 10 levels of nesting and 5,000
  properties. The lesson schema stays within those limits.
- **Web search together with a strict schema in one request is not stated** either way. The original implementation
  used `OPENAI_RESEARCH_FORMAT=json` by default; the later production update changed the default to `text` with
  local validation, keeping strict Structured Outputs in the separate writing call.
- **Reasoning effort**: `reasoning.effort`; terra and luna accept `none` through `max`, sol and astra `low` through `max`.
- **Transcription** for the lab's fidelity measurement: `gpt-transcribe` at $0.0045 per minute. Word timestamps exist
  only for `whisper-1`, which is deprecated and shuts down on 2027-02-26, so it is not used for alignment.

To verify with the first real calls: schema plus web search in one request; that the default models write natural
Japanese with correct readings; realistic token counts per sentence (the cost bound assumes up to 1,800 output tokens
per sentence plus 3,000).

## ElevenLabs (speech with character timing)

Read: [create speech with timing](https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps),
[create speech](https://elevenlabs.io/docs/api-reference/text-to-speech/convert), [models](https://elevenlabs.io/docs/models),
[forced alignment](https://elevenlabs.io/docs/api-reference/forced-alignment/create), [API pricing](https://elevenlabs.io/pricing/api).

- `POST /v1/text-to-speech/{voice_id}/with-timestamps?output_format=…` with `xi-api-key`. The response has
  `audio_base64` and `alignment` with `characters`, `character_start_times_seconds` and
  `character_end_times_seconds` "for each character in the original text", which maps directly onto the lesson's
  tokens. A `normalized_alignment` describes normalized text and is not used.
- Body: `text`, `model_id`, `language_code` (not for Multilingual v2), `voice_settings` (`stability`,
  `similarity_boost`, `style`, `speed`, `use_speaker_boost`), `apply_text_normalization`, `seed`, `previous_text` /
  `next_text`. `apply_language_text_normalization` is Japanese-only, deprecated and may add latency; not used.
- Japanese is supported by `eleven_v4`, `eleven_v4_turbo`, `eleven_v3`, `eleven_v3_conversational`,
  `eleven_multilingual_v2` and `eleven_flash_v2_5` (not `eleven_flash_v2`).
- Speed below 1.0 slows speech; the product guide says speed is **not available for Eleven v3**. No page lists speed or
  timestamp support per model; the adapter marks v3 and v4 Turbo as natural-speed only and lets the actual response
  decide whether timing is present.
- Price per 1,000 characters: $0.08 (v4, v3, Multilingual v2) or $0.04 (v4 Turbo, v3 Conversational, Flash). A
  45-character sentence costs $0.0018–0.0036 per speed. Plans include monthly character quotas.
- WAV and PCM at 44.1 kHz need the Pro tier; `mp3_44100_128` (default) and `wav_24000` do not.
- Forced alignment (`POST /v1/forced-alignment`, audio plus text, returns characters and words with times) could align
  other providers' audio, but **Japanese support is not stated**.
- No Japanese voice is named in the docs. Choose voices in the ElevenLabs voice library and list their ids in
  `ELEVENLABS_VOICES`.

To verify: that `alignment.characters` reproduce the Japanese input exactly (kanji included); whether speed works on
Flash v2.5 and v4 Turbo; how natural 0.7 sounds; MP3 encoder delay against timing (`wav_24000` removes it).

## Google Gemini (speech directed in natural language)

Read: [speech generation](https://aistudio.google.com/docs/speech-generation), [models](https://aistudio.google.com/docs/models),
[Gemini 3.8 Flash TTS](https://aistudio.google.com/docs/models/gemini-3.8-flash-tts), [pricing](https://aistudio.google.com/docs/pricing).
(The ai.google.dev pages redirect here.)

- Current models: `gemini-3.8-flash-tts` and `gemini-3.8-flash-lite-tts` (September 2026). `gemini-3.1-flash-tts-preview`
  is legacy; the 2.5 preview TTS models remain listed.
- Primary API: `POST https://generativelanguage.googleapis.com/v1beta/interactions` with `x-goog-api-key`. The text is
  a **verbatim transcript**; delivery is directed with a `speech_metadata` annotation (`style`, for example "speaking
  slowly"), which keeps instructions from being read aloud. Voices: 30 prebuilt names. Japanese is supported; the
  language is detected automatically.
- Unary responses are complete WAV, 24 kHz mono 16-bit, at `steps[].content[]` with `type: "audio"`. **No timing or
  alignment metadata is returned.**
- Price through 2026-12-31: Flash $0.50 per 1M text tokens and $9.00 per 1M audio tokens (25 tokens per second, about
  $0.0135 per minute); Flash-Lite $6.00 for audio. **Both double on 2027-01-01.** A free tier exists for Flash, with
  different data-use terms.
- Input limit 8,192 tokens; rate limits not stated.

To verify: Japanese pronunciation and pitch accent at slow and very slow styles; that the style annotation never
changes the words (the lab's transcription measures this); actual latency.

## Comparison as implemented

| | ElevenLabs | Gemini |
| --- | --- | --- |
| Word highlighting | Yes, from character timing | No (unless forced alignment is added) |
| Phrase cuts from sentences | Yes | No: phrases generated separately |
| Generated slow speech | `speed` 0.85 / 0.7 (Multilingual v2, Flash v2.5) | Natural-language style |
| Pitch-preserving slowed playback | Yes (client side) | Yes (client side) |
| Cost per minute of slow Japanese (approx.) | $0.006–0.012 | $0.0135 (2026), $0.027 (2027) |

Neither provider is assumed better. The lab exists to decide by listening, and the product owner approves a provider
before production use.
