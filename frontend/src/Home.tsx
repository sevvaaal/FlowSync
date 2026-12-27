import { inPage, type StartState } from "@server";
import { useState } from "react";
import { api, type Session, useAction } from "./api";

type Props = { start: StartState; ended: boolean; onSession: (session: Session) => void };

/** The first page. Everybody signs in here, and the account decides which screen opens. */
export function Home({ start, ended, onSession }: Props) {
  return (
    <div className="home">
      <main>
        <div className="intro">
          <p className="name">FlowSync</p>
          <h1>Arrive on time, or let the restaurant know.</h1>
          <p className="lead">
            FlowSync tells you when to leave for your table. If you run late, the restaurant hears about it only if you agree.
          </p>
        </div>
        <SignIn start={start} ended={ended} onSession={onSession} />
      </main>
      <footer className="links">
        <span>Student project. All restaurants and guests are invented.</span>
        {inPage && (
          <span>Nothing you enter leaves your browser, except the start point of a trip, which goes to the maps service.</span>
        )}
      </footer>
    </div>
  );
}

function SignIn({ start, ended, onSession }: Props) {
  const [isNew, setIsNew] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const action = useAction();
  const enterDemo = (account: "guest" | "staff" | "admin") =>
    action.run(async () => onSession(await api<Session>("POST", `/demo/session/${account}`)));
  const submit = () =>
    action.run(async () =>
      onSession(
        isNew
          ? await api<Session>("POST", "/auth/register", undefined, { fullName: name.trim(), email: email.trim(), password })
          : await api<Session>("POST", "/auth/login", undefined, { email, password }),
      ));
  const off = action.busy || Boolean(start.error);
  return (
    <div className="entry">
      <form
        className="sign-in"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2>{isNew ? "Create your account" : "Sign in"}</h2>
        {ended && !action.error && <p role="status">Your session has ended. Please sign in again.</p>}
        {isNew && (
          <label>
            Name
            <input required maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
        <label>
          E-mail
          <input type="email" required maxLength={120} autoComplete="username" value={email}
            onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          Password
          <input type="password" required minLength={isNew ? 8 : 1} maxLength={72} value={password}
            autoComplete={isNew ? "new-password" : "current-password"} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {isNew && <p className="hint">At least 8 characters. This is a student project: do not use a password you use elsewhere.</p>}
        {(start.error || action.error) && <p className="error" role="alert">{start.error ?? action.error?.message}</p>}
        <button className="primary" disabled={off}>{isNew ? "Create account" : "Sign in"}</button>
        {action.busy && !start.ready && !start.error && (
          <p className="hint" role="status">FlowSync is starting. The first visit can take up to half a minute.</p>
        )}
        <button type="button" className="quiet" onClick={() => { setIsNew(!isNew); action.clear(); }}>
          {isNew ? "I already have an account" : "Create an account"}
        </button>
      </form>
      <p className="samples">
        <span>Just looking? Use a sample account:</span>
        <button type="button" className="quiet" disabled={off} onClick={() => enterDemo("guest")}>Guest</button>
        <button type="button" className="quiet" disabled={off} onClick={() => enterDemo("staff")}>Restaurant</button>
        <button type="button" className="quiet" disabled={off} onClick={() => enterDemo("admin")}>Administrator</button>
      </p>
    </div>
  );
}
