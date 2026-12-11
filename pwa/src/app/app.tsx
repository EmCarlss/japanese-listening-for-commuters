import { useEffect, useState } from "react";
import { resumeCreation } from "../lesson/creation.ts";
import { LabScreen } from "../screens/lab.tsx";
import { LibraryScreen } from "../screens/library.tsx";
import { LoginScreen } from "../screens/login.tsx";
import { NewLessonScreen } from "../screens/new-lesson.tsx";
import { PlayerScreen } from "../screens/player.tsx";
import { SettingsScreen } from "../screens/settings.tsx";
import { api, unauthenticatedEvent } from "./api.ts";
import { AppProvider } from "./context.tsx";
import { requestPersistence } from "./db.ts";
import { useLabels } from "./i18n.ts";
import { restoreLastRoute, useRoute } from "./router.ts";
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
  return (
    <>
      {route.name === "library" && <LibraryScreen />}
      {route.name === "new" && <NewLessonScreen />}
      {route.name === "lesson" && <PlayerScreen id={route.id} />}
      {route.name === "lab" && <LabScreen />}
      {route.name === "settings" && <SettingsScreen onSignedOut={onSignedOut} />}
      {update.ready && route.name !== "lesson" && (
        <div className="update-pill" role="status">
          {labels.updateReady}
          <button type="button" onClick={update.apply}>{labels.update}</button>
        </div>
      )}
    </>
  );
}
