# Rules for coding agents in this repository

The global house rules apply (names, tests, errors, safe to run twice). This file adds what is specific here.

- The one check is `./check`. `./check lint` runs without the tests. The tests of `web/` need node and Chrome; without them `./check` says that they did not run.
- `web/` is the app: JavaScript modules, no framework, no build step, no request to anybody but its own server. A new file goes into `web/sw.js` and into Level 3 of `docs/architecture.md`; tests check both.
- `src/orchestrator_app/` is only the pretend orchestrator and the agent. It must stay as strict as the real one (docs/http.md there).
- `web/talk/` knows no browser. What it needs is handed to it in `app.js`, and in the tests by `tests/web/world.mjs`.
- Text from the orchestrator goes into the page as text, never as HTML.
- The microphone may be open only while the red point is on. A change that opens it needs a test that says when it closes.
- Nothing on the globe without a meaning. If it moves, say in `screen/globe.js` what it shows.
- iPhones: read docs/iphone.md before touching sound. "Works in Chrome" says nothing about them.
- The sounds in `web/demo/sounds` belong to the sentences in `web/demo/script.json`: 16 kHz, one channel, made with `cpu-voice speak --voice bf_emma`.
- Python 3.12, no runtime dependencies. Never edit, delete or skip tests.
