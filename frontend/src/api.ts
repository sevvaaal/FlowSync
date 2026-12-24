import { useCallback, useEffect, useRef, useState } from "react";

export type SharingMode = "AUTO_SHARE" | "ASK_FIRST" | "PRIVATE";
export type TransportMode = "DRIVE" | "TRANSIT" | "WALK";
export type Slot = { slotId: string; time: string; remainingCapacity: number };
export type Venue = { businessId: string; name: string; address: string; slots: Slot[] };
export type Session = { token: string; role: string; userId: string; fullName: string; businessId: string | null };
export type LogLine = { id: string; time: string; status: "DELIVERED" | "FAILED"; message: string };

export type Trip = {
  id: string;
  businessId: string;
  slotId: string;
  canChange: boolean;
  status: string;
  scheduledTime: string;
  currentEta: string;
  etaConfidence: "HIGH" | "LOW";
  businessName: string;
  partySize: number;
  tableHeldUntil: string;
  graceMinutes: number;
  delayMinutes: number;
  departureAt: string;
  durationMin: number;
  transportMode: TransportMode;
  sharingMode: SharingMode;
  sharedEta: string | null;
  departed: boolean;
  progress: number;
  consentPrompt: { delayId: string; expiresAt: string } | null;
  proposal: { time: string } | null;
  messages: LogLine[];
  sentToVenue: LogLine[];
};

export type BoardRow = {
  id: string;
  guestName: string;
  partySize: number;
  scheduledTime: string;
  status: string;
  eta: string | null;
  delayMinutes: number | null;
  tableHeldUntil: string;
  canRelease: boolean;
  alert: { receivedAt: string; answerBy: string; graceRuleApplied: boolean } | null;
  proposedTime: string | null;
  guestChange: { time: string; detail: string } | null;
  freeSlots: Slot[];
};

export type Board = {
  now: string;
  business: { businessId: string; name: string; defaultGraceMinutes: number; slotCapacity: number };
  bookings: BoardRow[];
};

export type AuditRecord = {
  recordId: string;
  event: "CONSENT_SET" | "ETA_SHARED" | "STATUS_CHANGED" | "BOOKING_CHANGED";
  changedAt: string;
  detail: string;
};

export type DemoState = {
  now: string;
  speed: number;
  traffic: "CLEAR" | "HEAVY" | "JAM";
  mapsDown: boolean;
  gatewayDown: boolean;
};

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public freeSlots?: Slot[],
  ) {
    super(message);
  }
}

/** Sent when the server no longer knows our session, for example after a restart. */
export const SIGNED_OUT = "flowsync:signed-out";

export async function api<T>(method: string, path: string, token?: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "OFFLINE", "The FlowSync server is not answering. Is it still running?");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && token) window.dispatchEvent(new Event(SIGNED_OUT));
    throw new ApiError(response.status, data.code ?? "ERROR", data.message ?? "Something went wrong.", data.freeSlots);
  }
  return data as T;
}

/** A counter that goes up whenever something changed on the server. */
export function useLiveVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let socket: WebSocket;
    let retry: ReturnType<typeof setTimeout>;
    let closed = false;
    const open = () => {
      const scheme = location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${scheme}://${location.host}/api/v1/live`);
      socket.onmessage = () => setVersion((v) => v + 1);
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
  }, []);
  return version;
}

/** Reads `path` again on every change. Only the newest answer is kept. */
export function useLive<T>(path: string | null, token: string | undefined, version: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const call = ++latest.current;
    if (!path) {
      setData(null);
      return;
    }
    try {
      const next = await api<T>("GET", path, token);
      if (call === latest.current) {
        setData(next);
        setError(null);
      }
    } catch (e) {
      if (call === latest.current) setError(e as ApiError);
    }
  }, [path, token]);
  useEffect(() => {
    void reload();
  }, [reload, version]);
  return { data, error, reload };
}

/** Runs one action at a time and keeps its error for the screen. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, clear: () => setError(null) };
}

export const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
