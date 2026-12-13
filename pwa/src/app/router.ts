import { useSyncExternalStore } from "react";

// A small history-based router. The installed app has no browser back button, so every screen has its own back
// control; history still works for Android's back gesture and desktop browsers.

export type Route =
  | { readonly name: "library" }
  | { readonly name: "new" }
  | { readonly name: "lesson"; readonly id: string }
  | { readonly name: "lab" }
  | { readonly name: "words" }
  /** Without a mode: the review screen. words: word exercises. quick: three word exercises between sentences. */
  | { readonly name: "review"; readonly mode?: "words" | "quick" }
  | { readonly name: "settings" };

export function parseRoute(pathname: string, search = ""): Route {
  const lesson = /^\/lesson\/([\w-]{1,64})$/u.exec(pathname);
  if (lesson) return { name: "lesson", id: lesson[1] };
  // Practice material is created from Review now; the former address leads there.
  if (pathname === "/new") return new URLSearchParams(search).has("practice") ? { name: "review" } : { name: "new" };
  if (pathname === "/lab") return { name: "lab" };
  if (pathname === "/words") return { name: "words" };
  if (pathname === "/review") return { name: "review" };
  if (pathname === "/review/quick") return { name: "review", mode: "quick" };
  if (pathname === "/review/words") return { name: "review", mode: "words" };
  if (pathname.startsWith("/review/")) return { name: "review" };
  if (pathname === "/settings") return { name: "settings" };
  return { name: "library" };
}

export function routePath(route: Route) {
  switch (route.name) {
    case "lesson":
      return `/lesson/${route.id}`;
    case "library":
      return "/";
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

/** Goes back within the app, or to the library when there is no in-app history. */
export function goBack() {
  if ((history.state as { app?: boolean } | null)?.app) history.back();
  else navigate({ name: "library" }, { replace: true });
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
