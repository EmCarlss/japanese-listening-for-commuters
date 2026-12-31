import { AudioLines, BookmarkCheck, Compass, Library, Repeat, Settings } from "lucide-react";
import { useEffect, useState } from "react";
import { resumeCreation } from "../lesson/creation.ts";
import { DiscoverScreen } from "../screens/discover.tsx";
import { LabScreen } from "../screens/lab.tsx";
import { NewsSettingsScreen } from "../screens/news-settings.tsx";
import { resumeRefresh } from "../news/catalog.ts";
import { resumeSuggestions } from "../stories/catalog.ts";
import { LibraryScreen } from "../screens/library.tsx";
import { LoginScreen } from "../screens/login.tsx";
import { NewLessonScreen } from "../screens/new-lesson.tsx";
import { PlayerScreen } from "../screens/player.tsx";
import { SettingsScreen } from "../screens/settings.tsx";
import { KanjiStudy } from "../screens/kanji-study.tsx";
import { ReviewHome, WordExercises } from "../screens/review.tsx";
import { WordsScreen } from "../screens/words.tsx";
import { api, unauthenticatedEvent } from "./api.ts";
import { AppProvider } from "./context.tsx";
import { requestPersistence } from "./db.ts";
import { useLabels } from "./i18n.ts";
import { isMainRoute, navigate, restoreLastRoute, type Route, useRoute } from "./router.ts";
import { useServiceWorker } from "./service-worker.ts";

// Session gate: the app shows the sign-in screen until the server confirms a session. Offline, a device that was
// signed in before opens straight to its saved lessons; the server re-checks the session when it is reachable.

const signedInKey = "jlc:signed-in";

restoreLastRoute();

export function App() {
  const [auth, setAuth] = useState<"checking" | "in" | "out">(() => (localStorage.getItem(signedInKey) ? "in" : "checking"));

  useEffect(() => {
    api.session()
      .then(session => setAuth(session.authenticated ? "in" : "out"))
      .catch(() => setAuth(current => (current === "checking" ? (localStorage.getItem(signedInKey) ? "in" : "out") : current)));
    const signOut = () => setAuth("out");
    window.addEventListener(unauthenticatedEvent, signOut);
    return () => window.removeEventListener(unauthenticatedEvent, signOut);
  }, []);

  useEffect(() => {
    if (auth === "in") {
      localStorage.setItem(signedInKey, "1");
      void requestPersistence();
      resumeCreation();
      // Collects a news refresh that was running when the app closed: a status request, never a new search.
      resumeRefresh();
      resumeSuggestions();
    }
    if (auth === "out") localStorage.removeItem(signedInKey);
  }, [auth]);

  if (auth === "checking") return null;
  if (auth === "out") return <LoginScreen onSignedIn={() => setAuth("in")} />;
  return (
    <AppProvider>
      <Screens onSignedOut={() => setAuth("out")} />
    </AppProvider>
  );
}

function Screens({ onSignedOut }: { onSignedOut: () => void }) {
  const route = useRoute();
  const update = useServiceWorker();
  const labels = useLabels();
  useEffect(() => {
    document.documentElement.lang = labels.lang;
  }, [labels.lang]);
  // The four destinations, then the secondary ones the rail also shows on wide screens.
  const destinations: { route: Route; label: string; icon: React.ReactNode; current: boolean }[] = [
    { route: { name: "discover" }, label: labels.discover, icon: <Compass aria-hidden />, current: route.name === "discover" },
    { route: { name: "review" }, label: labels.reviewShort, icon: <Repeat aria-hidden />, current: route.name === "review" },
    { route: { name: "library" }, label: labels.library, icon: <Library aria-hidden />, current: route.name === "library" || route.name === "new" },
    { route: { name: "words" }, label: labels.wordsShort, icon: <BookmarkCheck aria-hidden />, current: route.name === "words" },
  ];
  const secondary: typeof destinations = [
    { route: { name: "lab" }, label: labels.speechLab, icon: <AudioLines aria-hidden />, current: route.name === "lab" },
    { route: { name: "settings" }, label: labels.settings, icon: <Settings aria-hidden />, current: route.name === "settings" },
  ];
  const main = isMainRoute(route);
  // Switching destinations replaces the history entry, so the back gesture leaves a screen instead of cycling tabs.
  const go = (target: Route) => navigate(target, { replace: main });
  // On wide screens a navigation rail sits beside every screen; on phones a tab bar sits below the four destinations
  // and is hidden in lessons, settings and exercises. Both are always rendered and only shown by CSS, so resizing
  // never remounts a screen or loses its state.
  return (
    <div className="shell" data-tabbar={main || undefined} data-update={(update.ready && main) || undefined}>
      <nav className="rail" aria-label={labels.appName}>
        {[...destinations, ...secondary].map(item => (
          <button key={item.route.name} type="button" aria-current={item.current ? "page" : undefined} onClick={() => go(item.route)}>
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
      <div className="shell-main">
      {route.name === "discover" && <DiscoverScreen />}
      {route.name === "library" && <LibraryScreen />}
      {route.name === "new" && <NewLessonScreen />}
      {route.name === "lesson" && <PlayerScreen id={route.id} />}
      {route.name === "lab" && <LabScreen />}
      {route.name === "words" && <WordsScreen />}
      {route.name === "review" && (route.mode === "kanji" ? <KanjiStudy /> : route.mode ? <WordExercises key={route.mode} mode={route.mode} /> : <ReviewHome />)}
      {route.name === "settings" && (route.section === "news" ? <NewsSettingsScreen /> : <SettingsScreen onSignedOut={onSignedOut} />)}
      {main && (
        <nav className="tabbar" aria-label={labels.appName}>
          {destinations.map(item => (
            <button key={item.route.name} type="button" aria-current={item.current ? "page" : undefined} onClick={() => go(item.route)}>
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
      )}
      {/* Offered on the destinations only, where the screen leaves room for it: never over a lesson or a form. */}
      {update.ready && main && (
        <div className="update-pill" role="status">
          {labels.updateReady}
          <button type="button" onClick={update.apply}>{labels.update}</button>
        </div>
      )}
      </div>
    </div>
  );
}
