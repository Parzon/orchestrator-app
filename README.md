# Orchestrator app

Talk to a home orchestrator from an iPhone or a Mac, in a plain web page.

![Five screens of the phone: empty with the large globe, listening, the conversation with the globe as a button, a long answer with its list opened, and a question that needs a tap](docs/images/phone.png)

**Status:** in use on an iPhone 14 Pro (Chrome on iOS) since 29 December 2026, and tested in Chrome. What is not yet tried on a phone: [docs/iphone.md](docs/iphone.md).

## What it does
**The first page** shows the Captain in the middle and his agents round him. One glance: how many are at work, who needs you, what is broken, whether the server is well. A running ray is an agent at work, a ring with a point needs you, a cross is broken. When work is handed over, a light travels to the agent and comes back with the result. A tap on a name shows what it does, three questions, its last results, and "Talk to ..." for that agent alone.

![The first page on a phone and one agent opened](docs/images/home.png)

**One tap on the globe and you talk.**
- It notices when you have finished, answers aloud, sentence by sentence, and listens again. It ends with a tap or after two minutes of silence.
- **Speak over the answer** and it stops within a quarter of a second. It knows how far you heard it. A "mhm" or a cough lets it go on at the same word.
- The words turn light as they are spoken; an interrupted answer shows where it stopped.
- **Hold the globe** instead and let go to send. Slide off it to forget what you said. Or type.
- Tables and lists of an agent are folded under the answer. Results of slow work come when they are ready.
- **Actions that matter wait for your tap.** The buttons take nothing in their first half second, so that a finger on its way elsewhere does not count.
- **Soft sounds** instead of filler words: listening, sent, working (only after 1.2 seconds), a result is there, nothing heard, trouble. Made in the browser, never under the voice.
- **Nothing is lost.** Without a connection it says what is wrong and keeps your words, also when the app is closed. They are sent once. After two minutes it asks first.
- **Nothing but a touch opens the microphone,** and the red point is on exactly while it is open.

![Five screens of the phone: empty with the large globe, listening, the conversation with the globe as a button, a long answer with its list opened, and a question that needs a tap](docs/images/phone.png)

**The globe shows only what is real.** Its surface is the sound of the last second and a half: yours comes in from the poles, the orchestrator's goes out from the middle. Cyan is ready or listening, magenta thinking, green speaking, amber needs you, grey off. A body on the orbit is an agent at work, an open globe is an open question, and the scale around it is how much of the answer has been spoken.

| On a computer | |
|---|---|
| Hold the space bar | talk |
| Tap the space bar | start; again: send |
| Escape | stop speaking; if nothing is said yet, stop the work |

## Run it
Try it without any server or model, with invented answers:
```bash
git clone https://github.com/Parzon/orchestrator-app && cd orchestrator-app
PYTHONPATH=src python3 -m orchestrator_app serve        # http://127.0.0.1:8965
```
`?demo` at the end of any address of the app does the same inside the page.

For real, the [orchestrator](https://github.com/Parzon/orchestrator) serves the folder `web/`: set `web = "~/projects/orchestrator-app/web"` in its `settings.toml`. There is no build step. Browsers give the microphone only to `https://` or to `localhost`. For the phone see [docs/iphone.md](docs/iphone.md).

| Address | |
|---|---|
| `/?listen` | listen at once, for a Shortcut |

The sounds as files, for other devices or to listen to: `node tools/render-sounds.mjs FOLDER`.

Tests: `./check`. It needs [uv](https://docs.astral.sh/uv/); with `node` (18 or later) and Chrome it also tests the app itself, and says so when it cannot.

## Measured
On the server, in Chrome 152 and Node 18, with other work on the machine. Not on a phone.

| | |
|---|---|
| Finger up to first sound: the app's own share | 90 ms (the orchestrator answers at once) |
| The same, when each request takes 50 / 100 / 150 ms on its way | 0.24 / 0.39 / 0.55 s |
| End of speech noticed, hands-free | 1.1 s after the last word |
| He speaks over the answer: from his first sound to silence | 165 to 240 ms (3 runs) |
| ... noticed, voices never used for tuning, usual echo | 96 of 96 |
| "Mhm", cough, laugh in a quiet room: the answer goes on | 103 of 111 |
| Pause between two sentences | 0.39 to 0.46 s |
| Right end in 73 sentences, with music or a fan 5 dB softer than the voice | 72 |
| ... with a television 20 dB softer / 10 dB softer | 69 / 50 |
| Voice detector, for 32 ms of sound | 0.35 ms |

## How it is built
See [docs/architecture.md](docs/architecture.md). Decisions that are hard to reverse are in [docs/decisions/](docs/decisions/). For the orchestrator it is also an agent that answers questions about the app: [docs/agent.toml](docs/agent.toml).

## Limits
- **A television is speech.** In hands-free sentences from it are sent, and after your "mhm" it can end an answer. For a room use a device with a wake word: [room-voice](https://github.com/Parzon/room-voice).
- No wake word, nothing while the phone is locked or shows another app, no push messages. Why: [docs/iphone.md](docs/iphone.md).
- Interrupting by voice was measured with computed echoes, not with a real phone on a table. Without any echo cancelling only a tap interrupts.
- The noises in the measurements are made, the sentences are read aloud. Real rooms are worse.
- One owner. Whoever can open the address can talk.

## Licence
MIT. In this repository, with their own licences: the voice detector [Silero VAD](https://github.com/snakers4/silero-vad) 6.3 (MIT, `web/ear/silero-LICENSE.txt`) and the typeface [B612](https://github.com/polarsys/b612) (SIL Open Font License 1.1, `web/fonts/OFL.txt`). The voices in `web/demo/sounds` and `tests/speech` were made with [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) (Apache-2.0). Nothing else is needed at run time.
