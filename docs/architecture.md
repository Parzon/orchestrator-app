# Architecture

Four zoom levels (the C4 model). Stop reading when you know enough. Every diagram must be true today.

## Level 1: Context

```mermaid
flowchart LR
  owner([Owner]) -->|speaks, taps, types| app[Orchestrator app]
  app -->|recordings, words, yes or no| orchestrator[Orchestrator]
  orchestrator -->|turns: what is happening, the answer, its sounds| app
  orchestrator --> agents[The owner's agents]
```
The app is ears, mouth and face. It decides when somebody speaks and when they have finished, never what they want.

## Level 2: Containers

```mermaid
flowchart LR
  subgraph device [iPhone, Mac]
    page["The page (JavaScript, no framework)"]
    worker["Service worker: opens the app without a connection"]
    small[("localStorage: settings, name of the talk, last turns")]
    box[("IndexedDB: words that have not arrived")]
    page --- worker
    page --> small
    page --> box
  end
  page -->|"HTTPS over Tailscale: /api, /health"| service["orchestrator, 127.0.0.1:9960"]
  service -->|serves the files of| web["web/ of this repository"]
  pretend["orchestrator-app serve: a pretend orchestrator"] -.->|for tests and to try it| page
```

| Container | Technology | Runs as | Loses what if it dies |
|---|---|---|---|
| The page | JavaScript modules, WebGL 2, AudioWorklet | a tab or an icon on the Home Screen | the sentence that is being spoken at that moment |
| Service worker | `web/sw.js` | with the page | nothing, it holds copies of the files |
| Pretend orchestrator | Python 3.12, standard library | a command, for tests | its invented turns |
| Agent | `bin/app-agent` | started by the orchestrator for each question about the app | nothing |

There is no build step: what lies in `web/` is what runs. The page asks nobody but its own server for anything; the security policy of the server (`default-src 'self'; media-src 'self' blob:`) enforces it, and the pretend server sends the same one.

## Level 3: Components

```mermaid
flowchart TD
  app[app.js] --> controls[controls.js] & view[screen/view.js] & talk[talk/talk.js]
  app --> ears[ear/ears.js] & mouth[mouth.js] & link[link.js] & globe[screen/globe.js]
  talk --> cues[cue/cues.js] --> tones[cue/tones.js]
  talk --> speaker[talk/speaker.js] & messenger[talk/messenger.js] & list[talk/list.js]
  speaker & messenger & view --> entries[talk/entries.js]
  ears --> listener[ear/listener.js] --> endpoint[ear/endpoint.js] & echo[ear/echo.js]
  ears --> net[ear/net.js]
```

`Talk` knows neither the browser nor the network: ears, mouth, link, clock and storage are handed to it by `app.js`, so all of its behaviour is tested in node with false ones (`tests/web/world.mjs`).

| Module | One job | Pure? |
|---|---|---|
| `app.js` | Put the parts together | no |
| `page.js` | Which of the two pages is seen, and the way back | history is given |
| `captain.js` | What the main agent is called | storage is given |
| `controls.js` | Touches, keys, buttons, the keyboard of the phone | no |
| `link.js` | The orchestrator over HTTP; what is wrong when it cannot be reached | no |
| `mouth.js` | Play one sentence with one `<audio>` element, and know its level | no |
| `keep.js` | What the device remembers: settings, name of the talk, last turns | storage is given |
| `outbox.js` | Words that have not arrived, in IndexedDB | no |
| `demo.js` | `?demo`: a pretend orchestrator inside the page | no |
| `sw.js` | Open the app without a connection | no |
| `cue/tones.js` | The sounds of the app as samples | yes |
| `cue/cues.js` | Play them with Web Audio; never together with a voice | sound context is given |
| `ear/ears.js` | Open and close the microphone, notice when it is taken away | no |
| `ear/worklet.js` | Hand samples from the audio thread to the page | no |
| `ear/resample.js` | From 48 kHz to 16 kHz | yes |
| `ear/net.js` | The voice detector Silero VAD: how likely is this speech? | yes |
| `ear/endpoint.js` | When does a sentence begin and end? | yes |
| `ear/echo.js` | Is it the owner or the answer coming back? | yes |
| `ear/listener.js` | From frames of sound to one recording | yes |
| `ear/spectrum.js` | 32 bands for the globe | yes |
| `ear/wav.js` | Samples as a WAV file | yes |
| `talk/talk.js` | When to listen, what to do with what was heard, who has the floor | world is given |
| `talk/speaker.js` | What is spoken next; reports what was really played | world is given |
| `talk/messenger.js` | Deliver, keep, repeat, follow; news | world is given |
| `talk/list.js` | The exchanges on the screen; the only writer of them | yes |
| `talk/entries.js` | What one exchange is and what can be said about it | yes |
| `talk/face.js` | State to look and one line of words | yes |
| `home/crew.js` | From the registry's answer to the agents as the owner thinks of them; headline and lines | yes |
| `home/ring.js` | Where each name stands round the globe, and which one a finger means | yes |
| `home/watch.js` | Ask how the agents are while somebody looks | world is given |
| `home/home.js` | Draw the first page; light that travels with the work | no |
| `home/card.js` | One agent: what it does, three questions, its last results | no |
| `screen/parts.js` | Small pieces of the page that several screens use | document is given |
| `screen/view.js` | Draw the state into the page | no |
| `screen/markdown.js` | The Markdown of agents as elements, never as HTML | document is given |
| `screen/globe.js` | The globe | no |
| `screen/shaders.js` | Its programs for the graphics chip | text |
| `screen/awake.js` | The screen stays on while hands-free runs | no |

| Python module | One job | Needs |
|---|---|---|
| `__main__` | Command line | `agent`, `door`, `pretend` |
| `agent` | Fixed answers about the app, for the agent protocol | |
| `pretend` | Turns like those of the real orchestrator, from a script | |
| `door` | Puts `pretend` and `web/` on a port, as strict as the real one | `pretend` |

## Level 4: Code

**The path of a recording.** Entry in the list, written to IndexedDB, then sent. `delivery` says where it is:

```mermaid
stateDiagram-v2
  [*] --> sending: spoken or typed
  [*] --> kept: spoken without a connection
  sending --> arrived: the turn has come back, the copy here is deleted
  sending --> kept: no answer
  kept --> sending: connection is back (same key)
  kept --> asks: older than 2 minutes, or the server does not remember keys
  asks --> sending: owner taps Send
  asks --> [*]: owner taps Forget it
```

**End of speech.** Frames of 32 ms. Silero gives a probability; three frames above 0.5 begin a sentence, one second below 0.35 ends it. A frame that is much softer than the speaker (below a fifth) counts as silence even if it is speech: the television in the background must not hold the microphone open. In less than 0.19 s of speech there is no word.

**The first page.** `GET /api/agents` is the only list of agents. Entries with one name are one agent; its state is the louder one. Names stand in two arcs, at least 40 points apart on a phone, in the order of the registry, so an agent never moves. A ray runs only while its agent works. When nothing happens, no picture is drawn at all: the globe turns for 20 seconds after a touch and while somebody works.

**What the globe shows.** A texture of 32 bands and 48 moments (1.5 s) holds the sound that was really heard or played. Longitude is the band, latitude the age. From the poles to the middle when the owner speaks, from the middle to the poles when the orchestrator does. The scale around it: share of the answer that was spoken, or how much of the pause is left before a hands-free sentence is sent.

## Across all levels
- **State** has one writer each: the exchanges `talk/list.js`, the device's memory `keep.js`, unsent words `outbox.js`, the page `screen/view.js`.
- **What comes in from outside** is text and stays text: `screen/view.js` and `screen/markdown.js` never write HTML, links lead only to http and https.
- **The microphone** is open only while the red point is on. Only a touch opens it; in hands-free it opens again after each answer until a touch, thirty seconds of silence, three recordings without words, or leaving the app ends that.
- **When the power goes**, or iOS closes the app: words that were not delivered are in IndexedDB with their key and go out at the next start; words older than two minutes wait for a tap.
