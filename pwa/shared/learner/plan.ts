import type { PracticeFocus } from "../lesson/settings.ts";
import type { FamiliarityReport } from "./coverage.ts";
import type { Modality } from "./exposure.ts";
import type { Dimension } from "./model.ts";

// What the device knows about a review lesson that the server never sees: the learner's senses behind each review
// word, why each was chosen, and how familiar the lesson's words are expected to be for this learner.

export type PlannedTarget = {
  /** The practice target id sent to the server (a sense id, or calibration:<lexeme id> for a word without a sense). */
  readonly id: string;
  readonly lexemeId: string;
  /** The learner's sense, when one is recorded. A calibration word may have none yet. */
  readonly senseId?: string;
  /** The review cards this word was due or chosen for. */
  readonly dimensions: readonly Dimension[];
  /** review: chosen for spaced review or a difficulty. calibration: a word not marked difficult, to keep the estimates honest. */
  readonly role: "review" | "calibration";
  readonly reason: string;
  /** The estimated probability of understanding it without help when it was chosen. */
  readonly predicted: number;
};

export type ReviewPlan = {
  readonly createdAt: string;
  readonly focus: PracticeFocus;
  readonly modality: Modality;
  readonly targets: readonly PlannedTarget[];
  /** The lesson's expected familiarity, computed on the device after generation. */
  readonly familiarity?: FamiliarityReport;
  /** none: within range. revised: this lesson replaced a version that was too unfamiliar. kept: a revision was advised but failed or was not possible. */
  readonly revision?: "none" | "revised" | "kept";
};
