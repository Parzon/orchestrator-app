"""A pretend orchestrator: the same turns as the real one makes, from a script of invented exchanges.

For tests and for looking at the app without any model. It understands nothing: speech takes the next exchange of the
script, typed words the one with the most words in common. `Pretend` knows no HTTP; `door` puts it on a port.
"""

import json
import re
import threading
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any


def _iso(moment: datetime) -> str:
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


LISTENING = ("mhm", "okay", "right", "yeah")
"""Words that say "I am listening". Over an answer they are not meant for anybody."""


def _event(turn: dict[str, Any]) -> str:
    """What the page shows or makes a sound for, as the real orchestrator names it."""
    state = turn["state"]
    if state in ("done", "failed", "stopped"):
        return str(turn.get("ended_as") or state)
    if state == "confirm":
        return "asking"
    return "answering" if turn["text"] else "working" if state == "working" else "sent"


class UnknownError(Exception):
    """There is no such turn, sound or question."""


@dataclass
class Received:
    """Everything the app has sent, for tests to look at."""

    speech: list[tuple[bytes, dict[str, str]]] = field(default_factory=list)
    typed: list[str] = field(default_factory=list)
    addressed: list[str] = field(default_factory=list)
    """The agents that words were sent to directly."""
    played: list[tuple[str, int, str]] = field(default_factory=list)
    woken: int = 0
    confirmed: list[tuple[str, bool]] = field(default_factory=list)
    stopped: list[str] = field(default_factory=list)


class Pretend:
    """The turns and their life. Safe to use from several threads. `speed` 10 makes everything ten times as fast."""

    def __init__(self, folder: Path, speed: float = 1.0, sleep: Callable[[float], None] = time.sleep) -> None:
        self._folder = folder
        self._script: dict[str, Any] = json.loads((folder / "script.json").read_text("utf-8"))
        self._sleep = lambda seconds: sleep(seconds / speed)
        self._turns: dict[str, dict[str, Any]] = {}
        self._parts: dict[str, dict[str, Any]] = {}
        self._results: list[dict[str, Any]] = []
        self._claims: dict[int, str] = {}
        self._keys: dict[str, str] = {}
        self._version = 1
        self.remembers_keys = True
        self._changed = threading.Condition(threading.RLock())
        self.received = Received()
        self.next_heard: list[str] = []
        """What the next recordings are understood as; "" stands for a recording without words."""

    def crew(self, after: int = 0, wait: float = 0.0) -> dict[str, Any]:
        """The page of agents as /api/agents gives it: the invented state of the script, and what runs here now."""
        with self._changed:
            self._changed.wait_for(lambda: self._version > after, timeout=wait)
            now = datetime.now(UTC)
            busy = {
                step["agent"]: step["activity"]
                for turn in self._turns.values()
                if turn["state"] == "working"
                for step in turn["steps"]
                if step["state"] == "working"
            }
            agents, doing = [], []
            for given in self._script["agents"]:
                agent = {
                    key: value
                    for key, value in given.items()
                    if key not in ("doing", "minutes", "minutes_ago", "result")
                }
                if "result" in given:
                    at = _iso(now - timedelta(minutes=given["minutes_ago"]))
                    agent |= {
                        "last_at": at,
                        "results": [{"turn": "20261229-090000-0000000a", "at": at, **given["result"]}],
                    }
                if agent["id"] in busy:
                    doing.append({"agent": agent["id"], "text": busy[agent["id"]], "since": _iso(now)})
                elif "doing" in given:
                    since = _iso(now - timedelta(minutes=given["minutes"]))
                    doing.append({"agent": agent["id"], "text": given["doing"], "since": since})
                agents.append(agent)
            return {
                "agents": agents,
                "now": doing,
                "version": self._version,
                "captain": self._script["captain"],
                "overall": self._script["overall"],
            }

    def hear(self, sound: bytes, query: Mapping[str, str]) -> dict[str, Any]:
        """Speech has arrived. The words come a little later, as with the real one."""
        with self._changed:
            if (known := self._known(query.get("key", ""))) is not None:
                return known
            heard = self.next_heard.pop(0) if self.next_heard else None
            parts = self._script["turns"]
            part = parts[len(self.received.speech) % len(parts)] if heard is None else self._best(heard)
            self.received.speech.append((sound, dict(query)))
            self.received.addressed.extend([query["agent"]] if query.get("agent") else [])
            turn = self._begin(state="hearing")
            self._keys[query.get("key", "")] = turn["id"]
        words = part["heard"] if heard is None else heard
        self._in_background(lambda: self._understand(turn, words, part, query))
        return self.view(turn["id"])

    def say(self, text: str, key: str = "", agent: str = "") -> dict[str, Any]:
        """Typed words have arrived."""
        with self._changed:
            if (known := self._known(key)) is not None:
                return known
            self.received.typed.append(text)
            self.received.addressed.extend([agent] if agent else [])
            turn = self._begin(heard=text)
            self._keys[key] = turn["id"]
        self._in_background(lambda: self._play(turn, self._best(text)))
        return self.view(turn["id"])

    def view(self, turn_id: str, after: int = -1, wait: float = 0.0) -> dict[str, Any]:
        """The turn once it is newer than `after`, or as it is when the time is over. Raises UnknownError."""
        with self._changed:
            if turn_id not in self._turns:
                raise UnknownError("there is no turn with this id")
            turn = self._turns[turn_id]
            self._changed.wait_for(lambda: turn["version"] > after, timeout=wait)
            return json.loads(json.dumps({**turn, "event": _event(turn)}))  # type: ignore[no-any-return]

    def sound(self, turn_id: str, number: int, wait: float = 0.0) -> bytes:
        """The WAV file of one sentence, as soon as it is there. Raises UnknownError when it does not come in time."""
        self.view(turn_id)
        with self._changed:
            turn = self._turns[turn_id]
            self._changed.wait_for(
                lambda: number < len(turn["sounds"]) or turn["sounds_complete"], timeout=wait
            )
            sounds = list(turn["sounds"])
        if number >= len(sounds):
            raise UnknownError("there is no sound with this number")
        return (self._folder / "sounds" / self._script["sounds"][sounds[number]["text"]]["file"]).read_bytes()

    def confirm(self, turn_id: str, question: str, yes: bool) -> dict[str, Any]:
        """The owner has pressed yes or no. Raises UnknownError when that question is not open."""
        with self._changed:
            turn = self._turns.get(turn_id)
            if turn is None or not turn["confirm"] or turn["confirm"]["id"] != question:
                raise UnknownError("this question is not open any more")
            self.received.confirmed.append((turn_id, yes))
            state = "done" if yes else "stopped"
            steps = [{**step, "state": state} for step in turn["steps"]]
            self._change(turn, state="working", confirm=None, text="", steps=steps, sounds_complete=False)
        part = self._parts[turn_id]
        self._in_background(lambda: self._speak(turn, part["yes" if yes else "no"], state="done"))
        return self.view(turn_id)

    def stop(self, turn_id: str) -> dict[str, Any]:
        """End a turn or a job."""
        with self._changed:
            self.received.stopped.append(turn_id)
            self._change(self._turns[turn_id], state="stopped", sounds_complete=True, steps=[])
        return self.view(turn_id)

    def played(self, turn_id: str, number: int, event: str) -> None:
        """A device has begun or ended a sound."""
        with self._changed:
            self.received.played.append((turn_id, number, event))
            self._results = [turn for turn in self._results if turn["id"] != turn_id]

    def news_id(self, number: int) -> str:
        """The turn behind the result with this number. Raises UnknownError."""
        for turn in self._turns.values():
            if turn["news"] == number:
                return str(turn["id"])
        raise UnknownError("there is no result with this number")

    def claim(self, number: int, device: str) -> bool:
        """Whether this device may read the result out."""
        with self._changed:
            return self._claims.setdefault(number, device) == device

    def news(self, after: int, wait: float) -> dict[str, Any]:
        """Results nobody has heard, with a number above `after`."""
        with self._changed:
            self._changed.wait_for(lambda: any(turn["news"] > after for turn in self._results), timeout=wait)
            items = [json.loads(json.dumps(turn)) for turn in self._results if turn["news"] > after]
        return {"items": items, "last": max((item["news"] for item in items), default=after)}

    def _known(self, key: str) -> dict[str, Any] | None:
        """The turn of a request that has arrived before."""
        return self.view(self._keys[key]) if self.remembers_keys and key and key in self._keys else None

    def _begin(self, **values: Any) -> dict[str, Any]:
        number = len(self._turns) + 1
        turn: dict[str, Any] = {
            "id": f"20261229-120000-{number:08x}",
            "kind": "turn",
            "version": 1,
            "state": "thinking",
            "heard": "",
            "steps": [],
            "text": "",
            "show": "",
            "sounds": [],
            "sounds_complete": False,
            "confirm": None,
            "problem": None,
            "news": None,
            "more": False,
            "interrupted": False,
            "said_to": None,
            **values,
        }
        self._turns[turn["id"]] = turn
        return turn

    def _change(self, turn: dict[str, Any], **values: Any) -> bool:
        """False when the turn was stopped meanwhile; then nothing changes any more."""
        with self._changed:
            if turn["state"] == "stopped":
                return False
            turn.update(values, version=turn["version"] + 1)
            self._version += 1
            self._changed.notify_all()
            return True

    def _in_background(self, work: Callable[[], object]) -> None:
        threading.Thread(target=work, daemon=True).start()

    def _best(self, text: str) -> dict[str, Any]:
        words = set(re.findall(r"\w+", text.lower()))
        parts: list[dict[str, Any]] = self._script["turns"]
        return max(parts, key=lambda part: len(words & set(re.findall(r"\w+", part["heard"].lower()))))

    def _understand(
        self, turn: dict[str, Any], words: str, part: dict[str, Any], query: Mapping[str, str]
    ) -> None:
        self._sleep(0.4)
        over = self._turns.get(query.get("over", ""))
        if not words:
            self._change(turn, state="done", ended_as="nothing-heard", sounds_complete=True)
            return
        if over is not None and words in LISTENING:
            self._change(turn, heard=words, state="done", ended_as="no-answer", sounds_complete=True)
            return
        if over is not None:
            before = " ".join(sound["text"] for sound in over["sounds"][: int(query["over_n"])])
            self._change(over, interrupted=True, said_to=len(before) + int(query["over_ms"]) // 80)
        if self._change(turn, heard=words, state="thinking"):
            self._play(turn, part)

    def _play(self, turn: dict[str, Any], part: dict[str, Any]) -> None:
        self._parts[turn["id"]] = part
        self._sleep(0.3)
        steps = [
            {"agent": s["agent"], "name": s["name"], "activity": s["activity"], "state": "working"}
            for s in part["steps"]
        ]
        if "result" in part:
            work = self._begin(kind="work", state="working", heard=turn["heard"], steps=steps)
            self._in_background(lambda: self._work(work, part))
            self._speak(turn, part["sentences"], state="done")
            return
        self._change(turn, state="working", steps=steps)
        self._sleep(part["steps"][0]["ms"] / 1000)
        state = "confirm" if "confirm" in part else "done"
        self._change(turn, steps=[{**step, "state": state} for step in steps], show=part.get("show", ""))
        question = {"id": f"ask-{turn['id']}", **part["confirm"]} if "confirm" in part else None
        self._speak(turn, part["sentences"], part.get("rest", ""), state=state, confirm=question)

    def _work(self, work: dict[str, Any], part: dict[str, Any]) -> None:
        self._sleep(part["steps"][0]["ms"] / 1000)
        steps = [{**step, "state": "done"} for step in work["steps"]]
        self._speak(work, part["result"]["sentences"], state="done", show=part["result"]["show"], steps=steps)
        with self._changed:
            if self._change(work, news=len(self._results) + 1):
                self._results.append(work)

    def _speak(self, turn: dict[str, Any], sentences: list[str], rest: str = "", **at_the_end: Any) -> None:
        """`rest` is shown and not spoken."""
        if at_the_end["state"] == "done":  # as the real one: the words are there before their sounds
            self._change(turn, text=" ".join([*sentences, rest]).strip(), more=bool(rest), **at_the_end)
        for text in sentences:
            sound = {
                "n": len(turn["sounds"]),
                "seconds": self._script["sounds"][text]["seconds"],
                "text": text,
                "kind": "answer",
            }
            so_far = turn["text"] if turn["state"] == "done" else f"{turn['text']} {text}".strip()
            self._change(turn, text=so_far, sounds=[*turn["sounds"], sound])
            self._sleep(0.3)
        self._change(turn, sounds_complete=True, **at_the_end)
