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
  assert.equal(app.seatsLeft("r-moda", 0, 1200), 8);
});
test("UC-01 3a: a full time offers free times within 30 minutes", () => {
  assert.throws(() => start({ time: 1170 }), (e) => /only 1 seat left/.test(e.message) && e.times.join() === "1140,1155,1185,1200");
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
  app.hold(b, 15);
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
    assert.equal(t.b.status, "COMPLETED");
    assert.equal(Boolean(t.b.heldUntil), yes);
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
