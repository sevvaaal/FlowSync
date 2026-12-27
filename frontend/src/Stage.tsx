import { useEffect, useState } from "react";
import { api, type DemoState, type Session, SIGNED_OUT, useAction, useLive } from "./api";
import { Channel } from "./Channel";
import { Guest } from "./Guest";
import { Restaurant } from "./Restaurant";

type Pair = { guest: Session; staff: Session };

/** Both screens side by side, with the demo controls. Signs in by itself. */
export function Stage({ version }: { version: number }) {
  const [sessions, setSessions] = useState<Pair | null>(null);
  const [run, setRun] = useState(0); // a new run starts all screens fresh
  const [tripId, setTripId] = useState<string | null>(null); // the booking on the guest's screen
  const start = useAction();

  const signIn = async () => {
    setSessions(null);
    const [guest, staff] = await Promise.all([
      api<Session>("POST", "/demo/session/guest"),
      api<Session>("POST", "/demo/session/staff"),
    ]);
    setSessions({ guest, staff });
  };
  useEffect(() => {
    // Sign in when the page opens, and again if the server was restarted.
    let running = false;
    const again = async () => {
      if (running) return;
      running = true;
      await start.run(signIn);
      running = false;
    };
    void again();
    window.addEventListener(SIGNED_OUT, again);
    return () => window.removeEventListener(SIGNED_OUT, again);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <Controls version={version} onReset={() => setRun((n) => n + 1)} />
      {start.error && (
        <p className="error page-error" role="alert">
          {start.error.message} <button onClick={() => start.run(signIn)}>Try again</button>
        </p>
      )}
      {sessions && (
        <main key={run}>
          <section className="phone" aria-label="Guest app"><Guest session={sessions.guest} version={version} onShow={setTripId} /></section>
          <Channel session={sessions.guest} version={version} tripId={tripId} />
          <Restaurant session={sessions.staff} version={version} />
        </main>
      )}
      <footer className="links">
        One screen at a time: <a href="#/guest">Guest app</a> <a href="#/restaurant">Restaurant dashboard</a> <a href="#/admin">Administrator</a>
        <span className="note">Student project. All restaurants and guests are invented.</span>
      </footer>
    </>
  );
}

const SPEEDS = [[0, "Pause"], [30, "30×"], [60, "60×"], [120, "120×"]] as const;
const TRAFFIC = [["CLEAR", "Normal"], ["HEAVY", "Heavy"], ["JAM", "Jam"]] as const;

function Controls({ version, onReset }: { version: number; onReset: () => void }) {
  const { data, error, reload } = useLive<DemoState>("/demo/state", undefined, version);
  const action = useAction();
  const change = (body: Partial<DemoState>) =>
    action.run(async () => {
      await api("PATCH", "/demo/state", undefined, body);
      await reload();
    });
  if (!data) return error && <p className="error page-error" role="alert">{error.message}</p>;
  return (
    <header className="controls">
      <h1><a href="#/">FlowSync</a></h1>
      <div className="clock"><span>Demo time</span><b>{data.now}</b></div>
      <div className="group" role="group" aria-label="Clock speed">
        {SPEEDS.map(([speed, label]) => (
          <button key={speed} aria-pressed={data.speed === speed} onClick={() => change({ speed })}>{label}</button>
        ))}
      </div>
      <button disabled={action.busy}
        onClick={() => action.run(async () => { await api("POST", "/demo/advance", undefined, { minutes: 5 }); })}>
        Skip 5 min
      </button>
      <div className="group" role="group" aria-label="Traffic">
        <span>Traffic</span>
        {TRAFFIC.map(([traffic, label]) => (
          <button key={traffic} aria-pressed={data.traffic === traffic} onClick={() => change({ traffic })}>{label}</button>
        ))}
      </div>
      <label className="switch">
        <input type="checkbox" checked={data.mapsDown} onChange={(e) => change({ mapsDown: e.target.checked })} />
        Maps API down
      </label>
      <label className="switch">
        <input type="checkbox" checked={data.gatewayDown} onChange={(e) => change({ gatewayDown: e.target.checked })} />
        Alerts blocked
      </label>
      <button className="reset" disabled={action.busy}
        onClick={() => action.run(async () => { await api("POST", "/demo/reset"); await reload(); onReset(); })}>
        Start over
      </button>
    </header>
  );
}
