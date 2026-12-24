"""Runs FlowSync inside a web page, for the version on GitHub Pages.

Pyodide runs this Python code in the visitor's browser. The page then calls
`request` instead of a server, so the API, the rules and the database are the
same as in the normal version. Every visitor has a private copy that is gone
when the page closes. A web page has no threads, so work that FastAPI gives
to a thread runs directly."""

import asyncio
import json
import os
import tempfile
import time

import anyio.to_thread

from .main import create_app
from .osm import OsmMapsAdapter, RememberedRoutes
from .platform import Platform
from .routing import RouteUnavailable


async def _run_directly(func, *args, **_):
    return func(*args)


def _wait(seconds: float):
    """In Pyodide, time.sleep lets other tasks run in the middle of our code.
    They could then wait for ever for a lock that the sleeping code holds."""
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        pass


anyio.to_thread.run_sync = _run_directly
asyncio.to_thread = _run_directly
time.sleep = _wait


def browser_get_json(url: str):
    """A request from a web worker, which may wait for the answer. The browser
    adds the address of the page, so the maps server knows who is asking."""
    from js import XMLHttpRequest

    call = XMLHttpRequest.new()
    try:
        call.open("GET", url, False)
        call.timeout = 4000
        call.send()
        return call.status, json.loads(call.responseText)
    except Exception:  # a JavaScript network error or an answer that is not JSON
        raise RouteUnavailable from None


class Server:
    def __init__(self, on_change, real_maps: bool = True):
        self.on_change = on_change
        maps = RememberedRoutes(OsmMapsAdapter(get_json=browser_get_json)) if real_maps else None
        self.platform = Platform(os.path.join(tempfile.gettempdir(), "flowsync.db"), maps=maps)
        self.app = create_app(self.platform)
        self.tasks = [asyncio.ensure_future(self.platform.run_worker()), asyncio.ensure_future(self._watch())]

    async def _watch(self):
        """Does the job of /api/v1/live."""
        seen = self.platform.version
        while True:
            if self.platform.version != seen:
                seen = self.platform.version
                self.on_change()
            await asyncio.sleep(0.1)

    async def request(self, method: str, path: str, token: str | None, body: str | None) -> str:
        path, _, query = path.partition("?")
        headers = [(b"host", b"flowsync"), (b"content-type", b"application/json")]
        if token:
            headers.append((b"authorization", f"Bearer {token}".encode()))
        scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": method,
                 "scheme": "https", "path": path, "raw_path": path.encode(), "query_string": query.encode(),
                 "root_path": "", "headers": headers, "client": None, "server": None}
        sent, status, chunks = False, 500, []

        async def receive():
            nonlocal sent
            if sent:
                await asyncio.Event().wait()  # the page never disconnects
            sent = True
            return {"type": "http.request", "body": (body or "").encode(), "more_body": False}

        async def send(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
            elif message["type"] == "http.response.body":
                chunks.append(message.get("body", b""))

        await self.app(scope, receive, send)
        return json.dumps({"status": status, "body": json.loads(b"".join(chunks) or b"null")})
