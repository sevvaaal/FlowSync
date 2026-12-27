import { toMinutes } from "./api";

type Props = { booked: string; heldUntil: string; grace: number; eta: string | null };

const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Booked time, the time the table is kept, and the arrival on one line. */
export function ArrivalRuler({ booked, heldUntil, grace, eta }: Props) {
  const time = toMinutes(booked);
  const kept = toMinutes(heldUntil) + grace;
  const arrival = eta ? toMinutes(eta) : null;
  const from = Math.min(time, arrival ?? time) - 8;
  const to = Math.max(kept, arrival ?? kept) + 8;
  const at = (m: number) => `${((m - from) / (to - from)) * 100}%`;
  return (
    <div className="ruler" role="img"
      aria-label={`Booked ${booked}, table kept until ${clock(kept)}${eta ? `, arrival ${eta}` : ""}`}>
      <div className="track">
        <i className="kept" style={{ left: at(time), right: `calc(100% - ${at(kept)})` }} />
        {arrival !== null && (
          <i className={arrival > kept ? "eta late" : "eta"} style={{ left: at(arrival) }}><b>{eta}</b></i>
        )}
      </div>
      <p style={{ marginLeft: `min(${at(time)}, 100% - 220px)` }}>Booked {booked}, kept until {clock(kept)}</p>
    </div>
  );
}
