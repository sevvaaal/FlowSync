import { useState } from "react";
import { api, type Session, useAction, useLive } from "./api";
import { NEW_ACCOUNT, SIGN_IN, TryButton, type TrialProps } from "./Trial";

/** Everybody signs in here, and the account decides which screen opens. */
export function SignIn({ isNew, ended, start, onSession }: TrialProps & { isNew: boolean; ended: boolean }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [host, setHost] = useState("b-moda");
  const venues = useLive<{ businessId: string; name: string }[]>(start.ready ? "/demo/restaurants" : null, undefined, 0);
  const action = useAction();
  const enter = (account: "guest" | "staff" | "admin") =>
    action.run(async () => onSession(await api<Session>("POST", `/demo/session/${account}${account === "staff" ? `?business=${host}` : ""}`)));
  const submit = () =>
    action.run(async () =>
      onSession(
        isNew
          ? await api<Session>("POST", "/auth/register", undefined, { fullName: name.trim(), email: email.trim(), password })
          : await api<Session>("POST", "/auth/login", undefined, { email, password }),
      ));
  const off = action.busy || Boolean(start.error);
  return (
    <div className="welcome">
      <header>
        <a className="name" href="#/">FlowSync</a>
        <a href="#/">How it works</a>
      </header>
      <main className="entry">
        <form
          className="sign-in"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <h1>{isNew ? "Create your account" : "Sign in"}</h1>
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
          <p>
            {isNew ? "Already have an account? " : "New here? "}
            <a href={isNew ? SIGN_IN : NEW_ACCOUNT}>{isNew ? "Sign in" : "Create an account"}</a>
          </p>
        </form>
        <section className="no-account">
          <h2>No account? Try it first.</h2>
          <div className="calls">
            <TryButton role="guest" start={start} onSession={onSession}>As a diner</TryButton>
            <TryButton role="staff" start={start} onSession={onSession}>As a restaurant</TryButton>
          </div>
          <details>
            <summary>Sample accounts</summary>
            <p>They open the full app without the guided trial.</p>
            <div className="calls">
              <button type="button" disabled={off} onClick={() => enter("guest")}>Open guest</button>
              <button type="button" disabled={off} onClick={() => enter("admin")}>Open administrator</button>
              <span className="join">
                <select aria-label="Restaurant" value={host} onChange={(e) => setHost(e.target.value)}>
                  {(venues.data ?? [{ businessId: "b-moda", name: "Moda Sofrası" }]).map((v) =>
                    <option key={v.businessId} value={v.businessId}>{v.name}</option>)}
                </select>
                <button type="button" disabled={off} onClick={() => enter("staff")}>Open restaurant</button>
              </span>
            </div>
          </details>
        </section>
      </main>
    </div>
  );
}
