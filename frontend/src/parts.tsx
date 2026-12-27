import type { ReactNode } from "react";
import type { ApiError, SharingMode, TransportMode } from "./api";

export const TRANSPORT: Record<TransportMode, string> = { DRIVE: "Car", TRANSIT: "Metro", WALK: "Walk" };
export const SHARING: Record<SharingMode, { label: string; hint: string }> = {
  AUTO_SHARE: { label: "Share", hint: "The restaurant sees your arrival time for this booking." },
  ASK_FIRST: { label: "Ask me", hint: "If you run late, we ask you before we tell the restaurant." },
  PRIVATE: { label: "Private", hint: "Only you see your arrival time." },
};
export const STATUS: Record<string, string> = {
  CONFIRMED: "Confirmed", OVERDUE: "Running late", DELAY_HOLD: "Table held", RESCHEDULED: "New time",
  COMPLETED: "Arrived", CANCELLED: "Cancelled",
};
export const guests = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;

export function ErrorBox({ error, children }: { error: ApiError | null; children?: ReactNode }) {
  return error && <div className="error" role="alert">{error.message}{children}</div>;
}

type Option<T> = { value: T; label: string; hint?: string; off?: boolean };

export function Options<T extends string>({ legend, name, value, options, onChange, three, disabled }: {
  legend: string; name: string; value: T | undefined; options: Option<T>[]; onChange: (value: T) => void; three?: boolean;
  disabled?: boolean;
}) {
  return (
    <fieldset disabled={disabled}>
      <legend>{legend}</legend>
      <div className={three ? "options three" : "options"}>
        {options.map((o) => (
          <label key={o.value} className={o.off ? "option off" : "option"}>
            <input type="radio" name={name} checked={o.value === value} disabled={o.off} onChange={() => onChange(o.value)} />
            <span><b>{o.label}</b>{o.hint && <small>{o.hint}</small>}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A question to the guest: at most one is open at a time. */
export function Question({ title, children, busy, yes, no, onAnswer }: {
  title: string; children: ReactNode; busy: boolean; yes: string; no: string; onAnswer: (yes: boolean) => void;
}) {
  return (
    <section className="question" aria-live="assertive">
      <h2>{title}</h2>
      {children}
      <div className="actions">
        <button className="primary" disabled={busy} onClick={() => onAnswer(true)}>{yes}</button>
        <button disabled={busy} onClick={() => onAnswer(false)}>{no}</button>
      </div>
    </section>
  );
}
