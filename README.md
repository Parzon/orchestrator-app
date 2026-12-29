# Orchestrator app

Talk to a home orchestrator from an iPhone or a Mac, in a plain web page.

![Five screens of the phone: empty with the large globe, listening, the conversation with the globe as a button, a long answer with its list opened, and a question that needs a tap](docs/images/phone.png)

**Status:** in use on an iPhone 14 Pro (Chrome on iOS, over Tailscale) since 29 December 2026, and tested in Chrome. What is not yet tried on a phone: [docs/iphone.md](docs/iphone.md).

## What it does
- **Hold the globe and speak, or tap to start and tap to send.** Slide off the globe to forget what you said.
- **One screen.** Empty, the globe is large. With a conversation, or while you type, it glides down and is the button beside the text field.
- **Hands-free** is a setting. A tap begins it; it notices when you have finished (after one second of silence, also over a fan or music), speaks the answer and listens again. Another tap, or thirty seconds of silence, ends it. **Nothing but a touch opens the microphone.**
- **Tap to interrupt.** The answer stops at once and the app listens.
- **You see what happens:** what was heard, which agent is at work on what, the sentence that is being spoken, tables and lists that an agent sends along (folded, a tap opens them), and results of slow work when they are ready.
- **Actions that matter wait for your tap.** A finger that was already on its way does not count: the buttons take nothing in their first half second.
- **Soft sounds** instead of filler words: listening, sent, working (only after 1.2 seconds), a result is there, nothing heard, trouble. They are made in the browser and never lie under the voice. A switch turns them off.
- **Nothing is lost.** Without a connection it says what is wrong ("Turn on Tailscale") and keeps your words, also when the app is closed. They are sent once. After two minutes it asks first.
- **Typing** does the same as speaking.

**The globe shows only what is real.** Its surface is the sound of the last second and a half: yours comes in from the poles, the orchestrator's goes out from the middle. Cyan is ready or listening, magenta thinking, green speaking, amber needs you, grey off. A body on the orbit is an agent at work, an open globe is an open question, and the scale around it is how much of the answer has been spoken.

**The red point** at the top is on exactly while the microphone is open.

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
| Right end in 73 sentences, with music or a fan 5 dB softer than the voice | 72 |
| ... with a television 20 dB softer / 10 dB softer | 69 / 50 |
| Voice detector, for 32 ms of sound | 0.35 ms |

## How it is built
See [docs/architecture.md](docs/architecture.md). Decisions that are hard to reverse are in [docs/decisions/](docs/decisions/). For the orchestrator it is also an agent that answers questions about the app: [docs/agent.toml](docs/agent.toml).

## Limits
- **A television is speech.** In hands-free sentences from it are sent. For a room use a device with a wake word: [room-voice](https://github.com/Parzon/room-voice).
- No wake word, nothing while the phone is locked or shows another app, no push messages. Why: [docs/iphone.md](docs/iphone.md).
- Interrupting by voice is a setting and off. It was tested with a made echo, not with a real loudspeaker in a room.
- The noises in the measurements are made, the sentences are read aloud. Real rooms are worse.
- One owner. Whoever can open the address can talk.

## Licence
MIT. In this repository, with their own licences: the voice detector [Silero VAD](https://github.com/snakers4/silero-vad) 6.3 (MIT, `web/ear/silero-LICENSE.txt`) and the typeface [B612](https://github.com/polarsys/b612) (SIL Open Font License 1.1, `web/fonts/OFL.txt`). The voices in `web/demo/sounds` and `tests/speech` were made with [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) (Apache-2.0). Nothing else is needed at run time.
