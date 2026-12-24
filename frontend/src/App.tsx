import { useEffect, useState } from "react";
import { AccountPage } from "./AccountPage";
import { useLiveVersion } from "./api";
import { Stage } from "./Stage";

function useHash(): string {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const update = () => setHash(location.hash);
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return hash;
}

export function App() {
  const version = useLiveVersion();
  const hash = useHash();
  if (hash === "#/guest") return <AccountPage key="guest" role="GUEST" version={version} />;
  if (hash === "#/restaurant") return <AccountPage key="staff" role="STAFF" version={version} />;
  return <Stage version={version} />;
}
