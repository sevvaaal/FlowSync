import { inPage, onStart } from "@server";
import { useEffect, useState } from "react";
import { AccountPage } from "./AccountPage";
import { useLiveVersion } from "./api";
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

export function App() {
  const [start, setStart] = useState<{ ready: boolean; error?: string }>({ ready: !inPage });
  useEffect(() => onStart(setStart), []);
  const version = useLiveVersion();
  const hash = useHash();
  if (!["#/demo", "#/guest", "#/restaurant", "#/admin"].includes(hash)) return <Home {...start} />;
  if (!start.ready) return <Starting error={start.error} />;
  if (hash === "#/guest") return <AccountPage key="guest" role="GUEST" version={version} />;
  if (hash === "#/restaurant") return <AccountPage key="staff" role="STAFF" version={version} />;
  if (hash === "#/admin") return <AccountPage key="admin" role="ADMIN" version={version} />;
  return <Stage version={version} />;
}

/** Only on GitHub Pages, while the backend is downloaded into the browser. */
function Starting({ error }: { error?: string }) {
  return (
    <main className="starting">
      <h1><a href="#/">FlowSync</a></h1>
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
