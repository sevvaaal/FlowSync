// Talks to the copy of FlowSync that runs in this browser (GitHub Pages).
import type { Answer, StartState } from "./http";
import type { FromWorker } from "./worker";

const waiting = new Map<number, (answer: Answer) => void>();
const listeners = new Set<() => void>();
const starters = new Set<(state: StartState) => void>();
let state: StartState = { ready: false };
let lastId = 0;

function report(next: StartState) {
  state = next;
  starters.forEach((f) => f(state));
}

/** A shared worker lets the guest tab and the restaurant tab use the same
 * restaurant. Browsers without it (Chrome on Android) get one copy per tab. */
function connect(): MessagePort | Worker {
  if (typeof SharedWorker !== "undefined") {
    const shared = new SharedWorker(new URL("./worker.ts", import.meta.url), { type: "module", name: "flowsync" });
    shared.onerror = () => report({ ready: false, error: "FlowSync could not start in this browser." });
    return shared.port;
  }
  const own = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "flowsync" });
  own.onerror = () => report({ ready: false, error: "FlowSync could not start in this browser." });
  return own;
}

const port = connect();
port.onmessage = (event: MessageEvent<FromWorker>) => {
  const message = event.data;
  if (message.type === "answer") {
    waiting.get(message.id)?.(message.answer);
    waiting.delete(message.id);
  } else if (message.type === "changed") {
    listeners.forEach((f) => f());
  } else {
    report(message.error ? { ready: false, error: message.error } : { ready: true });
  }
};

export function send(method: string, path: string, token?: string, body?: string): Promise<Answer> {
  return new Promise((resolve) => {
    const id = ++lastId;
    waiting.set(id, resolve);
    port.postMessage({ id, method, path, token: token ?? null, body: body ?? null });
  });
}

export function listen(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export const inPage = true;
export function onStart(callback: (state: StartState) => void): () => void {
  starters.add(callback);
  callback(state);
  return () => starters.delete(callback);
}
