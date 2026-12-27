"""The trial on the first page: one late dinner that anybody can follow without
an account. It starts just before the guest has to leave, moves the clock and
the traffic by itself, and waits when a person has to answer. If only one side
is open, the trial plays the other side."""

from datetime import timedelta

from .models import ACTIVE, Reservation, User
from .monitoring import latest_plan, open_delay, time_requests

START, VENUE, SLOT = "41.1050,29.0250", "b-moda", "2000"
TRAFFIC_AFTER = timedelta(minutes=3)
STAFF_THINKS = timedelta(minutes=2)
SLOW, FAST = 30, 120  # simulated seconds per real second


class Trial:
    def __init__(self, platform):
        self.p = platform
        self.people: set[str] = set()  # the sides that a visitor plays: guest, staff
        self.done = False
        self.speed = SLOW
        self.departed_at = None

    def _user(self, role: str) -> User:
        with self.p.session() as s:
            return s.get(User, f"u-{role}")

    def begin(self):
        self.p.monitoring.suggest_routes = False  # one question is enough for a first look
        res, eta = self.p.reservations.book_table(self._user("guest"), VENUE, f"s-moda-{SLOT}", 4, START, "DRIVE",
                                                  "ASK_FIRST")
        self.reservation_id = res.reservation_id
        for _ in range(240):
            with self.p.session() as s:
                if self.p.clock.now >= latest_plan(s, self.reservation_id).recommended_departure - timedelta(minutes=1):
                    return
            self.p.step()

    def act(self):
        """After each step of the clock, and after each answer."""
        now, act = self.p.clock.now, None
        with self.p.session() as s:
            res = s.get(Reservation, self.reservation_id)
            if res.status not in ACTIVE:
                self.done = True
                return
            phone = self.p.phones.get(self.reservation_id)
            if phone.departed and self.departed_at is None:
                self.departed_at = now
            if self.departed_at and now >= self.departed_at + TRAFFIC_AFTER:
                self.p.world.traffic = "HEAVY"
            delay = open_delay(s, self.reservation_id)
            asked, offered = time_requests(s, res), self.p.reservations.open_proposals(s, res)
            alone = {"guest", "staff"} - self.people
            if "guest" in alone and offered:
                act = lambda: self.p.reservations.answer_proposal(self._user("guest"), res.reservation_id, True)
            elif "guest" in alone and delay and delay.consent_state == "PENDING":
                act = lambda: self.p.reservations.decide_consent(self._user("guest"), delay.delay_id, True)
            elif "staff" in alone and asked:
                act = lambda: self._staff("ACCEPT_TIME")
            elif "staff" in alone and delay and delay.venue_alerted_at and now >= delay.venue_alerted_at + STAFF_THINKS:
                act = lambda: self._staff("HOLD_30")
            # Somebody has to answer, so the clock waits for them.
            waits = bool(offered) and "guest" in self.people or bool(asked) and "staff" in self.people
            if delay and delay.consent_state == "PENDING" and "guest" in self.people:
                waits = True
            if delay and delay.venue_alerted_at and not offered and "staff" in self.people:
                waits = True
            answered = res.status in ("DELAY_HOLD", "RESCHEDULED") or delay and delay.consent_state in ("DECLINED", "EXPIRED")
            self.speed = 0 if waits else FAST if answered else SLOW
        if act:
            act()

    def _staff(self, action: str):
        self.p.reservations.staff_action(self._user("staff"), self.reservation_id, action, None)
