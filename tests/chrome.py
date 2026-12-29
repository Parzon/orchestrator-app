"""Drive a real Chrome over its debugging pipe with the standard library only: no driver, no web socket."""

import base64
import fcntl
import json
import os
import select
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any


class Chrome:
    """One browser with one page. `microphone` is a WAV file that it hears instead of a real microphone, once."""

    def __init__(
        self,
        program: str,
        microphone: Path | None = None,
        allow_microphone: bool = True,
        extra: list[str] | None = None,
    ):
        read_theirs, self._write = os.pipe()
        self._read, write_theirs = os.pipe()
        flags = [
            "--headless=new",
            "--remote-debugging-pipe",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-sync",
            "--password-store=basic",
            "--disable-background-networking",
            "--disable-component-update",
            "--disable-domain-reliability",
            "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost",  # Chrome calls home otherwise
            "--mute-audio",
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
            "--use-fake-device-for-media-stream",
            f"--user-data-dir={tempfile.mkdtemp(prefix='orchestrator-app-chrome-')}",
        ]
        if microphone:
            flags.append(f"--use-file-for-fake-audio-capture={microphone}%noloop")
        if allow_microphone:
            flags.append("--use-fake-ui-for-media-stream")

        # high numbers first: 3 and 4 may be these very pipes, and copying one would destroy the other
        far = [fcntl.fcntl(one, fcntl.F_DUPFD, 100) for one in (read_theirs, write_theirs)]

        def connect() -> None:
            os.dup2(far[0], 3)
            os.dup2(far[1], 4)

        environment = {**os.environ, "CUDA_VISIBLE_DEVICES": ""}
        self._process = subprocess.Popen(
            [program, *flags, *(extra or []), "about:blank"],
            preexec_fn=connect,
            close_fds=False,
            env=environment,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        for one in (read_theirs, write_theirs, *far):
            os.close(one)
        self._buffer = b""
        self._number = 0
        self.problems: list[str] = []
        self._session = None
        target = next(t for t in self.call("Target.getTargets")["targetInfos"] if t["type"] == "page")
        self._session = self.call("Target.attachToTarget", targetId=target["targetId"], flatten=True)[
            "sessionId"
        ]
        for domain in ("Page", "Runtime", "Network", "Log"):
            self.call(f"{domain}.enable")
        self.call("Emulation.setFocusEmulationEnabled", enabled=True)

    def call(self, method: str, **params: Any) -> dict[str, Any]:
        self._number += 1
        message = {
            "id": self._number,
            "method": method,
            "params": params,
            **({"sessionId": self._session} if self._session else {}),
        }
        os.write(self._write, json.dumps(message).encode() + b"\0")
        while True:
            answer = self._next()
            if answer.get("id") == self._number:
                if "error" in answer:
                    raise RuntimeError(f"{method}: {answer['error']}")
                return answer["result"]
            self._note(answer)

    def _next(self) -> dict[str, Any]:
        while b"\0" not in self._buffer:
            if not select.select([self._read], [], [], 60)[0]:
                raise RuntimeError("Chrome has not answered for a minute")
            piece = os.read(self._read, 1 << 20)
            if not piece:
                raise RuntimeError("Chrome has ended")
            self._buffer += piece
        line, self._buffer = self._buffer.split(b"\0", 1)
        return json.loads(line)

    def _note(self, event: dict[str, Any]) -> None:
        params = event.get("params", {})
        if event.get("method") == "Runtime.exceptionThrown":
            details = params["exceptionDetails"]
            self.problems.append(details.get("exception", {}).get("description") or details["text"])
        if (
            event.get("method") == "Log.entryAdded"
            and params["entry"]["level"] == "error"
            and params["entry"]["source"] != "network"
        ):
            self.problems.append(params["entry"]["text"])
        if event.get("method") == "Network.requestWillBeSent":
            self.requests = [*getattr(self, "requests", []), params["request"]["url"]]

    def screen(self, width: int, height: int, scale: float = 2, mobile: bool = True) -> None:
        self.call(
            "Emulation.setDeviceMetricsOverride",
            width=width,
            height=height,
            deviceScaleFactor=scale,
            mobile=mobile,
        )
        self.call("Emulation.setTouchEmulationEnabled", enabled=mobile, maxTouchPoints=5 if mobile else 1)

    def open(self, address: str) -> None:
        self.call("Page.navigate", url=address)
        self.until("globalThis.orchestratorApp && document.readyState === 'complete'")

    def run(self, code: str) -> Any:
        result = self.call(
            "Runtime.evaluate", expression=code, returnByValue=True, awaitPromise=True, userGesture=True
        )
        if "exceptionDetails" in result:
            raise RuntimeError(
                result["exceptionDetails"].get("exception", {}).get("description")
                or str(result["exceptionDetails"])
            )
        return result["result"].get("value")

    def until(self, code: str, seconds: float = 15) -> Any:
        """Wait until the expression is true, and return it."""
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            try:
                value = self.run(code)
            except RuntimeError as error:
                if "ended" in str(error):
                    raise
                value = None
            if value:
                return value
            time.sleep(0.05)
        state = self.run("document.body.innerText") if self._session else ""
        raise AssertionError(
            f"did not happen in {seconds} s: {code}\n--- on the screen:\n{state}\n--- {self.problems}"
        )

    def middle(self, selector: str) -> tuple[float, float]:
        box = self.run(
            f"(() => {{ const b = document.querySelector({json.dumps(selector)}).getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2, b.width]; }})()"
        )
        assert box[2], f"{selector} is not on the screen"
        return box[0], box[1]

    def down(self, selector: str) -> None:
        x, y = self.middle(selector)
        self.call("Input.dispatchTouchEvent", type="touchStart", touchPoints=[{"x": x, "y": y}])

    def move(self, x: float, y: float) -> None:
        self.call("Input.dispatchTouchEvent", type="touchMove", touchPoints=[{"x": x, "y": y}])

    def up(self) -> None:
        self.call("Input.dispatchTouchEvent", type="touchEnd", touchPoints=[])

    def tap(self, selector: str) -> None:
        self.down(selector)
        self.up()

    def type(self, text: str) -> None:
        self.call("Input.insertText", text=text)

    def key(self, code: str, kind: str = "keyDown") -> None:
        self.call(
            "Input.dispatchKeyEvent",
            type=kind,
            code=code,
            key={"Space": " "}.get(code, code),
            windowsVirtualKeyCode={"Space": 32, "Escape": 27, "Enter": 13}.get(code, 0),
        )

    def picture(self, file: Path) -> None:
        file.write_bytes(base64.b64decode(self.call("Page.captureScreenshot", format="png")["data"]))

    def close(self) -> None:
        self._process.terminate()
        self._process.wait(10)
        os.close(self._read)
        os.close(self._write)
