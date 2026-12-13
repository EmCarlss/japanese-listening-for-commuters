import { effectiveLevel } from "../../shared/learner/level.ts";
import type { JlptLevel } from "../../shared/lesson/levels.ts";
import type { Register } from "../../shared/lesson/model.ts";
import type { Prefs } from "../app/prefs.ts";
import { loadLevelState, startingLevel } from "./estimator.ts";

// The level new lessons are written at: the learner's fixed choice, or the adaptive level's current value. The register
// is derived for older servers and records: natural Japanese at N1, gentler otherwise.

export async function lessonLevel(prefs: Pick<Prefs, "level" | "register">): Promise<{ level: JlptLevel; levelChoice: "manual" | "adaptive"; register: Register }> {
  let level: JlptLevel;
  if (prefs.level !== "adaptive") level = prefs.level;
  else {
    // If the stored level cannot be read, the starting level is used: a lesson is never lost over it.
    try {
      level = effectiveLevel(await loadLevelState(startingLevel(prefs.level, prefs.register)));
    } catch {
      level = startingLevel(prefs.level, prefs.register);
    }
  }
  return { level, levelChoice: prefs.level === "adaptive" ? "adaptive" : "manual", register: level === "n1" ? "natural" : "gentler" };
}
