import { addDays } from "../../shared/lesson/settings.ts";
import type { NewsCategory, NewsRefreshRequest } from "../../shared/news/model.ts";
import { normalizeUrl } from "../../shared/news/url.ts";
import { eventIdFor, type ResearchOutput } from "./validate.ts";

// Fixtures for the mock news researcher: fictional events about fictional places and organizations, on reserved
// example domains, dated relative to the request. They exercise grounding (one story without a date, one source the
// search never returned, one local story unrelated to the area), merging (a second refresh returns new events and a
// later report about a known one) and the empty result (a third refresh finds nothing new).

type Fixture = {
  readonly key: string;
  readonly category: NewsCategory;
  /** Days before the request date; null for a story whose sources state no date. */
  readonly daysAgo: number | null;
  readonly time?: string;
  readonly summary: string;
  readonly titles: { readonly en: string; readonly sv: string; readonly ja: string };
  readonly relation?: "located" | "affects" | "nearby" | "none";
  /** A second source the search did not return: grounding must drop it. */
  readonly unretrieved?: boolean;
  /** A later report about this fixture's event (second refresh). */
  readonly follows?: string;
};

const global1: Fixture[] = [
  { key: "g-rate", category: "economy", daysAgo: 0, time: "08:15", summary: "The fictional Northland Central Bank lowered its policy rate by 0.25 points to 1.5 percent, citing slowing inflation.", titles: { en: "New policy rate decision from the Northland Central Bank", sv: "Nytt räntebesked från Northlands centralbank", ja: "ノースランド中央銀行の新たな金利判断" } },
  { key: "g-trade", category: "economy", daysAgo: 2, summary: "Fictional trade statistics show exports between the Aurora Union countries fell by four percent in the autumn.", titles: { en: "New figures on trade within the Aurora Union", sv: "Nya siffror om handeln inom Aurora-unionen", ja: "オーロラ連合内の貿易に関する新しい数字" } },
  { key: "g-outlook", category: "economy", daysAgo: 4, summary: "A fictional economic institute revised its forecast for world growth next year down to 2.1 percent.", titles: { en: "New outlook for the world economy from the Meridian Institute", sv: "Nya utsikter för världsekonomin från Meridian-institutet", ja: "メリディアン研究所による世界経済の新しい見通し" } },
  { key: "g-wages", category: "economy", daysAgo: 6, summary: "Fictional wage negotiations in Northland's industry ended with a three-year agreement.", titles: { en: "Outcome of the wage talks in Northland's industry", sv: "Besked i lönerörelsen inom Northlands industri", ja: "ノースランド産業界の賃金交渉に結果" } },
  { key: "g-exoplanet", category: "science", daysAgo: 0, time: "07:30", summary: "Astronomers at the fictional Aurora Observatory detected water vapour in the atmosphere of a distant exoplanet.", titles: { en: "New findings in exoplanet research", sv: "Nya rön inom forskningen om exoplaneter", ja: "系外惑星の研究で新たな発見" } },
  { key: "g-memory", category: "health", daysAgo: 1, summary: "A fictional university study found that regular exercise improved memory test scores in older adults.", titles: { en: "New research on exercise and memory", sv: "Ny forskning om motion och minne", ja: "運動と記憶に関する新しい研究" } },
  { key: "g-election", category: "politics", daysAgo: 3, summary: "Voters in the fictional republic of Velmora approved a constitutional reform in a referendum.", titles: { en: "Result of Velmora's constitutional referendum", sv: "Resultatet av Velmoras folkomröstning om grundlagen", ja: "ベルモラの憲法改正をめぐる国民投票の結果" } },
  { key: "g-ice", category: "climate", daysAgo: 5, summary: "The fictional Polar Institute reported that this year's sea-ice minimum was the third lowest on record.", titles: { en: "New measurements of Arctic sea ice", sv: "Nya mätningar av havsisen i Arktis", ja: "北極の海氷に関する新しい観測結果" } },
  { key: "g-museum", category: "culture", daysAgo: 6, summary: "The fictional National Museum of Velmora announced that it will return 40 artefacts to their country of origin.", titles: { en: "New decision on the collections of Velmora's national museum", sv: "Nytt beslut om samlingarna på Velmoras nationalmuseum", ja: "ベルモラ国立博物館の収蔵品をめぐる新たな決定" } },
  { key: "g-final", category: "sport", daysAgo: 1, summary: "Fjordvik FC won the final of the fictional Northern Cup 2–1 after extra time.", titles: { en: "The Northern Cup final has been played", sv: "Finalen i Nordcupen är spelad", ja: "ノーザンカップの決勝が行われる" } },
  { key: "g-undated", category: "science", daysAgo: null, summary: "An undated fictional report about a battery chemistry breakthrough.", titles: { en: "Undated battery research", sv: "Odaterad batteriforskning", ja: "日付のない電池研究" }, unretrieved: true },
];

const global2: Fixture[] = [
  { key: "g-chips", category: "science", daysAgo: 0, time: "10:05", summary: "A fictional chipmaker in Northland opened a factory for energy-efficient processors.", titles: { en: "New factory plans in Northland's chip industry", sv: "Nya fabriksplaner inom Northlands chipsindustri", ja: "ノースランドの半導体産業に新工場計画" } },
  { key: "g-rate-2", category: "economy", daysAgo: 0, time: "11:40", summary: "Later coverage: the fictional Northland Central Bank's governor explained the rate cut at a press conference.", titles: { en: "unused", sv: "unused", ja: "unused" }, follows: "g-rate" },
];

const country1: Fixture[] = [
  { key: "c-budget", category: "politics", daysAgo: 0, summary: "The fictional national government presented a budget with more money for rail maintenance.", titles: { en: "New national budget proposal on rail maintenance", sv: "Nytt budgetförslag om underhåll av järnvägen", ja: "鉄道の保守をめぐる新しい予算案" } },
  { key: "c-jobs", category: "economy", daysAgo: 2, summary: "Fictional national statistics show unemployment fell to 6.8 percent.", titles: { en: "New unemployment figures from the statistics office", sv: "Nya arbetslöshetssiffror från statistikmyndigheten", ja: "統計局による失業率の新しい数字" } },
  { key: "c-prize", category: "culture", daysAgo: 4, summary: "A fictional debut novel won the national literature prize.", titles: { en: "This year's national literature prize has been awarded", sv: "Årets nationella litteraturpris har delats ut", ja: "今年の国内文学賞が決定" } },
];

const region1: Fixture[] = [
  { key: "r-hospital", category: "health", daysAgo: 1, relation: "located", summary: "The fictional regional council decided to build a new emergency ward at Fjordvik hospital.", titles: { en: "New decision on emergency care at Fjordvik hospital", sv: "Nytt beslut om akutvården på Fjordviks sjukhus", ja: "フィヨルドヴィーク病院の救急医療に新たな決定" } },
  { key: "r-storm", category: "climate", daysAgo: 3, relation: "affects", summary: "A fictional autumn storm caused power cuts for 4,000 households in the region.", titles: { en: "Consequences of the autumn storm in the region", sv: "Följderna av höststormen i regionen", ja: "地域を襲った秋の嵐の影響" } },
];

const locality1: Fixture[] = [
  { key: "l-ferry", category: "politics", daysAgo: 2, relation: "located", summary: "The fictional municipality decided to keep the ferry line to Fjordvik island running all winter.", titles: { en: "New decision on the Fjordvik ferry line", sv: "Nytt beslut om färjelinjen till Fjordvik", ja: "フィヨルドヴィーク航路をめぐる新たな決定" } },
  { key: "l-national", category: "economy", daysAgo: 1, relation: "none", summary: "National interest rates, unrelated to the town.", titles: { en: "Unrelated national news", sv: "Orelaterad rikesnyhet", ja: "無関係な全国ニュース" } },
];

const pools: Record<NewsRefreshRequest["scope"]["kind"], readonly (readonly Fixture[])[]> = {
  global: [global1, global2],
  country: [country1],
  region: [region1],
  locality: [locality1],
};

const urlOf = (scopeId: string, key: string) => `https://news.example/mock/${encodeURIComponent(scopeId.replace(/[^\w]+/gu, "-"))}/${key}`;

function asStory(fixture: Fixture, request: NewsRefreshRequest, knownIds: ReadonlySet<string>): ResearchOutput["stories"][number] {
  const date = fixture.daysAgo === null ? null : addDays(request.date, -fixture.daysAgo);
  const published = date && fixture.time ? `${date}T${fixture.time}:00+01:00` : date;
  const url = urlOf(request.scope.id, fixture.key);
  const followed = fixture.follows ? eventIdFor([normalizeUrl(urlOf(request.scope.id, fixture.follows)) as string]) : null;
  return {
    headline: fixture.summary,
    summary: fixture.summary,
    facts: [fixture.summary],
    claims: [],
    category: fixture.category,
    tags: ["mock"],
    event_date: date,
    geography: fixture.relation ? { relation: fixture.relation, evidence: "Mock fixture: the fictional report names the area." } : null,
    same_as: followed && knownIds.has(followed) ? followed : null,
    sources: [
      { url, title: `Mock report: ${fixture.summary}`, publisher: "Mock News (fictional)", published, updated: null },
      ...(fixture.unretrieved ? [{ url: `${url}-elsewhere`, title: "Never retrieved", publisher: "Mock", published, updated: null }] : []),
    ],
  };
}

/**
 * The mock's research answer: the first pool whose events are not all known yet, minus those already known, and the
 * addresses the "search" retrieved (every fixture address except the deliberately unretrieved ones).
 */
export function mockRefresh(request: NewsRefreshRequest, _now: Date) {
  const text = JSON.stringify(request.scope).toLowerCase();
  if (text.includes("mock-empty")) return { stories: [], retrieved: [], dropped: 0 };
  const knownIds = new Set(request.known.map(item => item.id));
  const isKnown = (fixture: Fixture) => knownIds.has(eventIdFor([normalizeUrl(urlOf(request.scope.id, fixture.key)) as string]));
  const pool = pools[request.scope.kind].find(fixtures => fixtures.some(fixture => !fixture.follows && !isKnown(fixture) && fixture.daysAgo !== null))
    ?? [];
  const fixtures = pool.filter(fixture => fixture.follows ? !isKnown(fixture) : !isKnown(fixture))
    .filter(fixture => request.categories.includes(fixture.category));
  const stories = fixtures.map(fixture => asStory(fixture, request, knownIds));
  const retrieved = fixtures.map(fixture => urlOf(request.scope.id, fixture.key));
  return { stories, retrieved, dropped: 0 };
}

const bySummary = new Map([...global1, ...global2, ...country1, ...region1, ...locality1].map(fixture => [fixture.summary, fixture]));

/** Titles for the grounded mock events, from the fixtures: English or Swedish (English for other languages) and Japanese. */
export function mockTitles(stories: readonly { report: { summary: string } }[], language: string) {
  const result = new Map<number, { title: string; ja: string }>();
  stories.forEach((story, index) => {
    const fixture = bySummary.get(story.report.summary);
    if (!fixture) return;
    result.set(index, { title: `${language === "sv" ? fixture.titles.sv : fixture.titles.en} (mock)`, ja: fixture.titles.ja });
  });
  return result;
}
