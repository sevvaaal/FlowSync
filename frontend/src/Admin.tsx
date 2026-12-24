import { useState } from "react";
import {
  type Account, api, type AuditRecord, type LoggedBooking, type Session, useAction, useLive, type Venue,
} from "./api";
import { ConsentLog } from "./Channel";

type Props = { session: Session; version: number };
const ROLE = { GUEST: "Guest", STAFF: "Restaurant staff", ADMIN: "Administrator" };
const MODE = { AUTO_SHARE: "Share", ASK_FIRST: "Ask me", PRIVATE: "Private" };

export function Admin(props: Props) {
  return (
    <div className="admin">
      <ConsentRecords {...props} />
      <Accounts {...props} />
    </div>
  );
}

/** US-15: prove which consent was given and what was shared, and when. */
function ConsentRecords({ session, version }: Props) {
  const list = useLive<{ bookings: LoggedBooking[] }>("/admin/bookings", session.token, version);
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const log = useLive<{ records: AuditRecord[] }>(openId && `/reservations/${openId}/audit`, session.token, version);
  const wanted = search.trim().toLocaleLowerCase();
  const found = (list.data?.bookings ?? []).filter((b) =>
    `${b.guestName} ${b.businessName} ${b.id}`.toLocaleLowerCase().includes(wanted));
  const open = found.find((b) => b.id === openId);
  return (
    <section aria-label="Consent records">
      <h2>Consent records</h2>
      <label className="search">
        Find a booking
        <input type="search" placeholder="Guest, restaurant or booking number" value={search}
          onChange={(e) => setSearch(e.target.value)} />
      </label>
      {list.error && <p className="error" role="alert">{list.error.message}</p>}
      <div className="records">
        <ul>
          {found.map((b) => (
            <li key={b.id}>
              <button aria-pressed={b.id === openId} onClick={() => setOpenId(b.id)}>
                {b.guestName}, {b.scheduledTime}
                <small>{b.businessName}, {b.id}, sharing: {MODE[b.sharingMode]}, {b.records} {b.records === 1 ? "record" : "records"}</small>
              </button>
            </li>
          ))}
          {list.data && found.length === 0 && <li className="hint">No booking matches.</li>}
        </ul>
        <div>
          {open ? (
            <>
              <h3>{open.guestName} at {open.businessName}</h3>
              <ConsentLog records={log.data?.records ?? []} />
            </>
          ) : (
            <p className="hint">Choose a booking to see each consent change and everything that was shared.</p>
          )}
        </div>
      </div>
    </section>
  );
}

function Accounts({ session, version }: Props) {
  const list = useLive<{ users: Account[] }>("/admin/users", session.token, version);
  const action = useAction();
  const setActive = (user: Account, active: boolean) =>
    action.run(async () => {
      await api("PATCH", `/admin/users/${user.userId}`, session.token, { active });
      await list.reload();
    });
  return (
    <section aria-label="Accounts">
      <h2>Accounts</h2>
      <div className="scroll">
        <table>
          <thead><tr><th>Name</th><th>E-mail</th><th>Role</th><th>Restaurant</th><th>Access</th></tr></thead>
          <tbody>
            {list.data?.users.map((u) => (
              <tr key={u.userId} className={u.active ? undefined : "blocked"}>
                <td>{u.fullName}</td>
                <td>{u.email}</td>
                <td>{ROLE[u.role]}</td>
                <td>{u.businessName}</td>
                <td>
                  {u.userId === session.userId ? <span className="muted">You</span> : (
                    <button disabled={action.busy} aria-label={`${u.active ? "Block" : "Unblock"} ${u.fullName}`}
                      onClick={() => setActive(u, !u.active)}>
                      {u.active ? "Block" : "Unblock"}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {action.error && <p className="error" role="alert">{action.error.message}</p>}
      <AddStaff token={session.token} onAdded={list.reload} />
    </section>
  );
}

function AddStaff({ token, onAdded }: { token: string; onAdded: () => Promise<void> }) {
  const venues = useLive<{ businesses: Venue[] }>("/businesses", token, 0);
  const empty = { fullName: "", email: "", password: "", businessId: "b-moda" };
  const [form, setForm] = useState(empty);
  const action = useAction();
  const field = (key: keyof typeof empty) => ({
    required: true,
    value: form[key],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
  });
  return (
    <form
      className="staff-form"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run(async () => {
          await api("POST", "/admin/staff", token, { ...form, email: form.email.trim() });
          setForm(empty);
          await onAdded();
        });
      }}
    >
      <label>Name<input maxLength={80} autoComplete="off" {...field("fullName")} /></label>
      <label>E-mail<input type="email" maxLength={120} autoComplete="off" {...field("email")} /></label>
      <label>First password<input type="password" minLength={8} maxLength={72} autoComplete="new-password" {...field("password")} /></label>
      <label>
        Restaurant
        <select {...field("businessId")}>
          {venues.data?.businesses.map((v) => <option key={v.businessId} value={v.businessId}>{v.name}</option>)}
        </select>
      </label>
      <button disabled={action.busy}>Add staff account</button>
      {action.error && <p className="error" role="alert">{action.error.message}</p>}
    </form>
  );
}
