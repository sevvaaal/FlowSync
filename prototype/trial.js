// The trial on the first page: one late dinner that anybody can follow without
// an account. It moves the clock and the traffic by itself, waits when the
// visitor has to answer, and plays the other side. It has its own copy of the
// sample data, so nothing that is saved in this browser changes.
const TRAFFIC_AFTER = 3, STAFF_THINKS = 2; // minutes
const SLOW = 2000, FAST = 450, WAIT = 300; // real milliseconds for one minute

class Trial {
  constructor(role) {
    this.role = role; // GUEST or STAFF: the side of the visitor
    this.app = new FlowSync(FlowSync.fresh());
    this.b = this.app.book(this.app.user("u-guest"), {
      restaurantId: "r-moda", day: 0, time: 1200, party: 4, origin: "maslak", mode: "DRIVE", sharing: "ASK_FIRST",
    });
    this.b.offer = { state: "DECLINED" }; // one question is enough for a first look
    while (this.app.db.now < this.app.leaveAt(this.b) - 1) this.app.tick();
  }
  get done() { return !this.app.isOpen(this.b); }
  /** The visitor has something to do, so the clock stands still. */
  get waits() {
    const { app, b } = this;
    if (this.role === "STAFF") return app.staffQuestion(b) !== null;
    return app.guestQuestion(b) !== null || (Boolean(b.reminded) && !b.departed);
  }
  get pause() {
    if (this.waits) return WAIT;
    const { late, status } = this.b;
    return status === "DELAY_HOLD" || status === "RESCHEDULED" || late?.answer === "NO" ? FAST : SLOW;
  }
  /** One minute passes, or the other side answers. Says whether something changed. */
  step() {
    const { app, b } = this;
    if (this.done || this.waits) return false;
    if (this.role === "STAFF") {
      const asks = app.guestQuestion(b);
      if (asks === "SHARE") { app.answerSharing(b, true); return true; }
      if (asks === "PROPOSAL") { app.answerProposal(b, true); return true; }
      if (b.reminded && !b.departed) app.depart(b);
    } else {
      const asks = app.staffQuestion(b);
      if (asks === "TIME") { app.answerRequest(b, true); return true; }
      if (asks === "DELAY" && app.db.now >= b.late.staffUntil - STAFF_ANSWER + STAFF_THINKS) { app.hold(b, 30); return true; }
      // They were not told, so after the waiting time they need the table for somebody else.
      if (app.canRelease(b) && app.sharedEta(b) === null) { app.release(b); return true; }
    }
    if (b.departed && this.departedAt === undefined) this.departedAt = app.db.now;
    if (b.departed && app.db.traffic !== "JAM" && app.db.now >= this.departedAt + TRAFFIC_AFTER) app.setTraffic("JAM");
    else app.tick();
    return true;
  }
  /** What is happening now, and what the visitor can do. */
  get text() {
    const { app, b } = this;
    if (this.role === "STAFF") {
      if (b.status === "COMPLETED") return ["Your guest has arrived.", "The table was not empty for long, and nobody had to call."];
      if (b.status === "CANCELLED") return ["The table is free again.", "Other guests can book it."];
      if (b.proposal) return ["You offered another time.", "The guest has to agree."];
      if (app.staffQuestion(b)) return ["A guest is running late and told you.", "Hold the table or offer another time. The clock waits for you."];
      if (b.status === "DELAY_HOLD") return ["You hold the table.", "The guest knows. Watch the arrival time in the list."];
      if (b.status === "RESCHEDULED") return ["The guest agreed to the new time.", "The table is free for others until then."];
      return ["You run Moda Sofrası tonight.", "One guest is on the way for 20:00. You hear from FlowSync if something changes."];
    }
    if (b.status === "COMPLETED") {
      return ["You have arrived.", b.heldUntil ? "You were late, and your table was still there."
        : "Your table was ready at the new time."];
    }
    if (b.released) return ["Your table is gone.", "The restaurant did not know that you were on the way, so it gave the table to somebody else. Try again and tell them."];
    if (b.status === "CANCELLED") return ["You cancelled the booking.", "The restaurant can give the table to somebody else."];
    if (app.guestQuestion(b) === "SHARE") return ["The traffic got worse, and you will be late.", "Answer the question below. The clock waits for you."];
    if (b.status === "DELAY_HOLD") return ["The restaurant holds your table.", "No phone call needed. Now you drive the rest of the way."];
    if (b.status === "RESCHEDULED") return ["Your table has a new time.", "Now you drive the rest of the way."];
    if (b.status === "OVERDUE") {
      return app.sharedEta(b) !== null ? ["The restaurant knows.", "They see your arrival time and nothing else. Wait for their answer."]
        : ["The restaurant does not know.", `They still see a normal booking, and keep the table only until ${clock(app.limit(b))}.`];
    }
    if (b.departed) return ["You are on your way.", "Time runs fast here: one minute takes two seconds."];
    if (b.reminded) return ["It is time to leave.", "Press “I’m on my way” below."];
    return ["You booked a table for four at 20:00.", "It is almost time to leave. Watch what happens."];
  }
}
