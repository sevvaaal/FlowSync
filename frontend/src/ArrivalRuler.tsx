import { toMinutes } from "./api";

type Props = { booked: string; heldUntil: string; grace: number; eta: string | null };

/** Booked time, the minutes the table is kept, and where the arrival falls. */
export function ArrivalRuler({ booked, heldUntil, grace, eta }: Props) {
  const start = toMinutes(booked) - 10;
  const kept = toMinutes(heldUntil) + grace;
  const end = Math.max(kept + 15, eta ? toMinutes(eta) + 8 : 0);
  const at = (minutes: number) => `${Math.min(100, Math.max(0, ((minutes - start) / (end - start)) * 100))}%`;
  const late = eta !== null && toMinutes(eta) > kept;
  const keptLabel = `${String(Math.floor(kept / 60)).padStart(2, "0")}:${String(kept % 60).padStart(2, "0")}`;
  return (
    <div
      className="ruler"
      role="img"
      aria-label={`Table at ${booked}, kept until ${keptLabel}. ${eta ? `Arrival at ${eta}${late ? ", too late" : ", in time"}.` : ""}`}
    >
      <div className="ruler-track">
        <span
          className="ruler-kept"
          style={{ left: at(toMinutes(booked)), right: `calc(100% - ${at(kept)})` }}
        />
        {eta && (
          <span className={late ? "ruler-eta late" : "ruler-eta"} style={{ left: at(toMinutes(eta)) }}>
            <b>{eta}</b>
          </span>
        )}
      </div>
      <div className="ruler-labels">
        <span style={{ left: at(toMinutes(booked)) }}>{booked}</span>
        <span style={{ left: at(kept) }}>kept to {keptLabel}</span>
      </div>
    </div>
  );
}
