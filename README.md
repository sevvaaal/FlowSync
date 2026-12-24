# FlowSync demo

FlowSync connects a restaurant booking to the trip that leads to it. It tells the guest when to leave, follows the
arrival time on the way, and tells the restaurant about a delay **only if the guest agreed to share it**. The guest's
location is never shown to the restaurant and never written to the database.

This repository holds a working demo of the core flow.

**Try it in your browser: <https://sevvaaal.github.io/FlowSync/>**. The first visit takes about ten seconds to start.

## Run it on your computer

You need Python 3.11 or newer and Node.js 22 or newer.

```bash
./start.sh
```

Then open <http://localhost:8000>. Every start, and the **Start over** button, begins with fresh sample data.

## What you see

| Left | Middle | Right |
| --- | --- | --- |
| The guest's app | Everything the restaurant receives, and the consent log | The restaurant's dashboard |

The blue bar on top controls the demo: clock speed, traffic, and two failures you can switch on. The clock stops by
itself when the guest or the restaurant has a new question to answer.

### Separate screens with sign-in

The start page shows both screens and signs in by itself. To use them like real users, open them in two tabs:

| Page | Demo account |
| --- | --- |
| <http://localhost:8000/#/guest> | `guest@flowsync.test`, or create an account |
| <http://localhost:8000/#/restaurant> | `staff@flowsync.test` (Moda Sofrası) or `staff2@flowsync.test` (Karaköy Balıkhane) |
| <http://localhost:8000/#/admin> | `admin@flowsync.test` |

*Use the demo account* signs in without typing. All demo accounts share the password `DEMO_PASSWORD` in `backend/app/seed.py`. New accounts disappear with **Start over**.
Control the clock and the traffic from the start page in another tab.

The administrator checks consent records (who agreed to what, what was shared, and when), blocks accounts, and adds staff
accounts. Trip data stays out of this page.

## Five stories to show

1. **Ask first.** Book with *Ask me*, run the clock at 120×, and switch traffic to *Heavy* after the guest leaves. The
   guest sees the delay; the restaurant sees nothing. Choose *Share it*, and the restaurant can hold the table.
2. **Private.** Do the same with *Private*. The guest is warned, and the restaurant still sees a normal booking.
3. **New time.** Switch traffic to *Jam*. The restaurant offers another time, and the booking moves only if the guest accepts.
4. **Change of plan.** Choose *Change booking* and pick another time or party size. The departure time, the seats and the
   restaurant's list follow at once. An old delay, and what was shared about it, ends with the old time.
5. **Failures.** *Maps API down* keeps the last arrival time and marks it as approximate. *Alerts blocked* makes the
   alert fail: it is retried three times in 90 seconds, then the guest is told to call.

## What is real and what is simulated

| Real | Simulated |
| --- | --- |
| Roads, distances and driving or walking times, from OpenStreetMap | Traffic, and the metro times |
| Booking with a lock per time slot, so the last seats are sold once | The clock |
| Delay detection, consent rules, retries, waiting-time rules | The guest's phone moving along the route |
| Sign-in, roles, and access checks on every endpoint | Push messages (shown on screen, not sent) |
| Consent and sharing log | The other three bookings of the evening |

To run on one computer without setup, the demo uses SQLite instead of PostgreSQL, and one process instead of Redis and
Celery.

## Maps

Routes come from the public [OSRM server](https://routing.openstreetmap.de/about.html) of FOSSGIS and the map from
[OpenStreetMap](https://www.openstreetmap.org/copyright). Both are free and need no key. They are for light use only:
FlowSync sends at most one route request per second, and only one per trip while the guest stays on the route.

- OSRM knows empty roads, not live traffic. FlowSync multiplies its driving times by 1.5 for a normal evening. That
  number is our assumption; change `EVERYDAY_TRAFFIC` in `backend/app/osm.py`.
- OSRM receives the start point and the restaurant's position, without a name or a booking. FlowSync keeps routes in
  memory for up to an hour.
- Without internet the demo still works: it uses average speeds and marks the arrival time as approximate. To choose
  this from the start, run `FLOWSYNC_MAPS=simulated ./start.sh`.
- Another provider, such as Google Maps with live traffic, would be one more `RouteProvider`. Google requires its
  routes to be shown on a Google map, so the map on the guest's screen would have to change too.

The `/api/v1/demo/*` endpoints sign in without a password. They exist for the presentation only, so do not put this
version on a public server.

## The version on GitHub Pages

GitHub Pages only serves files, so there the same Python backend runs inside the visitor's browser with
[Pyodide](https://pyodide.org). Every visitor has a private copy, and it is gone when the page closes. Tabs of one browser
share it, except in browsers without shared workers, such as Chrome on Android. Every push to `main` that passes the
tests updates the site.

```bash
cd frontend && npm test && npm run build:pages
```

`npm test` checks that the backend works with the package versions of Pyodide.

## Code

```
backend/app/
  reservations.py   booking, consent and restaurant decisions
  monitoring.py     follows trips and detects delays
  notifications.py  decides what may be shared, sends it, retries
  routing.py        travel times and the fallback estimate
  osm.py            real roads from OpenStreetMap
  models.py         the 12 tables
  admin.py          accounts and consent records
  browser.py        runs the backend inside a web page
frontend/src/       Stage.tsx (both screens), AccountPage.tsx (sign-in), Guest.tsx, Restaurant.tsx, Admin.tsx,
                    Channel.tsx, RouteMap.tsx, server/ (the connection to the backend)
```

Run the tests:

```bash
cd backend && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/pytest
```

While you work on the screens, run `npm run dev` in `frontend/` next to a running `./start.sh`.
