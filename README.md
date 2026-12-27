# FlowSync

FlowSync connects a restaurant booking to the trip that leads to it. It tells the guest when to leave, follows the
arrival time on the way, and tells the restaurant about a delay **only if the guest agreed to share it**. The restaurant
never sees where the guest is.

This is a student project in progress. All restaurants and guests are invented.

## Open it

**In your browser: <https://sevvaaal.github.io/FlowSync/>**

On your computer, download the repository and open `prototype/index.html`, or run this and open <http://localhost:8000>:

```bash
./start.sh
```

All three open the same app. It is plain HTML, CSS and JavaScript, and it needs no internet and no library.

## What you can do

- Follow a guided evening from the first page, without an account
- Create an account, or open the sample diner
- Sign in as one of the 15 restaurants. Its e-mail and password are filled in
- Search restaurants by name, food and district, and see them on a map
- Book a table, with free times nearby if a time is full or if you cannot get there in time, and cancel it
- See when to leave by car, metro or on foot, and get a reminder
- Get a warning when you run late, and accept or decline a faster route
- If the restaurant does not answer or says no, call it or take a table close by that you can reach in time
- Choose *Share*, *Ask me* or *Private* for each booking, and see everything that was shared
- As a restaurant: hold a table, offer another time, release a table, set seats and waiting time

Open the app in two tabs to see the guest and the restaurant at the same time. **Open the restaurant’s side** in the dark bar
does that, and starts with the restaurant that was booked last.

The dark bar at the bottom is not part of the app. It moves the clock and changes the traffic, so that you can see a
delay without waiting for one. **Start over** brings the sample data back.

## Rules

- A booking keeps its seats for 90 minutes. Holding a table 15 or 30 minutes longer moves the end of the meal too
- One guest cannot have two tables on the same day less than 90 minutes apart
- You cannot book a time that you would miss by more than the waiting time, even if you left now
- The restaurant can hold a table only if that is long enough for the guest and nobody else has booked the seats
- If nothing is agreed, the table is kept until the waiting time ends. After that, the restaurant can give it to somebody
  else. In the trial, this is what happens if you do not tell them
- The restaurant has 5 minutes to answer a delay or a request for a later time. Then the guest gets other choices

## What is simulated

The map is a sketch, and the travel times, the traffic, the phone numbers and the clock are invented. No real call is made. Data stays in your own browser, so two
people on two computers do not see the same bookings. Do not use a real password.

## Code

| Folder | What it is |
| --- | --- |
| `prototype/` | The app: sample data (`data.js`), rules (`rules.js`), trial (`trial.js`), screens (`app.js`) |
| `wireframes/` | 11 sketches of the screens. Open `wireframes/index.html` |
| `backend/`, `frontend/` | Server code for the next step: an API, a database with 12 tables and real roads from OpenStreetMap. It is not part of the app above, and does not have all of its rules yet |

Test the app:

```bash
node --test prototype/rules.test.mjs
```

### Server code

It needs Python 3.11 and Node.js 22 or newer. This starts it at <http://localhost:8001>:

```bash
backend/start.sh
```

It asks the public [OSRM server](https://routing.openstreetmap.de/about.html) for routes, at most once per second, and
shows maps from [OpenStreetMap](https://www.openstreetmap.org/copyright). The `/api/v1/demo/*` endpoints sign in without
a password, so do not put it on a public server.

```bash
cd backend && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/pytest
```

```bash
cd frontend && npm test
```
