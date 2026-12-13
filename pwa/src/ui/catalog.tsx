import { Check, ChevronRight, CloudOff, LoaderCircle, Play, RotateCw } from "lucide-react";
import type { EntryState } from "../../shared/catalog/state.ts";
import { format, type Labels } from "../app/i18n.ts";

// The catalogue's list rows, shared by every kind of catalogue (news now; mini-stories next). A row is the title, one
// line of quiet metadata and a small state indicator. Each state is also written out, so nothing depends on color.

/** The words for an entry's state, shown after the time stamp. Empty for a new entry: its chevron says enough. */
export function stateText(state: EntryState, labels: Labels) {
  switch (state.kind) {
    case "new":
      return "";
    case "generating":
      return labels.statePreparing;
    case "failed":
      return labels.stateFailed;
    case "unavailable":
      return state.reason === "offline" ? labels.stateOffline : labels.stateDisabled;
    case "ready":
      return labels.stateReady;
    case "in-progress":
      return format(labels.stateProgress, { current: state.sentence, total: state.total });
    case "completed":
      return labels.stateCompleted;
  }
}

/** The full state for assistive technology. */
export function stateLabel(state: EntryState, labels: Labels) {
  if (state.kind === "new") return labels.stateNew;
  if (state.kind === "in-progress") return format(labels.sentenceOf, { current: state.sentence, total: state.total });
  return stateText(state, labels);
}

export function ProgressRing({ value }: { value: number }) {
  const radius = 8;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(1, value));
  return (
    <svg className="progress-ring" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r={radius} className="track" />
      <circle cx="10" cy="10" r={radius} className="value" strokeDasharray={`${clamped * circumference} ${circumference}`} transform="rotate(-90 10 10)" />
    </svg>
  );
}

export function StateIndicator({ state }: { state: EntryState }) {
  switch (state.kind) {
    case "new":
      return <ChevronRight aria-hidden className="state-icon quiet" />;
    case "generating":
      return <LoaderCircle aria-hidden className="state-icon spin" />;
    case "failed":
      return <RotateCw aria-hidden className="state-icon warn" />;
    case "unavailable":
      return <CloudOff aria-hidden className="state-icon quiet" />;
    case "ready":
      return <Play aria-hidden className="state-icon play" />;
    case "in-progress":
      return <ProgressRing value={state.sentence / Math.max(1, state.total)} />;
    case "completed":
      return <Check aria-hidden className="state-icon done" />;
  }
}

export function CatalogRow({ id, title, lang, stamp, state, labels, onSelect }: {
  id: string;
  title: string;
  /** The language of the title as shown. */
  lang: string;
  stamp: string;
  state: EntryState;
  labels: Labels;
  onSelect: (anchor: HTMLElement) => void;
}) {
  const text = stateText(state, labels);
  const inactive = state.kind === "unavailable" || state.kind === "generating";
  return (
    <li className="catalog-row" data-entry={id} data-state={state.kind}>
      <button
        type="button"
        aria-disabled={inactive || undefined}
        onClick={event => {
          if (!inactive) onSelect(event.currentTarget);
        }}
      >
        <span className="catalog-text">
          <span className="catalog-title" lang={lang} dir="auto">{title}</span>
          <span className="catalog-meta">
            <span>{stamp}</span>
            {text && <span className="catalog-state-text" aria-hidden="true">{text}</span>}
            <span className="sr-only">{stateLabel(state, labels)}</span>
          </span>
        </span>
        <span className="catalog-indicator"><StateIndicator state={state} /></span>
      </button>
    </li>
  );
}
