import { useEffect } from "react";
import { Admin } from "./Admin";
import { api, type DemoState, type Session, SIGNED_OUT, useLive } from "./api";
import { Guest } from "./Guest";
import { Restaurant } from "./Restaurant";

const TITLES = { GUEST: "Guest app", STAFF: "Restaurant dashboard", ADMIN: "Administrator" };

type Props = { session: Session; version: number; onLeave: (ended: boolean) => void };

/** The screen that belongs to the account: guest, restaurant or administrator. */
export function AccountPage({ session, version, onLeave }: Props) {
  const { data: demo } = useLive<DemoState>("/demo/state", undefined, version);

  useEffect(() => {
    const end = () => onLeave(true);
    window.addEventListener(SIGNED_OUT, end);
    return () => window.removeEventListener(SIGNED_OUT, end);
  });

  const signOut = () => {
    // The screen closes at once; the server then refuses the old token.
    void api("POST", "/auth/logout", session.token).catch(() => undefined);
    onLeave(false);
  };

  return (
    <>
      <header className="bar">
        <h1>FlowSync</h1>
        <span>{TITLES[session.role]}</span>
        {demo && <span>Demo time <b>{demo.now}</b></span>}
        <span className="who">{session.fullName}</span>
        <button onClick={signOut}>Sign out</button>
      </header>
      <main className={session.role === "GUEST" ? "single narrow" : "single"}>
        {session.role === "GUEST" ? (
          <section className="phone" aria-label="Guest app"><Guest session={session} version={version} /></section>
        ) : session.role === "ADMIN" ? (
          <Admin session={session} version={version} />
        ) : (
          <Restaurant session={session} version={version} />
        )}
      </main>
      <footer className="links center">
        <a href="#/demo" target="_blank" rel="noreferrer">Change the time and traffic (opens a new tab)</a>
      </footer>
    </>
  );
}
