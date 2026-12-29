"""The pretend orchestrator must be as strict as the real one, or the app is tested against a dream."""

import json
import threading
import urllib.error
import urllib.request
from collections.abc import Iterator
from pathlib import Path

import pytest

from orchestrator_app.door import Door
from orchestrator_app.pretend import Pretend, UnknownError

WEB = Path(__file__).parents[1] / "web"
KEY = "0123456789abcdef" * 2


@pytest.fixture
def door() -> Iterator[Door]:
    door = Door(WEB, Pretend(WEB / "demo", speed=50))
    threading.Thread(target=door.serve_forever, args=(0.02,), daemon=True).start()
    yield door
    door.shutdown()
    door.server_close()


def call(door: Door, path: str, body: bytes | None = None, **headers: str | None):
    host = f"127.0.0.1:{door.port}"
    given = {
        "Origin": f"http://{host}",
        "X-Orchestrator": "1",
        "Content-Type": "application/json",
        **{k.replace("_", "-"): v for k, v in headers.items()},
    }
    request = urllib.request.Request(
        f"http://{host}{path}", body, {k: v for k, v in given.items() if v is not None}
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as answer:
            return answer.status, answer.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()


def finished(door: Door, turn_id: str) -> dict:
    turn = door.pretend.view(turn_id)
    while turn["state"] not in ("done", "confirm", "stopped") or not turn["sounds_complete"]:
        turn = door.pretend.view(turn_id, turn["version"], 5)
    return turn


SAY = json.dumps({"text": "What is on today?", "session": "s", "speak": True}).encode()


@pytest.mark.parametrize(
    "headers",
    [
        {"Origin": None},
        {"Origin": "https://evil.example"},
        {"X_Orchestrator": None},
        {"Content_Type": "text/plain"},
        {"Host": "evil.example"},
    ],
)
def test_strangers_are_refused(door, headers):
    status, _ = call(door, "/api/say", SAY, **headers)
    assert status in (403, 415)
    assert door.pretend.received.typed == []


def test_a_turn_from_words_to_sound(door):
    status, body = call(door, f"/api/say?key={KEY}", SAY)
    assert status == 201
    turn = finished(door, json.loads(body)["id"])
    assert [sound["n"] for sound in turn["sounds"]] == [0, 1]
    status, wav = call(door, f"/api/turns/{turn['id']}/sounds/1")
    assert (status, wav[:4]) == (200, b"RIFF")
    assert call(door, f"/api/turns/{turn['id']}/sounds/9")[0] == 404


def test_the_same_key_is_the_same_turn(door):
    ids = {json.loads(call(door, f"/api/say?key={KEY}", SAY)[1])["id"] for _ in range(3)}
    assert len(ids) == 1
    assert len(door.pretend.received.typed) == 1


def test_a_question_is_answered_once():
    pretend = Pretend(WEB / "demo", speed=1000)
    turn = pretend.say("Unlock the front door")
    while turn["state"] != "confirm":
        turn = pretend.view(turn["id"], turn["version"], 5)
    pretend.confirm(turn["id"], turn["confirm"]["id"], True)
    with pytest.raises(UnknownError):
        pretend.confirm(turn["id"], turn["confirm"]["id"], True)


def test_files_outside_the_app_are_not_served(door):
    for path in ("/../pyproject.toml", "/%2e%2e/pyproject.toml", "/nothing.js"):
        assert call(door, path)[0] == 404


def test_every_sentence_of_the_script_has_its_sound():
    script = json.loads((WEB / "demo" / "script.json").read_text("utf-8"))
    said = [
        text
        for turn in script["turns"]
        for text in (
            *turn["sentences"],
            *turn.get("yes", []),
            *turn.get("no", []),
            *turn.get("result", {}).get("sentences", []),
        )
    ]
    assert set(said) == set(script["sounds"])
    assert all((WEB / "demo" / "sounds" / sound["file"]).is_file() for sound in script["sounds"].values())
