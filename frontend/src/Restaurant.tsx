import { useState } from "react";
import { api, type Board, type BoardRow, type Session, useAction, useLive } from "./api";
import { ArrivalRuler } from "./ArrivalRuler";
import { type Go, Tabs } from "./Guest";
import { ErrorBox, guests, STATUS } from "./parts";

const NAV = [["tonight", "Bookings"], ["rules", "Table rules"]] as const;
export const StaffNav = ({ page, go }: { page: string; go: Go }) =>
  <Tabs items={NAV} here={page === "rules" ? "rules" : "tonight"} go={go} />;

/** The restaurant's pages: the same ones as in the prototype. */
export function Restaurant({ session, version, page }: { session: Session; version: number; page: string }) {
  const [date, setDate] = useState(""); // empty: today
  const path = `/businesses/${session.businessId}/dashboard${date && `?date=${date}`}`;
  const board = useLive<Board>(path, session.token, version);
  if (board.error) return <ErrorBox error={board.error} />;
  if (!board.data) return null;
  const { business, bookings, days } = board.data;
  const shared = { token: session.token, reload: board.reload };
  if (page === "rules") {
    return <div className="staff"><Rules key={`${business.defaultGraceMinutes}-${business.slotCapacity}`} board={board.data} {...shared} /></div>;
  }
  const waiting = bookings.filter((b) => (b.alert && !b.proposedTime) || b.requestedTime);
  return (
    <div className="staff">
      <header className="title">
        <h1>{business.name}</h1>
        <label>Day <select value={board.data.date} onChange={(e) => setDate(e.target.value === days[0]?.date ? "" : e.target.value)}>
          {days.map((d) => <option key={d.date} value={d.date}>{d.label}</option>)}</select></label>
      </header>
      <p role="status">{waiting.length === 0 ? "Nothing to answer"
        : `${waiting.length} ${waiting.length === 1 ? "guest needs" : "guests need"} an answer`}</p>
      {waiting.map((row) => row.requestedTime
        ? <TimeRequest key={row.id} row={row} {...shared} />
        : <Delay key={row.id} row={row} grace={business.defaultGraceMinutes} {...shared} />)}
      <div className="scroll">
        <table>
          <thead><tr><th>Time</th><th>Guest</th><th>Seats</th><th>Arrival</th><th>Status</th></tr></thead>
          <tbody>
            {bookings.length === 0 && <tr><td colSpan={5}>No bookings on this day.</td></tr>}
            {bookings.map((row) => <Row key={row.id} row={row} asks={waiting.includes(row)} {...shared} />)}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type RowProps = { row: BoardRow; token: string; reload: () => Promise<void> };

function useAnswer({ row, token, reload }: RowProps) {
  const action = useAction();
  const answer = (choice: string, newSlotId?: string) =>
    action.run(async () => {
      await api("PATCH", `/reservations/${row.id}/status`, token, { action: choice, newSlotId });
      await reload();
    });
  return { ...action, answer };
}

function Row({ asks, ...props }: RowProps & { asks: boolean }) {
  const { row } = props;
  const { busy, error, answer } = useAnswer(props);
  const over = row.status === "COMPLETED" || row.status === "CANCELLED";
  return (
    <tr className={over ? "done" : undefined}>
      <td><b>{row.scheduledTime}</b></td>
      <td>{row.guestName}{row.guestChange && <small>Changed at {row.guestChange.time}: {row.guestChange.detail}</small>}</td>
      <td>{row.partySize}</td>
      <td>{!over && (row.eta ?? <span className="hint">not shared</span>)}</td>
      <td>
        <i className={`tag ${row.status.toLowerCase()}`}>{STATUS[row.status]}{row.status === "DELAY_HOLD" && ` until ${row.tableHeldUntil}`}</i>
        {row.proposedTime && <small>offered {row.proposedTime}</small>}
        {row.canRelease && !asks && <button className="link" disabled={busy} onClick={() => answer("RELEASE")}>Release table</button>}
        <ErrorBox error={error} />
      </td>
    </tr>
  );
}

/** A late guest asks for another time (FR-15, FR-16). */
function TimeRequest(props: RowProps) {
  const { row } = props;
  const { busy, error, answer } = useAnswer(props);
  return (
    <article className="alert ask" aria-live="polite">
      <h2>{row.guestName}, {guests(row.partySize)}: asks for {row.requestedTime} instead of {row.scheduledTime}</h2>
      <div className="actions">
        <button className="primary" disabled={busy} onClick={() => answer("ACCEPT_TIME")}>Move to {row.requestedTime}</button>
        <button disabled={busy} onClick={() => answer("DECLINE_TIME")}>Keep {row.scheduledTime}</button>
      </div>
      <ErrorBox error={error} />
    </article>
  );
}

function later(time: string, minutes: number) {
  const m = Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + minutes;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function Delay({ grace, ...props }: RowProps & { grace: number }) {
  const { row } = props;
  const { busy, error, answer } = useAnswer(props);
  const [slotId, setSlotId] = useState("");
  const slot = row.freeSlots.find((s) => s.slotId === slotId) ?? row.freeSlots[0];
  const kept = later(row.tableHeldUntil, grace);
  const alert = row.alert!;
  return (
    <article className="alert" aria-live="polite">
      <h2>{row.guestName}, {guests(row.partySize)}: {row.delayMinutes} min late</h2>
      <ArrivalRuler booked={row.scheduledTime} heldUntil={row.tableHeldUntil} grace={grace} eta={row.eta} />
      <p>{alert.graceRuleApplied ? `No answer by ${alert.answerBy}, so the table is kept until ${kept}. You can still act.`
        : `Answer by ${alert.answerBy}. After that, the table is kept until ${kept}.`}</p>
      <div className="actions">
        <button className="primary" disabled={busy} onClick={() => answer("HOLD_15")}>Hold 15 min longer</button>
        <button className="primary" disabled={busy} onClick={() => answer("HOLD_30")}>Hold 30 min longer</button>
        {slot && (
          <span className="join">
            <select aria-label="New time to offer" value={slot.slotId} onChange={(e) => setSlotId(e.target.value)}>
              {row.freeSlots.map((s) => <option key={s.slotId} value={s.slotId}>{s.time}</option>)}
            </select>
            <button disabled={busy} onClick={() => answer("PROPOSE_SLOT", slot.slotId)}>Offer this time</button>
          </span>
        )}
        {row.canRelease && <button disabled={busy} onClick={() => answer("RELEASE")}>Release table</button>}
      </div>
      {!row.canRelease && <p className="hint">You can release the table after {kept}.</p>}
      <ErrorBox error={error} />
    </article>
  );
}

function Rules({ board, token, reload }: { board: Board; token: string; reload: () => Promise<void> }) {
  const [grace, setGrace] = useState(board.business.defaultGraceMinutes);
  const [seats, setSeats] = useState(board.business.slotCapacity);
  const action = useAction();
  const changed = grace !== board.business.defaultGraceMinutes || seats !== board.business.slotCapacity;
  return (
    <>
      <h1>Table rules</h1>
      <form className="card" onSubmit={(e) => {
        e.preventDefault();
        void action.run(async () => {
          await api("PATCH", `/businesses/${board.business.businessId}/rules`, token, { defaultGraceMinutes: grace, slotCapacity: seats });
          await reload();
        });
      }}>
        <label>Seats for each time <input type="number" min={1} max={200} required value={seats || ""}
          onChange={(e) => setSeats(Number(e.target.value))} /></label>
        <label>Waiting time in minutes <input type="number" min={0} max={60} required value={grace}
          onChange={(e) => setGrace(Number(e.target.value))} /></label>
        <p className="hint">A guest counts as late after the waiting time. It also applies when nobody answers a delay within 5 minutes.</p>
        <ErrorBox error={action.error} />
        <button className="primary" disabled={!changed || action.busy}>{changed ? "Save rules" : "Saved"}</button>
      </form>
    </>
  );
}
