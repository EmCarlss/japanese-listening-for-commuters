import { useLabels } from "../app/i18n.ts";
import { type Prefs, setPrefs, usePrefs } from "../app/prefs.ts";

export function RepetitionSettings() {
  const { playCount, pauseSeconds } = usePrefs();
  const labels = useLabels();
  return (
    <>
      <label className="row repetition-row">
        <span className="row-label">{labels.playCount}</span>
        <select value={playCount} onChange={event => setPrefs({ playCount: Number(event.target.value) as Prefs["playCount"] })}>
          <option value={1}>{labels.manualPlay}</option>
          {[2, 3, 5].map(count => <option key={count} value={count}>{count} ×</option>)}
          <option value={0}>{labels.loopPlay}</option>
        </select>
      </label>
      {playCount !== 1 && (
        <label className="row repetition-row">
          <span className="row-label">{labels.pauseSeconds}</span>
          <select value={pauseSeconds} onChange={event => setPrefs({ pauseSeconds: Number(event.target.value) })}>
            {[1, 2, 3, 4, 5].map(seconds => <option key={seconds} value={seconds}>{seconds} s</option>)}
          </select>
        </label>
      )}
    </>
  );
}
