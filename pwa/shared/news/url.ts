// Deterministic URL handling for news provenance: a comparable form of a source address, for grounding (was this
// address actually retrieved?) and for recognising the same report again. No network access.

const tracking = /^(utm_|fbclid|gclid|mc_cid|mc_eid|ocid|cmpid)/iu;

/** A comparable form of a URL: lowercase host without www, no fragment, no tracking parameters, no trailing slash. */
export function normalizeUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    const host = url.hostname.toLowerCase().replace(/^www\./u, "");
    const params = [...url.searchParams].filter(([key]) => !tracking.test(key)).sort(([a], [b]) => a.localeCompare(b));
    const query = params.length > 0 ? `?${new URLSearchParams(params).toString()}` : "";
    return `${host}${url.pathname.replace(/\/+$/u, "")}${query}`;
  } catch {
    return undefined;
  }
}

/** Whether a value is an absolute http or https address without credentials, safe to show as a link. */
export function isWebAddress(value: string) {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password && url.hostname.includes(".");
  } catch {
    return false;
  }
}

/**
 * A publication date written in the address itself, such as /2026/12/11/ or /20261211/: deterministic evidence that
 * can corroborate the date the research model read on the page. Undefined when the address has no clear date.
 */
export function dateInUrl(value: string): string | undefined {
  let path: string;
  try {
    path = new URL(value).pathname;
  } catch {
    return undefined;
  }
  const valid = (year: string, month: string, day: string) => {
    const date = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    const parsed = new Date(`${date}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date && Number(year) >= 2000 ? date : undefined;
  };
  const separated = /\/(20\d{2})[/-](\d{1,2})[/-](\d{1,2})(?=[/-]|$)/u.exec(path);
  if (separated) return valid(separated[1], separated[2], separated[3]);
  const compact = /\/(20\d{2})(\d{2})(\d{2})(?=[/_-]|$)/u.exec(path);
  if (compact) return valid(compact[1], compact[2], compact[3]);
  return undefined;
}
