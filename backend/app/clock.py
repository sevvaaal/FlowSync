"""Simulated clock. Every deadline in FlowSync (60 s polling, 90 s retries,
3 min consent prompt, 5 min staff response) is measured on this clock, so a
two-hour evening can be shown in a few minutes and tested without waiting."""

from datetime import date, datetime, timedelta

STEP = timedelta(seconds=30)


class SimClock:
    def __init__(self, start: datetime):
        self.now = start

    def advance(self) -> datetime:
        self.now += STEP
        return self.now


def hhmm(value: datetime | None) -> str | None:
    return value.strftime("%H:%M") if value else None


def day_name(day: date) -> str:
    return f"{day:%a} {day.day} {day:%b}"


def when(value: datetime, now: datetime) -> str:
    """The time, with the day if it is not today."""
    return hhmm(value) if value.date() == now.date() else f"{day_name(value)} {hhmm(value)}"
