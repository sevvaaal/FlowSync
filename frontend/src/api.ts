import { listen, send } from "@server";
import { useCallback, useEffect, useRef, useState } from "react";

export type SharingMode = "AUTO_SHARE" | "ASK_FIRST" | "PRIVATE";
export type TransportMode = "DRIVE" | "TRANSIT" | "WALK";
export type Slot = { slotId: string; time: string; remainingCapacity: number };
export type Point = [number, number]; // latitude, longitude
export type Venue = {
  businessId: string;
  name: string;
  address: string;
  food: string;
  position: Point;
  driveMinutes: Record<string, number>; // rough times, by start point
  slots: Slot[];
};
export type Day = { date: string; label: string };
export type Venues = { date: string; days: Day[]; businesses: Venue[] };
export type Session = { token: string; role: "GUEST" | "STAFF" | "ADMIN"; userId: string; fullName: string; businessId: string | null; trial?: boolean };
export type LogLine = { id: string; time: string; status: "DELIVERED" | "FAILED"; message: string };

export type Trip = {
  id: string;
  businessId: string;
  slotId: string;
  canChange: boolean;
  status: string;
  day: Day;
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
  reminded: boolean;
  canDepart: boolean;
  progress: number;
  consentPrompt: { delayId: string; expiresAt: string } | null;
  proposal: { time: string } | null;
  routeId: string;
  via: string | null;
  routeOffer: { via: string; eta: string; expiresAt: string } | null;
  timeOptions: Slot[];
  requestedTime: string | null;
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
  requestedTime: string | null;
  guestChange: { time: string; detail: string } | null;
  freeSlots: Slot[];
};

export type Board = {
  now: string;
  date: string;
  days: Day[];
  business: { businessId: string; name: string; defaultGraceMinutes: number; slotCapacity: number };
  bookings: BoardRow[];
};

export type AuditRecord = {
  recordId: string;
  event: "CONSENT_SET" | "ETA_SHARED" | "STATUS_CHANGED" | "BOOKING_CHANGED" | "VENUE_CHANGED";
  changedAt: string;
  detail: string;
};

export type Account = {
  userId: string;
  fullName: string;
  email: string;
  role: "GUEST" | "STAFF" | "ADMIN";
  businessName: string | null;
  active: boolean;
};

export type LoggedBooking = {
  id: string;
  guestName: string;
  businessName: string;
  scheduledTime: string;
  sharingMode: SharingMode;
  records: number;
};

export type DemoState = {
  now: string;
  speed: number;
  traffic: "CLEAR" | "HEAVY" | "JAM";
  mapsDown: boolean;
  gatewayDown: boolean;
  trial: boolean;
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
  let answer;
  try {
    answer = await send(method, `/api/v1${path}`, token, body === undefined ? undefined : JSON.stringify(body));
  } catch {
    throw new ApiError(0, "OFFLINE", "The FlowSync server is not answering. Is it still running?");
  }
  const { status } = answer;
  const data = (answer.body ?? {}) as Partial<{ code: string; message: string; freeSlots: Slot[] }>;
  if (status < 200 || status > 299) {
    if (status === 401 && token) window.dispatchEvent(new Event(SIGNED_OUT));
    throw new ApiError(status, data.code ?? "ERROR", data.message ?? "Something went wrong.", data.freeSlots);
  }
  return data as T;
}

/** A counter that goes up whenever something changed on the server. */
export function useLiveVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => listen(() => setVersion((v) => v + 1)), []);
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
