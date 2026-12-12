# Images while listening

Status on 2026-12-12: **foundations implemented and verified with a mock planner and mock images only. No image
provider is configured or authorized, so in production images are unavailable, and the app says so.** Code:
`pwa/shared/visual/model.ts`, `pwa/server/visual/service.ts`, `pwa/src/app/visuals.ts`, `pwa/src/screens/player.tsx`.

## Hypothesis and caution

A semantically relevant image shown while the learner **first hears** a sentence might connect the Japanese to its
meaning and reduce reliance on translation. The underlying ideas (dual coding, multimedia learning) are established in
general. Their effect in this app is a hypothesis. An image that makes a sentence easier today may not improve retention
tomorrow, and it can become a crutch. So images are optional, off by default, and withdrawn once the sentence has been
read.

## How it works

1. **Display → Images while listening** turns the feature on for the device.
2. **Prepare images for this lesson** asks the server for a **visual plan**: one bounded language-model call
   (`OPENAI_SEMANTIC_MODEL`, worst case reserved in the ledger as `semantic`). It returns, per sentence:
   - whether an image would help understanding (most sentences: no);
   - a neutral scene description: no text in the image, no likeness of real people, no logos, nothing that reveals the
     words;
   - illustration or simple diagram (diagrams or visual metaphors for abstract content);
   - a group shared by related sentences, so **one image serves several sentences**;
   - up to three concrete words per sentence that a picture explains well.

   The answer is sanitized: only sentences and tokens that were sent, length limits.
   The plan is kept on the device. Without an image provider there is no planner either, so no money is spent on plans
   that could not be used.
3. When the learner reaches a helpful sentence, its image is generated **once, on demand**: in the ledger as `image`,
   at low resolution. It is stored in IndexedDB (`visuals` store, database version 4) and reused by its group. **The
   server stores no images**, so the Railway volume cannot grow from them.
4. **Progressive removal.** The image shows during the first listening only. After *Read*, and when listening again,
   it is withdrawn. *Show image* brings it back on request, and *Hide image* (the button on the image) removes it. The
   intended sequence is: first listening with the image, then listening, reading and listening again without it, then
   later retrieval and natural speed without help. Nothing enforces it.

## Disclosure

Every image carries a caption saying what it is:

- "Illustration, generated. Not a photograph of real events." (`illustrative`)
- "Mock illustration: a placeholder, not real content." (`mock`)

For news lessons, the plan's instructions require a conceptual illustration, never a depiction of the actual event as
if photographed.

## The optional comparison

**Compare with and without images** withholds the image from half of the helpful sentences. The choice is
deterministic (a hash of lesson and sentence), so the same sentence is always in the same condition. Each first
listening records its condition as unit evidence (`image-shown`, `image-withheld`). Nothing is shown or recorded until
the assignment is known (a race found by the WebKit tests). The Words screen's *Retention so far* then compares the
unaided review outcomes of words first met in each condition. See `experiments.md` for what such a comparison can and
cannot show.

## Word-level images

The plan names words that a picture explains well (concrete objects, actions, spatial relations; never particles or
grammar). They are stored with the plan; **a word-picture button is not built yet**.

## Cost and providers

- **Planner:** about 900 input tokens plus the lesson's JSON, and 160 output tokens per sentence. That is about $0.01
  for 10 sentences at the lesson model's prices.
- **Images:** no provider. To add one, implement `VisualProvider` (`estimate`, `generate`) and register it in `app.ts`,
  add its per-image price to `pricing.ts` (unknown prices block paid requests), and request small images (about 512 px,
  compressed) suited to phones. **This needs the product owner's authorization and budget.** AI-generated images are
  not assumed to be best: simple deterministic diagrams or licensed imagery may suit some content better. The interface
  allows either.
- The mock provider draws deterministic abstract shapes (SVG, about 1 KB) labelled as mock, at no cost.

## Not yet verified

The plan's judgment of helpfulness, the quality and appropriateness of real images, whether images distract from
listening, and whether they help retention. These need a real provider, human review and, for retention, the
comparison above run over weeks.
