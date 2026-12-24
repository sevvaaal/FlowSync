from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.platform import Platform

MASLAK = "41.1050,29.0250"  # about 40 minutes by car from the demo restaurant


class Demo:
    """A guest and a staff member using the real HTTP API on the simulated clock."""

    def __init__(self, client: TestClient, platform: Platform):
        self.client, self.platform = client, platform
        self.tokens = {r: client.post(f"/api/v1/demo/session/{r}").json()["token"] for r in ("guest", "staff")}

    def call(self, role, method, path, **body):
        headers = {"Authorization": f"Bearer {self.tokens[role]}"} if role else {}
        return self.client.request(method, f"/api/v1{path}", headers=headers, json=body or None)

    def book(self, sharing="AUTO_SHARE", slot="2000", origin=MASLAK, mode="DRIVE", party=4):
        return self.call("guest", "POST", "/reservations", businessId="b-moda", slotId=f"s-moda-{slot}",
                         partySize=party, origin=origin, transportMode=mode, sharingMode=sharing)

    def booked(self, sharing="AUTO_SHARE", **kw) -> str:
        response = self.book(sharing, **kw)
        assert response.status_code == 201, response.text
        return response.json()["reservationId"]

    def guest(self, rid):
        return self.call("guest", "GET", f"/reservations/{rid}").json()

    def board(self, rid, date=None):
        path = "/businesses/b-moda/dashboard" + (f"?date={date}" if date else "")
        return next((b for b in self.call("staff", "GET", path).json()["bookings"] if b["id"] == rid), None)

    def minutes(self, n):
        for _ in range(round(n * 2)):
            self.platform.step()

    def until(self, check, limit=180):
        for _ in range(limit * 2):
            if check():
                return
            self.platform.step()
        raise AssertionError("this never happened")

    def drive_into_jam(self, rid, jam="JAM"):
        """Let the guest leave on time, then make them late."""
        self.until(lambda: self.guest(rid)["departed"])
        self.minutes(5)
        self.platform.world.traffic = jam
        self.until(lambda: self.guest(rid)["status"] == "OVERDUE")


@pytest.fixture
def demo(tmp_path):
    platform = Platform(str(tmp_path / "test.db"), start=datetime(2026, 12, 18, 18, 45))
    return Demo(TestClient(create_app(platform)), platform)
