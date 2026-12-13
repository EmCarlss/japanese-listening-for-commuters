import type { JlptLevel } from "../lesson/levels.ts";
import type { StorySpec } from "./model.ts";
import {
  type Era,
  eraBetween,
  forms,
  genres,
  institutions,
  regions,
  roles,
  structureEndings,
  techniques,
} from "./taxonomy.ts";

// Which combinations of values make a plausible short story. Deterministic rules over the taxonomy: no story template
// is enumerated. The sampler checks each candidate value against what is already chosen (partial specifications);
// the server checks a complete specification again before using it.

/** A specification as flat fields, possibly incomplete while it is being sampled. */
export type FlatSpec = {
  genre: StorySpec["genre"];
  realism: StorySpec["realism"];
  era: StorySpec["era"];
  region: StorySpec["region"];
  environment: StorySpec["environment"];
  institution: StorySpec["institution"];
  role: StorySpec["protagonist"]["role"];
  age: StorySpec["protagonist"]["age"];
  competence: StorySpec["protagonist"]["competence"];
  temperament: StorySpec["protagonist"]["temperament"];
  goal: string;
  moral: string;
  agency: string;
  transformation: string;
  relationship: string;
  cast: number;
  form: StorySpec["form"];
  perspective: StorySpec["perspective"];
  conflict: string;
  motivation: string;
  structure: StorySpec["structure"];
  ending: StorySpec["ending"];
  tone: StorySpec["tone"];
  opening: string;
  techniques: readonly StorySpec["techniques"][number][];
  themes: readonly string[];
  pace: StorySpec["pace"];
  season: string;
  time: string;
};

export type StoryContext = { readonly sentences: number; readonly level: JlptLevel };

const within = (era: Era, span: object) => {
  const { from, to } = span as { from?: Era; to?: Era };
  return eraBetween(era, from ?? "ancient", to ?? "timeless");
};

/** The most main characters a story of this length can carry clearly by ear. */
export const maxCast = (sentences: number) => (sentences >= 14 ? 4 : sentences >= 8 ? 3 : 2);

/** Structural complexity a story can carry: more for longer stories, less at the simplest levels. Themes are never limited. */
export function complexityBudget(context: StoryContext) {
  const base = context.sentences >= 14 ? 3 : context.sentences >= 8 ? 2 : 1;
  return context.level === "n5" || context.level === "n4" ? Math.max(1, base - 1) : base;
}

/** Complexity of the chosen structure, perspective and techniques. */
export function complexity(spec: Partial<FlatSpec>) {
  let points = 0;
  for (const technique of spec.techniques ?? []) points += techniques[technique].complexity;
  if (spec.perspective === "multiple") points += 2;
  if (spec.perspective === "unreliable-first") points += 1;
  if (spec.structure === "retrospective-reinterpretation" || spec.structure === "delayed-explanation" || spec.structure === "circular") points += 1;
  return points;
}

const conversational = new Set(["dialogue", "strangers-conversation", "acquaintances-conversation", "interview"]);
/** Places where people talk to each other plausibly enough for a story told mostly in conversation. */
const talkative = new Set(["home", "workplace", "workshop", "hospital", "school", "university", "library", "archive", "museum", "laboratory", "market", "shop", "farm", "train", "ship", "inn", "restaurant", "court", "town-office", "newsroom", "radio-station", "temple", "theatre", "observatory", "research-station", "police-station", "post-office", "bathhouse", "harbour", "mountain-hut"]);

/**
 * Every rule a (possibly partial) specification breaks. Rules whose fields are not chosen yet are skipped, so the
 * same function filters candidates during sampling and validates complete specifications.
 */
export function violations(spec: Partial<FlatSpec>, context: StoryContext): string[] {
  const problems: string[] = [];
  const { genre, realism, era, region, environment, institution, role, form, perspective, structure, ending, tone, cast } = spec;
  if (genre && realism && !(genres[genre].realism as readonly string[]).includes(realism)) problems.push("genre/realism");
  if (genre && era && "eras" in genres[genre] && !(genres[genre] as { eras: readonly Era[] }).eras.includes(era)) problems.push("genre/era");
  if (genre && tone && !(genres[genre].tones as readonly string[]).includes(tone)) problems.push("genre/tone");
  if (realism === "speculative" && era && !eraBetween(era, "present", "far-future")) problems.push("realism/era");
  if (region && era && "eras" in regions[region] && !(regions[region] as { eras: readonly Era[] }).eras.includes(era)) problems.push("region/era");
  if (region && realism && "realism" in regions[region] && !(regions[region] as { realism: readonly string[] }).realism.includes(realism)) problems.push("region/realism");
  // A real place in the far future or out of time is speculation about that place; keep timeless to invented places.
  if (region && era === "timeless" && regions[region].real) problems.push("region/timeless");
  if (region && environment && "environments" in regions[region] && !(regions[region] as { environments: readonly string[] }).environments.includes(environment)) problems.push("region/environment");
  if (environment && region && (environment === "polar" && region !== "arctic" && region !== "antarctica")) problems.push("environment/polar");
  if (environment === "station" && era && !eraBetween(era, "early-c20", "far-future")) problems.push("environment/era");
  if (institution && era && era !== "timeless" && !within(era, institutions[institution])) problems.push("institution/era");
  if (role && era && era !== "timeless" && !within(era, roles[role])) problems.push("role/era");
  if (role === "astronaut" && region && !["mars", "orbital-station", "north-america", "central-asia", "eastern-europe", "japan", "china", "western-europe"].includes(region)) problems.push("role/region");
  if (institution === "research-station" && environment && !["station", "polar", "mountains", "island", "desert"].includes(environment)) problems.push("institution/environment");
  if (institution === "ship" && environment && !["at-sea", "coast", "island"].includes(environment)) problems.push("institution/environment");
  if (form && "from" in forms[form] && era && era !== "timeless" && !within(era, { from: (forms[form] as { from: Era }).from })) problems.push("form/era");
  if (form && perspective && !(forms[form].perspectives as readonly string[]).includes(perspective)) problems.push("form/perspective");
  if (form && cast !== undefined && cast < forms[form].cast) problems.push("form/cast");
  if (form && conversational.has(form) && institution && !talkative.has(institution)) problems.push("form/situation");
  if (form === "strangers-conversation" && spec.relationship && spec.relationship !== "strangers") problems.push("form/relationship");
  if (form === "acquaintances-conversation" && spec.relationship === "strangers") problems.push("form/relationship");
  if (cast !== undefined && cast > maxCast(context.sentences)) problems.push("cast/length");
  if (perspective === "multiple" && context.sentences < 14) problems.push("perspective/length");
  if (structure && ending && !structureEndings[structure].includes(ending)) problems.push("structure/ending");
  if (ending === "humorous-payoff" && tone && tone !== "humorous" && tone !== "absurd" && genre !== "comedy") problems.push("ending/tone");
  if (structure === "mystery-revelation" && genre && !["mystery", "thriller", "historical", "science-fiction", "fantasy", "speculative", "comedy", "adventure"].includes(genre)) problems.push("structure/genre");
  for (const technique of spec.techniques ?? []) {
    if (technique === "unreliable-narration" && perspective && perspective !== "unreliable-first" && perspective !== "witness") problems.push("technique/perspective");
    if (technique === "dramatic-irony" && perspective && !["third-limited", "third-observer", "witness", "multiple"].includes(perspective)) problems.push("technique/perspective");
    if ((technique === "red-herring" || technique === "misdirection") && genre && !["mystery", "thriller", "comedy"].includes(genre)) problems.push("technique/genre");
    if (technique === "in-medias-res" && spec.opening && (spec.opening === "a quiet reflection" || spec.opening === "a question")) problems.push("technique/opening");
    if (technique === "callback" && structure === "circular") problems.push("technique/structure");
  }
  if (perspective === "unreliable-first" && spec.techniques && !spec.techniques.includes("unreliable-narration")) problems.push("perspective/technique");
  if (spec.techniques && (spec.techniques.length < 1 || spec.techniques.length > 2 || new Set(spec.techniques).size !== spec.techniques.length)) problems.push("techniques/count");
  if (spec.techniques?.includes("quiet-characterization") && spec.techniques.length > 1) problems.push("techniques/quiet");
  if (spec.themes && (spec.themes.length < 1 || spec.themes.length > 2 || new Set(spec.themes).size !== spec.themes.length)) problems.push("themes/count");
  if (complexity(spec) > complexityBudget(context)) problems.push("complexity");
  return problems;
}

export function flatten(spec: StorySpec): FlatSpec {
  const { protagonist, version: _version, ...rest } = spec;
  return { ...rest, ...protagonist };
}

export function nest(flat: FlatSpec, version: string): StorySpec {
  const { role, age, competence, temperament, goal, moral, agency, transformation, ...rest } = flat;
  return { version, ...rest, protagonist: { role, age, competence, temperament, goal, moral, agency, transformation } };
}
