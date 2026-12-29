"""What the app says about itself when the orchestrator asks it: how to reach it, how to use it, what cannot work.

Fixed answers and no model. The words that lead to an answer are matched as whole words; the answer with the most of
them wins, and without any the owner hears what can be asked.
"""

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class Help:
    """One answer: the words that lead to it, what is spoken, and what is shown."""

    words: frozenset[str]
    reply: str
    show: str


def _help(words: str, reply: str, show: str) -> Help:
    return Help(frozenset(words.split()), reply, show)


HELPS = (
    _help(
        "home screen install add icon phone iphone put",
        "Open me in Safari, tap Share, then Add to Home Screen. Leave Open as Web App switched on.",
        "1. Open the address of the orchestrator in Safari\n2. Share, then **Add to Home Screen**\n"
        "3. Leave **Open as Web App** on, then **Add**",
    ),
    _help(
        "button action press shortcut siri tap back quickly fast lock",
        "Make a shortcut that opens my address with listen at the end, and give it to the Action button. "
        "The steps are on the screen.",
        "1. Shortcuts: new shortcut with **Open URLs** and the address followed by `/?listen`\n"
        "2. Settings, **Action Button**, **Shortcut**, choose it\n"
        "3. Without that button: Settings, Accessibility, Touch, **Back Tap**",
    ),
    _help(
        "wake word locked hey always background screen off",
        "I cannot listen while the phone is locked or shows another app. A tablet that stands in the room can.",
        "An iPhone takes the microphone away from a web app that is not on the screen. Room mode on a device that stays "
        "on is the way to talk without touching.",
    ),
    _help(
        "room tablet stand kitchen night dim dark mode",
        "On the tablet, tap Room. The screen stays on, I listen all the time, and at night it is dark.",
        "Tap the screen once and **Leave room mode** appears. A tap on **Microphone open** switches the microphone off.",
    ),
    _help(
        "microphone allow permission mute hear listening listen",
        "The red point at the top says that the microphone is open. If it is not allowed, allow it for this page.",
        "In Safari: Page Menu, **Website Settings**, Microphone, **Allow**. The app on the Home Screen asks after "
        "each new start; that is how iPhones do it.",
    ),
    _help(
        "interrupt stop quiet talking speaking",
        "Tap the globe while I speak. I stop at once and listen.",
        "On a Mac: hold the space bar to talk, Escape to stop.",
    ),
    _help(
        "tailscale connection offline connect reach away",
        "If I cannot be reached, turn on Tailscale. What you said is kept on the phone and sent once.",
        "Words older than two minutes are not sent without asking you.",
    ),
)
OTHERWISE = Help(
    frozenset(),
    "Ask me how to put me on the Home Screen, how to start me with one button, or how room mode works.",
    "",
)


def answer(request: str) -> Help:
    """The answer that fits `request` best."""
    words = set(re.findall(r"[a-z]+", request.lower()))
    best = max(HELPS, key=lambda one: len(one.words & words))
    return best if best.words & words else OTHERWISE
