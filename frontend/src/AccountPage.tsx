import { useEffect, useState } from "react";
import { Admin } from "./Admin";
import { api, type DemoState, type Session, SIGNED_OUT, useLive } from "./api";
import { Guest, GuestNav } from "./Guest";
import { Restaurant, StaffNav } from "./Restaurant";
import { TestControls } from "./TestControls";
import { Guide, NEW_ACCOUNT } from "./Trial";

type Props = {
  session: Session;
  version: number;
  page: string; // the part of the address after #/
  onSession: (session: Session) => void;
  onLeave: (ended: boolean, next?: string) => void;
};

const go = (page: string) => {
  // The empty address only leads to the first page, so "back" skips it.
  if (location.hash.length < 3) location.replace(`#/${page}`);
  else location.hash = `#/${page}`;
};

/** The pages that belong to the account: guest, restaurant or administrator. */
export function AccountPage({ session, version, page, onSession, onLeave }: Props) {
  const { data: demo, reload } = useLive<DemoState>("/demo/state", undefined, version);
  const [run, setRun] = useState(0); // a new run starts the pages fresh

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
    <div className={session.trial ? "app" : "app with-controls"}>
      {session.trial && demo && (
        <Guide session={session} version={version} running={demo.trial} onSession={onSession}
          onLeave={(ended) => signOut(ended ? NEW_ACCOUNT : "#/")} />
      )}
      <header className="bar">
        <b className="name">FlowSync</b>
        {session.role === "GUEST" && <GuestNav page={page} go={go} />}
        {session.role === "STAFF" && <StaffNav page={page} go={go} />}
        {session.role === "ADMIN" && <span>Administrator</span>}
        {session.trial && demo && <span>Time <b>{demo.now}</b></span>}
        <span className="who">{session.fullName}</span>
        {!session.trial && <button onClick={() => signOut()}>Sign out</button>}
      </header>
      <main>
        {session.role === "GUEST" ? <Guest key={run} session={session} version={version} page={page} go={go} />
          : session.role === "ADMIN" ? <Admin session={session} version={version} />
          : <Restaurant key={run} session={session} version={version} page={page} />}
      </main>
      {!session.trial && demo && <TestControls demo={demo} reload={reload}
        onReset={() => { setRun(run + 1); go(session.role === "STAFF" ? "tonight" : "book"); }} />}
    </div>
  );
}
