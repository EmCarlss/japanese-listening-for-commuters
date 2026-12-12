import { X } from "lucide-react";
import { type ReactNode, useEffect, useId } from "react";

export function Segmented<T extends string>({ options, value, onChange, label, className }: {
  options: readonly { value: T; label: string; icon?: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  const index = Math.max(0, options.findIndex(option => option.value === value));
  return (
    <div className={`segmented ${className ?? ""}`} role="group" aria-label={label}>
      <span
        className="thumb"
        aria-hidden="true"
        style={{ width: `calc((100% - 6px) / ${options.length})`, transform: `translateX(${index * 100}%)` }}
      />
      {options.map(option => (
        <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => option.value !== value && onChange(option.value)}>
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label, hint }: { checked: boolean; onChange: (value: boolean) => void; label: string; hint?: string }) {
  const id = useId();
  return (
    <div className="switch-row">
      <div>
        <span id={id}>{label}</span>
        {hint && <p className="row-hint">{hint}</p>}
      </div>
      <button type="button" role="switch" className="switch" aria-checked={checked} aria-labelledby={id} onClick={() => onChange(!checked)} />
    </div>
  );
}

/** A bottom sheet for occasional settings. It never blocks the lesson: tapping outside closes it. */
export function Sheet({ title, onClose, children, closeLabel }: { title: string; onClose: () => void; children: ReactNode; closeLabel: string }) {
  const id = useId();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <>
      <div className="sheet-scrim" onClick={onClose} aria-hidden="true" />
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby={id}>
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="sheet-header">
          <h2 id={id}>{title}</h2>
          <button type="button" className="icon-button" aria-label={closeLabel} onClick={onClose}>
            <X aria-hidden />
          </button>
        </div>
        {children}
      </section>
    </>
  );
}

export function Stepper({ value, min, max, onChange, label, decrementLabel, incrementLabel, icons }: {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  label: string;
  decrementLabel: string;
  incrementLabel: string;
  icons: { minus: ReactNode; plus: ReactNode };
}) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" aria-label={decrementLabel} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>{icons.minus}</button>
      <output aria-live="polite">{value}</output>
      <button type="button" aria-label={incrementLabel} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>{icons.plus}</button>
    </div>
  );
}
