import { AudioLines, ChevronLeft, ChevronRight, LogOut, Newspaper } from "lucide-react";
import { useEffect, useState } from "react";
import type { UsageSummary } from "../../shared/api.ts";
import type { SpellTechnique } from "../../shared/audio/articulation.ts";
import { frequencyDataVersion } from "../learner/frequency-source.ts";
import { kanjiDataVersion } from "../kanji/source.ts";
import { api } from "../app/api.ts";
import { useApp, useVoice } from "../app/context.tsx";
import { count, persistentStorage, requestPersistence, storageEstimate } from "../app/db.ts";
import { format, useLabels } from "../app/i18n.ts";
import { setPrefs, usePrefs } from "../app/prefs.ts";
import { goBack, navigate } from "../app/router.ts";
import { RepetitionSettings } from "../ui/repetition-settings.tsx";
import { Segmented, Switch } from "../ui/controls.tsx";

declare const __APP_BUILD__: string;

const usd = (value: number) => `$${value < 0.01 && value > 0 ? value.toFixed(4) : value.toFixed(2)}`;

function bytes(value: number | undefined) {
  if (value === undefined) return "–";
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(0)} kB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

export function SettingsScreen({ onSignedOut }: { onSignedOut: () => void }) {
  const labels = useLabels();
  const prefs = usePrefs();
  const { catalog, refreshCatalog, online } = useApp();
  const { voice } = useVoice();
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [storage, setStorage] = useState<{ usage?: number; quota?: number; persisted: boolean; lessons: number; audio: number }>();

  useEffect(() => {
    if (online) void api.usage().then(setUsage).catch(() => setUsage(null));
    void (async () => {
      const [estimate, lessons, audio] = await Promise.all([storageEstimate(), count("lessons"), count("audio")]);
      setStorage({ ...estimate, lessons, audio });
    })();
  }, [online]);

  const providers = catalog?.providers ?? [];
  const provider = providers.find(item => item.id === voice?.provider) ?? providers[0];
  const model = provider?.models.find(item => item.id === voice?.model) ?? provider?.models[0];

  function chooseVoice(update: { provider?: string; model?: string; voice?: string }) {
    const nextProvider = providers.find(item => item.id === (update.provider ?? provider?.id));
    if (!nextProvider) return;
    const nextModel = nextProvider.models.find(item => item.id === update.model) ?? (update.provider ? nextProvider.models[0] : model);
    const nextVoice = nextProvider.voices.find(item => item.id === update.voice) ?? (update.provider ? nextProvider.voices[0] : nextProvider.voices.find(item => item.id === voice?.voice) ?? nextProvider.voices[0]);
    if (!nextModel || !nextVoice) return;
    setPrefs({ voice: { provider: nextProvider.id, model: nextModel.id, voice: nextVoice.id } });
  }

  async function toggleAi(enabled: boolean) {
    await api.setAi(enabled);
    setUsage(await api.usage());
    await refreshCatalog();
  }

  return (
    <div className="screen">
      <div className="topbar">
        <button type="button" className="icon-button" aria-label={labels.back} onClick={goBack}><ChevronLeft aria-hidden /></button>
        <div className="topbar-title"><h1>{labels.settings}</h1></div>
        <span />
      </div>

      <div className="group" style={{ marginTop: 12 }}>
        <button type="button" className="row" onClick={() => navigate({ name: "settings", section: "news" })}>
          <Newspaper aria-hidden style={{ width: 20, color: "var(--accent)" }} />
          <span className="row-label">{labels.news}<p className="row-hint">{labels.newsSettingsHint}</p></span>
          <ChevronRight aria-hidden style={{ width: 18, color: "var(--ink-3)" }} />
        </button>
      </div>

      <h2 className="section-label">{labels.voice}</h2>
      <div className="group">
        <label className="row stack">
          <span className="row-label">{labels.provider}</span>
          <select className="field" value={provider?.id ?? ""} onChange={event => chooseVoice({ provider: event.target.value })}>
            {providers.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <label className="row stack">
          <span className="row-label">{labels.model}</span>
          <select className="field" value={model?.id ?? ""} onChange={event => chooseVoice({ model: event.target.value })}>
            {provider?.models.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
          {model?.note && <span className="row-hint">{model.note}</span>}
        </label>
        <label className="row stack">
          <span className="row-label">{labels.voice}</span>
          <select className="field" value={voice?.voice ?? ""} onChange={event => chooseVoice({ voice: event.target.value })}>
            {provider?.voices.map(item => <option key={item.id} value={item.id} disabled={item.id === "none"}>{item.label}</option>)}
          </select>
        </label>
      </div>

      <h2 className="section-label">{labels.playback}</h2>
      <div className="group">
        <div className="row stack">
          <span className="row-label">{labels.unitLabel}</span>
          <Segmented label={labels.unitLabel} value={prefs.listeningMode} onChange={listeningMode => setPrefs({ listeningMode })} options={[{ value: "phrase", label: labels.phraseMode }, { value: "sentence", label: labels.sentenceMode }]} />
        </div>
        <RepetitionSettings />
        <div className="row stack">
          <span className="row-label">{labels.engine}</span>
          <Segmented label={labels.engine} value={prefs.engine} onChange={engine => setPrefs({ engine })} options={[{ value: "webaudio", label: "Web Audio" }, { value: "media", label: "HTML audio" }]} />
        </div>
        <div className="row stack">
          <span className="row-label">{labels.phraseAudio}</span>
          <Segmented label={labels.phraseAudio} value={prefs.phraseAudio} onChange={phraseAudio => setPrefs({ phraseAudio })} options={[{ value: "auto", label: labels.phraseAuto }, { value: "separate", label: labels.phraseSeparate }]} />
        </div>
      </div>

      <h2 className="section-label">{labels.articulation}</h2>
      <div className="group">
        <label className="row stack">
          <span className="row-label">{labels.technique}</span>
          <select className="field" value={prefs.articulation.technique} onChange={event => setPrefs({ articulation: { ...prefs.articulation, technique: event.target.value as SpellTechnique } })}>
            <option value="mora-clips">{labels.techniqueMoraClips}</option>
            <option value="mora-chant">{labels.techniqueMoraChant}</option>
          </select>
        </label>
        <div className="row stack">
          <span className="row-label">{labels.units}</span>
          <Segmented
            label={labels.units}
            value={prefs.articulation.units}
            onChange={units => setPrefs({ articulation: { ...prefs.articulation, units } })}
            options={[{ value: "mora", label: labels.unitMora }, { value: "syllable", label: labels.unitSyllable }]}
          />
        </div>
        <div className="row stack">
          <span className="row-label">{labels.slowWordSource}</span>
          <Segmented
            label={labels.slowWordSource}
            value={prefs.articulation.slowWord}
            onChange={slowWord => setPrefs({ articulation: { ...prefs.articulation, slowWord } })}
            options={[{ value: "context", label: labels.slowWordContext }, { value: "generated", label: labels.slowWordGenerated }]}
          />
        </div>
        <p className="row-hint" style={{ padding: "0 16px 14px" }}>{labels.articulationHint}</p>
      </div>

      <h2 className="section-label">{labels.appearance}</h2>
      <div className="group">
        <div className="row stack">
          <span className="row-label">{labels.theme}</span>
          <Segmented label={labels.theme} value={prefs.theme} onChange={theme => setPrefs({ theme })} options={[{ value: "system", label: labels.system }, { value: "light", label: labels.light }, { value: "dark", label: labels.dark }]} />
        </div>
        <div className="row stack">
          <span className="row-label">{labels.interfaceLanguage}</span>
          <Segmented label={labels.interfaceLanguage} value={prefs.uiLanguage} onChange={uiLanguage => setPrefs({ uiLanguage })} options={[{ value: "auto", label: labels.automatic }, { value: "en", label: "English" }, { value: "sv", label: "Svenska" }]} />
        </div>
      </div>

      <h2 className="section-label">{labels.usage}</h2>
      {usage && (
        <>
          <div className="usage-hero">
            <div className="usage-figure">
              <span>{labels.todayUsage}</span>
              <strong>{usd(usage.today.usd)}</strong>
              <div className="meter"><span style={{ width: `${Math.min(100, (usage.today.usd / usage.limits.dailyUsd) * 100)}%` }} /></div>
              <small>{format(labels.limitOf, { limit: usage.limits.dailyUsd.toFixed(2) })}</small>
            </div>
            <div className="usage-figure">
              <span>{labels.thisMonth}</span>
              <strong>{usd(usage.month.usd)}</strong>
              <div className="meter"><span style={{ width: `${Math.min(100, (usage.month.usd / usage.limits.monthlyUsd) * 100)}%` }} /></div>
              <small>{format(labels.limitOf, { limit: usage.limits.monthlyUsd.toFixed(2) })}</small>
            </div>
          </div>
          <div className="group" style={{ marginTop: 10 }}>
            <div className="row">
              <Switch label={labels.aiGeneration} hint={usage.ai.envEnabled ? labels.aiGenerationHint : usage.ai.reason} checked={usage.ai.ownerEnabled && usage.ai.envEnabled} onChange={value => void toggleAi(value)} />
            </div>
            {usage.byKind.map(item => (
              <div key={`${item.kind}-${item.provider}`} className="row">
                <span className="row-label">{item.kind} · {item.provider}</span>
                <span className="row-value">{item.count} · {usd(item.usd)}</span>
              </div>
            ))}
            <div className="row">
              <span className="row-label">{labels.serverAudio}</span>
              <span className="row-value">{usage.audioCache.files} · {bytes(usage.audioCache.bytes)}{usage.audioCache.maxBytes ? ` / ${bytes(usage.audioCache.maxBytes)}` : ""}</span>
            </div>
          </div>
          {usage.recent.length > 0 && (
            <>
              <h2 className="section-label">{labels.recent}</h2>
              <div className="group event-list">
                {usage.recent.slice(0, 12).map(event => (
                  <div key={event.id} className="row">
                    <span className="row-label">
                      {event.kind} · {event.model}
                      <p className="row-hint">{new Date(event.createdAt).toLocaleString(labels.lang)} · {event.status} · {event.detail}</p>
                    </span>
                    <span className="row-value">{usd(event.actualUsd ?? event.reservedUsd)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}

      <h2 className="section-label">{labels.storage}</h2>
      <div className="group">
        <div className="row">
          <span className="row-label">
            {bytes(storage?.usage)}{storage?.quota ? ` / ${bytes(storage.quota)}` : ""}
            <p className="row-hint">{storage?.persisted ? labels.persisted : labels.notPersisted}{persistentStorage ? "" : " · memory only"}</p>
          </span>
          {!storage?.persisted && <button type="button" className="link-button" onClick={async () => {
            await requestPersistence();
            setStorage(current => current && { ...current, persisted: true });
          }}>Keep</button>}
        </div>
        <div className="row">
          <span className="row-label">{labels.library}</span>
          <span className="row-value">{storage?.lessons ?? 0} · {storage?.audio ?? 0} audio</span>
        </div>
      </div>

      <h2 className="section-label">{labels.dataSources}</h2>
      <div className="group data-sources">
        <p className="row-hint">
          {labels.dataSourcesKanji}{" "}
          <a href="https://www.edrdg.org/wiki/index.php/KANJIDIC_Project" target="_blank" rel="noreferrer">KANJIDIC</a>{" · "}
          <a href="https://www.edrdg.org/edrdg/licence.html" target="_blank" rel="noreferrer">{labels.licence}</a>
          {" · "}{format(labels.dataVersion, { version: kanjiDataVersion })}
        </p>
        <p className="row-hint">
          {labels.dataSourcesFrequency}{" "}
          <a href="https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project" target="_blank" rel="noreferrer">JMdict</a>
          {" · "}{format(labels.dataVersion, { version: frequencyDataVersion })}
        </p>
        <p className="row-hint">{labels.courseSources}{" "}
          <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA 4.0</a>
        </p>
        <p className="row-hint">{labels.dataSourcesAi}</p>
      </div>

      <div className="group" style={{ marginTop: 24 }}>
        <button type="button" className="row" onClick={() => navigate({ name: "lab" })}>
          <AudioLines aria-hidden style={{ width: 20, color: "var(--accent)" }} />
          <span className="row-label">{labels.speechLab}<p className="row-hint">{labels.speechLabHint}</p></span>
          <ChevronRight aria-hidden style={{ width: 18, color: "var(--ink-3)" }} />
        </button>
        <button type="button" className="row" onClick={async () => {
          try {
            await api.logout();
          } finally {
            onSignedOut();
          }
        }}>
          <LogOut aria-hidden style={{ width: 20, color: "var(--danger)" }} />
          <span className="row-label" style={{ color: "var(--danger)" }}>{labels.signOut}</span>
        </button>
      </div>
      <p className="cost-line">{labels.version} {__APP_BUILD__}</p>
    </div>
  );
}
