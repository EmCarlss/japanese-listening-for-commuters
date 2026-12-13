import type { NewsScope, ScopeKind } from "./model.ts";

// Geographical preferences and the catalogue views derived from them. Everything is entered by the learner and kept
// on the device: no GPS, no position, no inference from the network address. A place's identity is a canonical key
// built from its structured fields (country code, region, municipality, locality), so same-named localities in
// different regions stay distinct and a changed display label never changes the identity.

/** A place the learner follows. Only the fields of its level and above are meaningful. */
export type Place = {
  readonly kind: Exclude<ScopeKind, "global">;
  readonly country: string;
  readonly region?: string;
  readonly municipality?: string;
  readonly locality?: string;
  /** The learner's own name for it, shown instead of the derived one. Does not affect its identity. */
  readonly label?: string;
};

/** Where the learner lives. Every field is optional; the views it implies are derived from what is filled in. */
export type Home = {
  readonly country?: string;
  readonly region?: string;
  readonly municipality?: string;
  readonly locality?: string;
};

export type NewsPrefs = {
  readonly home: Home;
  /** Additional countries, regions and towns to follow. */
  readonly places: readonly Place[];
  /** Order of the views by scope id (views not listed follow in their derived order) and views hidden by the learner. */
  readonly scopeOrder: readonly string[];
  readonly hiddenScopes: readonly string[];
  readonly categoryOrder: readonly string[];
  readonly hiddenCategories: readonly string[];
  /** Titles in the support language (default) or in Japanese. */
  readonly titleLanguage: "support" | "ja";
};

export const defaultNewsPrefs: NewsPrefs = {
  home: {},
  places: [],
  scopeOrder: [],
  hiddenScopes: [],
  categoryOrder: [],
  hiddenCategories: [],
  titleLanguage: "support",
};

export const globalScope: NewsScope = { id: "global", kind: "global" };

const part = (value: string | undefined) => (value ?? "").normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
const clean = (value: string | undefined) => {
  const text = (value ?? "").normalize("NFKC").trim().replace(/\s+/gu, " ");
  return text ? text.slice(0, 80) : undefined;
};

export const isCountryCode = (value: unknown): value is string => typeof value === "string" && /^[A-Z]{2}$/u.test(value);

/** The canonical key of a place: country, then region, municipality and locality as far as its level goes. */
export function placeKey(place: Pick<Place, "kind" | "country" | "region" | "municipality" | "locality">) {
  const country = place.country.toUpperCase();
  if (place.kind === "country") return country;
  if (place.kind === "region") return `${country}/${part(place.region)}`;
  return `${country}/${part(place.region)}/${part(place.municipality)}/${part(place.locality)}`;
}

/** A place as a scope for the server: only the coarse fields of its level. */
export function placeScope(place: Place): NewsScope {
  const country = place.country.toUpperCase();
  const region = clean(place.region);
  const municipality = clean(place.municipality);
  const locality = clean(place.locality);
  const base = { id: placeKey(place), kind: place.kind, country };
  if (place.kind === "country") return base;
  if (place.kind === "region") return { ...base, ...(region ? { region } : {}) };
  return { ...base, ...(region ? { region } : {}), ...(municipality ? { municipality } : {}), ...(locality ? { locality } : {}) };
}

/** Whether a place has what its level needs: a country; a region; or a locality or municipality. */
export function validPlace(place: Place) {
  if (!isCountryCode(place.country.toUpperCase())) return false;
  if (place.kind === "region") return !!clean(place.region);
  if (place.kind === "locality") return !!clean(place.locality) || !!clean(place.municipality);
  return true;
}

/** The places the home location implies: its country, its region and its town (or municipality). */
export function homePlaces(home: Home): Place[] {
  if (!home.country || !isCountryCode(home.country)) return [];
  const places: Place[] = [{ kind: "country", country: home.country }];
  if (clean(home.region)) places.push({ kind: "region", country: home.country, region: home.region });
  if (clean(home.locality) || clean(home.municipality)) {
    places.push({ kind: "locality", country: home.country, region: home.region, municipality: home.municipality, locality: home.locality });
  }
  return places;
}

export type CatalogScope = { readonly scope: NewsScope; readonly place?: Place; readonly home: boolean };

/**
 * Every view the learner could see, in order: global, the home country, region and town, then the additional places,
 * duplicates removed, then reordered by the learner's order. Hidden views are included and marked by the caller.
 */
export function allScopes(prefs: Pick<NewsPrefs, "home" | "places" | "scopeOrder">): CatalogScope[] {
  const result: CatalogScope[] = [{ scope: globalScope, home: false }];
  const seen = new Set(["global"]);
  for (const [place, home] of [...homePlaces(prefs.home).map(item => [item, true] as const), ...prefs.places.map(item => [item, false] as const)]) {
    if (!validPlace(place)) continue;
    const scope = placeScope(place);
    if (seen.has(scope.id)) continue;
    seen.add(scope.id);
    result.push({ scope, place, home });
  }
  const rank = (id: string) => {
    const index = prefs.scopeOrder.indexOf(id);
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };
  return result
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank(a.item.scope.id) - rank(b.item.scope.id) || a.index - b.index)
    .map(({ item }) => item);
}

/** The views shown in the catalogue, in order. Global is shown unless hidden; at least one view always remains. */
export function visibleScopes(prefs: NewsPrefs): CatalogScope[] {
  const all = allScopes(prefs);
  const shown = all.filter(item => !prefs.hiddenScopes.includes(item.scope.id));
  return shown.length > 0 ? shown : all.slice(0, 1);
}

/** The name shown for a scope. Country names come from the platform, in the interface language. */
export function scopeLabel(scope: NewsScope, place: Place | undefined, language: string, globalLabel: string) {
  if (place?.label?.trim()) return place.label.trim();
  if (scope.kind === "global") return globalLabel;
  if (scope.kind === "country") return countryName(scope.country ?? "", language);
  if (scope.kind === "region") return scope.region ?? countryName(scope.country ?? "", language);
  return scope.locality ?? scope.municipality ?? scope.region ?? countryName(scope.country ?? "", language);
}

export function countryName(code: string, language: string) {
  try {
    return new Intl.DisplayNames([language, "en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** ISO 3166-1 alpha-2 codes the platform can name, for the country picker. */
export function countryCodes(language: string): { code: string; name: string }[] {
  const codes: string[] = [];
  for (let first = 65; first <= 90; first++) {
    for (let second = 65; second <= 90; second++) codes.push(String.fromCharCode(first, second));
  }
  let names: Intl.DisplayNames | undefined;
  try {
    names = new Intl.DisplayNames([language, "en"], { type: "region", fallback: "none" });
  } catch {
    return [];
  }
  const collator = new Intl.Collator(language);
  return codes
    .map(code => ({ code, name: names?.of(code) }))
    // Exclude user-assigned and reserved codes the platform cannot name, and the unknown region.
    .filter((item): item is { code: string; name: string } => !!item.name && item.name !== item.code && !/^(AA|Q[M-Z]|X[A-Z]|ZZ|EU|EZ|UN)$/u.test(item.code))
    .sort((a, b) => collator.compare(a.name, b.name));
}

/** A textual description of a scope for the research prompt, in English. */
export function describeScope(scope: NewsScope) {
  const country = scope.country ? `${countryName(scope.country, "en")} (${scope.country})` : "";
  switch (scope.kind) {
    case "global":
      return "the world: internationally significant news";
    case "country":
      return `${country}: national news from and about this country`;
    case "region":
      return `the region ${scope.region ?? "?"} in ${country}: regional news`;
    case "locality": {
      const town = scope.locality ?? scope.municipality ?? "?";
      const municipality = scope.municipality && scope.municipality !== scope.locality ? `, ${scope.municipality} municipality` : "";
      const region = scope.region ? `, ${scope.region}` : "";
      return `the town ${town}${municipality}${region}, ${country}: local news`;
    }
  }
}
