// The narrative taxonomy of mini-stories: the dimensions a story specification is built from, their values and the
// few facts about each value that compatibility needs (eras, realism, tones). Versioned: a specification records the
// version it was sampled from, and a change to values or rules bumps it. Descriptions are written for the writer
// (English, sent with the specification); the learner sees only genre, place, time and, for dialogues, the form.
// See docs/standalone-pwa/stories.md.

export const taxonomyVersion = "stories-1";

// --- Time ----------------------------------------------------------------------------------------------------------

export const eras = ["ancient", "medieval", "early-modern", "c19", "early-c20", "mid-c20", "late-c20", "present", "near-future", "far-future", "timeless"] as const;
export type Era = (typeof eras)[number];
const eraIndex = (era: Era) => eras.indexOf(era);
export const eraDescriptions: Record<Era, string> = {
  ancient: "antiquity, before about 500 CE",
  medieval: "the medieval period, about 500–1500",
  "early-modern": "the early modern period, about 1500–1800 (in Japan, the Edo period)",
  c19: "the 19th century",
  "early-c20": "1900–1945",
  "mid-c20": "1945–1979",
  "late-c20": "1980–1999",
  present: "the present day",
  "near-future": "the near future, about 2030–2080",
  "far-future": "a distant future, after 2100",
  timeless: "no specific historical time",
};
/** Years a displayed time may name for each era, for validating the time label the writer returns. */
export const eraYears: Record<Era, readonly [number, number] | null> = {
  ancient: [-3000, 520], medieval: [480, 1520], "early-modern": [1480, 1820], c19: [1790, 1910], "early-c20": [1895, 1950],
  "mid-c20": [1940, 1985], "late-c20": [1975, 2005], present: [2010, 2035], "near-future": [2025, 2090], "far-future": [2090, 99999],
  timeless: null,
};
/** Whether `era` is within [from, to] (inclusive), by order. */
export const eraBetween = (era: Era, from: Era, to: Era) => eraIndex(era) >= eraIndex(from) && eraIndex(era) <= eraIndex(to);
const historical: readonly Era[] = ["ancient", "medieval", "early-modern", "c19", "early-c20", "mid-c20", "late-c20"];
const modern: readonly Era[] = ["present", "near-future", "far-future"];

// --- Values with constraints ---------------------------------------------------------------------------------------

export type Realism = "realistic" | "speculative" | "fantasy" | "surreal";
export const realisms: Record<Realism, string> = {
  realistic: "realistic fiction (historically plausible when set in the past)",
  speculative: "speculative realism: plausible extrapolation of science or society",
  fantasy: "fantasy with its own consistent rules",
  surreal: "surreal or absurd, with an inner logic",
};

export type Tone = "humorous" | "suspenseful" | "melancholic" | "warm" | "reflective" | "philosophical" | "absurd" | "hopeful" | "unsettling" | "understated" | "restrained" | "curious";
export const tones: readonly Tone[] = ["humorous", "suspenseful", "melancholic", "warm", "reflective", "philosophical", "absurd", "hopeful", "unsettling", "understated", "restrained", "curious"];

type GenreInfo = { readonly description: string; readonly realism: readonly Realism[]; readonly eras?: readonly Era[]; readonly tones: readonly Tone[] };
export const genres = {
  mystery: { description: "mystery: a puzzle the reader can follow, solved fairly", realism: ["realistic", "speculative"], tones: ["suspenseful", "curious", "understated", "unsettling", "reflective", "humorous"] },
  thriller: { description: "thriller: rising tension and a real risk", realism: ["realistic", "speculative"], tones: ["suspenseful", "unsettling", "restrained"] },
  adventure: { description: "adventure: a journey or challenge in an unfamiliar place", realism: ["realistic", "speculative", "fantasy"], tones: ["hopeful", "suspenseful", "warm", "curious", "humorous"] },
  historical: { description: "historical fiction: invented people in a plausible historical setting", realism: ["realistic"], eras: historical, tones: ["reflective", "melancholic", "warm", "restrained", "curious", "hopeful", "understated"] },
  "science-fiction": { description: "science fiction: the consequences of a scientific or technological idea", realism: ["speculative"], eras: modern, tones: ["curious", "philosophical", "unsettling", "hopeful", "reflective", "restrained"] },
  "psychological-drama": { description: "psychological drama: an inner conflict seen through small actions", realism: ["realistic"], tones: ["melancholic", "reflective", "restrained", "unsettling", "understated"] },
  "social-drama": { description: "social drama: people within the norms and pressures of their community", realism: ["realistic"], tones: ["restrained", "reflective", "hopeful", "melancholic", "warm"] },
  comedy: { description: "comedy: humour from character and situation, never at the expense of a group", realism: ["realistic", "surreal", "speculative"], tones: ["humorous", "absurd", "warm"] },
  philosophical: { description: "philosophical fiction: a question of meaning, knowledge or ethics made concrete", realism: ["realistic", "speculative", "surreal"], tones: ["philosophical", "reflective", "curious", "melancholic", "understated"] },
  "slice-of-life": { description: "slice of life: an ordinary day that turns out to matter", realism: ["realistic"], tones: ["warm", "reflective", "understated", "humorous", "hopeful", "melancholic"] },
  fantasy: { description: "fantasy: a world or event with its own consistent magic or rules", realism: ["fantasy"], tones: ["curious", "warm", "melancholic", "hopeful", "unsettling", "humorous"] },
  speculative: { description: "speculative fiction: an everyday world changed by one plausible difference", realism: ["speculative", "surreal"], eras: modern, tones: ["curious", "unsettling", "philosophical", "understated", "humorous"] },
  romance: { description: "romance: two people's growing understanding, told with restraint", realism: ["realistic"], tones: ["warm", "hopeful", "melancholic", "restrained", "humorous"] },
  "literary-realism": { description: "literary realism: precise observation of people and a turning point", realism: ["realistic"], tones: ["restrained", "understated", "melancholic", "reflective"] },
} as const satisfies Record<string, GenreInfo>;
export type Genre = keyof typeof genres;
export const genreIds = Object.keys(genres) as Genre[];

type RegionInfo = { readonly description: string; readonly real: boolean; readonly eras?: readonly Era[]; readonly realism?: readonly Realism[]; readonly environments?: readonly Environment[] };
export type Environment = "city" | "town" | "village" | "coast" | "mountains" | "forest" | "desert" | "island" | "at-sea" | "polar" | "station" | "underground";
export const environments: Record<Environment, string> = {
  city: "a large city", town: "a small town", village: "a rural village or farmland", coast: "a coastal place or harbour", mountains: "mountains",
  forest: "forest or wilderness", desert: "desert or steppe", island: "a small island", "at-sea": "aboard a ship at sea", polar: "polar ice and snow",
  station: "a remote research or space station", underground: "underground: a mine, tunnel or cave",
};
const earthEnvironments: readonly Environment[] = ["city", "town", "village", "coast", "mountains", "forest", "desert", "island", "underground"];
export const regions = {
  japan: { description: "Japan", real: true },
  korea: { description: "Korea", real: true },
  china: { description: "China", real: true },
  "southeast-asia": { description: "Southeast Asia", real: true },
  "south-asia": { description: "South Asia", real: true },
  "central-asia": { description: "Central Asia, along the old trade routes", real: true },
  "middle-east": { description: "the Middle East", real: true },
  "north-africa": { description: "North Africa", real: true },
  "west-africa": { description: "West Africa", real: true },
  "east-africa": { description: "East Africa", real: true },
  "southern-africa": { description: "Southern Africa", real: true },
  scandinavia: { description: "Scandinavia", real: true },
  "british-isles": { description: "Britain or Ireland", real: true },
  "western-europe": { description: "Western Europe", real: true },
  "southern-europe": { description: "Southern Europe or the Mediterranean", real: true },
  "central-europe": { description: "Central Europe", real: true },
  "eastern-europe": { description: "Eastern Europe", real: true },
  "north-america": { description: "North America", real: true },
  "south-america": { description: "South America", real: true },
  oceania: { description: "Australia, New Zealand or the Pacific islands", real: true },
  arctic: { description: "the Arctic", real: true, environments: ["polar", "coast", "station", "village", "at-sea"] },
  antarctica: { description: "Antarctica", real: true, eras: ["early-c20", "mid-c20", "late-c20", "present", "near-future", "far-future"], environments: ["polar", "station", "coast", "at-sea"] },
  "open-sea": { description: "the open ocean", real: true, environments: ["at-sea", "island", "station"] },
  mars: { description: "a settlement on Mars", real: false, eras: ["near-future", "far-future"], realism: ["speculative"], environments: ["station", "underground", "city"] },
  "orbital-station": { description: "a station in orbit", real: false, eras: ["near-future", "far-future"], realism: ["speculative"], environments: ["station"] },
  "fictional-island": { description: "an invented island", real: false, environments: ["island", "coast", "village", "town", "forest", "mountains"] },
  "fictional-city": { description: "an invented city", real: false, environments: ["city", "underground"] },
  "fictional-realm": { description: "an invented land with its own history", real: false, realism: ["fantasy"], environments: earthEnvironments },
} as const satisfies Record<string, RegionInfo>;
export type Region = keyof typeof regions;
export const regionIds = Object.keys(regions) as Region[];

type Spanned = { readonly description: string; readonly from?: Era; readonly to?: Era };
/** Social and institutional context. `from`/`to` bound the eras without anachronism. */
export const institutions = {
  home: { description: "a home and household" },
  workplace: { description: "an ordinary workplace" },
  workshop: { description: "a workshop or small factory" },
  hospital: { description: "a hospital or clinic", from: "c19" },
  school: { description: "a school" },
  university: { description: "a university", from: "medieval" },
  library: { description: "a library" },
  archive: { description: "an archive or records office", from: "early-modern" },
  museum: { description: "a museum", from: "c19" },
  laboratory: { description: "a laboratory", from: "c19" },
  market: { description: "a market" },
  shop: { description: "a small shop" },
  farm: { description: "a farm" },
  train: { description: "a train or station", from: "c19" },
  ship: { description: "a ship or ferry" },
  inn: { description: "an inn or hotel" },
  restaurant: { description: "a restaurant or kitchen" },
  court: { description: "a court or tribunal" },
  "town-office": { description: "a local government office" },
  newsroom: { description: "a newspaper office", from: "c19" },
  "radio-station": { description: "a radio station", from: "early-c20" },
  temple: { description: "a temple, shrine or church" },
  theatre: { description: "a theatre or concert hall" },
  observatory: { description: "an observatory", from: "early-modern" },
  "research-station": { description: "a research station", from: "early-c20" },
  "police-station": { description: "a police station", from: "c19" },
  "post-office": { description: "a post office", from: "c19" },
  bathhouse: { description: "a public bath" },
  harbour: { description: "a harbour or fishing port" },
  "mountain-hut": { description: "a mountain hut or lodge" },
} as const satisfies Record<string, Spanned>;
export type Institution = keyof typeof institutions;

/** Protagonist roles: ordinary and exceptional, any temperament; `from`/`to` keep them in plausible eras. */
export const roles = {
  "retired-engineer": { description: "a retired engineer", from: "c19" },
  researcher: { description: "a researcher", from: "early-modern" },
  farmer: { description: "a farmer" },
  physician: { description: "a physician" },
  archivist: { description: "an archivist", from: "early-modern" },
  musician: { description: "a musician" },
  mountaineer: { description: "a mountaineer", from: "c19" },
  shopkeeper: { description: "a shopkeeper" },
  historian: { description: "a historian" },
  translator: { description: "a translator" },
  astronaut: { description: "an astronaut", from: "mid-c20", to: "far-future" },
  commuter: { description: "an office worker on the daily commute", from: "early-c20" },
  nurse: { description: "a nurse", from: "c19" },
  teacher: { description: "a teacher" },
  carpenter: { description: "a carpenter" },
  fisher: { description: "a fisher" },
  cook: { description: "a cook" },
  driver: { description: "a bus or taxi driver", from: "early-c20" },
  librarian: { description: "a librarian" },
  journalist: { description: "a journalist", from: "c19" },
  lawyer: { description: "a lawyer" },
  gardener: { description: "a gardener" },
  student: { description: "a student" },
  programmer: { description: "a programmer", from: "late-c20" },
  potter: { description: "a potter" },
  "postal-worker": { description: "a postal worker", from: "c19" },
  "night-guard": { description: "a night guard" },
  cartographer: { description: "a mapmaker" },
  beekeeper: { description: "a beekeeper" },
  "train-conductor": { description: "a train conductor", from: "c19" },
  accountant: { description: "an accountant or clerk" },
  monk: { description: "a monk or nun" },
  merchant: { description: "a travelling merchant", to: "early-c20" },
  scribe: { description: "a scribe or copyist", to: "c19" },
  "lighthouse-keeper": { description: "a lighthouse keeper", from: "early-modern", to: "late-c20" },
  pharmacist: { description: "a pharmacist", from: "c19" },
  tailor: { description: "a tailor" },
  "radio-host": { description: "a radio presenter", from: "early-c20" },
  "station-technician": { description: "a station technician", from: "mid-c20" },
} as const satisfies Record<string, Spanned>;
export type Role = keyof typeof roles;

export const ageGroups = { "young-adult": "a young adult", adult: "an adult", "middle-aged": "middle-aged", older: "an older person", teenager: "a teenager" } as const;
export type AgeGroup = keyof typeof ageGroups;
/** Competence, weighted towards ordinary people: not every protagonist is exceptional. */
export const competences = { novice: 2, ordinary: 4, skilled: 2, expert: 1 } as const;
export type Competence = keyof typeof competences;
export const temperaments = ["cautious", "impulsive", "reserved", "curious", "stubborn", "gentle", "ironic", "anxious", "cheerful", "meticulous", "absent-minded", "proud"] as const;
export type Temperament = (typeof temperaments)[number];
export const goals = ["understand something puzzling", "help someone", "repair or fix something", "keep a promise", "make a decision", "find someone or something", "prove something", "protect something", "leave or arrive somewhere", "finish a task in time"] as const;
export const morals = ["principled", "pragmatic", "conflicted", "self-interested but capable of change", "idealistic"] as const;
export const agencies = ["acts and decides", "reacts to events", "observes and interprets"] as const;
export const transformations = ["changes their mind", "learns something about themselves", "accepts a loss", "stays steadfast", "a quiet shift in attitude"] as const;
export const relationships = ["strangers", "colleagues", "family members", "old friends", "neighbours", "rivals", "teacher and student", "customer and shopkeeper", "people who once fell out"] as const;

export const forms = {
  narration: { description: "conventional narration with little direct speech", dialogue: "low", cast: 1, perspectives: ["first-person", "third-limited", "third-observer", "retrospective", "witness", "multiple"] },
  mixed: { description: "narration with some dialogue and a moment of reflection", dialogue: "medium", cast: 1, perspectives: ["first-person", "third-limited", "retrospective", "witness"] },
  dialogue: { description: "predominantly dialogue: the story is told mostly through conversational turns", dialogue: "high", cast: 2, perspectives: ["third-observer", "first-person"] },
  "strangers-conversation": { description: "a conversation between two strangers, mostly in turns", dialogue: "high", cast: 2, perspectives: ["third-observer", "first-person"] },
  "acquaintances-conversation": { description: "a conversation between people who know each other, mostly in turns", dialogue: "high", cast: 2, perspectives: ["third-observer", "first-person"] },
  interview: { description: "an interview: questions and answers", dialogue: "high", cast: 2, perspectives: ["third-observer", "first-person", "witness"] },
  monologue: { description: "predominantly a monologue by one speaker, with a plausible listener and reason to speak", dialogue: "none", cast: 1, perspectives: ["first-person", "retrospective", "unreliable-first"] },
  diary: { description: "diary entries", dialogue: "none", cast: 1, perspectives: ["first-person", "retrospective", "unreliable-first"] },
  letter: { description: "a letter to someone", dialogue: "none", cast: 1, perspectives: ["first-person", "retrospective", "unreliable-first"] },
  "internal-reflection": { description: "internal reflection of one person", dialogue: "none", cast: 1, perspectives: ["first-person", "third-limited"] },
  "radio-report": { description: "a radio-style report or broadcast", dialogue: "low", cast: 1, perspectives: ["third-observer", "witness"], from: "early-c20" },
  testimony: { description: "a testimony given to someone, such as a statement or account", dialogue: "low", cast: 1, perspectives: ["first-person", "witness", "unreliable-first"] },
} as const satisfies Record<string, { description: string; dialogue: "none" | "low" | "medium" | "high"; cast: number; perspectives: readonly Perspective[]; from?: Era }>;
export type Form = keyof typeof forms;
export const formIds = Object.keys(forms) as Form[];

export type Perspective = "first-person" | "third-limited" | "third-observer" | "retrospective" | "witness" | "unreliable-first" | "multiple";
export const perspectives: Record<Perspective, string> = {
  "first-person": "first person, the protagonist speaking",
  "third-limited": "third person, close to the protagonist",
  "third-observer": "third person, an outside observer",
  retrospective: "a narrator looking back on events",
  witness: "a witness narrating someone else's story",
  "unreliable-first": "a first-person narrator whose account the listener gradually learns to doubt",
  multiple: "two perspectives, clearly separated",
};

export const conflicts = ["person against person", "person against nature", "person against society", "person against themselves", "an ethical dilemma", "conflicting responsibilities", "a misunderstanding", "a personal loss", "a discovery", "scientific uncertainty", "competing interpretations of the same facts", "a difficult choice", "an unexpected opportunity", "cooperation to solve a problem"] as const;
export const motivations = ["knowledge", "justice", "belonging", "responsibility", "self-preservation", "love", "personal growth", "curiosity", "duty"] as const;

export const structures = {
  classical: "setup, development and resolution",
  escalation: "gradual escalation",
  "mystery-revelation": "a mystery and its revelation",
  reversal: "a reversal of expectations",
  circular: "a circular narrative that ends where it began, changed",
  "personal-insight": "a path to a personal insight",
  "dilemma-choice": "a dilemma and the choice made",
  "expectation-outcome": "parallel expectations and outcomes",
  "delayed-explanation": "an explanation withheld until late",
  "small-event": "a small event with unexpected consequences",
  "retrospective-reinterpretation": "an ending that reinterprets what came before",
  "open-meaningful": "an unresolved but meaningful ending",
} as const;
export type Structure = keyof typeof structures;

export const endings = {
  resolution: "a resolution", realization: "a personal realization", reversal: "a credible reversal", bittersweet: "a bittersweet conclusion",
  open: "an open ending that still feels significant", reconciliation: "a reconciliation", "humorous-payoff": "a humorous payoff",
  quiet: "a quiet conclusion", insight: "a philosophical insight", reinterpretation: "a new understanding of an earlier event",
  partial: "a partial resolution",
} as const;
export type Ending = keyof typeof endings;

/** Endings that fit each structure. */
export const structureEndings: Record<Structure, readonly Ending[]> = {
  classical: ["resolution", "reconciliation", "bittersweet", "humorous-payoff", "quiet"],
  escalation: ["resolution", "reversal", "partial", "bittersweet", "humorous-payoff"],
  "mystery-revelation": ["resolution", "realization", "reinterpretation", "partial"],
  reversal: ["reversal", "humorous-payoff", "reinterpretation", "bittersweet"],
  circular: ["quiet", "insight", "reinterpretation", "bittersweet"],
  "personal-insight": ["realization", "insight", "quiet", "bittersweet"],
  "dilemma-choice": ["realization", "bittersweet", "open", "quiet", "partial"],
  "expectation-outcome": ["reversal", "humorous-payoff", "bittersweet", "realization"],
  "delayed-explanation": ["reinterpretation", "resolution", "realization"],
  "small-event": ["quiet", "humorous-payoff", "realization", "bittersweet", "reconciliation"],
  "retrospective-reinterpretation": ["reinterpretation", "realization", "bittersweet"],
  "open-meaningful": ["open", "partial", "insight"],
};

export const openings = ["an unexpected discovery", "a changed everyday situation", "a question", "a conversation already in progress", "a strange observation", "an important decision", "a striking contrast", "an unexplained object", "a quiet reflection", "an imminent event"] as const;

/** Narrative techniques and the complexity they add; a story uses one or two. */
export const techniques = {
  foreshadowing: { description: "foreshadowing", complexity: 0 },
  "setup-payoff": { description: "a setup and its payoff", complexity: 0 },
  "dramatic-irony": { description: "dramatic irony: the listener knows something a character does not", complexity: 1 },
  subtext: { description: "subtext: what matters is left unsaid", complexity: 0 },
  misdirection: { description: "misdirection", complexity: 1 },
  "red-herring": { description: "a red herring", complexity: 1 },
  "unreliable-narration": { description: "unreliable narration", complexity: 2 },
  flashback: { description: "one brief flashback", complexity: 1 },
  "repetition-meaning": { description: "a repeated phrase whose meaning changes", complexity: 0 },
  symbolism: { description: "a symbolic object or image", complexity: 0 },
  contrast: { description: "contrast between two things", complexity: 0 },
  juxtaposition: { description: "juxtaposition of two scenes or ideas", complexity: 0 },
  "in-medias-res": { description: "starting in the middle of the action", complexity: 0 },
  "gradual-revelation": { description: "gradual revelation", complexity: 0 },
  "final-detail": { description: "a revealing final detail", complexity: 0 },
  omission: { description: "a meaningful omission", complexity: 1 },
  callback: { description: "a callback to the opening", complexity: 0 },
  "quiet-characterization": { description: "quiet characterization through small actions, without tricks", complexity: 0 },
} as const;
export type Technique = keyof typeof techniques;

export const themes = ["scientific discovery", "relationships", "ethics", "identity", "memory", "mortality", "knowledge", "trust", "power", "technology", "social norms", "responsibility", "courage", "friendship", "cultural encounter", "historical change", "humans and nature", "work", "home", "time"] as const;
export const paces = { "slow-reflective": "slow and reflective", rapid: "rapid", accelerating: "gradually accelerating", "quiet-observation": "quiet observation" } as const;
export type Pace = keyof typeof paces;
export const seasons = ["unspecified", "spring", "summer", "autumn", "winter"] as const;
export const times = ["unspecified", "morning", "afternoon", "evening", "night"] as const;

/** The dimensions a specification has, for metrics and history. */
export const dimensionNames = [
  "genre", "realism", "era", "region", "environment", "institution", "role", "age", "competence", "temperament", "goal", "moral",
  "agency", "transformation", "relationship", "cast", "form", "perspective", "conflict", "motivation", "structure", "ending", "tone",
  "opening", "techniques", "themes", "pace", "season", "time",
] as const;
export type DimensionName = (typeof dimensionNames)[number];
