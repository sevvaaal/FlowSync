// The screens. Everything is kept in localStorage, so the guest and the
// restaurant can be open in two tabs of the same browser.
const KEY = "flowsync-prototype";
const ME = "flowsync-prototype-user";

const read = (store, key) => { try { return JSON.parse(store.getItem(key)); } catch { return null; } };
const write = (store, key, value) => { try { store.setItem(key, JSON.stringify(value)); } catch { /* keep it in memory */ } };

let app = new FlowSync(read(localStorage, KEY) ?? FlowSync.fresh());
let userId = read(sessionStorage, ME);
let draft = newDraft();
let problem = null; // the last error, shown on the current screen
let trial = null; // the guided trial, while it is open
let pressed = false; // a button is held down: do not redraw it
let cancelling = false;
let calling = false; // the guest is on the phone with the restaurant
let staffPick = null; // the restaurant on the sign-in page
let find = { text: "", district: "" }; // the search on the first guest page
let showControls = window.innerWidth > 700;

function newDraft() {
  return { restaurantId: null, day: 0, time: null, party: 2, origin: "maslak", mode: "DRIVE", sharing: null };
}

// ---- Small helpers ----
const esc = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const me = () => app.user(userId);
const mins = (n) => `${n} min`;
const people = (n) => `${n} ${n === 1 ? "guest" : "guests"}`;
const dayName = (day) => {
  if (day === 0) return "Today";
  const date = new Date();
  date.setDate(date.getDate() + day);
  return date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
};
const button = (label, act, arg = "", kind = "", more = "") =>
  `<button type="button" class="${kind}" data-act="${act}" data-arg="${esc(arg)}" ${more}>${label}</button>`;
const place = (id) => RESTAURANTS.find((r) => r.id === id);
const starts = (selected) => Object.entries(STARTS).map(([id, s]) =>
  `<option value="${id}" ${id === selected ? "selected" : ""}>${s.name}</option>`).join("");
const errorBox = () => problem
  ? `<div class="error" role="alert">${esc(problem.message)}
      ${(problem.times ?? []).map((t) => button(clock(t), "pick-time", t)).join("")}</div>`
  : "";
const radios = (name, value, options) => options.map((o) => `
  <label class="option ${o.off ? "off" : ""}">
    <input type="radio" name="${name}" id="${name}-${o.value}" value="${o.value}" ${o.value === value ? "checked" : ""} ${o.off ? "disabled" : ""}>
    <span><b>${o.label}</b>${o.hint ? `<small>${o.hint}</small>` : ""}</span>
  </label>`).join("");

// ---- Screens ----
/** The first page: what FlowSync does, in four screens. Signing in has its own page. */
function welcomeScreen() {
  const shot = (title, text, picture) => `<li><h2>${title}</h2><p>${text}</p><div class="shot" aria-hidden="true">${picture}</div></li>`;
  return `
  <div class="welcome">
    <header><b class="name">FlowSync</b><nav aria-label="Sign in"><a href="#sign-in/restaurant">For restaurants</a><a href="#sign-in">Sign in</a></nav></header>
    <section class="hero">
      <h1 tabindex="-1"><span>Running late for dinner?</span> <span>Keep your table.</span></h1>
      <p>Book a restaurant, and FlowSync tells you when to leave. If traffic makes you late, the restaurant can hold your table.</p>
      <div class="calls"><a class="button" href="#sign-in">Get started</a>${button("Try it without an account", "try", "GUEST")}</div>
    </section>
    <ol class="shots" tabindex="0" aria-label="How it works">
      ${shot("Book a table", "Choose a restaurant, a time, and where you start from.", `
        <b>Moda Sofrası</b><span>Today, 4 guests</span>
        <p class="shot-row"><i>19:45</i><i class="on">20:00</i><i>20:15</i></p>
        <span>From Maslak, by</span>
        <p class="shot-row"><i class="on">Car</i><i>Metro</i><i>Walk</i></p>
        <span>Leave at 19:19</span>
        <i class="shot-button on last">Book table</i>`)}
      ${shot("Leave at the right time", "We follow the traffic and remind you when to go.", `
        <div class="shot-head"><span>Table at 20:00</span><strong>Leave at 19:19</strong></div>
        <div class="map"><svg viewBox="30 0 320 205">${WATER}
          <path class="road" d="M178 22 Q224 86 206 186"/><circle class="you" cx="178" cy="22" r="9"/><circle class="end goal" cx="206" cy="186" r="10"/></svg></div>
        <span>Car, 36 min trip</span>
        <p class="shot-note"><b>19:19</b> Time to leave.</p>`)}
      ${shot("Late? You decide", "We ask before we tell the restaurant anything.", `
        <div class="shot-head pink"><span>Table at 20:00</span><strong>36 min late</strong></div>
        <div class="shot-ask"><b>Tell the restaurant?</b><span>They will see “arriving 20:36”.</span>
          <i class="shot-button on">Tell them</i><i class="shot-button">Don’t tell</i></div>`)}
      ${shot("Your table is held", "The restaurant sees the delay early and answers with one tap.", `
        <b>Bookings</b>
        <div class="shot-head pink"><span>Deniz, table for 4</span><strong>Arrives 20:36</strong></div>
        <i class="shot-button on">Hold 30 min longer</i><i class="shot-button">Offer another time</i>
        <p class="shot-note"><b>20:30</b> Lara, on time</p>`)}
    </ol>
    <section class="sees"><h2>What the restaurant sees</h2>
      <dl>
        <div><dt>If you share</dt><dd>Your arrival time, and how late you are.</dd></div>
        <div><dt>If you don’t</dt><dd>Your booking, and nothing about the delay. They keep the table only for the usual waiting time.</dd></div>
        <div><dt>Never</dt><dd>Where you are, or which way you take.</dd></div>
      </dl></section>
    <section class="last-call"><h2>See it for yourself</h2>
      <p>The trial takes about a minute. You are on the way to dinner, and the traffic gets worse.</p>
      <div class="calls">${button("Try it as a diner", "try", "GUEST")}${button("Try it as a restaurant", "try", "STAFF")}
        <a href="#sign-in">Sign in or create an account</a></div></section>
    <footer>Student project. All restaurants and guests are invented.</footer>
  </div>`;
}

/** Diners and restaurants have their own sign-in page. */
const sides = (staff) => `<nav class="sides" aria-label="Who are you?">
  <a href="#sign-in" ${staff ? "" : 'aria-current="page"'}>I’m a diner</a><a href="#sign-in/restaurant" ${staff ? 'aria-current="page"' : ""}>I’m a restaurant</a></nav>`;
const staffOf = (restaurantId) => app.db.users.find((u) => u.restaurantId === restaurantId);

function staffSignInScreen() {
  // Start with the restaurant that was booked last: that is the one a visitor wants to see.
  const booked = app.db.bookings.filter((b) => !b.sample).at(-1);
  const picked = staffPick ?? booked?.restaurantId ?? "r-moda";
  const user = staffOf(picked);
  return `
  <div class="welcome">
    <header><a class="name" href="#">FlowSync</a><a href="#">How it works</a></header>
    <main class="entry">
      <form class="card" data-form="sign-in">
        ${sides(true)}
        <h1 tabindex="-1">Restaurant sign-in</h1>
        <label>Restaurant <select id="staff-pick" name="staff-pick">${RESTAURANTS.map((r) =>
          `<option value="${r.id}" ${r.id === picked ? "selected" : ""}>${esc(r.name)}, ${r.area}</option>`).join("")}</select></label>
        <label>E-mail <input id="email" name="email" type="email" required maxlength="100" autocomplete="off" value="${esc(user.email)}"></label>
        <label>Password <input id="password" name="password" type="password" required autocomplete="off" value="${esc(user.password)}"></label>
        <p class="hint">All restaurants are samples, so the e-mail and the password (“${esc(user.password)}”) are filled in for you.</p>
        ${errorBox()}
        <button class="primary">Sign in</button>
      </form>
      <section class="no-account">
        <h2>See both sides at once</h2>
        <p>Book a table as a diner in one tab, and open the same restaurant here in a second tab. Each side sees at once what the other one does.</p>
        <div class="calls"><a class="button light" href="#sign-in" target="_blank" rel="noopener">Open the diner’s side in a new tab</a></div>
        <p>Or follow a guided evening: ${button("Try it as a restaurant", "try", "STAFF", "link")}</p>
      </section>
    </main>
  </div>`;
}

function signInScreen(isNew) {
  return `
  <div class="welcome">
    <header><a class="name" href="#">FlowSync</a><a href="#">How it works</a></header>
    <main class="entry">
      <form class="card" data-form="${isNew ? "register" : "sign-in"}">
        ${isNew ? "" : sides(false)}
        <h1 tabindex="-1">${isNew ? "Create your account" : "Sign in"}</h1>
        ${isNew ? `<label>Name <input id="name" name="name" required maxlength="60" autocomplete="name"></label>` : ""}
        <label>E-mail <input id="email" name="email" type="email" required maxlength="100" autocomplete="username"></label>
        <label>Password <input id="password" name="password" type="password" required ${isNew ? 'minlength="6"' : ""} autocomplete="${isNew ? "new-password" : "current-password"}"></label>
        ${isNew ? `<p class="hint">At least 6 characters. This is a prototype that stores it unprotected in your browser: do not use a real password.</p>` : ""}
        ${errorBox()}
        <button class="primary">${isNew ? "Create account" : "Sign in"}</button>
        <p>${isNew ? `Already have an account? <a href="#sign-in">Sign in</a>` : `New here? <a href="#new-account">Create an account</a>`}</p>
      </form>
      <section class="no-account">
        <h2>No account? Try it first.</h2>
        <div class="calls">${button("As a diner", "try", "GUEST")}${button("As a restaurant", "try", "STAFF")}</div>
        <h2>Or use a sample account</h2>
        <p>It opens the full app without the guided trial.</p>
        <div class="calls">${button("Open the sample diner", "sample", "u-guest")}<a class="button light" href="#sign-in/restaurant">Choose a restaurant</a></div>
      </section>
    </main>
  </div>`;
}

/** The line above the screen during the trial. */
function guide() {
  if (!trial) return "";
  const [title, text] = trial.text;
  const guest = trial.role === "GUEST";
  return `<section class="guide" aria-label="Trial"><div role="status"><b>${title}</b><p>${text}</p></div>
    ${trial.done ? `<div class="calls">${button(guest ? "Now see the restaurant’s side" : "Now see the diner’s side", "try", guest ? "STAFF" : "GUEST")}
      ${button("Try again", "try", trial.role)}</div>` : ""}
    ${button(trial.done ? "Create an account" : "Leave the trial", "leave-trial", trial.done ? "#new-account" : "#", "link")}</section>`;
}

function restaurantsScreen() {
  return `
  <h1 tabindex="-1">Where do you want to eat?</h1>
  <form class="search" role="search">
    <label>Search <input id="find-text" name="find-text" type="search" value="${esc(find.text)}" placeholder="Name or food" autocomplete="off"></label>
    <label>District <select id="find-district" name="find-district"><option value="">All</option>
      ${[...new Set(RESTAURANTS.map((r) => r.district))].sort((a, b) => a.localeCompare(b, "tr")).map((d) =>
        `<option ${d === find.district ? "selected" : ""}>${d}</option>`).join("")}</select></label>
    <label>Starting from <select id="origin" name="origin">${starts(draft.origin)}</select></label>
  </form>
  <div id="results">${results()}</div>`;
}

/** The numbers on the map are the numbers in the list. */
function results() {
  const found = app.search(find.text, find.district, draft.origin);
  if (!found.length) return `<p role="status">No restaurant matches. ${button("Show all restaurants", "find-all", "", "link")}</p>`;
  const from = STARTS[draft.origin];
  return `
  <figure class="map">
    <svg viewBox="0 0 360 215" aria-hidden="true">${WATER}
      <circle class="you" cx="${from.x}" cy="${from.y}" r="6"/>
      ${found.map((r, i) => `<g class="pin" data-act="choose" data-arg="${r.id}"><title>${esc(r.name)}, ${r.area}</title>
        <circle cx="${r.x}" cy="${r.y}" r="9"/><text x="${r.x}" y="${r.y + 3.5}" text-anchor="middle">${i + 1}</text></g>`).join("")}
    </svg>
    <figcaption>Sketch of Istanbul, not to scale. The black dot is ${from.name}.</figcaption>
  </figure>
  <div>
    <p role="status" class="hint">${found.length} ${found.length === 1 ? "restaurant" : "restaurants"}, nearest first</p>
    <ul class="list">${found.map((r, i) => `
      <li><button type="button" class="row place" data-act="choose" data-arg="${r.id}">
        <b>${esc(r.name)}</b><span>${r.food}, ${r.area} (${r.district})</span><span>${app.travel(draft.origin, r.id, "DRIVE")} min by car now</span><i class="number">${i + 1}</i>
      </button></li>`).join("")}</ul>
  </div>`;
}

const WATER = `<path class="water" d="M262 0 C240 40 206 62 192 96 C184 116 172 128 160 142 C130 160 60 170 0 172 V215 H190 C196 190 176 170 190 150 C204 130 214 112 224 96 C244 66 268 40 284 0 Z"/>`;

function timeScreen() {
  const r = app.restaurant(draft.restaurantId);
  const slots = app.slots(r.id, draft.day);
  return `
  ${button("Back", "go", "#book", "link back")}
  <h1 tabindex="-1">${esc(r.name)}</h1>
  <form data-form="time">
    <div class="two">
      <label>Day
        <select id="day" name="day">${Array.from({ length: DAYS }, (_, d) =>
          `<option value="${d}" ${d === draft.day ? "selected" : ""}>${dayName(d)}</option>`).join("")}</select>
      </label>
      <label>Guests
        <select id="party" name="party">${Array.from({ length: 12 }, (_, i) =>
          `<option ${i + 1 === draft.party ? "selected" : ""}>${i + 1}</option>`).join("")}</select>
      </label>
    </div>
    <fieldset>
      <legend>Time</legend>
      <div class="chips">
        ${slots.map((s) => `
          <label class="chip ${s.left < draft.party ? "full" : ""}">
            <input type="radio" name="time" id="time-${s.time}" value="${s.time}" ${s.time === draft.time ? "checked" : ""}>
            <span>${clock(s.time)}<small>${s.left < 1 ? "full" : `${s.left} left`}</small></span>
          </label>`).join("") || `<p class="hint">No times are left today. Choose another day.</p>`}
      </div>
      <p class="hint">The table is yours for ${MEAL} minutes.</p>
    </fieldset>
    ${errorBox()}
    <button class="primary" ${draft.time === null ? "disabled" : ""}>Continue</button>
  </form>`;
}

function tripScreen() {
  const r = app.restaurant(draft.restaurantId);
  const leave = draft.time - WALK_IN - app.travel(draft.origin, r.id, draft.mode, draft.day);
  const arrival = app.earliest(draft);
  const plan = arrival <= draft.time ? `Leave at <b>${clock(leave)}</b> to arrive on time`
    : arrival <= draft.time + r.grace ? `Leave <b>now</b>. You arrive at ${clock(arrival)}, and the table is kept until ${clock(draft.time + r.grace)}`
    : `Too late for ${clock(draft.time)}. If you leave now, you arrive at <b>${clock(arrival)}</b>`;
  return `
  ${button("Back", "go", "#book/time", "link back")}
  <h1 tabindex="-1">How do you get there?</h1>
  <p class="summary">${esc(r.name)}, ${people(draft.party)}, ${dayName(draft.day)} ${clock(draft.time)}</p>
  <form data-form="trip">
    <label>Starting from
      <select id="origin" name="origin">${starts(draft.origin)}</select>
    </label>
    <fieldset><legend>Getting there by</legend><div class="options three">
      ${radios("mode", draft.mode, Object.entries(MODES).map(([value, label]) => {
        const off = app.minutes(draft.origin, r.id, value) > 90;
        return { value, label, hint: off ? "too far" : mins(app.travel(draft.origin, r.id, value, draft.day)), off };
      }))}
    </div></fieldset>
    <fieldset><legend>If you run late, tell the restaurant?</legend><div class="options">
      ${radios("sharing", draft.sharing, Object.entries(SHARING).map(([value, s]) => ({ value, label: s.label, hint: s.hint })))}
    </div></fieldset>
    <p class="hint">Your location is never shared.</p>
    ${errorBox()}
    <div class="finish ${arrival > draft.time + r.grace ? "impossible" : ""}">
      <p>${plan}</p>
      <button class="primary">Book table</button>
    </div>
  </form>`;
}

const STATUS = {
  CONFIRMED: "Confirmed", OVERDUE: "Running late", DELAY_HOLD: "Table held", RESCHEDULED: "New time",
  COMPLETED: "Arrived", CANCELLED: "Cancelled",
};

function bookingsScreen() {
  const all = app.ofGuest(userId);
  const open = all.filter((b) => app.isOpen(b));
  const past = all.filter((b) => !app.isOpen(b));
  const row = (b) => `
    <li><button type="button" class="row" data-act="go" data-arg="#booking/${b.id}">
      <b>${dayName(b.day)} ${clock(b.time)}, ${esc(app.restaurant(b.restaurantId).name)}</b>
      <span>${people(b.party)} <i class="tag ${b.status.toLowerCase()}">${STATUS[b.status]}</i></span>
    </button></li>`;
  return `
  <h1 tabindex="-1">My bookings</h1>
  ${open.length ? `<ul class="list">${open.map(row).join("")}</ul>` : `<p>You have no booking yet.</p>`}
  ${button("Book a table", "go", "#book", "primary")}
  ${past.length ? `<h2>Earlier</h2><ul class="list">${past.map(row).join("")}</ul>` : ""}`;
}

/** Booked time, the time the table is kept, and the arrival on one line. */
function ruler(b, eta) {
  const from = Math.min(b.time, eta) - 8;
  const to = Math.max(app.limit(b), eta) + 8;
  const at = (m) => `${((m - from) / (to - from)) * 100}%`;
  return `
  <div class="ruler" role="img" aria-label="Booked ${clock(b.time)}, table kept until ${clock(app.limit(b))}, arrival ${clock(eta)}">
    <div class="track"><i class="kept" style="left:${at(b.time)};right:calc(100% - ${at(app.limit(b))})"></i>
      <i class="eta ${eta > app.limit(b) ? "late" : ""}" style="left:${at(eta)}"><b>${clock(eta)}</b></i></div>
    <p style="margin-left:min(${at(b.time)}, 100% - 220px)">Booked ${clock(b.time)}, kept until ${clock(app.limit(b))}</p>
  </div>`;
}

function map(b) {
  const from = STARTS[b.origin], to = place(b.restaurantId);
  const midX = (from.x + to.x) / 2, midY = (from.y + to.y) / 2;
  // The control point of the curve. A trip to the other side goes over one of the two bridges.
  const via = (other) => {
    if (from.side === to.side) return { x: midX + (other ? 34 : 10) * (to.side === "ASIA" ? 1 : -1), y: midY };
    const bridge = other ? BRIDGES.other : BRIDGES.usual;
    return { x: 2 * bridge.x - midX, y: 2 * bridge.y - midY };
  };
  const curve = (c) => `M${from.x} ${from.y} Q${c.x} ${c.y} ${to.x} ${to.y}`;
  const road = via(Boolean(b.otherRoad));
  const done = b.departed ? 1 - b.left / (b.otherRoad ? b.total + app.otherRoad(b).extra : b.total) : 0;
  const t = Math.min(1, Math.max(0, done)); // the point on the curve
  const spot = (p, c, q) => (1 - t) ** 2 * p + 2 * (1 - t) * t * c + t ** 2 * q;
  return `
  <figure class="map">
    <svg viewBox="0 0 360 215" role="img" aria-label="Sketch of the trip from ${from.name} to ${esc(app.restaurant(b.restaurantId).name)}">
      ${WATER}
      ${b.offer?.state === "OPEN" ? `<path class="road other" d="${curve(via(true))}"/>` : ""}
      <path class="road" d="${curve(road)}"/>
      <circle class="end" cx="${from.x}" cy="${from.y}" r="5"/><circle class="end goal" cx="${to.x}" cy="${to.y}" r="7"/>
      <circle class="you" cx="${spot(from.x, road.x, to.x)}" cy="${spot(from.y, road.y, to.y)}" r="7"/>
      <text x="${from.x - 10}" y="${from.y + 4}" text-anchor="end">${from.name}</text>
      <text x="${to.x + 13}" y="${to.y + 5}">${to.area}</text>
    </svg>
    <figcaption>Sketch, not to scale. ${MODES[b.mode]}${b.otherRoad ? `, over ${b.otherRoad}` : ""}, ${
      b.departed && b.left <= 0 ? "a few minutes to walk in" : `${mins(Math.ceil(b.left * app.factor(b)))} ${b.departed ? "to go" : "trip"}`}</figcaption>
  </figure>`;
}

function headline(b) {
  if (b.status === "COMPLETED") return b.tooLate ? "You have arrived, but too late" : "You have arrived";
  if (b.status === "CANCELLED") return b.released ? "Your table was given away" : "Booking cancelled";
  if (b.status === "OVERDUE") return `${app.delay(b)} min late`;
  if (b.status === "DELAY_HOLD") return `Table held until ${clock(b.heldUntil)}`;
  if (b.departed) return b.status === "RESCHEDULED" ? `New time: ${clock(b.time)}` : "On your way, on time";
  if (b.day > 0) return "Table booked";
  return b.reminded || app.leaveAt(b) <= app.db.now ? "Time to leave" : `Leave at ${clock(app.leaveAt(b))}`;
}

function question(b) {
  const kind = app.guestQuestion(b);
  const panel = (title, text, yes, no) => `
    <section class="question" aria-live="assertive"><h2>${title}</h2>${text}<div class="actions">${yes}${no}</div></section>`;
  if (kind === "PROPOSAL") {
    return panel(`Move your table to ${clock(b.proposal.time)}?`, "<p>The restaurant offers this time. Your booking changes only if you accept.</p>",
      button(`Accept ${clock(b.proposal.time)}`, "proposal", "yes", "primary"), button(`Keep ${clock(b.time)}`, "proposal", "no"));
  }
  if (kind === "ROUTE") {
    return panel("A faster route", `
      <dl><div><dt>Your route</dt><dd>${clock(b.eta)}</dd></div><div><dt>Over ${b.offer.over}</dt><dd>${clock(b.offer.eta)}</dd></div></dl>
      <p>No answer by ${clock(b.offer.until)} means you stay on your route.</p>`,
      button("Take it", "route", "yes", "primary"), button("Stay on mine", "route", "no"));
  }
  if (kind === "SHARE") {
    return panel("Tell the restaurant?", `
      <p>They will see <b>“arriving ${clock(b.eta)}, ${app.delay(b)} min late”</b>. They never see your location.</p>
      <p>If you don’t tell them, the table is kept only until ${clock(app.limit(b))}. No answer by ${clock(b.late.until)} means no.</p>`,
      button("Tell them", "share", "yes", "primary"), button("Don’t tell", "share", "no"));
  }
  return "";
}

/** What happens to the table when the guest is late and nothing is agreed. */
function tableAtRisk(b) {
  if (!b.late || b.day > 0 || question(b)) return "";
  const limit = clock(app.limit(b));
  if (app.db.now > app.limit(b)) return `<p class="risk">The table was kept until ${limit}. The restaurant can now give it to somebody else.</p>`;
  return app.sharedEta(b) === null
    ? `<p class="risk">The restaurant does not know that you are late. It keeps the table only until ${limit}.</p>`
    : `<p class="risk">The restaurant knows, and has not decided yet. Until then, the table is kept until ${limit}.</p>`;
}

/** Nobody has agreed to keep the table: call the restaurant, or take a table that the guest can reach. */
function otherPlan(b) {
  const r = place(b.restaurantId), name = esc(app.restaurant(r.id).name);
  const limit = clock(app.limit(b)), over = app.db.now > app.limit(b);
  const title = b.stuck === "REFUSED" ? "The restaurant cannot keep your table" : over ? "Your table may be gone"
    : b.stuck ? "The restaurant has not answered" : "The restaurant does not know that you are late";
  const hold = app.holds(b)[0];
  const near = app.nearby(b);
  const phone = calling ? `
    <div class="phone"><p><b>${r.phone}</b></p>
      <p class="hint">This prototype makes no real call. Choose what the restaurant says:</p>
      <div class="actions">${hold ? button(`“We hold it until ${clock(b.time + app.restaurant(r.id).grace + hold)}”`, "called", "yes") : ""}${button("“Sorry, we need the table”", "called", "no")}</div></div>`
    : button(`Call ${name}`, "call", "", "primary");
  return `
  <section class="card plan"><h2>${title}</h2>
    <p>The table ${over ? "was" : "is"} kept only until ${limit}, and you arrive at ${clock(b.eta)}. ${b.departed ? "Do not go there for nothing." : "Do not leave before you have a table."}${
      b.stuck || over ? "" : " You can still tell them: choose “Share” below."}</p>
    ${b.phoned ? "" : phone}
    <h3>Tables you can reach in time</h3>
    ${near.length ? `<ul class="list">${near.map((o) => `
      <li><button type="button" class="row" data-act="switch" data-arg="${o.id} ${o.time}"><b>${clock(o.time)}, ${esc(app.restaurant(o.id).name)}</b>
        <span>${place(o.id).food}, ${place(o.id).area}. You arrive at ${clock(o.arrival)}.</span></button></li>`).join("")}</ul>
      <p class="hint">If you choose one, your booking at ${name} is cancelled.</p>` : `<p class="hint">No restaurant close to ${name} has a table that you can reach in time.</p>`}
  </section>`;
}

function bookingScreen(id) {
  const b = app.booking(id);
  if (!b || b.guestId !== userId) return `<h1 tabindex="-1">We cannot find this booking</h1>${button("My bookings", "go", "#bookings", "primary")}`;
  const r = app.restaurant(b.restaurantId);
  const open = app.isOpen(b);
  const soon = b.day === 0 && !b.departed && app.db.now >= app.leaveAt(b) - 15;
  return `
  <header class="state ${b.status.toLowerCase()}">
    <p>${esc(r.name)}, ${people(b.party)}, ${dayName(b.day)} ${clock(b.time)}</p>
    <h1 tabindex="-1">${headline(b)}</h1>
    ${open && b.day === 0 ? ruler(b, b.eta) : ""}
  </header>
  ${question(b)}
  ${!trial && app.needsPlan(b) ? otherPlan(b) : open ? tableAtRisk(b) : ""}
  ${open && soon ? button("I’m on my way", "depart", "", "primary wide") : ""}
  ${open && b.day === 0 && !b.departed && !soon ? `<p>We remind you when it is time to leave.</p>` : ""}
  ${open && b.day > 0 ? `<p>We plan your trip on the day itself and tell you when to leave.</p>` : ""}
  ${b.request ? `<section class="card"><h2>You asked for ${clock(b.request.time)}</h2><p>Your table stays booked for ${clock(b.time)} until the restaurant answers.</p></section>` : ""}
  ${app.canAskLater(b) ? `<section class="card"><h2>Ask for a later table</h2><p>The restaurant sees the time you ask for and has to agree.</p>
    <div class="actions">${app.laterTimes(b).map((t) => button(`Ask for ${clock(t)}`, "later", t)).join("")}</div></section>` : ""}
  ${errorBox()}
  ${open ? map(b) : ""}
  ${open ? `<form><fieldset><legend>If you run late, tell the restaurant?</legend><div class="options three">
    ${radios("live-sharing", b.sharing, Object.entries(SHARING).map(([value, s]) => ({ value, label: s.label })))}</div></fieldset>
    <p class="hint">${SHARING[b.sharing].hint}</p></form>` : ""}
  <section><h2>Notifications</h2>${lines(b.inbox.slice(0, 5), "Nothing yet.")}</section>
  ${!open ? button("Book another table", "go", "#book", "primary") : cancelling ? `
    <section class="card" role="alertdialog" aria-label="Cancel booking"><h2>Cancel this booking?</h2><div class="actions">
      ${button("Yes, cancel it", "cancel", "", "primary")}${button("Keep it", "ask-cancel")}</div></section>`
    : button("Cancel booking", "ask-cancel", "", "link")}`;
}

const lines = (items, none) => items.length
  ? `<ol class="lines">${items.map((i) => `<li><time>${clock(i.time)}</time><span>${esc(i.text)}</span></li>`).join("")}</ol>`
  : `<p class="hint">${none}</p>`;

function privacyScreen() {
  const mine = app.ofGuest(userId).filter((b) => b.log.length);
  return `
  <h1 tabindex="-1">What restaurants see</h1>
  <p>A restaurant can see your name, your booking and, if you agree, your arrival time. It never sees where you are.</p>
  <form><fieldset><legend>For new bookings, start with</legend><div class="options">
    ${radios("default-sharing", me().sharing, Object.entries(SHARING).map(([value, s]) => ({ value, label: s.label, hint: s.hint })))}
  </div></fieldset></form>
  ${mine.map((b) => {
    const seen = app.sharedEta(b);
    return `<section><h2>${esc(app.restaurant(b.restaurantId).name)}, ${dayName(b.day)} ${clock(b.time)}</h2>
      ${app.isOpen(b) ? `<p class="now ${seen === null ? "" : "on"}">${seen === null ? "Your arrival time is hidden." : `They see: arriving ${clock(seen)}.`}
        ${seen !== null ? button("Stop sharing", "stop", b.id, "link") : ""}</p>` : ""}
      ${lines(b.log, "")}</section>`;
  }).join("") || `<p class="hint">Nothing has been shared yet. Your choices for each booking appear here.</p>`}`;
}

// ---- Restaurant ----
function tonightScreen() {
  const r = app.restaurant(me().restaurantId);
  const rows = app.ofRestaurant(r.id, draft.day);
  const waiting = rows.filter((b) => app.staffQuestion(b));
  return `
  <header class="title">
    <h1 tabindex="-1">${esc(r.name)}</h1>
    <label>Day <select id="board-day" name="board-day">${Array.from({ length: DAYS }, (_, d) =>
      `<option value="${d}" ${d === draft.day ? "selected" : ""}>${dayName(d)}</option>`).join("")}</select></label>
  </header>
  <p role="status">${waiting.length ? `${waiting.length} ${waiting.length === 1 ? "guest needs" : "guests need"} an answer` : "Nothing to answer"}</p>
  ${errorBox()}
  ${waiting.map(staffCard).join("")}
  <div class="scroll"><table>
    <thead><tr><th>Time</th><th>Guest</th><th>Seats</th><th>Arrival</th><th>Status</th></tr></thead>
    <tbody>${rows.map((b) => {
      const eta = b.sample ? (b.sharing === "AUTO_SHARE" && app.isOpen(b) ? b.eta : null) : app.sharedEta(b);
      return `<tr class="${app.isOpen(b) ? "" : "done"}"><td><b>${clock(b.time)}</b></td><td>${esc(b.guestName)}</td><td>${b.party}</td>
        <td>${eta !== null ? clock(eta) : app.isOpen(b) ? `<span class="hint">not shared</span>` : ""}</td>
        <td><i class="tag ${publicStatus(b).toLowerCase()}">${STATUS[publicStatus(b)]}${b.status === "DELAY_HOLD" ? ` until ${clock(b.heldUntil)}` : ""}</i>
        ${b.proposal ? `<small>offered ${clock(b.proposal.time)}</small>` : ""}
        ${!b.sample && app.canRelease(b) && !app.staffQuestion(b) ? button("Release table", "release", b.id, "link") : ""}</td></tr>`;
    }).join("") || `<tr><td colspan="5">No bookings on this day.</td></tr>`}</tbody>
  </table></div>`;
}

/** A delay that the guest did not share must not show up in the status either. */
const publicStatus = (b) => (b.status === "OVERDUE" && app.sharedEta(b) === null ? "CONFIRMED" : b.status);

function staffCard(b) {
  const who = `${esc(b.guestName)}, ${people(b.party)}`;
  if (app.staffQuestion(b) === "TIME") {
    return `<article class="alert ask" aria-live="polite"><h2>${who}: asks for ${clock(b.request.time)} instead of ${clock(b.time)}</h2>
      <div class="actions">${button(`Move to ${clock(b.request.time)}`, "request", `${b.id} yes`, "primary")}${button(`Keep ${clock(b.time)}`, "request", `${b.id} no`)}</div></article>`;
  }
  const free = app.helpfulTimes(b);
  const holds = app.holds(b);
  const longest = b.time + app.restaurant(b.restaurantId).grace + 30;
  const noHold = b.eta > longest ? `Holding is not enough: 30 minutes longer is ${clock(longest)}, and the guest arrives at ${clock(b.eta)}.`
    : "You cannot hold the table longer, because other guests have booked these seats.";
  return `<article class="alert" aria-live="polite"><h2>${who}: ${app.delay(b)} min late</h2>
    ${ruler(b, b.eta)}
    <p>${b.late.handled ? `No answer by ${clock(b.late.staffUntil)}, so the table is kept until ${clock(app.limit(b))}. You can still act.`
      : `Answer by ${clock(b.late.staffUntil)}. After that, the table is kept until ${clock(app.limit(b))}.`}</p>
    <div class="actions">
      ${holds.map((m) => button(`Hold ${m} min longer`, "hold", `${b.id} ${m}`, "primary")).join("")}
      ${free.length ? `<span class="join"><select id="offer-${b.id}" aria-label="New time to offer">${free.map((t) => `<option value="${t}">${clock(t)}</option>`).join("")}</select>${button("Offer this time", "offer", b.id)}</span>` : ""}
      ${app.canRelease(b) ? button("Release table", "release", b.id) : ""}
    </div>
    ${holds.length ? "" : `<p>${noHold}${free.length ? " You can offer another time." : ""}</p>`}
    ${app.canRelease(b) ? "" : `<p class="hint">You can release the table after ${clock(app.limit(b))}.</p>`}</article>`;
}

function rulesScreen() {
  const r = app.restaurant(me().restaurantId);
  return `
  <h1 tabindex="-1">Table rules</h1>
  <form data-form="rules" class="card">
    <label>Seats in the restaurant <input id="seats" name="seats" type="number" min="1" max="200" required value="${r.seats}"></label>
    <label>Waiting time in minutes <input id="grace" name="grace" type="number" min="0" max="60" required value="${r.grace}"></label>
    <p class="hint">A booking keeps its seats for ${MEAL} minutes. A guest counts as late after the waiting time. It also applies when nobody answers a delay within 5 minutes.</p>
    ${errorBox()}
    <button class="primary">Save rules</button>
    <p role="status">${saved}</p>
  </form>`;
}
let saved = "";

// ---- Frame ----
const NAV = {
  GUEST: [["#book", "Book"], ["#bookings", "My bookings"], ["#privacy", "Privacy"]],
  STAFF: [["#tonight", "Bookings"], ["#rules", "Table rules"]],
};

function screen() {
  const user = me();
  if (!user) {
    if (location.hash === "#sign-in/restaurant") return staffSignInScreen();
    const isNew = location.hash === "#new-account";
    return isNew || location.hash === "#sign-in" ? signInScreen(isNew) : welcomeScreen();
  }
  const [page, sub] = location.hash.split("/");
  const guest = user.role === "GUEST";
  let body;
  if (guest) {
    if (page === "#booking") body = bookingScreen(sub);
    else if (page === "#privacy") body = privacyScreen();
    else if (page === "#bookings") body = bookingsScreen();
    else if (sub === "trip" && draft.restaurantId && draft.time !== null) body = tripScreen();
    else if (sub && draft.restaurantId) body = timeScreen();
    else body = restaurantsScreen();
  } else body = page === "#rules" ? rulesScreen() : tonightScreen();
  const asks = guest ? app.ofGuest(userId).filter((b) => app.guestQuestion(b)) : [];
  const here = guest ? (page === "#booking" ? "#bookings" : NAV.GUEST.some(([h]) => h === page) ? page : "#book") : page === "#rules" ? "#rules" : "#tonight";
  return `
  <header class="bar"><b class="name">FlowSync</b>
    <nav aria-label="Main">${NAV[user.role].map(([href, label]) => `<a href="${href}" ${href === here ? 'aria-current="page"' : ""}>${label}</a>`).join("")}</nav>
    ${trial ? `<span>Time <b>${clock(app.db.now)}</b></span>` : ""}
    <span class="who">${esc(user.name)}</span>${trial ? "" : button("Sign out", "sign-out")}</header>
  ${asks.filter((b) => location.hash !== `#booking/${b.id}`).map((b) =>
    `<p class="notice" role="alert">Your trip to ${esc(app.restaurant(b.restaurantId).name)} needs an answer. <a href="#booking/${b.id}">Open it</a></p>`).join("")}
  <main class="${guest ? "guest" : "staff"}${body.includes('id="results"') ? " wide" : ""}">${body}</main>`;
}

function controls() {
  if (!me() || trial) return "";
  return `<aside aria-label="Test controls">
    ${button(showControls ? "Hide test controls" : "Test controls", "toggle-controls", "", "link", `aria-expanded="${showControls}"`)}
    <span>Time <b>${clock(app.db.now)}</b></span>
    ${showControls ? `
    ${button("+1 min", "advance", 1)}${button("+5 min", "advance", 5)}${button("Next event", "next-event")}
    <span class="join" role="group" aria-label="Traffic"><span>Traffic</span>${Object.entries(TRAFFIC).map(([key, [label]]) =>
      button(label, "traffic", key, "", `aria-pressed="${key === app.db.traffic}"`)).join("")}</span>
    ${button("Start over", "reset")}
    ${me().role === "GUEST" ? `<a href="#sign-in/restaurant" target="_blank" rel="noopener">Open the restaurant’s side</a>`
      : `<a href="#sign-in" target="_blank" rel="noopener">Open the diner’s side</a>`}` : ""}</aside>`;
}

let shownPage = null;
function render() {
  const root = document.getElementById("app");
  const page = `${userId} ${location.hash}`;
  const same = page === shownPage;
  const focus = document.activeElement;
  const key = focus?.id ? `#${CSS.escape(focus.id)}`
    : focus?.dataset?.act ? `[data-act="${focus.dataset.act}"][data-arg="${CSS.escape(focus.dataset.arg)}"]` : null;
  const typed = same ? [...root.querySelectorAll("form[data-form] input:not([type=radio]), .alert select")].map((i) => [i.id, i.value]) : [];
  root.innerHTML = screen();
  const top = document.getElementById("top"), line = guide();
  if (top.dataset.line !== line) { top.innerHTML = line; top.dataset.line = line; } // read aloud only when it changes
  document.getElementById("controls").innerHTML = controls();
  for (const [id, value] of typed) {
    const input = document.getElementById(id);
    if (input) input.value = value;
  }
  if (same && key) document.querySelector(key)?.focus({ preventScroll: true });
  if (!same && shownPage !== null) {
    window.scrollTo(0, 0);
    root.querySelector("h1")?.focus({ preventScroll: true });
  }
  shownPage = page;
}

const go = (hash) => {
  problem = null;
  cancelling = calling = false;
  saved = "";
  if (location.hash === hash) render();
  else location.hash = hash; // the hashchange event draws the screen
};

function enter(user) {
  userId = user.id;
  write(sessionStorage, ME, userId);
  draft = newDraft();
  find = { text: "", district: "" };
  const open = app.ofGuest(user.id).find((b) => app.isOpen(b));
  go(user.role === "STAFF" ? "#tonight" : open ? `#booking/${open.id}` : "#book");
}

const current = () => app.booking(location.hash.split("/")[1]);
const pair = (arg) => { const [id, value] = arg.split(" "); return [app.booking(id), value]; };

const ACTIONS = {
  "go": go,
  "try": (role) => {
    trial = new Trial(role);
    app = trial.app;
    userId = role === "GUEST" ? "u-guest" : "u-moda";
    draft = newDraft();
    go(role === "GUEST" ? `#booking/${trial.b.id}` : "#tonight");
    clearTimeout(timer);
    timer = setTimeout(runTrial, trial.pause);
  },
  "leave-trial": (hash) => {
    trial = null;
    app = new FlowSync(read(localStorage, KEY) ?? FlowSync.fresh());
    userId = null;
    go(hash);
  },
  "sample": (id) => enter(app.user(id)),
  "find-all": () => { find = { text: "", district: "" }; },
  "sign-out": () => { userId = null; write(sessionStorage, ME, null); go("#"); },
  "choose": (id) => { draft = { ...newDraft(), restaurantId: id, origin: draft.origin, sharing: me().sharing }; go("#book/time"); },
  "pick-time": (time) => { draft.time = Number(time); go(location.hash); },
  "depart": () => app.depart(current()),
  "route": (yes) => app.answerRoute(current(), yes === "yes"),
  "share": (yes) => app.answerSharing(current(), yes === "yes"),
  "proposal": (yes) => app.answerProposal(current(), yes === "yes"),
  "later": (time) => app.askLater(current(), Number(time)),
  "call": () => { calling = true; },
  "called": (yes) => { app.called(current(), yes === "yes"); calling = false; },
  "switch": (arg) => { const [id, time] = arg.split(" "); go(`#booking/${app.switchTo(current(), id, Number(time)).id}`); },
  "ask-cancel": () => { cancelling = !cancelling; },
  "cancel": () => { app.cancel(current()); cancelling = false; },
  "stop": (id) => app.setSharing(app.booking(id), "PRIVATE"),
  "hold": (arg) => { const [b, m] = pair(arg); app.hold(b, Number(m)); },
  "offer": (id) => app.propose(app.booking(id), Number(document.getElementById(`offer-${id}`).value)),
  "request": (arg) => { const [b, yes] = pair(arg); app.answerRequest(b, yes === "yes"); },
  "release": (id) => app.release(app.booking(id)),
  "toggle-controls": () => { showControls = !showControls; },
  "advance": (n) => app.advance(Number(n)),
  "next-event": () => {
    const events = () => JSON.stringify(app.db.bookings.filter((b) => !b.sample).map((b) => [b.inbox.length, b.log.length])) + app.questions();
    const before = events();
    for (let i = 0; i < 120 && events() === before; i++) app.tick();
  },
  "traffic": (t) => app.setTraffic(t),
  "reset": () => { app = new FlowSync(FlowSync.fresh()); draft = newDraft(); if (!me()) ACTIONS["sign-out"](); else go(me().role === "STAFF" ? "#tonight" : "#book"); },
};

const FORMS = {
  "sign-in": (f) => enter(app.signIn(f.get("email"), f.get("password"))),
  "register": (f) => enter(app.register(f.get("name"), f.get("email"), f.get("password"))),
  "time": () => { app.checkClash(me(), draft.day, draft.time); app.checkSeats(draft.restaurantId, draft.day, draft.time, draft.party); go("#book/trip"); },
  "trip": () => { const b = app.book(me(), draft); draft = newDraft(); go(`#booking/${b.id}`); },
  "rules": (f) => { app.setRules(app.restaurant(me().restaurantId), Number(f.get("seats")), Number(f.get("grace"))); saved = "Saved."; },
};

function perform(work) {
  problem = null;
  saved = "";
  try {
    work();
  } catch (error) {
    if (!(error instanceof RuleError)) throw error;
    problem = error;
  }
  if (!trial) write(localStorage, KEY, app.db);
  render();
  document.querySelector(".error")?.scrollIntoView({ block: "center" });
}

let timer = null;
function runTrial() {
  if (!trial) return;
  if (!pressed && trial.step()) render();
  if (!trial.done) timer = setTimeout(runTrial, trial.pause);
}
document.addEventListener("pointerdown", () => { pressed = true; });
for (const end of ["pointerup", "pointercancel"]) document.addEventListener(end, () => setTimeout(() => { pressed = false; }));

document.addEventListener("click", (e) => {
  const target = e.target.closest("[data-act]");
  if (target) perform(() => ACTIONS[target.dataset.act](target.dataset.arg));
});
document.addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.target.dataset.form;
  if (form) perform(() => FORMS[form](new FormData(e.target)));
});
document.addEventListener("change", (e) => {
  const { name, value } = e.target;
  if (name === "staff-pick") { // fill in the sample account, without drawing the page again
    const user = staffOf(value);
    staffPick = value;
    document.getElementById("email").value = user.email;
    document.getElementById("password").value = user.password;
    return;
  }
  const set = {
    "day": () => { draft.day = Number(value); if (!app.slots(draft.restaurantId, draft.day).some((s) => s.time === draft.time)) draft.time = null; },
    "find-district": () => { find.district = value; },
    "party": () => { draft.party = Number(value); },
    "time": () => { draft.time = Number(value); },
    "origin": () => { draft.origin = value; if (draft.restaurantId && app.minutes(value, draft.restaurantId, draft.mode) > 90) draft.mode = "DRIVE"; },
    "mode": () => { draft.mode = value; },
    "sharing": () => { draft.sharing = value; },
    "live-sharing": () => app.setSharing(current(), value),
    "default-sharing": () => { me().sharing = value; },
    "board-day": () => { draft.day = Number(value); },
  }[name];
  if (set) perform(set);
});
document.addEventListener("input", (e) => {
  if (e.target.name !== "find-text") return;
  find.text = e.target.value;
  document.getElementById("results").innerHTML = results(); // only the results, so the cursor stays in the field
});
window.addEventListener("hashchange", () => { problem = null; cancelling = calling = false; saved = ""; render(); });
window.addEventListener("storage", (e) => { // the other tab changed something
  if (e.key !== KEY || trial) return;
  app = new FlowSync(read(localStorage, KEY) ?? FlowSync.fresh());
  render();
});

if (userId && !me()) userId = null;
render();
