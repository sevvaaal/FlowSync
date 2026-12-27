import { useState } from "react";
import { api, type DemoState, useAction } from "./api";

const TRAFFIC = [["CLEAR", "Normal"], ["HEAVY", "Heavy"], ["JAM", "Jam"]] as const;

/** Not part of the app: moves the clock and the traffic, like the bar in the prototype. */
export function TestControls({ demo, reload, onReset }: { demo: DemoState; reload: () => Promise<void>; onReset: () => void }) {
  const [open, setOpen] = useState(window.innerWidth > 700);
  const { busy, error, run } = useAction();
  const send = (method: string, path: string, body?: unknown) =>
    run(async () => { await api(method, `/demo/${path}`, undefined, body); await reload(); });
  return (
    <aside className="test-controls" aria-label="Test controls">
      <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide test controls" : "Test controls"}</button>
      <span>Time <b>{demo.now}</b></span>
      {open && (
        <>
          <button disabled={busy} onClick={() => send("POST", "advance", { minutes: 1 })}>+1 min</button>
          <button disabled={busy} onClick={() => send("POST", "advance", { minutes: 5 })}>+5 min</button>
          <button disabled={busy} onClick={() => send("POST", "advance", { minutes: 120, untilEvent: true })}>Next event</button>
          <button aria-pressed={demo.speed > 0} onClick={() => send("PATCH", "state", { speed: demo.speed ? 0 : 60 })}>
            {demo.speed ? "Stop time" : "Let time run"}
          </button>
          <span className="join" role="group" aria-label="Traffic"><span>Traffic</span>
            {TRAFFIC.map(([traffic, label]) => (
              <button key={traffic} aria-pressed={demo.traffic === traffic} onClick={() => send("PATCH", "state", { traffic })}>{label}</button>
            ))}
          </span>
          <button disabled={busy} onClick={async () => { await send("POST", "reset"); onReset(); }}>Start over</button>
          <a href="#/demo" target="_blank" rel="noreferrer">Both screens</a>
          {error && <span role="alert">{error.message}</span>}
        </>
      )}
    </aside>
  );
}
