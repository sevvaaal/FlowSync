import { useEffect } from "react";
import { Admin } from "./Admin";
import { api, type DemoState, type Session, SIGNED_OUT, useAction, useLive } from "./api";
import { Guest } from "./Guest";
import { Restaurant } from "./Restaurant";
import { Guide, NEW_ACCOUNT } from "./Trial";

const TITLES = { GUEST: "Guest app", STAFF: "Restaurant dashboard", ADMIN: "Administrator" };

type Props = {
  session: Session;
  version: number;
  onSession: (session: Session) => void;
  onLeave: (ended: boolean, next?: string) => void;
};

/** The screen that belongs to the account: guest, restaurant or administrator. */
export function AccountPage({ session, version, onSession, onLeave }: Props) {
  const clock = useAction();
  const { data: demo } = useLive<DemoState>("/demo/state", undefined, version);

  useEffect(() => {
    const end = () => onLeave(true);
    window.addEventListener(SIGNED_OUT, end);
    return () => window.removeEventListener(SIGNED_OUT, end);
  });

  const signOut = (next?: string) => {
    // The screen closes at once; the server then refuses the old token.
    void api("POST", "/auth/logout", session.token).catch(() => undefined);
    onLeave(false, next);
  };

  return (
    <>
      <header className="bar">
        <h1>FlowSync</h1>
        <span>{TITLES[session.role]}</span>
        {demo && <span>{session.trial ? "Time" : "Demo time"} <b>{demo.now}</b></span>}
        {demo && !session.trial && session.role !== "ADMIN" && (
          <button disabled={clock.busy}
            onClick={() => clock.run(() => api("PATCH", "/demo/state", undefined, { speed: demo.speed ? 0 : 60 }))}>
            {demo.speed ? "Stop time" : "Let time run"}
          </button>
        )}
        <span className="who">{session.fullName}</span>
        {!session.trial && <button onClick={() => signOut()}>Sign out</button>}
      </header>
      {session.trial && demo && (
        <Guide session={session} version={version} running={demo.trial} onSession={onSession}
          onLeave={(ended) => signOut(ended ? NEW_ACCOUNT : "#/")} />
      )}
      <main className={session.role === "GUEST" ? "single narrow" : "single"}>
        {session.role === "GUEST" ? (
          <section className="phone" aria-label="Guest app"><Guest session={session} version={version} /></section>
        ) : session.role === "ADMIN" ? (
          <Admin session={session} version={version} />
        ) : (
          <Restaurant session={session} version={version} />
        )}
      </main>
      {!session.trial && (
        <footer className="links center">
          <a href="#/demo" target="_blank" rel="noreferrer">Change the time and traffic (opens a new tab)</a>
        </footer>
      )}
    </>
  );
}
