import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import type { Catalog, ModelInfo } from "../../shared/api.ts";
import { sameVoice, type VoiceRef } from "../../shared/audio/speech.ts";
import { PlaybackController } from "../audio/controller.ts";
import { MediaElementEngine, WebAudioEngine } from "../audio/engines.ts";
import { AudioLibrary } from "../audio/library.ts";
import { api } from "./api.ts";
import { get, put } from "./db.ts";
import { learnerTimings } from "./learner.ts";
import { getPrefs, usePrefs } from "./prefs.ts";

// Shared app state: the server's catalog (cached for offline use), the audio library and playback controller, and
// connectivity.

type AppState = {
  catalog: Catalog | null;
  catalogError: string | null;
  refreshCatalog: () => Promise<void>;
  controller: PlaybackController;
  library: AudioLibrary;
  online: boolean;
};

const AppContext = createContext<AppState | null>(null);

let catalogVersion = "offline";

export function AppProvider({ children }: { children: ReactNode }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [online, setOnline] = useState(navigator.onLine);

  const { library, controller } = useMemo(() => {
    const library = new AudioLibrary(() => catalogVersion);
    const webaudio = new WebAudioEngine();
    const media = new MediaElementEngine();
    const controller = new PlaybackController(library, { webaudio, media }, () => getPrefs().engine);
    // Read-only measurements for the speech lab and tests: latencies, load sources and how many sounds are playing.
    // No lesson content.
    (window as Window & { jlcDiagnostics?: unknown }).jlcDiagnostics = {
      latency: controller.latency,
      loads: library.timings,
      playing: () => Number(webaudio.active()) + Number(media.active()),
      status: () => controller.state.status,
      vocabularyWrites: learnerTimings,
      /** The audio clock and word timings of the playing unit, to measure how closely highlighting follows. */
      clock: () => {
        const state = controller.state;
        return state.status === "playing" && state.tokens ? { position: state.handle.position(), tokens: state.tokens } : null;
      },
    };
    return { library, controller };
  }, []);

  async function refreshCatalog() {
    try {
      const fresh = await api.catalog();
      catalogVersion = fresh.version;
      setCatalog(fresh);
      setCatalogError(null);
      await put("kv", "catalog", fresh);
    } catch (error) {
      const stored = (await get("kv", "catalog")) as Catalog | undefined;
      if (stored) {
        catalogVersion = stored.version;
        setCatalog(current => current ?? { ...stored, ai: { enabled: false, reason: "Offline" } });
      }
      setCatalogError(error instanceof Error ? error.message : "The catalog could not be loaded.");
    }
  }

  useEffect(() => {
    void refreshCatalog();
    const up = () => {
      setOnline(true);
      void refreshCatalog();
    };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    // The connection can change between the first render and these listeners; read it again so that event is not lost.
    setOnline(navigator.onLine);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);

  const value = useMemo(() => ({ catalog, catalogError, refreshCatalog, controller, library, online }), [catalog, catalogError, controller, library, online]);
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp outside AppProvider");
  return value;
}

/** The voice to use: the learner's choice when the server still offers it, otherwise the server default. */
export function useVoice(): { voice: VoiceRef | null; model: ModelInfo | undefined; mock: boolean } {
  const { catalog } = useApp();
  const prefs = usePrefs();
  if (!catalog) return { voice: null, model: undefined, mock: false };
  const offered = (voice: VoiceRef | null) => {
    if (!voice) return false;
    const provider = catalog.providers.find(item => item.id === voice.provider);
    return !!provider?.models.some(model => model.id === voice.model) && !!provider.voices.some(item => item.id === voice.voice && item.id !== "none");
  };
  const voice = offered(prefs.voice) ? prefs.voice : offered(catalog.defaultVoice) ? catalog.defaultVoice : null;
  const provider = voice ? catalog.providers.find(item => item.id === voice.provider) : undefined;
  return { voice, model: provider?.models.find(model => model.id === voice?.model), mock: provider?.mock ?? false };
}

export function isDefaultVoice(catalog: Catalog | null, voice: VoiceRef | null) {
  return sameVoice(catalog?.defaultVoice ?? undefined, voice ?? undefined);
}
