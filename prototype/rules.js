// The rules of FlowSync, without any screen. Same numbers as in Topics 1 to 3:
// 5 min to park and walk in, 3 min to answer a question, 5 min for the staff,
// a new alert only after a change of 5 min, a faster route only if it saves 5 min.
// A booking keeps its seats for 90 min.
const WALK_IN = 5, GUEST_ANSWER = 3, STAFF_ANSWER = 5, STEP = 5, MEAL = 90;
const PER_MINUTE = { DRIVE: 4, METRO: 2.5, WALK: 1 }; // distance on the sketch map, between restaurants that are close
const OPEN = ["CONFIRMED", "OVERDUE", "DELAY_HOLD", "RESCHEDULED"];

const clock = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

class RuleError extends Error {
  constructor(message, times = []) {
    super(message);
    this.times = times;
  }
}

class FlowSync {
  constructor(db) {
    this.db = db;
    this.newSamples();
    this.addMissing();
  }

  /** The first sample bookings did not fit a meal of 90 minutes. Replace them, and keep what people booked. */
  newSamples() {
    if (this.db.version === SAMPLE.version) return;
    const known = new Set(this.db.restaurants.map((r) => r.id));
    this.db.bookings = [...FlowSync.fresh().bookings.filter((b) => known.has(b.restaurantId)), ...this.db.bookings.filter((b) => !b.sample)];
    this.db.version = SAMPLE.version;
  }
  /** Data saved by an older version of this page may not have all sample restaurants yet. */
  addMissing() {
    const known = new Set(this.db.restaurants.map((r) => r.id));
    const all = FlowSync.fresh();
    const add = (list, id) => this.db[list].push(...all[list].filter((item) => item[id] && !known.has(item[id])));
    add("users", "restaurantId");
    add("bookings", "restaurantId");
    add("restaurants", "id");
  }

  static fresh() {
    const db = JSON.parse(JSON.stringify(SAMPLE));
    db.next = 100;
    db.bookings = db.bookings.map((b) => ({ ...b, status: "CONFIRMED", sample: true, log: [], inbox: [] }));
    return db;
  }

  // ---- Reading ----
  user(id) { return this.db.users.find((u) => u.id === id); }
  restaurant(id) { return this.db.restaurants.find((r) => r.id === id); }
  booking(id) { return this.db.bookings.find((b) => b.id === id); }
  isOpen(b) { return OPEN.includes(b.status); }
  ofGuest(id) { return this.db.bookings.filter((b) => b.guestId === id).sort((a, b) => a.day - b.day || a.time - b.time); }
  ofRestaurant(id, day) {
    return this.db.bookings.filter((b) => b.restaurantId === id && b.day === day).sort((a, b) => a.time - b.time);
  }
  /** The other road that a driver can take. */
  otherRoad(b) {
    const start = STARTS[b.origin], place = RESTAURANTS.find((r) => r.id === b.restaurantId);
    return start.side === place.side ? { name: "the coast road", extra: 4 } : { name: BRIDGES.other.name, extra: start.extra };
  }
  /** Until when the table is kept. */
  limit(b) { return b.heldUntil ?? b.time + this.restaurant(b.restaurantId).grace; }
  delay(b) { return b.eta - b.time; }
  /** When the seats of a booking are free again. A hold moves the end of the meal too (UC-08). */
  freeAgain(b) { return b.time + MEAL + (b.heldFor ?? 0); }
  /** Seats that are free during a whole meal. Guests who have arrived still sit at their table. */
  seatsLeft(restaurantId, day, time, without, end = time + MEAL) {
    const there = this.db.bookings.filter((b) => b.restaurantId === restaurantId && b.day === day && b.id !== without
      && b.status !== "CANCELLED" && b.time < end && this.freeAgain(b) > time);
    const taken = (t) => there.filter((b) => b.time <= t && this.freeAgain(b) > t).reduce((sum, b) => sum + b.party, 0);
    // The number of guests only grows when somebody arrives, so these are the only moments to check.
    return this.restaurant(restaurantId).seats - Math.max(...[time, ...there.map((b) => Math.max(time, b.time))].map(taken));
  }
  slots(restaurantId, day) {
    return SLOTS.filter((t) => day > 0 || t > this.db.now).map((time) => ({ time, left: this.seatsLeft(restaurantId, day, time) }));
  }
  /** Free times within 30 minutes (UC-01, 3a). */
  near(restaurantId, day, time, party) {
    return this.slots(restaurantId, day).filter((s) => s.left >= party && Math.abs(s.time - time) <= 30).map((s) => s.time);
  }
  /** Later times that solve the delay: the table is still kept when the guest arrives. */
  helpfulTimes(b) {
    const { grace } = this.restaurant(b.restaurantId);
    return SLOTS.filter((t) => t > b.time && t + grace >= b.eta && this.seatsLeft(b.restaurantId, b.day, t, b.id) >= b.party);
  }
  /** The guest can ask for 15 or 30 minutes later (UC-06). */
  laterTimes(b) { return this.helpfulTimes(b).filter((t) => t - b.time <= 30 && !this.clash(b.guestId, b.day, t, b.id)); }
  /** Another table of the same guest during the same meal. */
  clash(guestId, day, time, without) {
    return this.db.bookings.find((b) => b.guestId === guestId && b.day === day && b.id !== without
      && b.status !== "CANCELLED" && Math.abs(b.time - time) < MEAL);
  }
  /** How many minutes longer the staff can hold a table: long enough for this guest, and the seats are not booked after it. */
  holds(b) {
    const { grace } = this.restaurant(b.restaurantId);
    return [15, 30].filter((m) => b.time + grace + m >= b.eta
      && this.seatsLeft(b.restaurantId, b.day, b.time, b.id, b.time + MEAL + m) >= b.party);
  }
  /** What the restaurant may see. This is the only place that decides it. */
  sharedEta(b) {
    if (b.status === "COMPLETED" || b.status === "CANCELLED") return null;
    // "Ask me": every delay needs its own yes. After that yes, the restaurant also sees when it gets better.
    const agreed = b.late ? b.late.answer === "YES" : b.agreed;
    return b.sharing === "AUTO_SHARE" || (b.sharing === "ASK_FIRST" && agreed) ? b.eta : null;
  }
  /** What waits for the staff: a delay that was shared, or a guest who asks for another time. */
  staffQuestion(b) {
    if (!this.isOpen(b) || b.proposal) return null;
    if (b.request) return "TIME";
    return b.late?.shared && b.late.handled !== "HOLD" ? "DELAY" : null;
  }
  guestQuestion(b) {
    if (!this.isOpen(b)) return null;
    if (b.proposal) return "PROPOSAL";
    if (b.offer?.state === "OPEN") return "ROUTE";
    if (b.late?.answer === "OPEN") return "SHARE";
    return null;
  }
  questions() {
    return this.db.bookings.filter((b) => !b.sample).map((b) => `${b.id}${this.guestQuestion(b) ?? ""}${this.staffQuestion(b) ?? ""}`).join();
  }

  /** Restaurants for a search text and a district, the nearest by car first. */
  search(text, district, origin) {
    const plain = (t) => t.toLocaleLowerCase("tr").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replaceAll("ı", "i");
    const words = plain(text).split(/\s+/).filter(Boolean);
    return RESTAURANTS
      .filter((r) => (!district || r.district === district)
        && words.every((w) => plain(`${r.name} ${r.area} ${r.district} ${r.food}`).includes(w)))
      .sort((a, b) => a[origin][0] - b[origin][0]);
  }

  // ---- Accounts ----
  signIn(email, password) {
    const user = this.db.users.find((u) => u.email === email.trim().toLowerCase() && u.password === password);
    if (!user) throw new RuleError("Wrong e-mail or password.");
    return user;
  }
  register(name, email, password) {
    email = email.trim().toLowerCase();
    if (this.db.users.some((u) => u.email === email)) throw new RuleError("This e-mail already has an account. Sign in instead.");
    const user = { id: `u-${this.db.next++}`, name: name.trim(), email, password, role: "GUEST", sharing: "ASK_FIRST" };
    this.db.users.push(user);
    return user;
  }

  // ---- UC-01, UC-02: book a table that is linked to a trip ----
  minutes(origin, restaurantId, mode) {
    return RESTAURANTS.find((r) => r.id === restaurantId)[origin][Object.keys(MODES).indexOf(mode)];
  }
  factor(b) { return b.mode === "DRIVE" && !b.otherRoad && b.day === 0 ? TRAFFIC[this.db.traffic][1] : 1; }
  /** Minutes with the traffic of now. Every screen shows this number. */
  travel(origin, restaurantId, mode, day = 0) { return Math.ceil(this.minutes(origin, restaurantId, mode) * this.factor({ mode, day })); }
  /** When a guest who books now sits down, at the earliest. Trips on another day can always start early enough. */
  earliest({ origin, restaurantId, mode, day }) { return day > 0 ? 0 : this.db.now + this.travel(origin, restaurantId, mode) + WALK_IN; }
  /** A booking that is late from the start helps nobody. */
  checkTrip(guest, plan) {
    const arrival = this.earliest(plan);
    if (arrival <= plan.time + this.restaurant(plan.restaurantId).grace) return;
    const times = this.slots(plan.restaurantId, plan.day)
      .filter((s) => s.time >= arrival && s.left >= plan.party && !this.clash(guest.id, plan.day, s.time)).map((s) => s.time).slice(0, 4);
    throw new RuleError(`You cannot be there at ${clock(plan.time)}. If you leave now, you arrive at ${clock(arrival)}. ${
      times.length ? "You can make these times:" : "Please try another day."}`, times);
  }
  checkClash(guest, day, time, without) {
    const other = this.clash(guest.id, day, time, without);
    if (other) throw new RuleError(`You already have a table at ${this.restaurant(other.restaurantId).name} at ${clock(other.time)}. Cancel it first, or choose a time at least ${MEAL} minutes before or after it.`);
  }
  checkSeats(restaurantId, day, time, party) {
    const left = this.seatsLeft(restaurantId, day, time);
    if (left >= party) return;
    const near = this.near(restaurantId, day, time, party);
    const why = left > 0 ? `${clock(time)} has only ${left} ${left === 1 ? "seat" : "seats"} left.` : `${clock(time)} is full.`;
    throw new RuleError(`${why} ${near.length ? "These times are free:" : "Please try another day."}`, near);
  }
  leaveAt(b) { return b.time - WALK_IN - Math.round(b.left * this.factor(b)); }
  book(guest, { restaurantId, day, time, party, origin, mode, sharing }) {
    this.checkClash(guest, day, time);
    this.checkSeats(restaurantId, day, time, party);
    this.checkTrip(guest, { restaurantId, day, time, party, origin, mode });
    return this.add(guest, { restaurantId, day, time, party, origin, mode, sharing });
  }
  add(guest, { restaurantId, day, time, party, origin, mode, sharing }, trip = {}) {
    const b = {
      id: `b-${this.db.next++}`, guestId: guest.id, guestName: guest.name, restaurantId, day, time, party, origin, mode, sharing,
      status: "CONFIRMED", left: this.minutes(origin, restaurantId, mode), walkIn: WALK_IN, departed: false, log: [], inbox: [],
    };
    b.total = b.left;
    Object.assign(b, trip);
    b.plannedLeave = this.leaveAt(b);
    this.db.bookings.push(b);
    this.log(b, `You booked with “${SHARING[sharing].label}”`);
    this.follow(b);
    return b;
  }
  cancel(b) {
    b.status = "CANCELLED";
    b.late = b.offer = b.request = b.proposal = null;
    this.tell(b, "You cancelled this booking.");
  }

  // ---- UC-03: follow the trip and find a delay ----
  depart(b) {
    b.departed = true;
    this.tell(b, "Trip started. We follow your arrival time.");
    this.follow(b);
  }
  /** One minute passes. */
  tick() {
    this.db.now++;
    for (const b of this.db.bookings) if (b.day === 0 && this.isOpen(b)) this.minute(b);
  }
  minute(b) {
    if (b.sample) {
      if (this.db.now >= b.eta) b.status = "COMPLETED";
      return;
    }
    if (b.departed) {
      if (b.left > 0) b.left = Math.max(0, b.left - 1 / this.factor(b));
      else b.walkIn--;
      if (b.walkIn <= 0) {
        b.eta = this.db.now;
        b.tooLate = b.eta > this.limit(b);
        b.status = "COMPLETED";
        b.late = b.offer = b.request = b.proposal = null;
        this.tell(b, b.tooLate ? `You have arrived, but the table was kept only until ${clock(this.limit(b))}. Ask the staff if it is still free.`
          : "You have arrived. Enjoy your meal!");
        return;
      }
    } else if (this.db.now >= this.leaveAt(b) && !b.reminded) {
      b.reminded = true;
      this.tell(b, `Time to leave. The trip takes about ${Math.round(b.left * this.factor(b))} min.`);
    }
    this.timeouts(b);
    this.follow(b);
  }
  timeouts(b) {
    const { now } = this.db;
    if (b.offer?.state === "OPEN" && now >= b.offer.until) b.offer.state = "EXPIRED";
    if (b.late?.answer === "OPEN" && now >= b.late.until) {
      b.late.answer = "NO";
      b.agreed = false;
      this.tell(b, "No answer, so the restaurant was not told.");
    }
    if (b.late?.shared && !b.late.handled && now >= b.late.staffUntil) {
      b.late.handled = "RULE";
      this.noAnswer(b);
    }
    if (b.request && now >= b.request.until) this.noAnswer(b);
    if (b.late && now > this.limit(b) && !b.overTold) {
      b.overTold = true;
      this.tell(b, "The waiting time is over, so the restaurant can give your table to somebody else.");
    }
  }
  noAnswer(b) {
    if (b.stuck) return; // say it once
    b.stuck = "NO_ANSWER";
    this.tell(b, `The restaurant has not answered. It keeps your table until ${clock(this.limit(b))}, and you arrive at ${clock(b.eta)}. Call them, or choose another table.`);
  }
  follow(b) {
    const start = b.departed || b.day > 0 ? this.db.now : Math.max(this.db.now, this.leaveAt(b));
    b.eta = b.day > 0 ? b.time : start + Math.ceil(b.left * this.factor(b)) + b.walkIn;
    if (b.day > 0) return;
    if (!b.departed && !b.reminded && Math.abs(this.leaveAt(b) - b.plannedLeave) >= STEP) {
      b.plannedLeave = this.leaveAt(b);
      this.tell(b, `Traffic has changed. Leave at ${clock(Math.max(this.db.now, b.plannedLeave))}.`);
    }
    if (b.eta <= this.limit(b)) return this.backOnTime(b);
    if (!b.late) {
      b.late = { eta: b.eta };
      b.status = "OVERDUE";
      this.tell(b, `You are running ${this.delay(b)} min late. New arrival time: ${clock(b.eta)}.`);
    } else if (Math.abs(b.eta - b.late.eta) >= STEP) {
      b.late.eta = b.eta;
      this.tell(b, `Your arrival time changed to ${clock(b.eta)}.`);
      if (b.late.shared) this.share(b);
    }
    this.offerRoute(b);
    if (b.offer?.state !== "OPEN" && b.late && !b.late.answer) this.decideSharing(b);
  }
  backOnTime(b) {
    if (!b.late) return;
    if (b.late.shared) this.log(b, `Restaurant sees that you arrive at ${clock(b.eta)}, in time`);
    b.late = b.stuck = null;
    if (b.status === "OVERDUE") {
      b.status = "CONFIRMED";
      this.tell(b, `Good news: you arrive at ${clock(b.eta)}, in time for your table.`);
    }
  }

  // ---- UC-04, UC-05: share a delay only with permission ----
  decideSharing(b) {
    if (b.sharing === "AUTO_SHARE") {
      b.late.answer = "YES";
      this.share(b);
    } else if (b.sharing === "ASK_FIRST") {
      b.late.answer = "OPEN";
      b.late.until = this.db.now + GUEST_ANSWER;
    } else {
      b.late.answer = "NO";
    }
  }
  share(b) {
    // A new alert for the staff, also if they answered an earlier, shorter delay.
    Object.assign(b.late, { shared: true, handled: null, staffUntil: this.db.now + STAFF_ANSWER });
    this.log(b, `Restaurant sees: arriving ${clock(b.eta)}, ${this.delay(b)} min late`);
  }
  answerSharing(b, yes) {
    if (b.late?.answer !== "OPEN") return;
    b.late.answer = yes ? "YES" : "NO";
    b.agreed = yes;
    if (yes) this.share(b);
    else this.log(b, "You chose not to tell the restaurant");
  }
  setSharing(b, sharing) {
    if (b.sharing === sharing) return;
    const seen = this.sharedEta(b) !== null;
    b.sharing = sharing;
    b.agreed = false;
    this.log(b, `You switched to “${SHARING[sharing].label}”`);
    if (b.late) {
      b.late.answer = b.late.shared = null;
      this.follow(b);
    }
    if (seen && this.sharedEta(b) === null) this.log(b, "Restaurant no longer sees your arrival time");
  }

  // ---- UC-06: a faster route or another time ----
  offerRoute(b) {
    const road = this.otherRoad(b);
    if (!b.departed || b.mode !== "DRIVE" || b.otherRoad || b.offer || b.left < 10) return;
    const eta = this.db.now + Math.ceil(b.left + road.extra) + b.walkIn;
    if (b.eta - eta < STEP) return;
    b.offer = { state: "OPEN", over: road.name, eta, until: this.db.now + GUEST_ANSWER };
  }
  answerRoute(b, yes) {
    if (b.offer?.state !== "OPEN") return;
    b.offer.state = yes ? "TAKEN" : "DECLINED";
    if (yes) {
      b.otherRoad = b.offer.over;
      b.left += this.otherRoad(b).extra;
      this.tell(b, `New route over ${b.otherRoad}.`);
    }
    this.follow(b);
  }
  canAskLater(b) { return Boolean(b.late) && !b.request && !b.proposal && !this.guestQuestion(b) && this.laterTimes(b).length > 0; }
  askLater(b, time) {
    b.request = { time, until: this.db.now + STAFF_ANSWER };
    this.log(b, `Restaurant sees: you ask for ${clock(time)}`);
  }
  answerRequest(b, yes) {
    const { time } = b.request;
    b.request = null;
    if (!yes) {
      b.stuck = "REFUSED";
      return this.tell(b, `The restaurant cannot offer ${clock(time)}. Your booking stays at ${clock(b.time)}.`);
    }
    this.move(b, time);
    this.tell(b, `The restaurant agreed. Your table is now at ${clock(time)}.`);
  }
  answerProposal(b, yes) {
    const { time } = b.proposal;
    if (yes) this.checkClash({ id: b.guestId }, b.day, time, b.id);
    b.proposal = null;
    if (!yes) {
      if (b.late) Object.assign(b.late, { handled: null, staffUntil: this.db.now + STAFF_ANSWER });
      return this.log(b, `You kept ${clock(b.time)}`);
    }
    this.move(b, time);
    this.tell(b, `Your table is now at ${clock(time)}.`);
  }
  move(b, time) {
    if (this.seatsLeft(b.restaurantId, b.day, time, b.id) < b.party) throw new RuleError(`${clock(time)} is full now.`);
    Object.assign(b, { time, status: "RESCHEDULED", heldUntil: null, heldFor: 0, late: null, stuck: null, overTold: false });
    this.follow(b);
  }

  // ---- When nobody agrees to keep the table ----
  /** The guest is late and has no table for sure. Driving there may be for nothing, so offer something else. */
  needsPlan(b) {
    if (!this.isOpen(b) || !b.late || b.day > 0 || this.guestQuestion(b)) return false;
    return Boolean(b.stuck) || (b.late.answer === "NO" && !b.request) || this.db.now > this.limit(b);
  }
  /** Up to three restaurants close to the first one, with a table at a time that the guest can reach. */
  nearby(b) {
    const first = RESTAURANTS.find((r) => r.id === b.restaurantId);
    return RESTAURANTS
      .filter((r) => r.id !== first.id && r.side === first.side && this.minutes(b.origin, r.id, b.mode) <= 90)
      .map((r) => {
        const extra = Math.ceil(Math.hypot(r.x - first.x, r.y - first.y) / PER_MINUTE[b.mode]);
        const arrival = b.departed ? this.db.now + Math.ceil((b.left + extra) * this.factor(b)) + WALK_IN : this.earliest({ ...b, restaurantId: r.id });
        const slot = this.slots(r.id, b.day).find((s) => s.time >= arrival && s.left >= b.party && !this.clash(b.guestId, b.day, s.time, b.id));
        return { id: r.id, extra, arrival, time: slot?.time };
      })
      .filter((o) => o.time !== undefined && o.extra <= 30)
      .sort((a, c) => a.time - c.time || a.arrival - c.arrival)
      .slice(0, 3);
  }
  /** Cancels the booking and takes a table at a restaurant from nearby(). The trip goes on from where the guest is. */
  switchTo(b, restaurantId, time) {
    const other = this.nearby(b).find((o) => o.id === restaurantId && o.time === time);
    if (!other) throw new RuleError("This table is not free any more. Please choose another one.");
    const { name } = this.restaurant(restaurantId);
    b.status = "CANCELLED";
    b.late = b.offer = b.request = b.proposal = b.stuck = null;
    this.tell(b, `You cancelled this booking and took a table at ${name}.`);
    const trip = b.departed ? { departed: true, reminded: true, left: b.left + other.extra, total: b.total + other.extra, otherRoad: b.otherRoad } : {};
    const next = this.add(this.user(b.guestId), { ...b, restaurantId, time }, trip);
    this.tell(next, `You have a table at ${name} at ${clock(time)}. You arrive at ${clock(next.eta)}.`);
    return next;
  }
  /** What the restaurant said on the phone. A yes is the same hold that the staff can give in the app. */
  called(b, kept) {
    this.log(b, `You told the restaurant on the phone that you arrive at ${clock(b.eta)}`);
    if (kept) return this.hold(b, this.holds(b)[0]);
    b.stuck = "REFUSED";
    b.phoned = true;
    this.tell(b, "The restaurant said on the phone that it cannot keep your table.");
  }

  // ---- UC-07, UC-08: the restaurant answers ----
  hold(b, minutes) {
    if (!this.holds(b).includes(minutes)) throw new RuleError(`${minutes} more minutes are not possible for this table now.`);
    b.heldFor = minutes;
    b.heldUntil = b.time + this.restaurant(b.restaurantId).grace + minutes;
    b.status = "DELAY_HOLD";
    b.request = b.stuck = null;
    b.overTold = false;
    b.late.handled = "HOLD";
    this.tell(b, `Your table is held ${minutes} min longer, until ${clock(b.heldUntil)}.`);
    this.follow(b);
  }
  propose(b, time) {
    b.proposal = { time };
    b.stuck = null;
    this.tell(b, `The restaurant offers you a table at ${clock(time)}.`);
  }
  canRelease(b) { return b.day === 0 && this.isOpen(b) && this.db.now > this.limit(b); }
  release(b) {
    if (!this.canRelease(b)) throw new RuleError(`You can release this table after ${clock(this.limit(b))}.`);
    b.status = "CANCELLED";
    b.released = true;
    b.late = b.offer = b.request = b.proposal = null;
    this.tell(b, "The restaurant released your table because the waiting time is over.");
  }
  setRules(restaurant, seats, grace) {
    Object.assign(restaurant, { seats, grace });
    for (const b of this.db.bookings) if (b.restaurantId === restaurant.id && !b.sample && this.isOpen(b)) this.follow(b);
  }

  setTraffic(traffic) {
    this.db.traffic = traffic;
    for (const b of this.db.bookings) if (b.day === 0 && !b.sample && this.isOpen(b)) this.follow(b);
  }
  /** Lets time pass, and stops as soon as somebody has a new question to answer. */
  advance(minutes) {
    const before = this.questions();
    for (let i = 0; i < minutes && this.questions() === before; i++) this.tick();
  }

  tell(b, text) { b.inbox.unshift({ time: this.db.now, text }); }
  log(b, text) { b.log.unshift({ time: this.db.now, text }); }
}

const SHARING = {
  AUTO_SHARE: { label: "Share", hint: "The restaurant sees your arrival time for this booking." },
  ASK_FIRST: { label: "Ask me", hint: "If you run late, we ask you before we tell the restaurant." },
  PRIVATE: { label: "Private", hint: "Only you see your arrival time." },
};
