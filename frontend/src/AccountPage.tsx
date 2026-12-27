import { useEffect, useState } from "react";
import { Admin } from "./Admin";
import { api, type DemoState, type Session, SIGNED_OUT, useAction, useLive } from "./api";
import { Guest } from "./Guest";
import { Restaurant } from "./Restaurant";

type Role = "GUEST" | "STAFF" | "ADMIN";
const PAGES = {
  GUEST: { title: "Guest app", heading: "Sign in to book a table", link: "#/guest", demo: "guest" },
  STAFF: { title: "Restaurant dashboard", heading: "Sign in as restaurant staff", link: "#/restaurant", demo: "staff" },
  ADMIN: { title: "Administrator", heading: "Sign in as administrator", link: "#/admin", demo: "admin" },
};

/** The session lives in this browser tab only and ends when the tab closes. */
function useSession(role: Role) {
  const key = `flowsync:${role}`;
  const [session, setSession] = useState<Session | null>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(key) ?? "null");
    } catch {
      return null;
    }
  });
  const save = (next: Session | null) => {
    if (next) sessionStorage.setItem(key, JSON.stringify(next));
    else sessionStorage.removeItem(key);
    setSession(next);
  };
  return [session, save] as const;
}

/** One screen with a real account, as a guest or a restaurant would use it. */
export function AccountPage({ role, version }: { role: Role; version: number }) {
  const [session, setSession] = useSession(role);
  const [ended, setEnded] = useState(false);
  const { data: demo } = useLive<DemoState>("/demo/state", undefined, version);

  useEffect(() => {
    if (!session) return;
    const end = () => {
      setSession(null);
      setEnded(true);
    };
    window.addEventListener(SIGNED_OUT, end);
    return () => window.removeEventListener(SIGNED_OUT, end);
  });

  const signOut = () => {
    // The screen closes at once; the server then refuses the old token.
    void api("POST", "/auth/logout", session?.token).catch(() => undefined);
    setSession(null);
    setEnded(false);
  };

  return (
    <>
      <header className="bar">
        <h1><a href="#/">FlowSync</a></h1>
        <span>{PAGES[role].title}</span>
        {demo && <span>Demo time <b>{demo.now}</b></span>}
        {session && (
          <>
            <span className="who">{session.fullName}</span>
            <button onClick={signOut}>Sign out</button>
          </>
        )}
      </header>
      <main className={role === "GUEST" || !session ? "single narrow" : "single"}>
        {!session ? (
          <SignIn role={role} ended={ended} onSession={setSession} />
        ) : role === "GUEST" ? (
          <section className="phone" aria-label="Guest app"><Guest session={session} version={version} /></section>
        ) : role === "ADMIN" ? (
          <Admin session={session} version={version} />
        ) : (
          <Restaurant session={session} version={version} />
        )}
      </main>
      <footer className="links center"><a href="#/demo">Demo with both screens</a></footer>
    </>
  );
}

function SignIn({ role, ended, onSession }: { role: Role; ended: boolean; onSession: (session: Session) => void }) {
  const [isNew, setIsNew] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otherRole, setOtherRole] = useState<Role | null>(null);
  const action = useAction();
  const page = PAGES[role];
  const enterDemo = () =>
    action.run(async () => onSession(await api<Session>("POST", `/demo/session/${page.demo}`)));
  const submit = () =>
    action.run(async () => {
      setOtherRole(null);
      const session = isNew
        ? await api<Session>("POST", "/auth/register", undefined, { fullName: name.trim(), email: email.trim(), password })
        : await api<Session>("POST", "/auth/login", undefined, { email, password });
      if (session.role !== role) {
        void api("POST", "/auth/logout", session.token).catch(() => undefined);
        setOtherRole(session.role);
        return;
      }
      onSession(session);
    });
  return (
    <form
      className="sign-in"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2>{isNew ? "Create your account" : page.heading}</h2>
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
      {isNew && <p className="hint">At least 8 characters. This is a demo: do not use a password you use elsewhere.</p>}
      {action.error && <p className="error" role="alert">{action.error.message}</p>}
      {otherRole && (
        <p className="error" role="alert">
          This account belongs on another page. <a href={PAGES[otherRole].link}>Go to {PAGES[otherRole].title}</a>
        </p>
      )}
      <button className="primary" disabled={action.busy}>{isNew ? "Create account" : "Sign in"}</button>
      {!isNew && (
        <button type="button" disabled={action.busy} onClick={enterDemo}>Use the demo account</button>
      )}
      {role === "GUEST" && (
        <button type="button" className="quiet" onClick={() => { setIsNew(!isNew); action.clear(); }}>
          {isNew ? "I already have an account" : "Create an account"}
        </button>
      )}
    </form>
  );
}
