// Talks to the normal FlowSync server.
export type Answer = { status: number; body: unknown };
export type StartState = { ready: boolean; error?: string };

export async function send(method: string, path: string, token?: string, body?: string): Promise<Answer> {
  const response = await fetch(path, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body,
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

/** Calls `onChange` whenever something changed on the server. */
export function listen(onChange: () => void): () => void {
  let socket: WebSocket;
  let retry: ReturnType<typeof setTimeout>;
  let closed = false;
  const open = () => {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    socket = new WebSocket(`${scheme}://${location.host}/api/v1/live`);
    socket.onmessage = onChange;
    socket.onclose = () => {
      if (!closed) retry = setTimeout(open, 1000);
    };
  };
  open();
  return () => {
    closed = true;
    clearTimeout(retry);
    socket.close();
  };
}

export const inPage = false;
export function onStart(report: (state: StartState) => void): () => void {
  report({ ready: true });
  return () => undefined;
}
