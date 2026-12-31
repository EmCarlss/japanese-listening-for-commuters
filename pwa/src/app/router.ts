import { useSyncExternalStore } from "react";

// A small history-based router. The installed app has no browser back button, so every screen has its own back
// control; history still works for Android's back gesture and desktop browsers.

export type Route =
  /** The home screen: content to listen to. */
  | { readonly name: "discover" }
  | { readonly name: "library" }
  | { readonly name: "new" }
  | { readonly name: "lesson"; readonly id: string }
  | { readonly name: "lab" }
  | { readonly name: "words" }
  /** Without a mode: the review screen. words: word exercises. quick: three word exercises between sentences. kanji: standalone reading. */
  | { readonly name: "review"; readonly mode?: "words" | "quick" | "kanji" }
  /** Without a section: all settings. news: the news catalogue's places and categories. */
  | { readonly name: "settings"; readonly section?: "news" };

export function parseRoute(pathname: string, search = ""): Route {
  const lesson = /^\/lesson\/([\w-]{1,64})$/u.exec(pathname);
  if (lesson) return { name: "lesson", id: lesson[1] };
  // Practice material is created from Review now; the former address leads there.
  if (pathname === "/new") return new URLSearchParams(search).has("practice") ? { name: "review" } : { name: "new" };
  if (pathname === "/lab") return { name: "lab" };
  if (pathname === "/words") return { name: "words" };
  if (pathname === "/review") return { name: "review" };
  if (pathname === "/review/kanji") return { name: "review", mode: "kanji" };
  if (pathname === "/review/quick") return { name: "review", mode: "quick" };
  if (pathname === "/review/words") return { name: "review", mode: "words" };
  if (pathname.startsWith("/review/")) return { name: "review" };
  if (pathname === "/settings") return { name: "settings" };
  if (pathname === "/settings/news") return { name: "settings", section: "news" };
  if (pathname === "/library") return { name: "library" };
  return { name: "discover" };
}

export function routePath(route: Route) {
  switch (route.name) {
    case "lesson":
      return `/lesson/${route.id}`;
    case "discover":
      return "/";
    case "library":
      return "/library";
    case "settings":
      return route.section ? `/settings/${route.section}` : "/settings";
    case "new":
      return "/new";
    case "review":
      return route.mode ? `/review/${route.mode}` : "/review";
    default:
      return `/${route.name}`;
  }
}

const listeners = new Set<() => void>();
let current = parseRoute(location.pathname, location.search);
const lastRouteKey = "jlc:last-route";

function notify() {
  current = parseRoute(location.pathname, location.search);
  try {
    localStorage.setItem(lastRouteKey, location.pathname);
  } catch {
    // Not essential.
  }
  window.scrollTo(0, 0);
  for (const listener of listeners) listener();
}

window.addEventListener("popstate", notify);

export function navigate(route: Route, options: { replace?: boolean } = {}) {
  const path = routePath(route);
  if (path === location.pathname + location.search) return;
  if (options.replace) history.replaceState({ app: true }, "", path);
  else history.pushState({ app: true }, "", path);
  notify();
}

/** Goes back within the app, or home when there is no in-app history. */
export function goBack() {
  goBackOr({ name: "discover" });
}

/** Goes back within the app, or to `fallback` when there is no in-app history (a deep link opened directly). */
export function goBackOr(fallback: Route) {
  if ((history.state as { app?: boolean } | null)?.app) history.back();
  else navigate(fallback, { replace: true });
}

/** The main destinations, reached from the tab bar: switching between them replaces history instead of stacking it. */
export const mainRoutes = ["discover", "review", "library", "words"] as const;
export type MainRoute = (typeof mainRoutes)[number];

export function isMainRoute(route: Route) {
  return (mainRoutes as readonly string[]).includes(route.name) && !(route.name === "review" && route.mode);
}

/** Reopens the lesson the learner was in when the app was last closed, for a cold start at the root. */
export function restoreLastRoute() {
  try {
    if (location.pathname !== "/") {
      localStorage.setItem(lastRouteKey, location.pathname);
      return;
    }
    const last = localStorage.getItem(lastRouteKey);
    // Only an open lesson is restored: reopening the app should continue listening, not reopen settings.
    if (last && parseRoute(last).name === "lesson") {
      history.replaceState(null, "", "/");
      history.pushState({ app: true }, "", last);
      current = parseRoute(last);
    }
    // Record where this launch actually is, including a direct load of a deeper page.
    localStorage.setItem(lastRouteKey, location.pathname);
  } catch {
    // Not essential.
  }
}

export function useRoute(): Route {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}
