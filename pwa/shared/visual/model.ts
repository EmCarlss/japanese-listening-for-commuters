// Visual support for listening: provider-independent descriptions of when an image helps and of the images
// themselves. See docs/standalone-pwa/visuals.md.
//
// The hypothesis (not established for this app): a semantically relevant image shown while the learner first hears a
// sentence can connect the Japanese directly to its meaning and reduce reliance on translation. It must not become a
// permanent crutch, so images are shown during first listening and withdrawn afterwards.
//
// Whether an image helps is a semantic judgment, made by a language model on the learner's request (a visual plan),
// never by keyword rules. Images are generated only for what the plan marks as helpful, one at a time when the learner
// reaches it, and reused across related sentences.

/** How an image may be understood. Generated images of real events are illustrative, never documentary. */
export type Disclosure = "illustrative" | "mock";

export type VisualStyle = "illustration" | "diagram";

/** The plan's judgment for one sentence. */
export type SentenceVisual = {
  readonly sentenceId: string;
  /** Whether an image is likely to help understanding. Most sentences get none. */
  readonly helpful: boolean;
  /** Sentences sharing a group share one image. */
  readonly group: string | null;
  readonly style: VisualStyle | null;
  /**
   * What to depict, in plain English, without any text in the image and without the likeness of a real person. Absent
   * when not helpful.
   */
  readonly scene: string | null;
  /** Words (token ids) that a picture would explain well: concrete objects, actions, spatial relations. */
  readonly words: readonly { readonly tokenId: string; readonly scene: string }[];
};

export type VisualPlan = {
  readonly lessonId: string;
  readonly createdAt: string;
  readonly sentences: readonly SentenceVisual[];
  /** The model that judged (or "mock"). */
  readonly assessedBy: string;
  readonly costUsd: number;
};

export type VisualAsset = {
  /** Content-derived: the same scene, style and provider give the same id, so an image is generated once. */
  readonly id: string;
  readonly mimeType: string;
  readonly width: number;
  readonly height: number;
  /** A short description for screen readers. */
  readonly alt: string;
  readonly disclosure: Disclosure;
  readonly provider: string;
  readonly model: string;
  readonly createdAt: string;
  readonly costUsd: number;
};

export type VisualRequest = { readonly scene: string; readonly style: VisualStyle; readonly alt: string };

export const visualLimits = { maxSentences: 20, maxScene: 300, maxWordsPerSentence: 3 } as const;
