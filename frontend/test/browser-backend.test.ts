// The backend must also work with the package versions of Pyodide, without threads and without a server.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { loadPyodide } from "pyodide";
import { boot } from "../src/server/boot.ts";

const app = new URL("../../backend/app/", import.meta.url);
const sources = Object.fromEntries(
  readdirSync(app).filter((f) => f.endsWith(".py")).map((f) => [f, readFileSync(new URL(f, app), "utf8")]),
);
// Stands in for the maps service: a straight road through the points in the address.
let mapRequests = 0;
class FakeRequest {
  private url = "";
  status = 200;
  responseText = "";
  open(_: string, url: string) {
    this.url = url;
  }
  send() {
    mapRequests++;
    const points = [...this.url.split("?")[0].matchAll(/([\d.]+),([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    const route = { duration: 1440, geometry: { coordinates: points } };
    this.responseText = JSON.stringify({ code: "Ok", waypoints: points.map(() => ({ distance: 1 })), routes: [route] });
  }
}
Object.assign(globalThis, { XMLHttpRequest: FakeRequest });

let changes = 0;
const started = Date.now();
const backend = await boot(await loadPyodide(), sources, () => changes++, true);
console.log(`started in ${((Date.now() - started) / 1000).toFixed(1)} s`);

async function call(method: string, path: string, token: string | null = null, body?: unknown) {
  const answer = await backend.request(method, `/api/v1${path}`, token, body === undefined ? null : JSON.stringify(body));
  return JSON.parse(answer) as { status: number; body: any };
}
const session = async (role: string) => (await call("POST", `/demo/session/${role}`)).body.token as string;
const [guest, staff, admin] = [await session("guest"), await session("staff"), await session("admin")];

const booking = { businessId: "b-moda", slotId: "s-moda-2000", partySize: 4, origin: "41.1050,29.0250",
  transportMode: "DRIVE", sharingMode: "ASK_FIRST" };
const booked = await call("POST", "/reservations", guest, booking);
assert.equal(booked.status, 201);
const trip = async () => (await call("GET", `/reservations/${booked.body.reservationId}`, guest)).body;
assert.equal((await call("GET", `/reservations/${booked.body.reservationId}/route`, guest)).body.source, "OSM");
const row = async () => (await call("GET", "/businesses/b-moda/dashboard", staff)).body.bookings
  .find((b: any) => b.id === booked.body.reservationId);

while (!(await trip()).departed) await call("POST", "/demo/advance", null, { minutes: 5 });
await call("PATCH", "/demo/state", null, { traffic: "JAM" });
await call("POST", "/demo/advance", null, { minutes: 10 });
const late = await trip();
assert.equal(late.status, "OVERDUE");
assert.equal((await row()).eta, null);
assert.ok(late.routeOffer, "the other bridge is faster");
await call("POST", `/delays/${late.consentPrompt.delayId}/consent-decision`, guest, { approved: true });
assert.equal((await row()).eta, late.currentEta);
assert.equal((await call("PATCH", `/reservations/${booked.body.reservationId}/status`, staff, { action: "HOLD_30" })).status, 200);

assert.ok(mapRequests >= 3);
assert.ok((await call("GET", `/reservations/${booked.body.reservationId}/audit`, admin)).body.records.length > 3);
assert.equal((await call("GET", "/reservations")).status, 401);
assert.equal((await call("POST", "/reservations", guest, { ...booking, partySize: 0 })).status, 400);

const before = (await call("GET", "/demo/state")).body.now;
await call("PATCH", "/demo/state", null, { speed: 120 });
await new Promise((r) => setTimeout(r, 1500));
assert.notEqual((await call("GET", "/demo/state")).body.now, before, "the clock runs by itself");
assert.ok(changes > 0, "the page hears about changes");
console.log("the backend works inside Pyodide");
process.exit(0);
