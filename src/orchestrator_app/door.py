"""The pretend orchestrator on a port of this machine, as strict as the real one about hosts, headers and types."""

import json
import re
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, unquote, urlsplit

from orchestrator_app.pretend import Pretend, UnknownError

TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".png": "image/png",
    ".woff2": "font/woff2",
    ".wav": "audio/wav",
    ".txt": "text/plain; charset=utf-8",
}
SECURITY = {
    "Content-Security-Policy": "default-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; "
    "form-action 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-cache",
}
FACE = b"export const confirmOwner = () => new Promise((done) => { globalThis.showFace = done; });"
"""In place of front-door's confirm.js: a test answers with showFace(true) or showFace(false)."""
MOST_BYTES = 30_000_000
_TURN = re.compile(r"/api/(turns|jobs|news)/([0-9a-f-]+)(?:/(confirm|stop|played|claim)|/sounds/([0-9]+))?")


class RefusedError(Exception):
    """This request is not answered; the status and why."""

    def __init__(self, status: int, why: str) -> None:
        super().__init__(why)
        self.status = status


class Door(ThreadingHTTPServer):
    """Serves `web` and the pretend orchestrator on 127.0.0.1. Port 0 takes a free one."""

    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, web: Path, pretend: Pretend, port: int = 0) -> None:
        super().__init__(("127.0.0.1", port), _Handler)
        self.web = web.resolve()
        self.pretend = pretend
        self.delay_seconds = 0.0
        """How long every answer is held back: the way from a phone on mobile data."""
        self.wants_login = False
        self.wants_face = False
        """Whether a yes is refused until the owner has shown his face."""
        """Answer like the login in front of the real one: 401 to everything, with its page for addresses of pages."""
        self.lose_next_answer = False
        """Take the next speech but hang up before answering, as when the connection breaks at the worst moment."""

    @property
    def port(self) -> int:
        """The port it listens on."""
        return int(self.server_address[1])

    def handle_error(self, request: Any, client_address: Any) -> None:
        """A browser that goes away in the middle is not an error."""


class _Handler(BaseHTTPRequestHandler):
    server: Door

    def log_message(self, format: str, *args: Any) -> None:
        """Quiet: tests make thousands of requests."""

    def do_GET(self) -> None:
        self._answer(self._get)

    def do_POST(self) -> None:
        self._answer(self._post)

    def _answer(self, how: Any) -> None:
        time.sleep(self.server.delay_seconds)
        try:
            if self.headers.get("Host") not in (
                f"127.0.0.1:{self.server.port}",
                f"localhost:{self.server.port}",
            ):
                raise RefusedError(403, "this host name is not allowed")
            if self.server.wants_login:
                self._login(urlsplit(self.path).path)
                return
            how(urlsplit(self.path))
        except RefusedError as error:
            self._json({"error": str(error)}, error.status)
        except UnknownError as error:
            self._json({"error": str(error)}, 404)

    def _login(self, path: str) -> None:
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if self.command == "POST" or path == "/health" or path.startswith("/api/"):
            self._json({"error": "Please log in again."}, 401)
        else:
            self._send(401, TYPES[".html"], b"<!doctype html><title>Login</title><p>Please log in")

    def _get(self, url: Any) -> None:
        pretend = self.server.pretend
        query = dict(parse_qsl(url.query))
        after, wait = int(query.get("after", 0)), min(float(query.get("wait", 0)), 20.0)
        found = _TURN.fullmatch(url.path)
        if found and found[4] is not None:
            self._send(200, "audio/wav", pretend.sound(found[2], int(found[4]), wait))
        elif found:
            self._json(pretend.view(found[2], after, wait))
        elif url.path == "/api/news":
            self._json(pretend.news(after, wait))
        elif url.path == "/api/agents":
            self._json(pretend.crew(after, wait if "after" in query else 0))
        elif url.path == "/front-door/confirm.js":
            self._send(200, TYPES[".js"], FACE)
        elif url.path == "/health":
            self._json({"ok": True, "remembers_keys": pretend.remembers_keys})
        else:
            self._file(url.path)

    def _file(self, path: str) -> None:
        file = (self.server.web / (unquote(path).lstrip("/") or "index.html")).resolve()
        if not file.is_relative_to(self.server.web) or not file.is_file():
            raise RefusedError(404, "there is nothing at this address")
        self._send(200, TYPES.get(file.suffix, "application/octet-stream"), file.read_bytes())

    def _post(self, url: Any) -> None:
        body = self._checked_body(url.path == "/api/hear")
        pretend = self.server.pretend
        if url.path == "/api/hear":
            turn = pretend.hear(body, dict(parse_qsl(url.query)))
            if self.server.lose_next_answer:
                self.server.lose_next_answer = False
                self.close_connection = True
                return
            self._json(turn, 201)
            return
        given = json.loads(body)
        if url.path == "/api/say":
            query = dict(parse_qsl(url.query))
            self._json(pretend.say(given["text"], query.get("key", ""), query.get("agent", "")), 201)
            return
        if url.path == "/api/wake":
            pretend.received.woken += 1
            self._json({})
            return
        found = _TURN.fullmatch(url.path)
        if not found or not found[3]:
            raise RefusedError(404, "nothing is taken at this address")
        turn_id = pretend.news_id(int(found[2])) if found[1] == "news" else found[2]
        self._act(found[3], turn_id, found[2], given)

    def _act(self, what: str, turn_id: str, number: str, given: dict[str, Any]) -> None:
        pretend = self.server.pretend
        if what == "confirm" and given["yes"] and self.server.wants_face:
            self._json({"error": "This needs Face ID.", "login": "home"}, 403)
        elif what == "confirm":
            self._json(pretend.confirm(turn_id, given["id"], given["yes"]))
        elif what == "stop":
            self._json(pretend.stop(turn_id))
        elif what == "played":
            pretend.played(turn_id, given["n"], given["event"])
            self._json({})
        else:
            mine = pretend.claim(int(number), given["device"])
            self._json({"claimed": mine}, 200 if mine else 409)

    def _checked_body(self, is_speech: bool) -> bytes:
        size = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(min(size, MOST_BYTES))
        if self.headers.get("Origin") != f"http://{self.headers.get('Host')}":
            raise RefusedError(403, "the Origin is not this service")
        if self.headers.get("X-Orchestrator") != "1":
            raise RefusedError(403, "the header X-Orchestrator is missing")
        if self.headers.get("Content-Type") != ("audio/wav" if is_speech else "application/json"):
            raise RefusedError(415, "the type of the body is wrong")
        return body

    def _json(self, value: Any, status: int = 200) -> None:
        self._send(status, "application/json; charset=utf-8", json.dumps(value).encode())

    def _send(self, status: int, kind: str, body: bytes) -> None:
        self.send_response(status)
        if self.server.wants_login:
            self.send_header("X-Front-Door", "login")
        elif self.server.wants_face:
            self.send_header("X-Front-Door", "confirm" if status == 403 else "in")
        for name, text in {**SECURITY, "Content-Type": kind, "Content-Length": str(len(body))}.items():
            self.send_header(name, text)
        self.end_headers()
        self.wfile.write(body)
