import { inPage, onStart, type StartState } from "@server";
import { useEffect, useState } from "react";
import { AccountPage } from "./AccountPage";
import { type Session, useLiveVersion } from "./api";
import { SignIn } from "./SignIn";
import { Stage } from "./Stage";
import { NEW_ACCOUNT, SIGN_IN } from "./Trial";
import { Welcome } from "./Welcome";

function useHash(): string {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const update = () => {
      setHash(location.hash);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return hash;
}

const KEY = "flowsync:session";

/** The session lives in this browser tab only and ends when the tab closes. */
function useSession() {
  const [session, setSession] = useState<Session | null>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    } catch {
      return null;
    }
  });
  const save = (next: Session | null) => {
    if (next) sessionStorage.setItem(KEY, JSON.stringify(next));
    else sessionStorage.removeItem(KEY);
    setSession(next);
    window.scrollTo(0, 0);
  };
  return [session, save] as const;
}

export function App() {
  const [start, setStart] = useState<StartState>({ ready: !inPage });
  const [session, setSession] = useSession();
  const [ended, setEnded] = useState(false);
  useEffect(() => onStart(setStart), []);
  const version = useLiveVersion();
  const hash = useHash();
  const open = (next: Session) => {
    setEnded(false);
    setSession(next);
    location.hash = "#/";
  };
  const demo = hash === "#/demo"; // both screens with the demo controls, for presentations
  if (!demo && !session) {
    const page = { start, onSession: open };
    return hash === SIGN_IN || hash === NEW_ACCOUNT
      ? <SignIn key={hash} isNew={hash === NEW_ACCOUNT} ended={ended} {...page} />
      : <Welcome inPage={inPage} {...page} />;
  }
  if (!start.ready) return <Starting error={start.error} />;
  if (demo || !session) return <Stage version={version} />;
  return (
    <AccountPage key={session.token} session={session} version={version} page={hash.slice(2)} onSession={open}
      onLeave={(byServer, next = byServer ? SIGN_IN : "#/") => { setEnded(byServer); setSession(null); location.hash = next; }} />
  );
}

/** Only on GitHub Pages, while the backend is downloaded into the browser. */
function Starting({ error }: { error?: string }) {
  return (
    <main className="starting">
      <h1>FlowSync</h1>
      {error ? (
        <p className="error" role="alert">{error}</p>
      ) : (
        <>
          <p role="status">Starting the demo in your browser. The first visit can take up to half a minute.</p>
          <progress aria-label="Starting" />
          <p className="hint">Nothing you enter leaves your browser, except the start point of a trip, which goes to the maps service.</p>
        </>
      )}
    </main>
  );
}
