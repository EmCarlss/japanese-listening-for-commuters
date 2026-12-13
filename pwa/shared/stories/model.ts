import type { JlptLevel } from "../lesson/levels.ts";
import type { AgeGroup, Competence, Ending, Environment, Era, Form, Genre, Institution, Pace, Perspective, Realism, Region, Role, Structure, Technique, Temperament, Tone } from "./taxonomy.ts";

// Mini-stories: fiction written for this learner. A refresh asks the writer for a batch of proposals, each built from
// a narrative specification sampled on the device (shared/stories/sampler.ts). A proposal is a title, compact
// metadata and an internal premise and plan; the story itself is written only when the learner selects it, with the
// learner's current level and vocabulary profile. See docs/standalone-pwa/stories.md.

/** A narrative specification: one value per dimension of the taxonomy version it records. */
export type StorySpec = {
  readonly version: string;
  readonly genre: Genre;
  readonly realism: Realism;
  readonly era: Era;
  readonly region: Region;
  readonly environment: Environment;
  readonly institution: Institution;
  readonly protagonist: {
    readonly role: Role;
    readonly age: AgeGroup;
    readonly competence: Competence;
    readonly temperament: Temperament;
    readonly goal: string;
    readonly moral: string;
    readonly agency: string;
    readonly transformation: string;
  };
  /** Main characters, including the protagonist: 1–3 (4 in long stories). */
  readonly cast: number;
  readonly relationship: string;
  readonly form: Form;
  readonly perspective: Perspective;
  readonly conflict: string;
  readonly motivation: string;
  readonly structure: Structure;
  readonly ending: Ending;
  readonly tone: Tone;
  readonly opening: string;
  readonly techniques: readonly Technique[];
  readonly themes: readonly string[];
  readonly pace: Pace;
  readonly season: string;
  readonly time: string;
};

/** A proposal as stored on the device. Premise and plan are internal: never shown before listening. */
export type StoryProposal = {
  /** Stable identity, assigned on the device before the request (never by the model). */
  readonly id: string;
  readonly kind: "story";
  readonly batchId: string;
  readonly createdAt: string;
  readonly spec: StorySpec;
  /** Spoiler-free titles by language; ja is Japanese. */
  readonly titles: Readonly<Record<string, string>>;
  /** Display metadata in the language it was written in: a place and a time ("Kyoto", "1932", "Present day"). */
  readonly place: string;
  readonly time: string;
  readonly metaLanguage: string;
  /** Internal: the premise, the plan in beats and the intended resolution. */
  readonly premise: string;
  readonly plan: readonly string[];
  readonly resolution: string;
  readonly level: JlptLevel;
  readonly sentences: number;
  readonly model: string;
  readonly mock?: boolean;
};

export const storyLimits = {
  /** Specifications sent in one refresh. */
  batch: 16,
  maxBatch: 20,
  title: 100,
  place: 40,
  time: 30,
  premise: 600,
  beat: 240,
  beats: 8,
  resolution: 300,
  /** Recent titles sent so the writer avoids repeating them. */
  recentTitles: 30,
  /** Proposals kept on the device without a lesson, newest first; and their age limit in days. */
  maxProposals: 160,
  retentionDays: 45,
  /** Profile sizes for story generation. */
  familiar: 60,
  challenge: 10,
  avoid: 16,
} as const;

export type ProposalRequest = {
  readonly idempotencyKey: string;
  readonly language: string;
  readonly level: JlptLevel;
  readonly sentences: number;
  readonly specs: readonly (StorySpec & { readonly id: string })[];
  /** Titles of recent proposals, so new ones differ. */
  readonly recentTitles: readonly string[];
};

export type ProposalOutput = {
  readonly id: string;
  readonly title: string;
  readonly titleJa: string;
  readonly place: string;
  readonly time: string;
  readonly premise: string;
  readonly plan: readonly string[];
  readonly resolution: string;
};

export type ProposalResult = {
  readonly language: string;
  readonly createdAt: string;
  readonly proposals: readonly ProposalOutput[];
  /** Specifications without a usable proposal: invalid fields, a time outside the era, a near-duplicate. */
  readonly dropped: number;
  readonly model: string;
  readonly mock: boolean;
};

export type StoryJob = {
  readonly id: string;
  readonly stage: "queued" | "researching" | "writing" | "validating" | "repairing" | "done" | "failed";
  readonly result?: ProposalResult;
  readonly error?: { readonly code: string; readonly message: string };
  readonly costUsd?: number;
};

/** A word in the generation profile: the lemma, its reading and why it is there. Never history. */
export type ProfileWord = { readonly lemma: string; readonly reading: string; readonly gloss?: string; readonly why?: "reinforce" | "listening" | "reading" | "useful" };

/** The compact, bounded learner profile sent with a story request, computed when the story is selected. */
export type StoryProfile = {
  /** Words very probably understood by ear: build the surrounding language from them. */
  readonly familiar: readonly string[];
  /** Words worth meeting in a new context: encountered but not established, or known in one modality only. */
  readonly challenge: readonly ProfileWord[];
  /** Repeated difficulties that are not challenge words: use only if a sentence needs them. */
  readonly avoid: readonly string[];
};

/** What a story lesson is written from. */
export type StoryLessonInput = {
  readonly proposalId: string;
  readonly title?: string;
  readonly spec: StorySpec;
  readonly premise: string;
  readonly plan: readonly string[];
  readonly resolution: string;
  /** Expected share of familiar running words aimed at, 0.92–0.98. */
  readonly target: number;
  /** Other new words the writer may add, beyond the challenge list. */
  readonly newWords: number;
  readonly profile?: StoryProfile;
  /** A revision: the earlier sentences and the words to replace, and the sentences to make easier. */
  readonly revise?: { readonly sentences: readonly string[]; readonly replace: readonly { readonly lemma: string; readonly reading: string }[]; readonly ease: readonly number[] };
};
