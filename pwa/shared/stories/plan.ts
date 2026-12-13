import type { FamiliarityReport } from "../learner/coverage.ts";
import type { StoryDiagnostics } from "../learner/story-coverage.ts";
import type { StorySpec } from "./model.ts";

// What the device keeps about a mini-story lesson and never sends: the specification it realizes, the lexical target
// and profile it was written for, and the predictions made before listening (by ear and as reading), with their
// diagnostics and the outcome of any revision. Observations after listening are kept separately (the challenge state).

export type StoryPlan = {
  readonly proposalId: string;
  readonly spec: StorySpec;
  readonly createdAt: string;
  /** The expected familiar share aimed at, and the size of the profile sent with the request. */
  readonly target: number;
  readonly profile: { readonly familiar: number; readonly challenge: number; readonly avoid: number; readonly sparse: boolean };
  /** Lemmas of the challenge words offered to the writer. */
  readonly challenge: readonly string[];
  readonly auditory?: FamiliarityReport;
  readonly orthographic?: FamiliarityReport;
  readonly diagnostics?: StoryDiagnostics;
  /** none: no revision needed or advised; revised: this version replaced a less suitable one; kept: a revision was advised but not better or not possible. */
  readonly revision?: "none" | "revised" | "kept";
  readonly revisionReason?: "below-target" | "cluster" | "prior-dominated" | "none";
};
