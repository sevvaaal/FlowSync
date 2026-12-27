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

Then open <http://localhost:8000> to sign in, or <http://localhost:8000/#/demo> for the demo view with both screens. Every start, and the **Start over** button, begins with fresh sample data.

## The demo view

| Left | Middle | Right |
| --- | --- | --- |
| The guest's app | Everything the restaurant receives, and the consent log | The restaurant's dashboard |

The blue bar on top controls the demo: clock speed, traffic, and two failures you can switch on. The clock stops by
itself when the guest or the restaurant has a new question to answer.

### Separate screens with sign-in

The first page is the sign-in page. Everybody uses the same form, and the account decides which screen opens. To use the
guest app and the restaurant dashboard like real users, sign in to them in two tabs:

| Account | Opens |
| --- | --- |
| `guest@flowsync.test`, or create an account | Guest app |
| `staff@flowsync.test` (Moda Sofrası) or `staff2@flowsync.test` (Karaköy Balıkhane) | Restaurant dashboard |
| `admin@flowsync.test` | Administrator |

The *sample account* links sign in without typing. All of these accounts share the password `DEMO_PASSWORD` in
`backend/app/seed.py`. New accounts disappear with **Start over**. The clock stands still until you start it in the demo
view, in another tab.

The administrator checks consent records (who agreed to what, what was shared, and when), blocks accounts, and adds staff
accounts. Trip data stays out of this page.

## Six stories to show

1. **Ask first.** Book with *Ask me*, run the clock at 120×, and switch traffic to *Heavy* after the guest leaves. The
   guest sees the delay; the restaurant sees nothing. Choose *Share it*, and the restaurant can hold the table.
2. **Private.** Do the same with *Private*. The guest is warned, and the restaurant still sees a normal booking.
3. **Faster route.** Switch traffic to *Jam* on the way from Maslak to Moda. The guest compares the arrival times over
   both Bosphorus bridges. *Take it* changes the route, the map and the arrival time.
4. **New time.** A late guest asks for a later table, or the restaurant offers one. The booking moves only when both agree.
5. **Change of plan.** Choose *Change booking* and pick another restaurant, day, time or party size. The departure time,
   the seats and the restaurants' lists follow at once. A guest who is already late needs the restaurant's approval for
   another time on the same evening.
6. **Failures.** *Maps API down* keeps the last arrival time and marks it as approximate. *Alerts blocked* makes the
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
FlowSync sends at most one route request per second, and about one per minute for each trip on the way.

- OSRM knows empty roads, not live traffic. FlowSync multiplies its driving times by 1.5 for a normal evening. That
  number is our assumption; change `EVERYDAY_TRAFFIC` in `backend/app/osm.py`.
- OSRM receives the start point and the restaurant's position, without a name or a booking.
- A route starts where the guest is, so FlowSync forgets it before it is 60 seconds old (`RememberedRoutes`). Only the
  simulated phone, which stands for the guest's own device, remembers its trip.
- The traffic control slows down the usual road. The alternative is the second route that OSRM knows, or else the other
  bridge, and it has normal traffic. It is offered to drivers when it saves at least 5 minutes.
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

## The prototype without a server

`prototype/index.html` is a separate, smaller version made only with HTML, CSS and JavaScript. Download the repository and
open the file: it needs no server, no internet and no library. Its 15 restaurants are invented (`prototype/data.js`), its map is a sketch, and changes stay in
the browser's localStorage. Open it in two tabs to see the guest and the restaurant at the same time. The dark bar at the
bottom moves the clock and changes the traffic. The first sketches of the screens are in `wireframes/index.html`.

```bash
node --test prototype/rules.test.mjs
```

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
frontend/src/       Home.tsx (sign-in), Stage.tsx (demo view), AccountPage.tsx (one screen), Guest.tsx, Restaurant.tsx, Admin.tsx,
                    Channel.tsx, RouteMap.tsx, server/ (the connection to the backend)
```

Run the tests:

```bash
cd backend && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/pytest
```

While you work on the screens, run `npm run dev` in `frontend/` next to a running `./start.sh`.
