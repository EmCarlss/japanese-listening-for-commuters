import { type Example, train } from "../../shared/learner/familiarity.ts";

// Training off the main thread: with thousands of outcomes, the chronological evaluation takes hundreds of
// milliseconds (docs/standalone-pwa/measurements/familiarity-node.json), which would stall the interface on a phone.

self.onmessage = (event: MessageEvent<{ examples: (Example & { at: string })[]; now: string }>) => {
  const started = performance.now();
  const state = train(event.data.examples, new Date(event.data.now));
  self.postMessage({ state, ms: performance.now() - started });
};
