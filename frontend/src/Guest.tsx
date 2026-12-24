import { useEffect, useState } from "react";
import {
  api, type ApiError, type Session, type SharingMode, type Slot, type TransportMode, type Trip, useAction, useLive,
  type Venues,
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

type Props = { session: Session; version: number; onShow?: (tripId: string | null) => void };
const NEW = "new";

export function Guest({ session, version, onShow }: Props) {
  const mine = useLive<{ now: string; reservations: Trip[] }>("/reservations", session.token, version);
  const [picked, setPicked] = useState<string | null>(null); // a booking, or NEW for the form
  const trips = mine.data?.reservations ?? [];
  const open = trips.filter((t) => !["COMPLETED", "CANCELLED"].includes(t.status));
  const trip = picked === NEW ? undefined : trips.find((t) => t.id === picked) ?? open[0] ?? trips.at(-1);
  const shown = trip?.id ?? null;
  useEffect(() => onShow?.(shown), [onShow, shown]);
  if (mine.error) return <p className="error" role="alert">{mine.error.message}</p>;
  if (!mine.data) return null;
  return (
    <>
      {(open.length > 1 || (open.length === 1 && trip !== open[0])) && (
        <nav className="my-trips" aria-label="My bookings">
          {open.map((t) => (
            <button key={t.id} aria-pressed={t.id === shown} onClick={() => setPicked(t.id)}>
              {t.day.label} {t.scheduledTime}
            </button>
          ))}
        </nav>
      )}
      {trip ? (
        <TripView key={trip.id} trip={trip} token={session.token} reload={mine.reload} onNew={() => setPicked(NEW)} />
      ) : (
        <BookingForm token={session.token} version={version}
          onBooked={async (id) => { await mine.reload(); setPicked(id); }} />
      )}
    </>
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

type Plan = { venueId: string; date: string; time: string; party: number };

/** Restaurant, day, time and party size, for a new booking and for a change. */
function usePlan(token: string, version: number, first: Plan, own?: Trip) {
  const [plan, setPlan] = useState(first);
  const list = useLive<Venues>(plan.date ? `/businesses?date=${plan.date}` : "/businesses", token, version);
  const venue = list.data?.businesses.find((v) => v.businessId === plan.venueId);
  const loaded = !!list.data && (!plan.date || list.data.date === plan.date);
  const slot = loaded ? venue?.slots.find((s) => s.time === plan.time) ?? venue?.slots[0] : undefined;
  const change = (part: Partial<Plan>) => setPlan({ ...plan, ...part });
  // The seats of this booking are free again for its own guest.
  const free = (s: Slot) => s.remainingCapacity + (s.slotId === own?.slotId ? own.partySize : 0);
  const fields = list.data && (
    <>
      <label>
        Restaurant
        <select value={plan.venueId} onChange={(e) => change({ venueId: e.target.value })}>
          {list.data.businesses.map((v) => (
            <option key={v.businessId} value={v.businessId}>{v.name}, {v.address}</option>
          ))}
        </select>
      </label>
      <div className="plan-row">
        <label>
          Day
          <select value={plan.date || list.data.date} onChange={(e) => change({ date: e.target.value })}>
            {list.data.days.map((d) => <option key={d.date} value={d.date}>{d.label}</option>)}
          </select>
        </label>
        <label>
          Time (free seats)
          <select value={slot?.time ?? ""} disabled={!slot} onChange={(e) => change({ time: e.target.value })}>
            {venue?.slots.map((s) => <option key={s.slotId} value={s.time}>{s.time} ({free(s)})</option>)}
          </select>
        </label>
        <label>
          Guests
          <input type="number" required min={1} max={12} value={plan.party || ""}
            onChange={(e) => change({ party: Number(e.target.value) })} />
        </label>
      </div>
      {loaded && !slot && <p className="hint">No times are left on this day.</p>}
    </>
  );
  return { plan, change, slot, fields };
}

function BookingForm({ token, version, onBooked }: {
  token: string;
  version: number;
  onBooked: (reservationId: string) => Promise<void>;
}) {
  const { plan, change, slot, fields } = usePlan(token, version, { venueId: "b-moda", date: "", time: "20:00", party: 4 });
  const [start, setStart] = useState(STARTS[0].point);
  const [mode, setMode] = useState<TransportMode>("DRIVE");
  const [sharing, setSharing] = useState<SharingMode>("ASK_FIRST");
  const booking = useAction();
  if (!fields) return null;
  return (
    <form
      className="booking"
      onSubmit={(e) => {
        e.preventDefault();
        void booking.run(async () => {
          const booked = await api<{ reservationId: string }>("POST", "/reservations", token, {
            businessId: plan.venueId, slotId: slot!.slotId, partySize: plan.party, origin: start, transportMode: mode,
            sharingMode: sharing,
          });
          await onBooked(booked.reservationId);
        });
      }}
    >
      <h2>Book a table</h2>
      {fields}
      <Choice legend="Starting from" value={start} onChange={setStart}
        options={STARTS.map((s) => [s.point, s.label])} />
      <Choice legend="Getting there by" value={mode} onChange={setMode}
        options={Object.entries(TRANSPORT) as [TransportMode, string][]} />
      <Choice legend="Share my arrival time" value={sharing} onChange={setSharing}
        options={(Object.keys(SHARING) as SharingMode[]).map((k) => [k, SHARING[k].label])} />
      <p className="hint">{SHARING[sharing].hint} Your location is never shared.</p>
      <SlotError error={booking.error} onPick={(time) => { change({ time }); booking.clear(); }} />
      <button className="primary" disabled={booking.busy || !slot}>Book table</button>
    </form>
  );
}

/** The server's answer, with a button for each nearby time that is free. */
function SlotError({ error, onPick }: { error: ApiError | null; onPick: (time: string) => void }) {
  if (!error) return null;
  return (
    <div className="error" role="alert">
      {error.message}
      {error.freeSlots?.map((s) => (
        <button type="button" key={s.slotId} onClick={() => onPick(s.time)}>Try {s.time}</button>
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
  const { plan, change, slot, fields } = usePlan(token, 0,
    { venueId: trip.businessId, date: trip.day.date, time: trip.scheduledTime, party: trip.partySize }, trip);
  const saving = useAction();
  if (!fields) return null;
  const changed = slot !== undefined && (slot.slotId !== trip.slotId || plan.party !== trip.partySize);
  return (
    <form
      className="change-form"
      onSubmit={(e) => {
        e.preventDefault();
        void saving.run(async () => {
          await api("PATCH", `/reservations/${trip.id}`, token, { slotId: slot!.slotId, partySize: plan.party });
          await onSaved();
          onClose();
        });
      }}
    >
      <h3>Change booking</h3>
      {fields}
      {plan.venueId !== trip.businessId && (
        <p className="hint">Your choice “{SHARING[trip.sharingMode].label}” then applies to the new restaurant.</p>
      )}
      <SlotError error={saving.error} onPick={(time) => { change({ time }); saving.clear(); }} />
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
  return trip.departed ? "On your way, on time" : `Leave ${trip.day.label === "Today" ? "" : `on ${trip.day.label} `}at ${trip.departureAt}`;
}

function TripView({ trip, token, reload, onNew }: {
  trip: Trip;
  token: string;
  reload: () => Promise<void>;
  onNew: () => void;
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
        <p>{trip.businessName}, table for {trip.partySize}, {trip.day.label === "Today" ? "" : `${trip.day.label} `}{trip.scheduledTime}</p>
        <h2>{headline(trip)}</h2>
        {!closed && (
          <ArrivalRuler booked={trip.scheduledTime} heldUntil={trip.tableHeldUntil} grace={trip.graceMinutes}
            eta={trip.currentEta} />
        )}
        {!closed && trip.etaConfidence === "LOW" && (
          <p className="approx">Approximate: the maps service is not answering right now.</p>
        )}
      </header>

      {trip.routeOffer && (
        <section className="prompt" aria-live="assertive">
          <h3>A faster route</h3>
          <dl className="compare">
            <div><dt>Your route</dt><dd>{trip.currentEta}</dd></div>
            <div><dt>Over {trip.routeOffer.via}</dt><dd>{trip.routeOffer.eta}</dd></div>
          </dl>
          <p>No answer by {trip.routeOffer.expiresAt} means you stay on your route.</p>
          <div className="actions">
            <button className="primary" disabled={action.busy}
              onClick={() => send("POST", `/reservations/${trip.id}/route-answer`, { accepted: true })}>
              Take it
            </button>
            <button disabled={action.busy}
              onClick={() => send("POST", `/reservations/${trip.id}/route-answer`, { accepted: false })}>
              Stay on mine
            </button>
          </div>
        </section>
      )}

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

      {!closed && (trip.requestedTime || trip.timeOptions.length > 0) && (
        <section className="later" aria-live="polite">
          <h3>{trip.requestedTime ? `You asked for ${trip.requestedTime}` : "Ask for a later table"}</h3>
          <p>
            {trip.requestedTime
              ? `Your table stays booked for ${trip.scheduledTime} until the restaurant answers.`
              : "The restaurant sees the time you ask for and has to agree."}
          </p>
          {!trip.requestedTime && (
            <div className="actions">
              {trip.timeOptions.map((s) => (
                <button key={s.slotId} disabled={action.busy}
                  onClick={() => send("POST", `/reservations/${trip.id}/time-request`, { slotId: s.slotId })}>
                  Ask for {s.time}
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {action.error && <p className="error" role="alert">{action.error.message}</p>}

      {changing && trip.canChange && (
        <ChangeForm trip={trip} token={token} onSaved={reload} onClose={() => setChanging(false)} />
      )}

      {!closed && (
        <>
          <RouteMap key={`${trip.routeId} ${trip.businessId} ${trip.day.date}`} tripId={trip.id} token={token} progress={trip.progress} confidence={trip.etaConfidence} />
          <p className="route-text">
            {trip.progress >= 0.99
              ? "Almost there: a few minutes to walk in"
              : `${TRANSPORT[trip.transportMode]}, ${trip.durationMin} min ${trip.departed ? "to go" : "trip"}${trip.via ? `, over ${trip.via}` : ""}`}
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
        <button className="primary" onClick={onNew}>Book another table</button>
      ) : (
        <div className="trip-foot">
          {trip.canChange && !changing && (
            <button className="quiet" onClick={() => setChanging(true)}>Change booking</button>
          )}
          <button className="quiet" disabled={action.busy}
            onClick={() => send("POST", `/reservations/${trip.id}/cancel`)}>
            Cancel booking
          </button>
          <button className="quiet" onClick={onNew}>Book another table</button>
        </div>
      )}
    </div>
  );
}
