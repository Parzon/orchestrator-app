"""Command line entry point."""

import argparse
import sys
from collections.abc import Sequence

from orchestrator_app import __version__


def main(argv: Sequence[str] | None = None) -> int:
    """Parse the arguments, run the command, return the exit code."""
    parser = argparse.ArgumentParser(
        prog="orchestrator_app",
        description="Talk to a home orchestrator from an iPhone, a Mac or a tablet that stands in a room, in a plain web page",
    )
    parser.add_argument("--version", action="version", version=__version__)
    parser.parse_args(argv)
    parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
