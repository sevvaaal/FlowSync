import { useEffect, useState } from "react";
import {
  api, type Point, type Session, type SharingMode, type Slot, toMinutes, type TransportMode, useAction, useLive,
  type Venue, type Venues,
} from "./api";
import { PlacesMap } from "./PlacesMap";
import { ErrorBox, guests, Options, SHARING, TRANSPORT } from "./parts";

const STARTS: { label: string; at: Point }[] = [
  { label: "Maslak", at: [41.105, 29.025] },
  { label: "Beşiktaş", at: [41.043, 29.007] },
  { label: "Ataşehir", at: [40.992, 29.124] },
];
const TOO_FAR = 90; // minutes

export type Draft = {
  venueId: string; date: string; time: string; party: number; start: string; mode: TransportMode; sharing: SharingMode | null;
};
export const newDraft = (start = "Maslak"): Draft =>
  ({ venueId: "", date: "", time: "", party: 2, start, mode: "DRIVE", sharing: null });

type Props = {
  session: Session; version: number; page: string; go: (page: string) => void; draft: Draft; setDraft: (draft: Draft) => void;
};

/** Three pages, like in the prototype: the restaurant, the time, and the trip. */
export function Book({ session, version, page, go, draft, setDraft }: Props) {
  const list = useLive<Venues>(`/businesses${draft.date && `?date=${draft.date}`}`, session.token, version);
  const change = (part: Partial<Draft>) => setDraft({ ...draft, ...part });
  if (list.error) return <ErrorBox error={list.error} />;
  if (!list.data) return null;
  const venue = list.data.businesses.find((v) => v.businessId === draft.venueId);
  const shared = { venue: venue!, list: list.data, draft, change, go, session };
  if (page === "book/trip" && venue && draft.time) return <TripPage {...shared} version={version} />;
  if (page.startsWith("book/") && venue) return <TimePage {...shared} />;
  return <PlacesPage venues={list.data.businesses} draft={draft} change={change}
    onChoose={(venueId) => { setDraft({ ...newDraft(draft.start), venueId }); go("book/time"); }} />;
}

const plain = (text: string) =>
  text.toLocaleLowerCase("tr").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replaceAll("ı", "i");
const district = (v: Venue) => v.address.split(", ")[1];
const area = (v: Venue) => v.address.split(", ")[0];

function PlacesPage({ venues, draft, change, onChoose }: {
  venues: Venue[]; draft: Draft; change: (part: Partial<Draft>) => void; onChoose: (venueId: string) => void;
}) {
  const [text, setText] = useState("");
  const [where, setWhere] = useState("");
  const words = plain(text).split(/\s+/).filter(Boolean);
  const found = venues
    .filter((v) => (!where || district(v) === where) && words.every((w) => plain(`${v.name} ${v.address} ${v.food}`).includes(w)))
    .sort((a, b) => a.driveMinutes[draft.start] - b.driveMinutes[draft.start]);
  const districts = [...new Set(venues.map(district))].sort((a, b) => a.localeCompare(b, "tr"));
  return (
    <>
      <h1>Where do you want to eat?</h1>
      <form className="search" role="search" onSubmit={(e) => e.preventDefault()}>
        <label>Search <input type="search" value={text} placeholder="Name or food" autoComplete="off"
          onChange={(e) => setText(e.target.value)} /></label>
        <label>District <select value={where} onChange={(e) => setWhere(e.target.value)}>
          <option value="">All</option>{districts.map((d) => <option key={d}>{d}</option>)}</select></label>
        <label>Starting from <Start value={draft.start} onChange={(start) => change({ start })} /></label>
      </form>
      {found.length === 0 ? (
        <p role="status">No restaurant matches.{" "}
          <button className="link" onClick={() => { setText(""); setWhere(""); }}>Show all restaurants</button></p>
      ) : (
        <div className="results">
          <PlacesMap venues={found} start={STARTS.find((s) => s.label === draft.start)!} onChoose={onChoose} />
          <div>
            <p role="status" className="hint">{found.length} {found.length === 1 ? "restaurant" : "restaurants"}, nearest first</p>
            <ul className="list">
              {found.map((v, i) => (
                <li key={v.businessId}>
                  <button className="row place" onClick={() => onChoose(v.businessId)}>
                    <b>{v.name}</b><span>{v.food}, {area(v)} ({district(v)})</span>
                    <span>about {v.driveMinutes[draft.start]} min by car</span><i className="number">{i + 1}</i>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

function Start({ value, onChange }: { value: string; onChange: (label: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {STARTS.map((s) => <option key={s.label}>{s.label}</option>)}
    </select>
  );
}

type PageProps = {
  venue: Venue; list: Venues; draft: Draft; change: (part: Partial<Draft>) => void; go: (page: string) => void; session: Session;
};

function TimePage({ venue, list, draft, change, go }: PageProps) {
  const [full, setFull] = useState(false);
  const slot = venue.slots.find((s) => s.time === draft.time);
  const left = slot?.remainingCapacity ?? 0;
  const near = venue.slots.filter((s) => s.remainingCapacity >= draft.party
    && Math.abs(toMinutes(s.time) - toMinutes(draft.time || "00:00")) <= 30);
  const pick = (part: Partial<Draft>) => { setFull(false); change(part); };
  return (
    <>
      <button className="link" onClick={() => go("book")}>Back</button>
      <h1>{venue.name}</h1>
      <form onSubmit={(e) => { e.preventDefault(); if (left < draft.party) setFull(true); else go("book/trip"); }}>
        <div className="two">
          <label>Day
            <select value={draft.date || list.date} onChange={(e) => pick({ date: e.target.value })}>
              {list.days.map((d) => <option key={d.date} value={d.date}>{d.label}</option>)}
            </select>
          </label>
          <label>Guests
            <select value={draft.party} onChange={(e) => pick({ party: Number(e.target.value) })}>
              {Array.from({ length: 12 }, (_, i) => <option key={i}>{i + 1}</option>)}
            </select>
          </label>
        </div>
        <fieldset>
          <legend>Time</legend>
          <div className="chips">
            {venue.slots.map((s) => (
              <label key={s.slotId} className={s.remainingCapacity < draft.party ? "chip full" : "chip"}>
                <input type="radio" name="time" checked={s.time === draft.time} onChange={() => pick({ time: s.time })} />
                <span>{s.time}<small>{s.remainingCapacity < 1 ? "full" : `${s.remainingCapacity} left`}</small></span>
              </label>
            ))}
            {venue.slots.length === 0 && <p className="hint">No times are left on this day. Choose another day.</p>}
          </div>
        </fieldset>
        {full && (
          <div className="error" role="alert">
            {left > 0 ? `${draft.time} has only ${left} ${left === 1 ? "seat" : "seats"} left.` : `${draft.time} is full.`}{" "}
            {near.length ? "These times are free:" : "Please try another day."}
            {near.map((s) => <button type="button" key={s.slotId} onClick={() => pick({ time: s.time })}>{s.time}</button>)}
          </div>
        )}
        <button className="primary" disabled={!slot}>Continue</button>
      </form>
    </>
  );
}

type Plan = { departureAt: string; durationMin: number; confidence: string };

function TripPage({ venue, list, draft, change, go, session, version }: PageProps & { version: number }) {
  const slot = venue.slots.find((s) => s.time === draft.time);
  const preference = useLive<{ sharingMode: SharingMode }>("/preferences", session.token, 0);
  const plans = usePlans(session.token, slot, draft.start, version);
  const plan = plans[draft.mode];
  const booking = useAction();
  const sharing = draft.sharing ?? preference.data?.sharingMode;
  const near = plan && plan.durationMin <= TOO_FAR;
  const day = list.days.find((d) => d.date === (draft.date || list.date))?.label;
  const book = () =>
    booking.run(async () => {
      const at = STARTS.find((s) => s.label === draft.start)!.at;
      const booked = await api<{ reservationId: string }>("POST", "/reservations", session.token, {
        businessId: venue.businessId, slotId: slot!.slotId, partySize: draft.party, origin: at.join(),
        transportMode: draft.mode, sharingMode: sharing,
      });
      go(`booking/${booked.reservationId}`);
    });
  return (
    <>
      <button className="link" onClick={() => go("book/time")}>Back</button>
      <h1>How do you get there?</h1>
      <p className="summary">{venue.name}, {guests(draft.party)}, {day} {draft.time}</p>
      <form onSubmit={(e) => { e.preventDefault(); void book(); }}>
        <label>Starting from <Start value={draft.start} onChange={(start) => change({ start, mode: "DRIVE" })} /></label>
        <Options legend="Getting there by" name="mode" three value={draft.mode} onChange={(mode) => change({ mode })}
          options={(Object.keys(TRANSPORT) as TransportMode[]).map((value) => {
            const time = plans[value]?.durationMin;
            return { value, label: TRANSPORT[value], off: time !== undefined && time > TOO_FAR,
              hint: time === undefined ? "…" : time > TOO_FAR ? "too far" : `${time} min` };
          })} />
        <Options legend="If you run late, tell the restaurant?" name="sharing" value={sharing}
          onChange={(next) => change({ sharing: next })}
          options={(Object.keys(SHARING) as SharingMode[]).map((value) => ({ value, ...SHARING[value] }))} />
        <p className="hint">Your location is never shared.</p>
        <ErrorBox error={booking.error}>
          {booking.error?.freeSlots?.map((s) => (
            <button type="button" key={s.slotId} onClick={() => { change({ time: s.time }); booking.clear(); }}>{s.time}</button>
          ))}
        </ErrorBox>
        <div className="finish">
          <p>{near ? <>Leave at <b>{plan.departureAt}</b> to arrive on time</> : "Finding your route…"}</p>
          <button className="primary" disabled={booking.busy || !slot || !sharing || !near}>Book table</button>
        </div>
      </form>
    </>
  );
}

/** The three ways to travel, one after the other: the maps service takes one request per second. */
function usePlans(token: string, slot: Slot | undefined, start: string, version: number) {
  const [plans, setPlans] = useState<Partial<Record<TransportMode, Plan>>>({});
  const slotId = slot?.slotId;
  const traffic = useLive<{ traffic: string }>("/demo/state", undefined, version).data?.traffic;
  useEffect(() => {
    let current = true;
    setPlans({});
    void (async () => {
      if (!slotId || !traffic) return;
      for (const mode of ["DRIVE", "TRANSIT", "WALK"] as const) {
        const origin = STARTS.find((s) => s.label === start)!.at.join();
        const plan = await api<Plan>("POST", "/routes/plan", token, { slotId, origin, transportMode: mode }).catch(() => null);
        if (!current) return;
        if (plan) setPlans((old) => ({ ...old, [mode]: plan }));
      }
    })();
    return () => { current = false; };
  }, [token, slotId, start, traffic]);
  return plans;
}
