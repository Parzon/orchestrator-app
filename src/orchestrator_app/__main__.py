"""The command line. The app itself is the folder web/; these commands are for trying it and for the orchestrator.

orchestrator-app serve [--port N]     the app with a pretend orchestrator, on 127.0.0.1
orchestrator-app agent                answer one question about the app, in the agent protocol
"""

import argparse
import json
import sys
from collections.abc import Sequence
from pathlib import Path

from orchestrator_app import __version__
from orchestrator_app.agent import answer
from orchestrator_app.door import Door
from orchestrator_app.pretend import Pretend

WEB = Path(__file__).resolve().parents[2] / "web"


def _serve(port: int) -> int:
    try:
        door = Door(WEB, Pretend(WEB / "demo"), port)
    except OSError as error:
        print(f"port {port} cannot be used: {error.strerror}", file=sys.stderr)
        return 1
    print(
        f"http://127.0.0.1:{door.port}/  (a pretend orchestrator with invented answers; Ctrl-C ends it)",
        flush=True,
    )
    try:
        door.serve_forever()
    except KeyboardInterrupt:
        door.server_close()
    return 0


def _agent() -> int:
    try:
        given = json.load(sys.stdin)
        request = given["request"]
        if not isinstance(request, str):
            raise TypeError("request is not a text")
    except (ValueError, KeyError, TypeError):
        print("The question did not arrive in the agreed form.", file=sys.stderr)
        return 1
    found = answer(request)
    print(json.dumps({"reply": found.reply, "show": found.show}))
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    """Parse the arguments, run the command, return the exit code."""
    parser = argparse.ArgumentParser(
        prog="orchestrator-app", description="Talk to a home orchestrator in a web page"
    )
    parser.add_argument("--version", action="version", version=__version__)
    commands = parser.add_subparsers(dest="command")
    serve = commands.add_parser("serve", help="the app with a pretend orchestrator, to try it")
    serve.add_argument("--port", type=int, default=8965)
    commands.add_parser("agent", help="answer one question about the app (JSON on standard input)")
    given = parser.parse_args(argv)
    if given.command == "serve":
        return _serve(given.port)
    if given.command == "agent":
        return _agent()
    parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
