import { type AuditRecord, type Session, type Trip, useLive } from "./api";

/** The line between guest and restaurant: everything that crossed it. */
export function Channel({ session, version, tripId }: { session: Session; version: number; tripId: string | null }) {
  const mine = useLive<{ reservations: Trip[] }>("/reservations", session.token, version);
  const trip = mine.data?.reservations.find((t) => t.id === tripId);
  const audit = useLive<{ records: AuditRecord[] }>(
    trip ? `/reservations/${trip.id}/audit` : null, session.token, version);
  const failed = trip?.sentToVenue[0]?.status === "FAILED" ? trip.sentToVenue.filter((x) => x.status === "FAILED") : [];
  const over = trip !== undefined && ["COMPLETED", "CANCELLED"].includes(trip.status);
  const shared = over ? null : trip?.sharedEta;
  const records = trip ? [...(audit.data?.records ?? [])].reverse() : [];
  return (
    <section className="channel" aria-label="What the restaurant receives">
      <h2>What the restaurant receives</h2>
      <div className={shared ? "wire on" : "wire"}>
        {shared ? (
          <>
            <b>{shared}</b>
            <span>arrival time and minutes late</span>
          </>
        ) : (
          <>
            <b>Nothing</b>
            <span>{over ? "sharing ended with the trip" : trip ? "no trip data is shared" : "no booking yet"}</span>
          </>
        )}
      </div>
      {failed.length > 0 && (
        <p className="error">Alert not delivered. {failed.length} of 4 attempts failed.</p>
      )}
      <h3>Consent and sharing log</h3>
      {records.length === 0 && <p className="hint">Every consent change and every share is written here.</p>}
      <ConsentLog records={records.slice(0, 9)} />
    </section>
  );
}

const PREFIX: Partial<Record<AuditRecord["event"], string>> = { ETA_SHARED: "Shared: ", BOOKING_CHANGED: "Booking changed: ", VENUE_CHANGED: "Booking changed: " };

export function ConsentLog({ records }: { records: AuditRecord[] }) {
  return (
    <ol className="log">
      {records.map((r) => (
        <li key={r.recordId} className={r.event.toLowerCase()}>
          <time>{r.changedAt}</time>
          <span>{PREFIX[r.event]}{r.detail}</span>
        </li>
      ))}
    </ol>
  );
}
