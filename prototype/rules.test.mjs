// Checks the rules of the prototype:  node --test prototype/rules.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const code = ["data.js", "rules.js", "trial.js"].map((f) => readFileSync(new URL(f, import.meta.url), "utf8")).join("\n");
const { FlowSync, clock, RESTAURANTS, Trial } = vm.runInNewContext(`${code}\n;({ FlowSync, clock, RESTAURANTS, Trial })`);

const plan = { restaurantId: "r-moda", day: 0, time: 1200, party: 4, origin: "maslak", mode: "DRIVE", sharing: "ASK_FIRST" };
function start(change = {}) {
  const app = new FlowSync(FlowSync.fresh());
  const b = app.book(app.user("u-guest"), { ...plan, ...change });
  return { app, b, seen: () => app.sharedEta(b) };
}
const until = (app, done, max = 200) => { let i = 0; while (!done() && i++ < max) app.tick(); assert.ok(done(), "never happened"); };
/** On the way in a jam, with the question about the faster route declined. */
function late(change) {
  const s = start(change);
  until(s.app, () => s.b.reminded);
  s.app.depart(s.b);
  s.app.setTraffic("JAM");
  if (s.b.offer) s.app.answerRoute(s.b, false);
  return s;
}

test("UC-01: a booking gets a departure time", () => {
  const { app, b } = start();
  assert.equal(clock(app.leaveAt(b)), "19:19");
  assert.equal(app.seatsLeft("r-moda", 0, 1200), 0);
});
test("UC-01 3a: a full time offers free times within 30 minutes", () => {
  assert.throws(() => start({ party: 5 }), (e) => /only 4 seats left/.test(e.message) && e.times.join() === "1230");
  assert.throws(() => start({ party: 13 }), (e) => e.times.length === 0);
});
test("a trip without traffic arrives on time", () => {
  const { app, b } = start();
  until(app, () => b.reminded);
  app.depart(b);
  until(app, () => b.status === "COMPLETED");
  assert.equal(clock(app.db.now), "20:00");
  assert.equal(b.late ?? null, null);
});
test("UC-03: a guest who does not leave is late after the waiting time", () => {
  const { app, b } = start();
  until(app, () => b.status === "OVERDUE");
  assert.equal(app.delay(b), 11);
});
test("UC-05: Ask me shares nothing before a yes", () => {
  const { app, b, seen } = late();
  assert.equal(app.guestQuestion(b), "SHARE");
  assert.equal(seen(), null);
  assert.equal(app.staffQuestion(b), null);
  app.answerSharing(b, true);
  assert.equal(seen(), b.eta);
  assert.equal(app.staffQuestion(b), "DELAY");
});
test("UC-05 1a: no answer within 3 minutes means no", () => {
  const { app, b, seen } = late();
  for (let i = 0; i < 3; i++) app.tick();
  assert.equal(b.late.answer, "NO");
  assert.equal(seen(), null);
});
test("UC-05: Share tells the restaurant at once, Private never", () => {
  assert.equal(late({ sharing: "AUTO_SHARE" }).app.db.bookings.at(-1).late.shared, true);
  const { app, b, seen } = late({ sharing: "PRIVATE" });
  until(app, () => (assert.equal(seen(), null), assert.equal(app.staffQuestion(b), null), b.status === "COMPLETED"));
});
test("UC-04: the guest can withdraw", () => {
  const { app, b, seen } = late({ sharing: "AUTO_SHARE" });
  assert.notEqual(seen(), null);
  app.setSharing(b, "PRIVATE");
  assert.equal(seen(), null);
  assert.equal(app.staffQuestion(b), null);
  assert.match(b.log[0].text, /no longer sees/);
});
test("UC-06: the faster route comes first and can solve the delay", () => {
  const s = start();
  until(s.app, () => s.b.reminded);
  s.app.depart(s.b);
  s.app.setTraffic("JAM");
  assert.equal(s.app.guestQuestion(s.b), "ROUTE");
  s.app.answerRoute(s.b, true);
  assert.equal(s.b.status, "CONFIRMED");
  assert.equal(s.app.guestQuestion(s.b), null);
});
test("UC-06: a later table needs the restaurant's yes", () => {
  const { app, b } = late({ sharing: "PRIVATE" });
  app.askLater(b, 1230);
  assert.equal(b.time, 1200);
  assert.equal(app.staffQuestion(b), "TIME");
  app.answerRequest(b, true);
  assert.equal(b.time, 1230);
  assert.equal(b.status, "RESCHEDULED");
});
test("a new time must solve the delay", () => {
  const { app, b } = late({ sharing: "AUTO_SHARE" });
  assert.equal(clock(b.eta), "20:36");
  assert.deepEqual([...app.laterTimes(b)].map(clock), ["20:30"]);
  assert.equal(clock(app.helpfulTimes(b)[0]), "20:30");
});
test("UC-08: hold, offer and release", () => {
  let { app, b } = late({ sharing: "AUTO_SHARE" });
  assert.throws(() => app.release(b), /You can release/);
  app.hold(b, 30);
  assert.equal(clock(b.heldUntil), "20:40");
  assert.equal(app.staffQuestion(b), null);
  ({ app, b } = late({ sharing: "AUTO_SHARE" }));
  app.propose(b, 1230);
  assert.equal(app.guestQuestion(b), "PROPOSAL");
  app.answerProposal(b, true);
  assert.equal(b.time, 1230);
  ({ app, b } = late({ sharing: "AUTO_SHARE" }));
  until(app, () => app.canRelease(b));
  assert.equal(clock(app.db.now), "20:11");
  app.release(b);
  assert.equal(b.status, "CANCELLED");
});
test("UC-08 3c: without an answer in 5 minutes the default rule applies, and staff can still act", () => {
  const { app, b } = late({ sharing: "AUTO_SHARE" });
  for (let i = 0; i < 5; i++) app.tick();
  assert.equal(b.late.handled, "RULE");
  assert.equal(app.staffQuestion(b), "DELAY");
  app.hold(b, 30);
  assert.equal(app.staffQuestion(b), null);
});
test("UC-07: a longer waiting time ends a short delay", () => {
  const { app, b } = start({ sharing: "AUTO_SHARE" });
  until(app, () => b.status === "OVERDUE");
  app.setRules(app.restaurant("r-moda"), 12, 20);
  assert.equal(b.status, "CONFIRMED");
});
test("traffic changes the departure time, and only today", () => {
  const today = start(), later = start({ day: 1 });
  today.app.setTraffic("HEAVY");
  later.app.setTraffic("HEAVY");
  assert.equal(clock(today.app.leaveAt(today.b)), "19:01");
  assert.match(today.b.inbox[0].text, /Leave at 19:01/);
  assert.equal(clock(later.app.leaveAt(later.b)), "19:19");
});
test("15 restaurants with a trip from every start, and a staff account each", () => {
  const { app } = start();
  assert.equal(RESTAURANTS.length, 15);
  for (const key of ["id", "name", "area"]) assert.equal(new Set(RESTAURANTS.map((r) => r[key])).size, 15, key);
  for (const r of RESTAURANTS) {
    for (const from of ["maslak", "besiktas", "atasehir"]) assert.ok(r[from].length === 3 && r[from].every((m) => m > 0), r.name);
    assert.equal(app.db.users.filter((u) => u.restaurantId === r.id).length, 1);
    assert.ok(app.slots(r.id, 0).every((s) => s.left >= 0), r.name);
  }
});
test("search finds names, areas and food without Turkish letters", () => {
  const { app } = start();
  const names = (...a) => [...app.search(...a)].map((r) => r.name).join();
  assert.equal(names("balik", "", "maslak"), "Karaköy Balıkhane,Rüzgâr Balık");
  assert.equal(names("KÖFTE", "", "maslak"), "Kıyı Köfte");
  assert.equal(names("", "Kadıköy", "maslak"), "Moda Sofrası,Sahil Makarna");
  assert.equal(names("", "", "atasehir").split(",")[0], "Anadolu Tandır");
  assert.equal(names("sushi", "", "maslak"), "");
});
test("data saved with two restaurants gets the others, and keeps its bookings", () => {
  const { app, b } = start();
  const old = JSON.parse(JSON.stringify(app.db));
  const two = (id) => !id || ["r-moda", "r-karakoy"].includes(id);
  old.restaurants = old.restaurants.filter((r) => two(r.id));
  old.restaurants[0].grace = 25;
  old.users = old.users.filter((u) => two(u.restaurantId));
  old.bookings = old.bookings.filter((x) => two(x.restaurantId));
  const again = new FlowSync(old);
  assert.equal(again.db.restaurants.length, 15);
  assert.equal(again.restaurant("r-moda").grace, 25);
  assert.equal(again.db.users.length, app.db.users.length);
  assert.equal(again.db.bookings.length, app.db.bookings.length);
  assert.equal(again.booking(b.id).guestName, "Deniz A.");
});
test("a table is taken for a meal of 90 minutes, also after the guest has arrived", () => {
  const app = new FlowSync(FlowSync.fresh());
  const left = (t) => app.seatsLeft("r-emirgan", 1, t);
  const b = app.book(app.user("u-guest"), { ...plan, restaurantId: "r-emirgan", day: 1, party: 12 });
  assert.deepEqual([1140, 1200, 1275, 1290].map(left), [0, 0, 0, 12]);
  b.status = "COMPLETED";
  assert.equal(left(1215), 0);
  b.status = "CANCELLED";
  assert.equal(left(1215), 12);
});
test("two groups one after the other do not count twice", () => {
  const app = new FlowSync(FlowSync.fresh());
  const add = (id, time) => app.db.bookings.push({ id, restaurantId: "r-moda", guestName: "X", day: 1, time, party: 8, status: "CONFIRMED", sharing: "PRIVATE" });
  add("x-1", 1140);
  add("x-2", 1230);
  assert.equal(app.seatsLeft("r-moda", 1, 1185), 4);
});
test("one guest cannot have two tables during the same meal", () => {
  const { app, b } = start();
  const guest = app.user("u-guest");
  for (const time of [1200, 1140, 1275]) assert.throws(() => app.book(guest, { ...plan, restaurantId: "r-bebek", time, party: 1 }), /already have a table at Moda/);
  app.book(guest, { ...plan, restaurantId: "r-bebek", time: 1290, party: 1 });
  app.book(guest, { ...plan, restaurantId: "r-bebek", day: 1, party: 1 });
  app.cancel(b);
  app.book(guest, { ...plan, party: 1 });
});
test("an offer that overlaps another table of the guest stays open", () => {
  const { app, b } = late({ sharing: "AUTO_SHARE" });
  app.book(app.user("u-guest"), { ...plan, restaurantId: "r-bebek", time: 1290, party: 1 });
  assert.equal(app.laterTimes(b).length, 0);
  app.propose(b, 1230);
  assert.throws(() => app.answerProposal(b, true), /already have a table at Mavi/);
  assert.equal(app.guestQuestion(b), "PROPOSAL");
  assert.equal(b.time, 1200);
});
test("a trip that is late from the start is refused, with times that work", () => {
  const app = new FlowSync(FlowSync.fresh());
  app.setTraffic("HEAVY");
  const guest = app.user("u-guest");
  assert.throws(() => app.book(guest, { ...plan, time: 1140, party: 2 }), (e) => /arrive at 19:44/.test(e.message) && e.times[0] === 1185);
  const b = app.book(guest, { ...plan, time: 1185, party: 2 });
  assert.equal(b.status, "CONFIRMED");
  app.cancel(b);
  assert.equal(app.book(guest, { ...plan, time: 1140, party: 2, day: 1 }).status, "CONFIRMED");
});
test("every booking that is accepted starts on time or within the waiting time", () => {
  for (const traffic of ["NORMAL", "HEAVY", "JAM"]) for (const r of RESTAURANTS) for (const time of [1140, 1155, 1170, 1185, 1200]) {
    const app = new FlowSync(FlowSync.fresh());
    app.setTraffic(traffic);
    try { assert.equal(app.book(app.user("u-guest"), { ...plan, restaurantId: r.id, time, party: 1 }).late ?? null, null, `${r.name} ${traffic} ${time}`); }
    catch (e) { if (!/cannot be there|is full/.test(e.message)) throw e; }
  }
});
test("the same travel time before and after booking", () => {
  const app = new FlowSync(FlowSync.fresh());
  app.setTraffic("HEAVY");
  assert.equal(app.travel("maslak", "r-moda", "DRIVE"), 54);
  assert.equal(app.travel("maslak", "r-moda", "DRIVE", 1), 36);
  assert.equal(app.travel("maslak", "r-moda", "METRO"), 52);
  const b = app.book(app.user("u-guest"), plan);
  assert.equal(b.time - 5 - app.leaveAt(b), 54);
});
test("UC-08: staff can only hold a table until after the guest arrives", () => {
  const { app, b } = late({ sharing: "AUTO_SHARE" });
  assert.deepEqual([...app.holds(b)], [30]);
  assert.throws(() => app.hold(b, 15), /not possible/);
  app.hold(b, 30);
  assert.equal(b.late, null);
  assert.ok(b.eta <= app.limit(b));
  assert.equal(app.freeAgain(b), 1200 + 90 + 30);
});
test("UC-08: a table is not held when the next guests need the seats", () => {
  const { app, b } = late({ sharing: "AUTO_SHARE" });
  app.db.bookings.push({ id: "x-1", restaurantId: "r-moda", guestName: "X", day: 0, time: 1290, party: 6, eta: 1290, status: "CONFIRMED", sample: true, sharing: "PRIVATE" });
  assert.deepEqual([...app.holds(b)], []);
});
test("a longer delay after a hold asks the staff again", () => {
  const { app, b } = late({ sharing: "AUTO_SHARE" });
  app.hold(b, 30);
  b.left += 10;
  app.tick();
  assert.equal(b.status, "OVERDUE");
  assert.equal(app.staffQuestion(b), "DELAY");
  assert.deepEqual([...app.holds(b)], []);
});
test("data saved with the first sample bookings gets the new ones, and keeps the guest's own", () => {
  const { app, b } = start({ day: 1 });
  const old = JSON.parse(JSON.stringify(app.db));
  delete old.version;
  old.bookings.find((x) => x.id === "b-2").party = 6;
  const again = new FlowSync(old);
  assert.equal(again.booking("b-2").party, 4);
  assert.equal(again.booking(b.id).party, 4);
  assert.equal(again.db.bookings.length, app.db.bookings.length);
});
/** Told the restaurant, and nobody has answered for 5 minutes. */
function unanswered(change) {
  const s = late({ sharing: "AUTO_SHARE", ...change });
  for (let i = 0; i < 5; i++) s.app.tick();
  return s;
}
test("no answer from the restaurant: the guest is told once, and gets another plan", () => {
  const { app, b } = late({ sharing: "AUTO_SHARE" });
  assert.equal(app.needsPlan(b), false, "the restaurant still has time to answer");
  for (let i = 0; i < 5; i++) app.tick();
  assert.equal(app.needsPlan(b), true);
  b.left += 8; // a new alert starts 5 more minutes, but the other plan stays
  for (let i = 0; i < 7; i++) { app.tick(); assert.equal(app.needsPlan(b), true); }
  assert.equal(b.inbox.filter((i) => /has not answered/.test(i.text)).length, 1);
});
test("an answer of the restaurant ends the search for another plan", () => {
  let { app, b } = unanswered();
  app.hold(b, 30);
  assert.equal(app.needsPlan(b), false);
  ({ app, b } = unanswered());
  app.propose(b, 1230);
  assert.equal(app.needsPlan(b), false);
  app.answerProposal(b, true);
  assert.equal(app.needsPlan(b), false);
});
test("a request for a later table also needs an answer within 5 minutes", () => {
  const { app, b } = late({ sharing: "PRIVATE" });
  app.askLater(b, 1230);
  assert.equal(app.needsPlan(b), false);
  for (let i = 0; i < 5; i++) app.tick();
  assert.equal(app.needsPlan(b), true);
  app.answerRequest(b, false);
  assert.equal(b.stuck, "REFUSED");
});
test("every table nearby can be reached in time, and taking it moves the trip", () => {
  for (const r of RESTAURANTS) for (const origin of ["maslak", "besiktas", "atasehir"]) for (const mode of ["DRIVE", "METRO"]) {
    const { time } = new FlowSync(FlowSync.fresh()).slots(r.id, 0).find((s) => s.time >= 1200 && s.left >= 2);
    const { app, b } = start({ restaurantId: r.id, origin, mode, party: 2, time, sharing: "AUTO_SHARE" });
    until(app, () => app.needsPlan(b));
    for (const go of [false, true]) {
      if (go) app.depart(b);
      for (const o of app.nearby(b)) {
        assert.ok(o.id !== r.id && o.time >= o.arrival, `${r.name} ${origin} ${mode}`);
        const again = new FlowSync(JSON.parse(JSON.stringify(app.db)));
        const next = again.switchTo(again.booking(b.id), o.id, o.time);
        assert.equal(again.booking(b.id).status, "CANCELLED");
        assert.equal(next.departed, go);
        assert.ok(next.eta <= o.time && !next.late, `${r.name} ${origin} ${mode} ${o.id}`);
        if (go) assert.equal(next.eta, o.arrival);
      }
    }
  }
});
test("a table that is not offered cannot be taken", () => {
  const { app, b } = unanswered();
  assert.throws(() => app.switchTo(b, "r-yesilkoy", 1200), /not free any more/);
  assert.equal(b.status, "OVERDUE");
});
test("a call to the restaurant ends in a hold or in another plan", () => {
  let { app, b } = unanswered();
  app.called(b, true);
  assert.equal(b.status, "DELAY_HOLD");
  assert.ok(b.eta <= app.limit(b));
  ({ app, b } = unanswered());
  app.called(b, false);
  assert.equal(b.stuck, "REFUSED");
  assert.equal(app.needsPlan(b), true);
});
test("a guest who arrives after the waiting time is not told to enjoy the meal", () => {
  const { app, b } = unanswered();
  until(app, () => b.status === "COMPLETED");
  assert.equal(b.tooLate, true);
  assert.match(b.inbox[0].text, /kept only until 20:10/);
  assert.equal(b.inbox.filter((i) => /waiting time is over/.test(i.text)).length, 1);
});
test("phone numbers cannot belong to anybody", () => {
  for (const r of RESTAURANTS) assert.match(r.phone, /^021[26] 000 00 \d\d$/);
});
test("accounts", () => {
  const { app } = start();
  assert.throws(() => app.signIn("guest@flowsync.test", "wrong"), /Wrong/);
  const user = app.register("Test", "New@flowsync.test", "abcdef");
  assert.equal(app.signIn("new@flowsync.test", "abcdef"), user);
  assert.throws(() => app.register("Test", "new@flowsync.test", "abcdef"), /already/);
});
test("the app needs no server, no network and no library", () => {
  const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
  for (const f of ["index.html", "style.css", "data.js", "rules.js", "app.js"]) {
    assert.doesNotMatch(read(f), /https?:|\/\/cdn|@import|fetch\(|XMLHttp|type="module"|url\(/, f);
  }
});

/** Runs the trial until the visitor has to act or it is over. */
const play = (t) => { let i = 0; while (!t.done && !t.waits && i++ < 200) t.step(); assert.ok(i < 200, "never stopped"); return i; };
for (const yes of [true, false]) {
  test(`trial as a diner who says ${yes ? "yes" : "no"}`, () => {
    const t = new Trial("GUEST");
    play(t);
    assert.ok(t.b.reminded && !t.b.departed);
    t.app.depart(t.b);
    assert.ok(play(t) < 10, "the question comes soon");
    assert.equal(t.app.guestQuestion(t.b), "SHARE");
    assert.equal(t.app.sharedEta(t.b), null);
    t.app.answerSharing(t.b, yes);
    play(t);
    assert.equal(t.b.status, yes ? "COMPLETED" : "CANCELLED");
    assert.equal(Boolean(t.b.heldUntil), yes);
    assert.match(t.text[0], yes ? /arrived/ : /table is gone/);
  });
}
for (const answer of ["hold", "propose"]) {
  test(`trial as a restaurant: ${answer}`, () => {
    const t = new Trial("STAFF");
    play(t);
    assert.equal(t.app.staffQuestion(t.b), "DELAY");
    t.app[answer](t.b, answer === "hold" ? 30 : t.app.helpfulTimes(t.b)[0]);
    play(t);
    assert.equal(t.b.status, "COMPLETED");
  });
}
