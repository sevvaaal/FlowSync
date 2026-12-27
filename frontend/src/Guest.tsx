import { useEffect, useState } from "react";
import {
  api, type AuditRecord, type Session, type SharingMode, type Slot, type Trip, useAction, useLive, type Venues,
} from "./api";
import { ArrivalRuler } from "./ArrivalRuler";
import { Book, newDraft } from "./Book";
import { ErrorBox, guests, Options, Question, SHARING, STATUS, TRANSPORT } from "./parts";
import { RouteMap } from "./RouteMap";

export const isOpen = (t: Trip) => !["COMPLETED", "CANCELLED"].includes(t.status);
const asks = (t: Trip) => isOpen(t) && Boolean(t.proposal || t.routeOffer || t.consentPrompt);
const when = (t: Trip) => `${t.day.label} ${t.scheduledTime}`;
const NAV = [["book", "Book"], ["bookings", "My bookings"], ["privacy", "Privacy"]] as const;

export type Go = (page: string) => void;
type Props = { session: Session; version: number; page: string; go: Go; onShow?: (tripId: string | null) => void };

export function GuestNav({ page, go }: { page: string; go: Go }) {
  const here = page.startsWith("booking") ? "bookings" : page === "privacy" ? "privacy" : "book";
  return <Tabs items={NAV} here={here} go={go} />;
}

export function Tabs({ items, here, go }: { items: readonly (readonly [string, string])[]; here: string; go: Go }) {
  return (
    <nav aria-label="Main">
      {items.map(([page, label]) => (
        <a key={page} href={`#/${page}`} aria-current={page === here ? "page" : undefined}
          onClick={(e) => { e.preventDefault(); go(page); }}>{label}</a>
      ))}
    </nav>
  );
}

/** The guest's pages: the same ones as in the prototype. */
export function Guest({ session, version, page, go, onShow }: Props) {
  const mine = useLive<{ reservations: Trip[] }>("/reservations", session.token, version);
  const [draft, setDraft] = useState(newDraft);
  const trips = mine.data?.reservations ?? [];
  const open = trips.filter(isOpen);
  const [kind, id] = page.split("/");
  const trip = kind === "booking" ? trips.find((t) => t.id === id) : undefined;
  const shown = trip?.id ?? open[0]?.id ?? null;
  const ready = mine.data !== null;
  useEffect(() => onShow?.(shown), [onShow, shown]);
  useEffect(() => { // the first page after signing in
    if (ready && page === "") go(open[0] ? `booking/${open[0].id}` : "book");
  });
  if (mine.error) return <ErrorBox error={mine.error} />;
  if (!mine.data) return null;
  let body;
  if (kind === "booking") {
    body = trip ? <TripPage key={trip.id} trip={trip} token={session.token} reload={mine.reload} go={go} /> : (
      <><h1>We cannot find this booking</h1><button className="primary" onClick={() => go("bookings")}>My bookings</button></>
    );
  } else if (kind === "bookings") body = <Bookings trips={trips} go={go} />;
  else if (kind === "privacy") body = <Privacy trips={trips} session={session} version={version} reload={mine.reload} />;
  else {
    body = <Book session={session} version={version} page={page} draft={draft} setDraft={setDraft}
      go={async (next) => {
        if (next.startsWith("booking/")) { await mine.reload(); setDraft(newDraft()); }
        go(next);
      }} />;
  }
  return (
    <>
      {open.filter((t) => asks(t) && t !== trip).map((t) => (
        <p key={t.id} className="notice" role="alert">
          Your trip to {t.businessName} needs an answer. <button className="link" onClick={() => go(`booking/${t.id}`)}>Open it</button>
        </p>
      ))}
      <div className={kind === "book" && !page.includes("/") ? "guest wide" : "guest"}>{body}</div>
    </>
  );
}

function Bookings({ trips, go }: { trips: Trip[]; go: Go }) {
  const row = (t: Trip) => (
    <li key={t.id}>
      <button className="row" onClick={() => go(`booking/${t.id}`)}>
        <b>{when(t)}, {t.businessName}</b>
        <span>{guests(t.partySize)} <i className={`tag ${t.status.toLowerCase()}`}>{STATUS[t.status]}</i></span>
      </button>
    </li>
  );
  const [open, past] = [trips.filter(isOpen), trips.filter((t) => !isOpen(t))];
  return (
    <>
      <h1>My bookings</h1>
      {open.length ? <ul className="list">{open.map(row)}</ul> : <p>You have no booking yet.</p>}
      <button className="primary" onClick={() => go("book")}>Book a table</button>
      {past.length > 0 && <><h2>Earlier</h2><ul className="list">{past.map(row)}</ul></>}
    </>
  );
}

const MODES = Object.keys(SHARING) as SharingMode[];

function Privacy({ trips, session, version, reload }: { trips: Trip[]; session: Session; version: number; reload: () => Promise<void> }) {
  const preference = useLive<{ sharingMode: SharingMode }>("/preferences", session.token, version);
  const action = useAction();
  const choose = (sharingMode: SharingMode) =>
    action.run(async () => { await api("PATCH", "/preferences", session.token, { sharingMode }); await preference.reload(); });
  return (
    <>
      <h1>What restaurants see</h1>
      <p>A restaurant can see your name, your booking and, if you agree, your arrival time. It never sees where you are.</p>
      <Options legend="For new bookings, start with" name="default" value={preference.data?.sharingMode} onChange={choose}
        options={MODES.map((value) => ({ value, ...SHARING[value] }))} />
      <ErrorBox error={action.error} />
      {trips.map((t) => <SharedLog key={t.id} trip={t} token={session.token} version={version} reload={reload} />)}
      {trips.length === 0 && <p className="hint">Nothing has been shared yet. Your choices for each booking appear here.</p>}
    </>
  );
}

const SEEN: Partial<Record<AuditRecord["event"], string>> = {
  ETA_SHARED: "Restaurant sees: ", BOOKING_CHANGED: "Booking changed: ", VENUE_CHANGED: "Booking changed: ",
};

function SharedLog({ trip, token, version, reload }: { trip: Trip; token: string; version: number; reload: () => Promise<void> }) {
  const audit = useLive<{ records: AuditRecord[] }>(`/reservations/${trip.id}/audit`, token, version);
  const action = useAction();
  const stop = () =>
    action.run(async () => { await api("PATCH", `/reservations/${trip.id}/consent`, token, { sharingMode: "PRIVATE" }); await reload(); });
  return (
    <section>
      <h2>{trip.businessName}, {when(trip)}</h2>
      {isOpen(trip) && (
        <p className={trip.sharedEta ? "now on" : "now"}>
          {trip.sharedEta ? `They see: arriving ${trip.sharedEta}.` : "Your arrival time is hidden."}
          {trip.sharedEta && <button className="link" disabled={action.busy} onClick={stop}>Stop sharing</button>}
        </p>
      )}
      <Lines items={[...(audit.data?.records ?? [])].reverse()
        .map((r) => ({ id: r.recordId, time: r.changedAt, text: (SEEN[r.event] ?? "") + r.detail }))} />
    </section>
  );
}

function Lines({ items, none }: { items: { id: string; time: string; text: string }[]; none?: string }) {
  if (!items.length) return <p className="hint">{none}</p>;
  return <ol className="lines">{items.map((i) => <li key={i.id}><time>{i.time}</time><span>{i.text}</span></li>)}</ol>;
}

function headline(t: Trip): string {
  if (t.status === "COMPLETED") return "You have arrived";
  if (t.status === "CANCELLED") return "Booking cancelled";
  if (t.status === "OVERDUE") return `${t.delayMinutes} min late`;
  if (t.status === "DELAY_HOLD") return `Table held until ${t.tableHeldUntil}`;
  if (t.departed) return t.status === "RESCHEDULED" ? `New time: ${t.scheduledTime}` : "On your way, on time";
  if (t.day.label !== "Today") return "Table booked";
  return t.reminded ? "Time to leave" : `Leave at ${t.departureAt}`;
}

function TripPage({ trip, token, reload, go }: { trip: Trip; token: string; reload: () => Promise<void>; go: Go }) {
  const action = useAction();
  const [changing, setChanging] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const send = (method: string, path: string, body?: unknown) =>
    action.run(async () => { await api(method, path, token, body); await reload(); });
  const post = (what: string, body?: unknown) => send("POST", `/reservations/${trip.id}/${what}`, body);
  const open = isOpen(trip);
  const today = trip.day.label === "Today";
  const { proposal, routeOffer, consentPrompt } = trip;
  const busy = action.busy;
  return (
    <>
      <header className={`state ${trip.status.toLowerCase()}`}>
        <p>{trip.businessName}, {guests(trip.partySize)}, {when(trip)}</p>
        <h1>{headline(trip)}</h1>
        {open && today && (
          <ArrivalRuler booked={trip.scheduledTime} heldUntil={trip.tableHeldUntil} grace={trip.graceMinutes} eta={trip.currentEta} />
        )}
        {open && trip.etaConfidence === "LOW" && <p><b>Approximate: the maps service is not answering right now.</b></p>}
      </header>

      {!open ? null : proposal ? (
        <Question title={`Move your table to ${proposal.time}?`} yes={`Accept ${proposal.time}`} no={`Keep ${trip.scheduledTime}`}
          busy={busy} onAnswer={(accepted) => post("proposal-answer", { accepted })}>
          <p>The restaurant offers this time. Your booking changes only if you accept.</p>
        </Question>
      ) : routeOffer ? (
        <Question title="A faster route" yes="Take it" no="Stay on mine" busy={busy}
          onAnswer={(accepted) => post("route-answer", { accepted })}>
          <dl>
            <div><dt>Your route</dt><dd>{trip.currentEta}</dd></div>
            <div><dt>Over {routeOffer.via}</dt><dd>{routeOffer.eta}</dd></div>
          </dl>
          <p>No answer by {routeOffer.expiresAt} means you stay on your route.</p>
        </Question>
      ) : consentPrompt ? (
        <Question title="Tell the restaurant?" yes="Tell them" no="Don’t tell" busy={busy}
          onAnswer={(approved) => send("POST", `/delays/${consentPrompt.delayId}/consent-decision`, { approved })}>
          <p>They will see <b>“arriving {trip.currentEta}, {trip.delayMinutes} min late”</b>. They never see your location. No
            answer by {consentPrompt.expiresAt} means no.</p>
        </Question>
      ) : null}

      {trip.canDepart && <button className="primary big" disabled={busy} onClick={() => post("depart")}>I’m on my way</button>}
      {open && today && !trip.departed && !trip.canDepart && <p>We remind you when it is time to leave.</p>}
      {open && !today && <p>We plan your trip on the day itself and tell you when to leave.</p>}
      {open && trip.requestedTime && (
        <section className="card"><h2>You asked for {trip.requestedTime}</h2>
          <p>Your table stays booked for {trip.scheduledTime} until the restaurant answers.</p></section>
      )}
      {!asks(trip) && !trip.requestedTime && trip.timeOptions.length > 0 && (
        <section className="card"><h2>Ask for a later table</h2>
          <p>The restaurant sees the time you ask for and has to agree.</p>
          <div className="actions">
            {trip.timeOptions.map((s) => (
              <button key={s.slotId} disabled={busy} onClick={() => post("time-request", { slotId: s.slotId })}>Ask for {s.time}</button>
            ))}
          </div></section>
      )}
      <ErrorBox error={action.error} />
      {open && (
        <>
          <figure>
            <RouteMap key={`${trip.routeId} ${trip.businessId} ${trip.day.date}`} tripId={trip.id} token={token}
              progress={trip.progress} confidence={trip.etaConfidence} />
            <figcaption>{TRANSPORT[trip.transportMode]}{trip.via && `, over ${trip.via}`}, {trip.progress >= 0.99
              ? "a few minutes to walk in" : `${trip.durationMin} min ${trip.departed ? "to go" : "trip"}`}</figcaption>
          </figure>
          <div>
            <Options legend="If you run late, tell the restaurant?" name="live" three value={trip.sharingMode} disabled={busy}
              onChange={(sharingMode) => send("PATCH", `/reservations/${trip.id}/consent`, { sharingMode })}
              options={MODES.map((value) => ({ value, label: SHARING[value].label }))} />
            <p className="hint">{SHARING[trip.sharingMode].hint}</p>
          </div>
        </>
      )}
      <section><h2>Notifications</h2>
        <Lines none="Nothing yet." items={trip.messages.slice(0, 5).map((m) => ({ id: m.id, time: m.time, text: m.message }))} /></section>
      {changing && trip.canChange && (
        <ChangeForm trip={trip} token={token} onSaved={reload} onClose={() => setChanging(false)} />
      )}
      {!open ? <button className="primary" onClick={() => go("book")}>Book another table</button> : cancelling ? (
        <section className="card" role="alertdialog" aria-label="Cancel booking"><h2>Cancel this booking?</h2>
          <div className="actions">
            <button className="primary" disabled={busy} onClick={() => { setCancelling(false); void post("cancel"); }}>Yes, cancel it</button>
            <button onClick={() => setCancelling(false)}>Keep it</button>
          </div></section>
      ) : !changing && (
        <div className="actions wide-gap">
          {trip.canChange && <button className="link" onClick={() => setChanging(true)}>Change booking</button>}
          <button className="link" onClick={() => setCancelling(true)}>Cancel booking</button>
        </div>
      )}
    </>
  );
}

/** Another restaurant, day, time or party size for a booking (FR-03). */
function ChangeForm({ trip, token, onSaved, onClose }: {
  trip: Trip; token: string; onSaved: () => Promise<void>; onClose: () => void;
}) {
  const [plan, setPlan] = useState({ venueId: trip.businessId, date: trip.day.date, time: trip.scheduledTime, party: trip.partySize });
  const list = useLive<Venues>(`/businesses?date=${plan.date}`, token, 0);
  const saving = useAction();
  if (!list.data) return null;
  const change = (part: Partial<typeof plan>) => { saving.clear(); setPlan({ ...plan, ...part }); };
  const slots = list.data.date === plan.date ? list.data.businesses.find((v) => v.businessId === plan.venueId)?.slots ?? [] : [];
  const slot = slots.find((s) => s.time === plan.time) ?? slots[0];
  // The seats of this booking are free again for its own guest.
  const free = (s: Slot) => s.remainingCapacity + (s.slotId === trip.slotId ? trip.partySize : 0);
  const changed = slot && (slot.slotId !== trip.slotId || plan.party !== trip.partySize);
  return (
    <form className="card" onSubmit={(e) => {
      e.preventDefault();
      void saving.run(async () => {
        await api("PATCH", `/reservations/${trip.id}`, token, { slotId: slot!.slotId, partySize: plan.party });
        await onSaved();
        onClose();
      });
    }}>
      <h2>Change booking</h2>
      <label>Restaurant
        <select value={plan.venueId} onChange={(e) => change({ venueId: e.target.value })}>
          {list.data.businesses.map((v) => <option key={v.businessId} value={v.businessId}>{v.name}, {v.address}</option>)}
        </select>
      </label>
      <div className="two">
        <label>Day
          <select value={plan.date} onChange={(e) => change({ date: e.target.value })}>
            {list.data.days.map((d) => <option key={d.date} value={d.date}>{d.label}</option>)}
          </select>
        </label>
        <label>Guests
          <select value={plan.party} onChange={(e) => change({ party: Number(e.target.value) })}>
            {Array.from({ length: 12 }, (_, i) => <option key={i}>{i + 1}</option>)}
          </select>
        </label>
      </div>
      <label>Time
        <select value={slot?.time ?? ""} disabled={!slot} onChange={(e) => change({ time: e.target.value })}>
          {slots.map((s) => <option key={s.slotId} value={s.time}>{s.time}, {free(s)} left</option>)}
        </select>
      </label>
      {plan.venueId !== trip.businessId && (
        <p className="hint">Your choice “{SHARING[trip.sharingMode].label}” then applies to the new restaurant.</p>
      )}
      <ErrorBox error={saving.error}>
        {saving.error?.freeSlots?.map((s) => <button type="button" key={s.slotId} onClick={() => change({ time: s.time })}>{s.time}</button>)}
      </ErrorBox>
      <div className="actions">
        <button className="primary" disabled={!changed || saving.busy}>Save changes</button>
        <button type="button" disabled={saving.busy} onClick={onClose}>Keep as it is</button>
      </div>
    </form>
  );
}
