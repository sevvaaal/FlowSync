import { useEffect, useState } from "react";
import {
  api, type ApiError, type Session, type SharingMode, type Slot, type TransportMode, type Trip, useAction, useLive, type Venue,
} from "./api";
import { ArrivalRuler } from "./ArrivalRuler";
import { RouteMap } from "./RouteMap";

const STARTS = [
  { label: "Maslak", point: "41.1050,29.0250" },
  { label: "Beşiktaş", point: "41.0430,29.0070" },
  { label: "Ataşehir", point: "40.9920,29.1240" },
];
const TRANSPORT: Record<TransportMode, string> = { DRIVE: "Car", TRANSIT: "Metro", WALK: "Walk" };
const SHARING: Record<SharingMode, { label: string; hint: string }> = {
  AUTO_SHARE: { label: "Share", hint: "The restaurant sees your arrival time for this booking." },
  ASK_FIRST: { label: "Ask me", hint: "If you run late, we ask you before we tell the restaurant." },
  PRIVATE: { label: "Private", hint: "Only you see your arrival time." },
};

type Props = { session: Session; version: number };

export function Guest({ session, version }: Props) {
  const mine = useLive<{ now: string; reservations: Trip[] }>("/reservations", session.token, version);
  const [closedId, setClosedId] = useState<string | null>(null);
  if (mine.error) return <p className="error" role="alert">{mine.error.message}</p>;
  if (!mine.data) return null;
  const trips = mine.data.reservations;
  const open = trips.filter((t) => !["COMPLETED", "CANCELLED"].includes(t.status));
  const last = trips.at(-1);
  const trip = open[0] ?? (last && last.id !== closedId ? last : undefined);
  return trip ? (
    <TripView key={trip.id} trip={trip} token={session.token} reload={mine.reload} onClose={() => setClosedId(trip.id)} />
  ) : (
    <BookingForm token={session.token} version={version} onBooked={mine.reload} />
  );
}

function Choice<T extends string>({ legend, value, options, onChange, disabled }: {
  legend: string;
  value: T;
  options: [T, string][];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="choice" disabled={disabled}>
      <legend>{legend}</legend>
      <div>
        {options.map(([key, label]) => (
          <button type="button" key={key} aria-pressed={key === value} onClick={() => onChange(key)}>
            {label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function BookingForm({ token, version, onBooked }: { token: string; version: number; onBooked: () => Promise<void> }) {
  const venues = useLive<{ businesses: Venue[] }>("/businesses", token, version);
  const [venueId, setVenueId] = useState("b-moda");
  const [slotId, setSlotId] = useState("s-moda-2000");
  const [party, setParty] = useState(4);
  const [start, setStart] = useState(STARTS[0].point);
  const [mode, setMode] = useState<TransportMode>("DRIVE");
  const [sharing, setSharing] = useState<SharingMode>("ASK_FIRST");
  const booking = useAction();
  const venue = venues.data?.businesses.find((v) => v.businessId === venueId);
  const slot = venue?.slots.find((s) => s.slotId === slotId);

  useEffect(() => {
    if (venue && !slot) setSlotId(venue.slots[0]?.slotId ?? "");
  }, [venue, slot]);

  if (!venues.data || !venue) return null;
  const submit = () =>
    booking.run(async () => {
      await api("POST", "/reservations", token, {
        businessId: venueId, slotId, partySize: party, origin: start, transportMode: mode, sharingMode: sharing,
      });
      await onBooked();
    });
  return (
    <form
      className="booking"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2>Book a table</h2>
      <label>
        Restaurant
        <select value={venueId} onChange={(e) => setVenueId(e.target.value)}>
          {venues.data.businesses.map((v) => (
            <option key={v.businessId} value={v.businessId}>{v.name}, {v.address}</option>
          ))}
        </select>
      </label>
      <div className="pair">
        <label>
          Time tonight
          <select value={slotId} onChange={(e) => setSlotId(e.target.value)}>
            {venue.slots.map((s: Slot) => (
              <option key={s.slotId} value={s.slotId}>{s.time} ({s.remainingCapacity} seats)</option>
            ))}
          </select>
        </label>
        <label>
          Guests
          <input type="number" min={1} max={12} value={party} onChange={(e) => setParty(Number(e.target.value))} />
        </label>
      </div>
      <Choice legend="Starting from" value={start} onChange={setStart}
        options={STARTS.map((s) => [s.point, s.label])} />
      <Choice legend="Getting there by" value={mode} onChange={setMode}
        options={Object.entries(TRANSPORT) as [TransportMode, string][]} />
      <Choice legend="Share my arrival time" value={sharing} onChange={setSharing}
        options={(Object.keys(SHARING) as SharingMode[]).map((k) => [k, SHARING[k].label])} />
      <p className="hint">{SHARING[sharing].hint} Your location is never shared.</p>
      <SlotError error={booking.error} onPick={(id) => { setSlotId(id); booking.clear(); }} />
      <button className="primary" disabled={booking.busy || !slot}>Book table</button>
    </form>
  );
}

/** The server's answer, with a button for each nearby time that is free. */
function SlotError({ error, onPick }: { error: ApiError | null; onPick: (slotId: string) => void }) {
  if (!error) return null;
  return (
    <div className="error" role="alert">
      {error.message}
      {error.freeSlots?.map((s) => (
        <button type="button" key={s.slotId} onClick={() => onPick(s.slotId)}>Try {s.time}</button>
      ))}
    </div>
  );
}

function ChangeForm({ trip, token, onSaved, onClose }: {
  trip: Trip;
  token: string;
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const venues = useLive<{ businesses: Venue[] }>("/businesses", token, 0);
  const [slotId, setSlotId] = useState(trip.slotId);
  const [party, setParty] = useState(trip.partySize);
  const saving = useAction();
  const slots = venues.data?.businesses.find((v) => v.businessId === trip.businessId)?.slots;
  if (!slots) return null;
  // The seats of this booking are free again for its own guest.
  const free = (s: Slot) => s.remainingCapacity + (s.slotId === trip.slotId ? trip.partySize : 0);
  const changed = slotId !== trip.slotId || party !== trip.partySize;
  return (
    <form
      className="change-form"
      onSubmit={(e) => {
        e.preventDefault();
        void saving.run(async () => {
          await api("PATCH", `/reservations/${trip.id}`, token, { slotId, partySize: party });
          await onSaved();
          onClose();
        });
      }}
    >
      <h3>Change booking</h3>
      <div className="pair">
        <label>
          Time tonight
          <select autoFocus value={slotId} onChange={(e) => setSlotId(e.target.value)}>
            {slots.map((s) => <option key={s.slotId} value={s.slotId}>{s.time} ({free(s)} seats)</option>)}
          </select>
        </label>
        <label>
          Guests
          <input type="number" required min={1} max={12} value={party || ""}
            onChange={(e) => setParty(Number(e.target.value))} />
        </label>
      </div>
      <SlotError error={saving.error} onPick={(id) => { setSlotId(id); saving.clear(); }} />
      <div className="actions">
        <button className="primary" disabled={!changed || saving.busy}>Save changes</button>
        <button type="button" disabled={saving.busy} onClick={onClose}>Keep as it is</button>
      </div>
    </form>
  );
}

function headline(trip: Trip): string {
  if (trip.status === "COMPLETED") return "You have arrived";
  if (trip.status === "CANCELLED") return "Booking cancelled";
  if (trip.status === "OVERDUE") return `${trip.delayMinutes} min late`;
  if (trip.status === "DELAY_HOLD") return `Table held until ${trip.tableHeldUntil}`;
  if (trip.status === "RESCHEDULED") return `New time: ${trip.scheduledTime}`;
  return trip.departed ? "On your way, on time" : `Leave at ${trip.departureAt}`;
}

function TripView({ trip, token, reload, onClose }: {
  trip: Trip;
  token: string;
  reload: () => Promise<void>;
  onClose: () => void;
}) {
  const action = useAction();
  const [changing, setChanging] = useState(false);
  const send = (method: string, path: string, body?: unknown) =>
    action.run(async () => {
      await api(method, path, token, body);
      await reload();
    });
  const closed = trip.status === "COMPLETED" || trip.status === "CANCELLED";
  return (
    <div className="trip">
      <header className={`trip-head ${trip.status.toLowerCase()}`}>
        <p>{trip.businessName}, table for {trip.partySize} at {trip.scheduledTime}</p>
        <h2>{headline(trip)}</h2>
        {!closed && (
          <ArrivalRuler booked={trip.scheduledTime} heldUntil={trip.tableHeldUntil} grace={trip.graceMinutes}
            eta={trip.currentEta} />
        )}
        {!closed && trip.etaConfidence === "LOW" && (
          <p className="approx">Approximate: the maps service is not answering right now.</p>
        )}
      </header>

      {trip.consentPrompt && (
        <section className="prompt" aria-live="assertive">
          <h3>Tell the restaurant?</h3>
          <p>
            They will see “arriving {trip.currentEta}, {trip.delayMinutes} min late”. Your location stays private. No
            answer by {trip.consentPrompt.expiresAt} means no.
          </p>
          <div className="actions">
            <button className="primary" disabled={action.busy}
              onClick={() => send("POST", `/delays/${trip.consentPrompt!.delayId}/consent-decision`, { approved: true })}>
              Share it
            </button>
            <button disabled={action.busy}
              onClick={() => send("POST", `/delays/${trip.consentPrompt!.delayId}/consent-decision`, { approved: false })}>
              Don’t share
            </button>
          </div>
        </section>
      )}

      {trip.proposal && !closed && (
        <section className="prompt" aria-live="assertive">
          <h3>Move your table to {trip.proposal.time}?</h3>
          <p>The restaurant offers this time. Your booking changes only if you accept.</p>
          <div className="actions">
            <button className="primary" disabled={action.busy}
              onClick={() => send("POST", `/reservations/${trip.id}/proposal-answer`, { accepted: true })}>
              Accept {trip.proposal.time}
            </button>
            <button disabled={action.busy}
              onClick={() => send("POST", `/reservations/${trip.id}/proposal-answer`, { accepted: false })}>
              Keep {trip.scheduledTime}
            </button>
          </div>
        </section>
      )}

      {action.error && <p className="error" role="alert">{action.error.message}</p>}

      {changing && trip.canChange && (
        <ChangeForm trip={trip} token={token} onSaved={reload} onClose={() => setChanging(false)} />
      )}

      {!closed && (
        <>
          <RouteMap tripId={trip.id} token={token} progress={trip.progress} confidence={trip.etaConfidence} />
          <p className="route-text">
            {trip.progress >= 0.99
              ? "Almost there: a few minutes to walk in"
              : `${TRANSPORT[trip.transportMode]}, ${trip.durationMin} min ${trip.departed ? "to go" : "trip"}`}
          </p>
          <Choice legend="Share my arrival time" value={trip.sharingMode} disabled={action.busy}
            onChange={(sharingMode) => send("PATCH", `/reservations/${trip.id}/consent`, { sharingMode })}
            options={(Object.keys(SHARING) as SharingMode[]).map((k) => [k, SHARING[k].label])} />
        </>
      )}

      <section className="inbox">
        <h3>Notifications</h3>
        {trip.messages.length === 0 && <p className="hint">Nothing yet. We will tell you when it is time to leave.</p>}
        <ol>
          {trip.messages.slice(0, 5).map((m) => (
            <li key={m.id}><time>{m.time}</time><span>{m.message}</span></li>
          ))}
        </ol>
      </section>
      {closed ? (
        <button className="primary" onClick={onClose}>Book another table</button>
      ) : (
        <div className="trip-foot">
          {trip.canChange && !changing && (
            <button className="quiet" onClick={() => setChanging(true)}>Change booking</button>
          )}
          <button className="quiet" disabled={action.busy}
            onClick={() => send("POST", `/reservations/${trip.id}/cancel`)}>
            Cancel booking
          </button>
        </div>
      )}
    </div>
  );
}
