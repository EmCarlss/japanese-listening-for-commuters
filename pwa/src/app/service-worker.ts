import { useEffect, useState } from "react";

// Service worker registration and safe updates. A new version installs in the background; the app offers to apply
// it outside a lesson, and only reloads when the learner taps Update.

export function useServiceWorker() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    if (!("serviceWorker" in navigator) || import.meta.env.DEV) return;
    let reloading = false;
    // The first worker taking control of a page that had none (a first visit) changes nothing the page shows, so it
    // must not reload: a reload then could discard what the learner just tapped. Only a replaced worker (an update the
    // learner applied) reloads.
    let controlled = navigator.serviceWorker.controller !== null;
    const onControllerChange = () => {
      if (!controlled) {
        controlled = true;
        return;
      }
      if (reloading) return;
      reloading = true;
      location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    void navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(registration => {
      const track = (worker: ServiceWorker | null) => {
        if (!worker) return;
        const check = () => {
          if (worker.state === "installed" && navigator.serviceWorker.controller) setWaiting(worker);
        };
        check();
        worker.addEventListener("statechange", check);
      };
      track(registration.waiting);
      registration.addEventListener("updatefound", () => track(registration.installing));
      // Check for updates when the app returns to the foreground.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") void registration.update().catch(() => undefined);
      });
    }).catch(() => undefined);
    return () => navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
  }, []);

  return { ready: waiting !== null, apply: () => waiting?.postMessage("skip-waiting") };
}
