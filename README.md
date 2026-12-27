# FlowSync

FlowSync connects a restaurant booking to the trip that leads to it. It tells the guest when to leave, follows the
arrival time on the way, and tells the restaurant about a delay **only if the guest agreed to share it**. The guest's
location is never shown to the restaurant and never written to the database.

This is a student project in progress. All restaurants and guests are invented.

## What is in this repository

| Part | What it is | How to open it |
| --- | --- | --- |
| **Demo** (`backend/`, `frontend/`) | The working system: server, database, real map, three kinds of accounts | <https://sevvaaal.github.io/FlowSync/> or `./start.sh` |
| **Prototype** (`prototype/`) | The same screens in plain HTML, CSS and JavaScript, without a server | Open `prototype/index.html` |
| **Wireframes** (`wireframes/`) | 11 sketches of the screens | Open `wireframes/index.html` |

## What works now

| | Demo | Prototype |
| --- | --- | --- |
| A first page that explains the app, and a trial without an account | Yes | Yes |
| Create an account, sign in and out | Yes | Yes |
| Book a table, with free times nearby if a time is full | Yes | Yes |
| Cancel a booking | Yes | Yes |
| Change the restaurant, day, time or party size | Yes | No |
| Search restaurants by name, food and district, with a map | Yes | Yes |
| Restaurants | 15 | 15 |
| Departure time by car, metro or on foot, and a reminder to leave | Yes | Yes |
| Delay detection, and a faster route to accept or decline | Yes | Yes |
| *Share*, *Ask me* or *Private* for each booking, with a log of what was shared | Yes | Yes |
| Restaurant dashboard: hold the table, offer another time, release it, set seats and waiting time | Yes | Yes |
| Administrator: accounts and consent records | Yes | No |
| Retries when an alert fails, and an approximate arrival time when the maps are down | Yes | No |
| Map | OpenStreetMap | A sketch |

Both have the same pages, the same words and the same sample evening. The demo has a server and real roads behind them.

Not built: calendar sync, weekly reports, offline use of the demo, trips with several stops, and businesses other than
restaurants. Response time with many users, availability and battery use have not been measured.

# The demo

**Try it in your browser: <https://sevvaaal.github.io/FlowSync/>**. The first visit can take up to half a minute to start.

## Run it on your computer

You need Python 3.11 or newer and Node.js 22 or newer.

```bash
./start.sh
```

Then open <http://localhost:8000>, or <http://localhost:8000/#/demo> for the demo view with both screens. Every
start, and the **Start over** button, begins with fresh sample data.

## The first page and the trial

The first page explains FlowSync in four small screens. *Try it* opens a guided evening without an account: a table is
booked for 20:00, the guest is about to leave, and the traffic gets worse. The clock runs by itself and waits when the
visitor has to answer. If only one side is open, the trial plays the other side. It takes about a minute.

On a shared server (`./start.sh`) there is one evening for everybody, so starting a new trial begins with fresh sample
data. Two people can also play the two sides of the same trial. On GitHub Pages every visitor has a private copy.

## Sign in

*Sign in* is a page of its own. Everybody uses the same form, and the account decides which screen opens. To use the guest app and the restaurant
dashboard like real users, sign in to them in two tabs:

| Account | Opens |
| --- | --- |
| `guest@flowsync.test`, or create an account | Guest app |
| `staff@flowsync.test` (Moda Sofrası), `staff2@flowsync.test` (Karaköy Balıkhane), or one of 13 more | Restaurant dashboard |
| `admin@flowsync.test` | Administrator |

The buttons under *Sample accounts* sign in without typing, as a guest, an administrator or any of the 15 restaurants.
All of these accounts share the password `DEMO_PASSWORD` in `backend/app/seed.py`. New accounts disappear with **Start over**.

**Outside the trial, the clock stands still until you move it.** The dark bar at the bottom is not part of the app: it moves
the clock, jumps to the next event, changes the traffic and starts over. *Both screens* opens the demo view.

The administrator checks consent records (who agreed to what, what was shared, and when), blocks accounts, and adds staff
accounts. Trip data stays out of this page.

## The demo view

| Left | Middle | Right |
| --- | --- | --- |
| The guest's app | Everything the restaurant receives, and the consent log | The restaurant's dashboard |

The blue bar on top controls the demo: clock speed, traffic, and two failures you can switch on. The clock stops by
itself when the guest or the restaurant has a new question to answer.

## Six stories to show

1. **Ask first.** Book with *Ask me*, run the clock at 120×, and switch traffic to *Heavy* after the guest leaves. The
   guest sees the delay; the restaurant sees nothing. Choose *Tell them*, and the restaurant can hold the table.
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
| Consent and sharing log | The other bookings of the evening |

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
- The list of restaurants shows rough times from the distance. The exact time comes from OSRM once a restaurant is chosen.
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

# The prototype

Download the repository and open `prototype/index.html`. It needs no server, no internet and no library.

- The sample data is in `prototype/data.js`. Changes stay in the browser's localStorage, and **Start over** brings the
  sample data back.
- *Try it* on the first page opens a guided evening. It uses its own copy of the sample data.
- *Sample accounts* on the sign-in page open the guest app or one of the 15 restaurants without typing. Open the file in two tabs to see both sides at
  the same time.
- The dark bar at the bottom, which the trial does not need, is not part of the app. It moves the clock and changes the traffic.
- The map is a sketch and the travel times are invented.

# Code

```
backend/app/
  main.py           the API and the demo controls
  auth.py           passwords, sign-in and roles
  reservations.py   booking, consent and restaurant decisions
  monitoring.py     follows trips and detects delays
  notifications.py  decides what may be shared, sends it, retries
  routing.py        travel times and the fallback estimate
  osm.py            real roads from OpenStreetMap
  models.py         the 12 tables
  admin.py          accounts and consent records
  trial.py          the guided trial on the first page
  browser.py        runs the backend inside a web page
frontend/src/
  Welcome.tsx       the first page
  SignIn.tsx        sign-in and new accounts
  Trial.tsx         the line that guides a trial
  Book.tsx          choosing a restaurant, a time and the way there
  Guest.tsx, Restaurant.tsx, Admin.tsx   the pages of the three kinds of accounts
  TestControls.tsx  the dark bar that moves the clock
  Stage.tsx         the demo view with both screens
  Channel.tsx       what the restaurant receives
  PlacesMap.tsx, RouteMap.tsx   the maps
  server/           the connection to the backend
prototype/
  data.js, rules.js, trial.js, app.js    sample data, rules, trial, screens
```

Run the tests:

```bash
cd backend && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/pytest
```

```bash
cd frontend && npm test
```

```bash
node --test prototype/rules.test.mjs
```

While you work on the screens, run `npm run dev` in `frontend/` next to a running `./start.sh`.
