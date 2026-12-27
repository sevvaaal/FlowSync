import { inPage, onStart, type StartState } from "@server";
import { useEffect, useState } from "react";
import { AccountPage } from "./AccountPage";
import { type Session, useLiveVersion } from "./api";
import { Home } from "./Home";
import { Stage } from "./Stage";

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
  const demo = hash === "#/demo"; // both screens with the demo controls, for presentations
  if (!demo && !session) {
    return <Home start={start} ended={ended} onSession={(next) => { setEnded(false); setSession(next); }} />;
  }
  if (!start.ready) return <Starting error={start.error} />;
  if (demo || !session) return <Stage version={version} />;
  return <AccountPage session={session} version={version} onLeave={(byServer) => { setEnded(byServer); setSession(null); }} />;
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
