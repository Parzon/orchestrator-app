"""The whole app in a real Chrome that hears a recording, against the pretend orchestrator."""

import os
import shutil
import threading
import time
import wave
from collections.abc import Iterator
from io import BytesIO
from pathlib import Path

import pytest
from chrome import Chrome
from sounds import RATE, recording, speech

from orchestrator_app.door import Door
from orchestrator_app.pretend import Pretend

WEB = Path(__file__).parents[1] / "web"
PROGRAM = next(
    (
        path
        for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser")
        if (path := shutil.which(name))
    ),
    None,
)
if PROGRAM is None and not os.environ.get("GITHUB_ACTIONS"):
    pytest.skip("Chrome is not here, so the app was NOT tried in a browser", allow_module_level=True)

TALK = "orchestratorApp.talk"
LAST = f"{TALK}.list.last"
SIGN = "getComputedStyle(document.getElementById('mic')).visibility === 'visible' && document.getElementById('mic').innerText.includes('Microphone open')"


def serve(pretend: Pretend, port: int = 0) -> Door:
    door = Door(WEB, pretend, port)
    threading.Thread(target=door.serve_forever, args=(0.05,), daemon=True).start()
    return door


@pytest.fixture
def pretend() -> Pretend:
    return Pretend(WEB / "demo", speed=3)


@pytest.fixture
def door(pretend: Pretend) -> Iterator[Door]:
    door = serve(pretend)
    yield door
    door.shutdown()
    door.server_close()


@pytest.fixture
def start(door: Door, tmp_path: Path) -> Iterator:
    browsers: list[Chrome] = []

    def begin(
        *parts: str | float,
        query: str = "",
        noise_db: float | None = None,
        before: str = "",
        allow: bool = True,
        size=(393, 852),
        home: bool = False,
    ) -> Chrome:
        microphone = recording(tmp_path / "microphone.wav", *(parts or (30.0,)), noise_db=noise_db)
        chrome = Chrome(PROGRAM or "google-chrome", microphone, allow)
        browsers.append(chrome)
        chrome.screen(
            *size, scale=1, mobile=size[0] < 1300
        )  # few pixels: the globe is drawn without a graphics card
        # by hand is the plainest way to talk; tests of hands-free say so themselves
        chrome.call(
            "Page.addScriptToEvaluateOnNewDocument",
            source=before if "version: 2" in before else BY_HAND + before,
        )
        chrome.open(f"http://127.0.0.1:{door.port}/{query}")
        if not home:
            chrome.run("orchestratorApp.page.talk()")
        return chrome

    yield begin
    for chrome in browsers:
        problems, asked = chrome.problems, getattr(chrome, "requests", [])
        chrome.close()
        assert problems == []
        assert [
            url
            for url in asked
            if not url.startswith((f"http://127.0.0.1:{door.port}/", "blob:", "data:", "about:", "chrome"))
        ] == []


def played_twice(pretend: Pretend) -> bool:
    """Two sentences were played to their end, and the orchestrator was told so; the last word of it takes a moment."""
    end = time.monotonic() + 8
    while len(pretend.received.played) < 4 and time.monotonic() < end:
        time.sleep(0.02)
    assert [(n, event) for _, n, event in pretend.received.played] == [
        (0, "started"),
        (0, "ended"),
        (1, "started"),
        (1, "ended"),
    ]
    return True


def seconds_of(sound: bytes) -> float:
    with wave.open(BytesIO(sound)) as file:
        assert (file.getnchannels(), file.getsampwidth(), file.getframerate()) == (1, 2, RATE)
        return file.getnframes() / RATE


def test_hold_speak_and_hear_the_answer(start, pretend):
    chrome = start("today", 20.0)
    assert chrome.run("orchestratorApp.globe.works")
    chrome.down("#globe")
    chrome.until(f"{TALK}.take?.heard")
    assert chrome.run(SIGN)
    time.sleep(len(speech("today")) / RATE + 0.3)
    chrome.up()
    chrome.run(
        "document.getElementById('globe').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })), 1"
    )
    time.sleep(0.5)  # the last syllable is still taken, then it is over
    assert chrome.run(
        f"{TALK}.take === null"
    )  # a click that follows a touch must not begin a second recording
    chrome.until(f"{TALK}.speaker.isSpeaking")
    assert chrome.run(f"{TALK}.ears.isOpen") is False
    chrome.until("orchestratorApp.globe.loud > 0.02")  # the globe shows the voice that is played
    chrome.until(f"!{TALK}.speaker.isSpeaking && {LAST}.state === 'done'")
    assert "two things today" in chrome.run("document.getElementById('talk').innerText")
    sound, query = pretend.received.speech[0]
    assert seconds_of(sound) > len(speech("today")) / RATE
    assert query["speak"] == "1"
    assert played_twice(pretend)


def test_the_sounds_are_made_in_the_browser_and_end_before_the_voice(start, pretend):
    """The real Web Audio: what is played when, and that nothing of it lies under the voice."""
    watch = """(() => {
      const { cues, mouth } = orchestratorApp.talk;
      globalThis.log = [];
      const [play, working, voice] = [cues.play.bind(cues), cues.startWorking.bind(cues), mouth.play.bind(mouth)];
      cues.play = async (name) => { log.push(name); await play(name); log.push(cues.context?.state); };
      cues.startWorking = async () => { log.push('working'); await working(); };
      mouth.play = (bytes) => { log.push(cues.bed || cues.isSounding ? 'voice over a sound' : 'voice'); return voice(bytes); };
    })()"""
    chrome = start("today", 20.0)
    chrome.run(watch)
    chrome.down("#globe")
    chrome.until(f"{TALK}.take?.heard")
    time.sleep(1.4)
    chrome.up()
    chrome.until(f"{TALK}.speaker.isSpeaking", 20)
    assert chrome.run("log.filter((one) => one !== 'running')") == ["listening", "sent", "voice"]
    assert "suspended" not in chrome.run("log")
    chrome.until(f"!{TALK}.speaker.isSpeaking && {LAST}.state === 'done'", 20)
    chrome.run(f"log.length = 0; {TALK}.type('Compare heat pumps for a small house')")
    chrome.until("log.filter((one) => one === 'voice').length === 3", 30)
    assert "news" in chrome.run("log")
    assert "voice over a sound" not in chrome.run("log")


def test_a_long_wait_has_its_sound(start, pretend):
    pretend.next_heard = [""]
    chrome = start(30.0)
    chrome.run(f"{TALK}.touched(); {TALK}.link.turn = () => new Promise(() => {{}}); {TALK}.type('hello')")
    chrome.until(f"{TALK}.cues.bed?.sources.length >= 1", 8)
    chrome.run(f"{TALK}.setVisible(false)")
    assert chrome.run(f"{TALK}.cues.bed") is None


def test_sliding_away_sends_nothing(start, pretend):
    chrome = start("today", 20.0)
    chrome.down("#globe")
    chrome.until(f"{TALK}.take?.heard")
    chrome.move(10, 60)
    assert "forget" in chrome.run("document.getElementById('line').innerText")
    chrome.up()
    time.sleep(0.5)
    assert pretend.received.speech == []
    assert chrome.run(f"{TALK}.ears.isOpen") is False


@pytest.mark.parametrize("noise_db", [None, 10, 5])
def test_hands_free_notices_the_end_of_speech(start, pretend, noise_db):
    """The sentence is sent whole, about a second after its end, and afterwards it listens again."""
    before, spoken = 2.0, len(speech("kitchen")) / RATE
    chrome = start(before, "kitchen", 25.0, before=FREE, noise_db=noise_db)
    chrome.tap("#globe")
    chrome.until(f"{TALK}.take?.by === 'free'")
    chrome.until(f"{TALK}.list.all().length === 1")
    chrome.until(f"{TALK}.speaker.isSpeaking")
    assert chrome.run(f"{TALK}.ears.isOpen") is False
    chrome.until(f"!{TALK}.speaker.isSpeaking && {TALK}.ears.isOpen")
    assert len(pretend.received.speech) == 1
    sound, query = pretend.received.speech[0]
    assert spoken - 0.1 < seconds_of(sound) < spoken + 1.1
    assert int(query["started_ms_ago"]) < (spoken + 1.7) * 1000


def test_noise_alone_is_never_sent(start, pretend):
    chrome = start(8.0, "today", 1.0, before=FREE, noise_db=0)
    chrome.tap("#globe")
    chrome.until(f"{TALK}.ears.isOpen")
    time.sleep(5)
    assert pretend.received.speech == []


# hands-free, but the microphone rests while the answer is spoken
FREE = "localStorage.setItem('settings', JSON.stringify({ version: 2, free: true, interrupt: false }));"
BY_HAND = "localStorage.setItem('settings', JSON.stringify({ version: 2, free: false, interrupt: false }));"
RAW_ECHO = """
const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
navigator.mediaDevices.getUserMedia = async (wanted) => {
  const context = new AudioContext(), out = context.createMediaStreamDestination(), delay = context.createDelay(1), gain = context.createGain();
  delay.delayTime.value = 0.12; gain.gain.value = 0.6; delay.connect(gain).connect(out);
  context.createMediaStreamSource(await real(wanted)).connect(out);
  const player = document.getElementById('player');
  player.addEventListener('playing', () => { context.createMediaStreamSource(player.captureStream()).connect(delay); globalThis.echoes = (globalThis.echoes ?? 0) + 1; });
  return out.stream;
};
localStorage.setItem('settings', JSON.stringify({ version: 2, free: true, interrupt: true }));
"""


# a phone that is busy with something else: the page gets no time for most of a second, again and again
BUSY = "setInterval(() => { const end = performance.now() + %d; while (performance.now() < end); }, %d);"


@pytest.mark.parametrize(
    "busy", ["", BUSY % (300, 400), BUSY % (900, 1100)], ids=["idle", "busy", "very busy"]
)
def test_it_does_not_interrupt_itself_even_with_a_raw_echo(start, pretend, busy):
    """The worst thing that can happen in hands-free. No echo cancelling at all, and a page that is always late."""
    chrome = start(1.0, "today", 60.0, before=RAW_ECHO)
    chrome.tap("#globe")
    chrome.until(f"{TALK}.speaker.isSpeaking && {TALK}.ears.isOpen", 30)
    chrome.run(f"{busy} 1")
    chrome.until("echoes >= 2 && orchestratorApp.talk.ears.level > 0.01", 30)
    chrome.until(f"!{TALK}.speaker.isSpeaking && {LAST}.state === 'done'", 40)
    assert played_twice(pretend)
    assert len(pretend.received.speech) == 1


# what a canceller leaves over: a tenth. Nobody could be heard through the raw one, which is as loud as he is
REST_OF_ECHO = RAW_ECHO.replace("gain.gain.value = 0.6", "gain.gain.value = 0.1")


def test_he_speaks_over_the_answer(start, pretend):
    """It stops, the first word is kept, and it knows how far it was heard."""
    pretend.next_heard = ["What is in the news this morning?", "No wait, tell me about tomorrow instead."]
    chrome = start(1.0, "today", 5.5, "interrupt", 40.0, before=REST_OF_ECHO)
    chrome.tap("#globe")
    chrome.until(f"{TALK}.held", 30)
    assert chrome.run("document.getElementById('player').paused") is True
    assert chrome.run("document.getElementById('line').innerText") == "Making out the words"
    chrome.until(f"{TALK}.list.all().length === 2 && {TALK}.list.all()[0].saidTo !== null", 20)
    sound, query = pretend.received.speech[1]
    spoken = len(speech("interrupt")) / RATE
    assert spoken - 0.25 < seconds_of(sound) < spoken + 1.0
    first = chrome.run(f"{TALK}.list.all()[0].id")
    assert (query["over"], query["over_n"] in ("0", "1"), int(query["over_ms"]) > 200) == (first, True, True)
    text = chrome.run("document.querySelector('#entries > li .said').innerHTML")
    assert "unspoken" in text
    assert "You interrupted here" in chrome.run("document.getElementById('talk').innerText")


def test_a_mhm_does_not_end_the_answer(start, pretend):
    pretend.next_heard = ["What is in the news this morning?", "mhm"]
    chrome = start(1.0, "today", 5.5, "yes", 40.0, before=REST_OF_ECHO)
    chrome.tap("#globe")
    chrome.until(f"{TALK}.held", 30)
    chrome.until(
        f"!{TALK}.held && {TALK}.speaker.isSpeaking && !document.getElementById('player').paused", 20
    )
    chrome.until(f"!{TALK}.speaker.isSpeaking && {TALK}.list.all().length === 1", 30)
    assert played_twice(pretend)


def test_a_touch_interrupts_and_listens(start, pretend):
    chrome = start(30.0)
    chrome.tap("#text")
    chrome.type("What is on today?")
    chrome.key("Enter")
    chrome.until(f"{TALK}.speaker.isSpeaking")
    chrome.down("#globe")
    chrome.until(f"!{TALK}.speaker.isSpeaking && {TALK}.take?.heard")
    chrome.move(10, 60)
    chrome.up()
    assert pretend.received.typed == ["What is on today?"]
    assert pretend.received.stopped == []


def test_unlocking_needs_a_deliberate_touch(start, pretend):
    chrome = start(30.0)
    chrome.run(f"{TALK}.type('Unlock the front door')")
    chrome.until(f"{LAST}?.confirm")
    assert chrome.run("(document.getElementById('yes').click(), 1)")  # in the moment in which it appears
    time.sleep(0.6)
    assert pretend.received.confirmed == []
    assert "Unlock the front door?" in chrome.run("document.getElementById('question').innerText")
    chrome.tap("#yes")
    chrome.until(f"{LAST}.text.includes('is unlocked')")
    assert [yes for _, yes in pretend.received.confirmed] == [True]


def test_a_yes_may_need_the_face_of_the_owner(start, door, pretend):
    chrome = start(30.0)
    door.wants_face = True
    chrome.run(f"{TALK}.type('Unlock the front door')")
    chrome.until(f"{LAST}?.confirm")
    time.sleep(0.6)
    chrome.tap("#yes")
    chrome.until("Boolean(globalThis.showFace)")
    chrome.run("(showFace(false), delete globalThis.showFace)")
    chrome.until(f"{LAST}.notice?.includes('did not confirm')")
    assert pretend.received.confirmed == []
    assert chrome.run("!document.getElementById('question').hidden")  # he may still say yes
    chrome.tap("#yes")
    chrome.until("Boolean(globalThis.showFace)")
    door.wants_face = False
    chrome.run("showFace(true), 1")
    chrome.until(f"{LAST}.text.includes('is unlocked')")
    assert [yes for _, yes in pretend.received.confirmed] == [True]


def test_a_result_comes_later_and_is_read_out(start, pretend):
    chrome = start(30.0)
    chrome.run(f"{TALK}.touched(); {TALK}.type('Compare heat pumps for a small house')")
    chrome.until(f"{TALK}.list.all().some((entry) => entry.kind === 'work' && entry.playedAny)", 30)
    assert "Ground" in chrome.run("document.getElementById('talk').textContent")  # folded


def test_without_permission_it_says_so_and_typing_works(start, pretend):
    refuse = "navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('no', 'NotAllowedError'); };"
    chrome = start(30.0, before=refuse)
    chrome.tap("#globe")
    chrome.until("document.getElementById('line').innerText.includes('not allowed')")
    chrome.run(f"{TALK}.type('Turn off the light in the kitchen')")
    chrome.until(f"{LAST}.text.includes('light is off')")


def test_the_answer_is_lost_on_the_way_and_nothing_is_asked_twice(start, door, pretend):
    """The connection breaks after the words have arrived: they go out again under the same key and count once."""
    chrome = start("today", 25.0)
    door.lose_next_answer = True
    chrome.down("#globe")
    chrome.until(f"{TALK}.take?.heard")
    time.sleep(1.5)
    chrome.up()
    chrome.until(f"{LAST}?.heard && {TALK}.speaker.isSpeaking", 30)
    assert len(pretend.received.speech) == 1
    assert len(pretend.received.speech[0][1]["key"]) == 32


def test_words_survive_a_closed_app_without_a_server(start, door, pretend):
    chrome = start("today", 25.0)
    chrome.until("Boolean(navigator.serviceWorker.controller)")
    chrome.down("#globe")
    chrome.until(f"{TALK}.take?.heard")
    time.sleep(1.5)
    door.shutdown()
    door.server_close()
    chrome.up()
    chrome.until(f"{LAST}?.delivery === 'kept' && !{TALK}.online")
    assert "Your words are kept" in chrome.run("document.getElementById('line').innerText")
    chrome.call("Page.reload")
    chrome.until(
        "globalThis.orchestratorApp && document.readyState === 'complete'", 30
    )  # it opens without a server
    chrome.until(f"{LAST}?.delivery === 'kept'")
    again = serve(pretend, door.port)
    chrome.until(f"{LAST}.heard", 30)
    assert len(pretend.received.speech) == 1
    assert seconds_of(pretend.received.speech[0][0]) > 1
    again.shutdown()
    again.server_close()


def test_the_login_in_front_costs_no_words(start, door, pretend):
    chrome = start("today", 25.0)
    chrome.until("Boolean(navigator.serviceWorker.controller)")
    door.wants_login = True
    chrome.run(f"{TALK}.type('What is on today?'), 1")
    chrome.until("document.title === 'Login'")  # the page of the door, not our kept copy
    door.wants_login = False
    chrome.call("Page.reload")
    chrome.until(f"globalThis.orchestratorApp && {LAST}?.id", 20)
    assert pretend.received.typed == ["What is on today?"]


def test_other_pages_of_the_same_address_are_left_alone(start, door):
    chrome = start(30.0)
    chrome.until("Boolean(navigator.serviceWorker.controller)")
    chrome.run(
        "fetch('/panel/api/state').catch(() => {}), fetch('/demo/script.json').then((response) => response.text())"
    )
    kept = chrome.run(
        "caches.open('app').then((cache) => cache.keys()).then((keys) => keys.map((key) => new URL(key.url).pathname))"
    )
    assert "/app.js" in kept
    assert not [path for path in kept if path.startswith(("/panel", "/demo", "/api", "/front-door"))]


@pytest.mark.parametrize("delay_seconds", [0.05, 0.15])
def test_over_a_slow_way_every_sentence_is_heard(start, door, pretend, delay_seconds):
    chrome = start("today", 25.0)
    door.delay_seconds = delay_seconds
    chrome.down("#globe")
    chrome.until(f"{TALK}.take?.heard")
    time.sleep(1.5)
    chrome.up()
    chrome.until(f"{TALK}.speaker.isSpeaking", 20)
    chrome.until(f"!{TALK}.speaker.isSpeaking && {LAST}.state === 'done'", 20)
    assert played_twice(pretend)


def test_the_sign_is_there_exactly_while_the_microphone_is_open(start):
    chrome = start(60.0, before=FREE)
    assert not chrome.run(SIGN)
    assert chrome.run(f"{TALK}.ears.isOpen") is False, "nothing but a touch opens it"
    chrome.tap("#globe")
    chrome.until(f"{TALK}.ears.isOpen")
    assert chrome.run(SIGN)
    chrome.tap("#mic")
    chrome.until(f"!{TALK}.ears.isOpen")
    assert not chrome.run(SIGN)


def test_the_microphone_closes_when_the_app_is_left_and_stays_closed(start):
    chrome = start(60.0, before=FREE)
    chrome.tap("#globe")
    chrome.until(f"{TALK}.ears.isOpen")
    chrome.run(
        "Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange'))"
    )
    assert chrome.run(f"{TALK}.ears.isOpen") is False
    chrome.run(
        "Object.defineProperty(document, 'visibilityState', { value: 'visible' }); document.dispatchEvent(new Event('visibilitychange'))"
    )
    time.sleep(1.5)
    assert chrome.run(f"{TALK}.ears.isOpen") is False


def test_the_globe_becomes_the_button_and_comes_back(start):
    chrome = start(30.0)
    width = "document.getElementById('globe').getBoundingClientRect().width"
    drawn = "orchestratorApp.globe.at.radius"
    assert chrome.run(width) > 300
    chrome.tap("#text")  # the keyboard needs the place
    chrome.until(f"{width} < 90 && {drawn} < 40")
    chrome.run("document.getElementById('text').blur()")
    chrome.until(f"{width} > 300 && {drawn} > 100")
    chrome.run(f"{TALK}.type('Turn off the light in the kitchen')")
    chrome.until(f"{width} < 90 && {drawn} < 40 && {LAST}.state === 'done' && !{TALK}.speaker.isSpeaking")
    chrome.tap("#fresh")
    chrome.until(f"{width} > 300 && {drawn} > 100")


def test_the_newest_words_stay_in_sight(start):
    chrome = start(30.0)
    low = "document.querySelector('#entries > li:last-child .heard').getBoundingClientRect().bottom <= document.querySelector('footer').getBoundingClientRect().top"
    chrome.run(f"{TALK}.settings.voice = false; {TALK}.type('What is in the news this morning?')")
    chrome.until(f"{LAST}?.state === 'done'")
    assert chrome.run("document.querySelector('.heard').getBoundingClientRect().top") > 50, (
        "a long answer is read from its beginning"
    )
    assert chrome.run("document.querySelector('.show').open") is False
    chrome.run("document.querySelector('.show summary').click()")
    chrome.run(f"{TALK}.type('Unlock the front door')")
    chrome.until(f"{LAST}?.confirm")
    chrome.until(low)
    assert chrome.run("document.querySelector('.show').open") is True


HOME = "orchestratorApp.home"


def test_the_first_page_shows_the_agents_and_what_is_going_on(start):
    chrome = start(30.0, home=True)
    chrome.until("document.querySelectorAll('.name').length === 16")
    text = chrome.run("document.getElementById('home').innerText")
    for words in (
        "16 agents, 2 at work",
        "1 agent needs you. The server is well.",
        "Task 3 of 9, 12 min",
        "broken: One of 41 tests fails.",
    ):
        assert words in text
    assert (
        chrome.run("document.getElementById('middle').innerText.replace(/\\s+/g, ' ')")
        == "Talk to the Captain"
    )
    assert chrome.run(f"{TALK}.ears.isOpen") is False


def test_one_tap_on_the_globe_and_he_can_talk_and_the_way_back(start, pretend):
    chrome = start("today", 30.0, home=True)
    chrome.until("document.querySelectorAll('.name').length === 16")
    chrome.tap("#globe")
    chrome.until(
        f"{TALK}.take?.heard && !orchestratorApp.page.isHome && orchestratorApp.globe.at.radius > 120"
    )
    time.sleep(1.4)
    chrome.tap("#globe")
    chrome.until(f"{TALK}.speaker.isSpeaking", 20)
    chrome.run("history.back()")  # the back gesture of the phone
    chrome.until("orchestratorApp.page.isHome")
    assert chrome.run(f"{TALK}.speaker.isSpeaking") is True, "the talk goes on"
    assert chrome.run("document.getElementById('middle').innerText") == "Speaking"
    chrome.until(f"!{TALK}.speaker.isSpeaking", 20)
    chrome.tap("#globe")
    chrome.until("!orchestratorApp.page.isHome")
    chrome.tap("#to-home")
    chrome.until("orchestratorApp.page.isHome")


def test_a_finger_on_the_ring_shows_the_name_and_opens_the_agent(start, pretend):
    chrome = start(30.0, home=True)
    chrome.until("document.querySelectorAll('.name').length === 16")
    places = chrome.run(f"{HOME}.places.map((place) => [place.one.name, place.side, place.x, place.y])")
    box = chrome.run(
        "(() => { const b = document.getElementById('ring').getBoundingClientRect(); return [b.left, b.top]; })()"
    )
    [(_, side, x, y)] = [place for place in places if place[0] == "Publisher"]
    at = {"x": box[0] + x + (40 if side == "right" else -40), "y": box[1] + y + 14}
    chrome.call("Input.dispatchTouchEvent", type="touchStart", touchPoints=[at])
    chrome.until("document.getElementById('middle').innerText === 'Publisher'")
    chrome.up()
    chrome.until("document.getElementById('card').open")
    text = chrome.run("document.getElementById('card').innerText")
    assert "needs you: A film is ready to go out." in text
    assert "What is ready to go out?" in text
    chrome.run("document.querySelector('#card-ask button').click()")
    chrome.until(f"{LAST}?.id")
    assert pretend.received.addressed == ["publisher"]
    assert chrome.run("orchestratorApp.page.isHome") is False


def test_talk_to_one_agent_until_told_otherwise(start, pretend):
    chrome = start(30.0, home=True)
    chrome.until("document.querySelectorAll('.name').length === 16")
    chrome.run(f"{HOME}.open({HOME}.crew.find((one) => one.name === 'Your day'))")
    chrome.until("document.getElementById('card').open")
    assert "Table, 2 rows" in chrome.run("document.getElementById('card').innerText")
    time.sleep(0.6)  # the sheet has risen
    chrome.tap("#card-talk")
    chrome.until("document.getElementById('to').innerText.includes('Your words go to Your day')")
    for words in ("hello", "and tomorrow?"):
        chrome.run(f"{TALK}.type('{words}')")
    chrome.tap("#to-nobody")
    chrome.run(f"{TALK}.type('thank you')")
    chrome.until(f"{TALK}.list.all().every((entry) => entry.id)")
    assert pretend.received.addressed == ["day", "day"]
    assert pretend.received.typed == ["hello", "and tomorrow?", "thank you"]


def test_work_that_is_handed_over_is_seen(start):
    chrome = start(30.0, home=True)
    chrome.until("document.querySelectorAll('.name').length === 16")
    chrome.run(
        f"globalThis.sent = []; const send = {HOME}.send.bind({HOME}); {HOME}.send = (id, back) => {{ sent.push(`${{id}} ${{back ? 'back' : 'out'}}`); send(id, back); }}; {TALK}.type('What is on today?'), 1"
    )
    chrome.until("sent.length === 2", 20)
    assert chrome.run("sent") == ["briefing out", "briefing back"]


def test_the_globe_rests_when_nothing_happens(start):
    """Light on the battery: not a single picture is drawn."""
    chrome = start(30.0)
    chrome.run(
        "orchestratorApp.globe.stirred = -1e9; orchestratorApp.watch.answer = { agents: [] }; orchestratorApp.watch.look(false); orchestratorApp.globe.setBusy(0); globalThis.drawn = 0; const { globe } = orchestratorApp; const draw = globe.draw.bind(globe); globe.draw = () => { drawn += 1; draw(); }, 1"
    )
    chrome.until("!orchestratorApp.globe.moves", 20)
    before = chrome.run("drawn")
    time.sleep(1.5)
    assert chrome.run("drawn") == before
    chrome.run("orchestratorApp.globe.stir()")
    chrome.until(f"drawn > {before}")


CHECK_HOME = """(() => {
  const wrong = [];
  const boxes = [...document.querySelectorAll('.name')].map((name) => [name.textContent, name.getBoundingClientRect()]);
  const box = (id) => document.getElementById(id).getBoundingClientRect();
  const [globe, facts, lines] = [box('globe'), box('summary'), box('lines')];
  const meet = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  boxes.forEach(([name, at], i) => {
    if (at.left < 0 || at.right > innerWidth) wrong.push(`${name} is outside`);
    if (meet(at, globe)) wrong.push(`${name} lies on the globe`);
    if (lines.width && meet(at, lines)) wrong.push(`${name} lies on the lines`);
    if (meet(at, facts)) wrong.push(`${name} lies on the headline`);
    for (const [other, there] of boxes.slice(i + 1)) if (meet(at, there)) wrong.push(`${name} and ${other}`);
  });
  if (document.documentElement.scrollHeight > innerHeight + 1) wrong.push('it scrolls');
  return wrong;
})()"""
CHECK_SCREEN = """(() => {
  const wrong = [];
  if (document.documentElement.scrollWidth > innerWidth) wrong.push('wider than the screen');
  for (const one of document.querySelectorAll('button, input, textarea, a')) {
    const box = one.getBoundingClientRect();
    if (!box.width || one.closest('dialog:not([open])')) continue;
    const name = one.ariaLabel || one.innerText.trim() || one.labels?.[0]?.innerText || '';
    if (!name) wrong.push(`${one.id} has no name`);
    if (one.type !== 'checkbox' && (box.width < 44 || box.height < 43.5)) wrong.push(`${one.id || name} is small: ${box.width} x ${box.height}`);
    if (box.left < 0 || box.right > innerWidth + .5 || box.bottom > innerHeight + .5) if (!one.closest('dialog')) wrong.push(`${one.id || name} is outside`);
  }
  return wrong;
})()"""


@pytest.mark.parametrize(
    "size",
    [
        (320, 568),
        (375, 667),
        (440, 956),
        (852, 393),
        (834, 1194),
        (1194, 834),
        (1024, 768),
        (1366, 700),
        (1440, 900),
    ],
)
def test_everything_fits_and_can_be_touched(start, size):
    chrome = start(30.0, size=size)
    assert chrome.run(CHECK_SCREEN) == []
    chrome.run(f"{TALK}.type('Unlock the front door')")
    chrome.until(f"{LAST}?.confirm && !{TALK}.speaker.isSpeaking")
    time.sleep(0.5)
    assert chrome.run(CHECK_SCREEN) == []
    chrome.run("document.getElementById('more').click()")
    chrome.until("document.getElementById('sheet').open")
    assert chrome.run(CHECK_SCREEN) == []
    chrome.run("document.getElementById('sheet').close(), orchestratorApp.page.home()")
    chrome.until("orchestratorApp.page.isHome && document.querySelectorAll('.name').length === 16")
    time.sleep(0.4)
    assert chrome.run(CHECK_HOME) == []


def test_with_reduced_motion_the_globe_stands_still(start):
    chrome = start(30.0)
    chrome.call(
        "Emulation.setEmulatedMedia", features=[{"name": "prefers-reduced-motion", "value": "reduce"}]
    )
    chrome.run(f"{TALK}.settings.voice = false; {TALK}.type('Compare heat pumps')")
    time.sleep(0.4)
    turn = chrome.run("orchestratorApp.globe.values.turn + orchestratorApp.globe.values.shear")
    time.sleep(0.6)
    assert chrome.run("orchestratorApp.globe.values.turn + orchestratorApp.globe.values.shear") == turn


def test_the_demo_needs_no_orchestrator(start, pretend):
    chrome = start(30.0, query="?demo")
    chrome.run(f"{TALK}.type('Unlock the front door')")
    chrome.until(f"{LAST}?.confirm")
    chrome.run(f"{TALK}.answer({LAST}.key, true)")
    chrome.until(f"{LAST}.text.includes('is unlocked')")
    assert pretend.received.typed == []
