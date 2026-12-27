import type { StartState } from "@server";
import type { ReactNode } from "react";
import { api, type Board, type Session, type Trip, useAction, useLive } from "./api";

export const SIGN_IN = "#/sign-in";
export const NEW_ACCOUNT = "#/new-account";
export type TrialRole = "guest" | "staff";
export type TrialProps = { start: StartState; onSession: (session: Session) => void };

/** Opens an evening that is ready to follow, without an account. */
export function TryButton({ role, start, onSession, children }: TrialProps & { role: TrialRole; children: ReactNode }) {
  const action = useAction();
  const error = start.error ?? action.error?.message;
  return (
    <span className="try">
      <button type="button" disabled={action.busy || Boolean(start.error)}
        onClick={() => action.run(async () => onSession({ ...(await api<Session>("POST", `/demo/trial/${role}`)), trial: true }))}>
        {action.busy ? "Preparing your evening…" : children}
      </button>
      {action.busy && !start.ready && <span role="status">The first visit can take up to half a minute.</span>}
      {error && <span className="error" role="alert">{error}</span>}
    </span>
  );
}

type GuideProps = { session: Session; version: number; running: boolean; onSession: (session: Session) => void; onLeave: (ended: boolean) => void };

/** One line above the screen that says what is happening and what to do. */
export function Guide({ session, version, running, onSession, onLeave }: GuideProps) {
  const guest = session.role === "GUEST";
  const mine = useLive<{ reservations: Trip[] }>(guest ? "/reservations" : null, session.token, version);
  const board = useLive<Board>(guest ? null : `/businesses/${session.businessId}/dashboard`, session.token, version);
  const trip = mine.data?.reservations.at(-1);
  const row = board.data?.bookings.find((b) => b.guestName === "Deniz A.");
  const text = !running ? ["This trial has ended.", "Somebody started a new evening or changed the clock."]
    : guest ? trip && guestStep(trip) : row && staffStep(row);
  const done = !running || ["COMPLETED", "CANCELLED"].includes((guest ? trip : row)?.status ?? "");
  const other = guest ? "staff" : "guest";
  const start: StartState = { ready: true };
  return (
    <section className="guide" aria-label="Trial">
      <div role="status">{text && <><b>{text[0]}</b><p>{text[1]}</p></>}</div>
      {done && (
        <div className="calls">
          <TryButton key={other} role={other} start={start} onSession={onSession}>
            {guest ? "Now see the restaurant’s side" : "Now see the diner’s side"}
          </TryButton>
          <TryButton role={guest ? "guest" : "staff"} start={start} onSession={onSession}>Try again</TryButton>
        </div>
      )}
      <button className="link" onClick={() => onLeave(done)}>{done ? "Create an account" : "Leave the trial"}</button>
    </section>
  );
}

function guestStep(trip: Trip): [string, string] {
  if (trip.status === "COMPLETED") {
    const held = trip.tableHeldUntil !== trip.scheduledTime;
    return ["You have arrived.", held ? "You were late, and your table was still there."
      : trip.sharedEta ? "The restaurant knew when to expect you." : "The restaurant did not know about the delay, because you did not share it."];
  }
  if (trip.status === "CANCELLED") return ["You cancelled the booking.", "The restaurant can give the table to somebody else."];
  if (trip.consentPrompt) return ["The traffic got worse, and you will be late.", "Answer the question below. The clock waits for you."];
  if (trip.proposal) return ["The restaurant offers another time.", "Answer below. The clock waits for you."];
  if (trip.status === "DELAY_HOLD") return ["The restaurant holds your table.", "No phone call needed. Now you drive the rest of the way."];
  if (trip.status === "RESCHEDULED") return ["Your table has a new time.", "Now you drive the rest of the way."];
  if (trip.requestedTime) return ["You asked for another time.", "The restaurant has to agree."];
  if (trip.status === "OVERDUE") {
    return trip.sharedEta ? ["The restaurant knows.", "They see your arrival time and nothing else. Wait for their answer."]
      : ["The restaurant does not know.", "They still see a normal booking. You can still change this below the map."];
  }
  if (trip.canDepart && trip.reminded) return ["It is time to leave.", "Press “I’m on my way”, or wait a moment."];
  if (trip.departed) return ["You are on your way.", "Time runs fast here: one minute takes two seconds."];
  return ["You booked a table for four at 20:00.", "It is almost time to leave. Watch what happens."];
}

function staffStep(row: Board["bookings"][number]): [string, string] {
  if (row.status === "COMPLETED") return ["Your guest has arrived.", "The table was not empty for long, and nobody had to call."];
  if (row.status === "CANCELLED") return ["The table is free again.", "Other guests can book it."];
  if (row.requestedTime) return ["Your guest asks for another time.", "Answer below. The clock waits for you."];
  if (row.proposedTime) return ["You offered another time.", "The guest has to agree."];
  if (row.alert) return ["A guest is running late and told you.", "Hold the table or offer another time. The clock waits for you."];
  if (row.status === "DELAY_HOLD") return ["You hold the table.", "The guest knows. Watch the arrival time in the list."];
  if (row.status === "RESCHEDULED") return ["The guest agreed to the new time.", "The table is free for others until then."];
  return ["You run Moda Sofrası tonight.", "One guest is on the way for 20:00. You hear from FlowSync if something changes."];
}
