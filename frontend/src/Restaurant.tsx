import { useState } from "react";
import { api, type Board, type BoardRow, type Session, useAction, useLive } from "./api";
import { ArrivalRuler } from "./ArrivalRuler";

const STATUS: Record<string, string> = {
  CONFIRMED: "Confirmed", OVERDUE: "Running late", DELAY_HOLD: "Table held", RESCHEDULED: "New time",
  COMPLETED: "Arrived", CANCELLED: "Cancelled",
};

export function Restaurant({ session, version }: { session: Session; version: number }) {
  const [date, setDate] = useState(""); // empty: today
  const path = `/businesses/${session.businessId}/dashboard${date && `?date=${date}`}`;
  const board = useLive<Board>(path, session.token, version);
  if (board.error) return <p className="error" role="alert">{board.error.message}</p>;
  if (!board.data) return null;
  const { business, bookings, days } = board.data;
  const alerts = bookings.filter((b) => b.alert);
  const requests = bookings.filter((b) => b.requestedTime);
  const questions = bookings.filter((b) => b.alert || b.requestedTime).length;
  return (
    <section className="board" aria-label="Restaurant dashboard">
      <header>
        <h2>{business.name}</h2>
        <p>{questions === 0 ? "Nothing to answer" : `${questions} ${questions === 1 ? "guest needs" : "guests need"} an answer`}</p>
        <label>
          Day
          <select value={board.data.date} onChange={(e) => setDate(e.target.value === days[0]?.date ? "" : e.target.value)}>
            {days.map((d) => <option key={d.date} value={d.date}>{d.label}</option>)}
          </select>
        </label>
      </header>
      {requests.map((row) => <TimeRequest key={row.id} row={row} token={session.token} reload={board.reload} />)}
      {alerts.map((row) => (
        <Alert key={row.id} row={row} grace={business.defaultGraceMinutes} token={session.token} reload={board.reload} />
      ))}
      <table>
        <thead>
          <tr><th>Time</th><th>Guest</th><th>Seats</th><th>Arrival</th><th>Status</th></tr>
        </thead>
        <tbody>
          {bookings.length === 0 && <tr><td colSpan={5} className="muted">No bookings on this day.</td></tr>}
          {bookings.map((row) => (
            <tr key={row.id} className={row.status.toLowerCase()}>
              <td><b>{row.scheduledTime}</b></td>
              <td>
                {row.guestName}
                {row.guestChange && (
                  <small className="change">Changed at {row.guestChange.time}: {row.guestChange.detail}</small>
                )}
              </td>
              <td>{row.partySize}</td>
              <td>{row.eta && row.status !== "COMPLETED" ? row.eta : <span className="muted">{row.status === "COMPLETED" ? "" : "not shared"}</span>}</td>
              <td>
                <span className="tag">{STATUS[row.status]}{row.status === "DELAY_HOLD" && ` to ${row.tableHeldUntil}`}</span>
                {row.canRelease && !row.alert && <Release row={row} token={session.token} reload={board.reload} />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <RulesForm key={`${business.defaultGraceMinutes}-${business.slotCapacity}`} board={board.data} token={session.token}
        reload={board.reload} />
    </section>
  );
}

type RowProps = { row: BoardRow; token: string; reload: () => Promise<void> };

function Release({ row, token, reload }: RowProps) {
  const action = useAction();
  return (
    <button className="quiet" disabled={action.busy}
      onClick={() => action.run(async () => {
        await api("PATCH", `/reservations/${row.id}/status`, token, { action: "RELEASE" });
        await reload();
      })}>
      Release table
    </button>
  );
}

/** A late guest asks for another time (FR-15, FR-16). */
function TimeRequest({ row, token, reload }: RowProps) {
  const action = useAction();
  const answer = (choice: string) =>
    action.run(async () => {
      await api("PATCH", `/reservations/${row.id}/status`, token, { action: choice });
      await reload();
    });
  return (
    <article className="alert request" aria-live="polite">
      <h3>{row.guestName}, table for {row.partySize}: asks for {row.requestedTime} instead of {row.scheduledTime}</h3>
      <div className="actions">
        <button className="primary" disabled={action.busy} onClick={() => answer("ACCEPT_TIME")}>
          Move to {row.requestedTime}
        </button>
        <button disabled={action.busy} onClick={() => answer("DECLINE_TIME")}>Keep {row.scheduledTime}</button>
      </div>
      {action.error && <p className="error" role="alert">{action.error.message}</p>}
    </article>
  );
}

function Alert({ row, grace, token, reload }: RowProps & { grace: number }) {
  const action = useAction();
  const [slotId, setSlotId] = useState("");
  const slot = row.freeSlots.find((s) => s.slotId === slotId) ?? row.freeSlots[0];
  const send = (body: { action: string; newSlotId?: string }) =>
    action.run(async () => {
      await api("PATCH", `/reservations/${row.id}/status`, token, body);
      await reload();
    });
  return (
    <article className="alert" aria-live="polite">
      <h3>{row.guestName}, table for {row.partySize}: {row.delayMinutes} min late</h3>
      <ArrivalRuler booked={row.scheduledTime} heldUntil={row.tableHeldUntil} grace={grace} eta={row.eta} />
      {row.proposedTime ? (
        <p>You offered {row.proposedTime}. Waiting for the guest’s answer.</p>
      ) : row.alert!.graceRuleApplied ? (
        <p>No answer by {row.alert!.answerBy}, so the default waiting time applies. You can still act.</p>
      ) : (
        <p>Answer by {row.alert!.answerBy}, or the default waiting time applies.</p>
      )}
      <div className="actions">
        <button className="primary" disabled={action.busy} onClick={() => send({ action: "HOLD_15" })}>Hold +15 min</button>
        <button className="primary" disabled={action.busy} onClick={() => send({ action: "HOLD_30" })}>Hold +30 min</button>
        {slot && (
          <span className="offer">
            <select aria-label="New time to offer" value={slot.slotId} onChange={(e) => setSlotId(e.target.value)}>
              {row.freeSlots.map((s) => <option key={s.slotId} value={s.slotId}>{s.time}</option>)}
            </select>
            <button disabled={action.busy} onClick={() => send({ action: "PROPOSE_SLOT", newSlotId: slot.slotId })}>
              Offer new time
            </button>
          </span>
        )}
        <button disabled={action.busy || !row.canRelease} onClick={() => send({ action: "RELEASE" })}
          title={row.canRelease ? undefined : "Possible after the waiting time ends"}>
          Release table
        </button>
      </div>
      {action.error && <p className="error" role="alert">{action.error.message}</p>}
    </article>
  );
}

function RulesForm({ board, token, reload }: { board: Board; token: string; reload: () => Promise<void> }) {
  const [grace, setGrace] = useState(board.business.defaultGraceMinutes);
  const [capacity, setCapacity] = useState(board.business.slotCapacity);
  const action = useAction();
  const changed = grace !== board.business.defaultGraceMinutes || capacity !== board.business.slotCapacity;
  return (
    <form
      className="rules"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run(async () => {
          await api("PATCH", `/businesses/${board.business.businessId}/rules`, token, {
            defaultGraceMinutes: grace, slotCapacity: capacity,
          });
          await reload();
        });
      }}
    >
      <label>
        Waiting time (min)
        <input type="number" min={0} max={60} value={grace} onChange={(e) => setGrace(Number(e.target.value))} />
      </label>
      <label>
        Seats per time
        <input type="number" min={1} max={200} value={capacity} onChange={(e) => setCapacity(Number(e.target.value))} />
      </label>
      <button disabled={!changed || action.busy}>Save rules</button>
      {action.error && <p className="error" role="alert">{action.error.message}</p>}
    </form>
  );
}
