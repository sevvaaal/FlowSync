// The web worker that runs the Python backend.
import { boot, PYODIDE_VERSION } from "./boot";
import type { Answer } from "./http";

type Request = { id: number; method: string; path: string; token: string | null; body: string | null };
export type FromWorker =
  | { type: "answer"; id: number; answer: Answer }
  | { type: "changed" }
  | { type: "started"; error?: string };
type Port = { postMessage(message: FromWorker): void; onmessage: ((event: MessageEvent<Request>) => void) | null };

const files = import.meta.glob<string>("../../../backend/app/*.py", { query: "?raw", import: "default", eager: true });
const sources = Object.fromEntries(Object.entries(files).map(([path, text]) => [path.split("/").pop()!, text]));
const cdn = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
const ports: Port[] = [];
const tellAll = (message: FromWorker) => ports.forEach((p) => p.postMessage(message));

const backend = (async () => {
  const { loadPyodide } = await import(/* @vite-ignore */ `${cdn}pyodide.mjs`);
  return boot(await loadPyodide({ indexURL: cdn }), sources, () => tellAll({ type: "changed" }), true);
})();

function serve(port: Port) {
  ports.push(port);
  port.onmessage = async ({ data }) => {
    let answer: Answer;
    try {
      answer = JSON.parse(await (await backend).request(data.method, data.path, data.token, data.body));
    } catch (error) {
      console.error(error);
      answer = { status: 500, body: { code: "ERROR", message: "Something went wrong." } };
    }
    port.postMessage({ type: "answer", id: data.id, answer });
  };
  backend.then(
    () => port.postMessage({ type: "started" }),
    (error) => {
      console.error(error);
      port.postMessage({ type: "started", error: "FlowSync could not be downloaded. Check your connection and reload the page." });
    },
  );
}

if ("onconnect" in self) {
  (self as unknown as { onconnect: (event: MessageEvent) => void }).onconnect = (event) => serve(event.ports[0] as unknown as Port);
} else {
  serve(self as unknown as Port);
}
