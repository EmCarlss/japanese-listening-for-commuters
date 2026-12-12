import { AudioLines, BookmarkCheck, Library, Repeat, Settings } from "lucide-react";
import { useEffect, useState } from "react";
import { resumeCreation } from "../lesson/creation.ts";
import { LabScreen } from "../screens/lab.tsx";
import { LibraryScreen } from "../screens/library.tsx";
import { LoginScreen } from "../screens/login.tsx";
import { NewLessonScreen } from "../screens/new-lesson.tsx";
import { PlayerScreen } from "../screens/player.tsx";
import { SettingsScreen } from "../screens/settings.tsx";
import { ReviewScreen } from "../screens/review.tsx";
import { WordsScreen } from "../screens/words.tsx";
import { api, unauthenticatedEvent } from "./api.ts";
import { AppProvider } from "./context.tsx";
import { requestPersistence } from "./db.ts";
import { useLabels } from "./i18n.ts";
import { navigate, restoreLastRoute, type Route, useRoute } from "./router.ts";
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
  const rail: { route: Route; label: string; icon: React.ReactNode; current: boolean }[] = [
    { route: { name: "library" }, label: labels.library, icon: <Library aria-hidden />, current: route.name === "library" || route.name === "new" || route.name === "lesson" },
    { route: { name: "words" }, label: labels.wordsShort, icon: <BookmarkCheck aria-hidden />, current: route.name === "words" },
    { route: { name: "review" }, label: labels.reviewShort, icon: <Repeat aria-hidden />, current: route.name === "review" },
    { route: { name: "lab" }, label: labels.speechLab, icon: <AudioLines aria-hidden />, current: route.name === "lab" },
    { route: { name: "settings" }, label: labels.settings, icon: <Settings aria-hidden />, current: route.name === "settings" },
  ];
  // On wide screens a navigation rail sits beside every screen; on phones each screen has its own controls. The rail
  // is always rendered and only shown by CSS, so resizing never remounts a screen or loses its state.
  return (
    <div className="shell">
      <nav className="rail" aria-label={labels.appName}>
        {rail.map(item => (
          <button key={item.route.name} type="button" aria-current={item.current ? "page" : undefined} onClick={() => navigate(item.route)}>
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
      <div className="shell-main">
      {route.name === "library" && <LibraryScreen />}
      {route.name === "new" && <NewLessonScreen />}
      {route.name === "lesson" && <PlayerScreen id={route.id} />}
      {route.name === "lab" && <LabScreen />}
      {route.name === "words" && <WordsScreen />}
      {route.name === "review" && <ReviewScreen key={`${route.mode ?? "full"}-${route.lessonId ?? ""}`} mode={route.mode ?? "full"} lessonId={route.lessonId} />}
      {route.name === "settings" && <SettingsScreen onSignedOut={onSignedOut} />}
      {update.ready && route.name !== "lesson" && (
        <div className="update-pill" role="status">
          {labels.updateReady}
          <button type="button" onClick={update.apply}>{labels.update}</button>
        </div>
      )}
      </div>
    </div>
  );
}
