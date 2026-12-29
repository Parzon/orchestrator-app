// Puts the parts together and connects them to touches and keys. The parts do not know each other; this file does.

import { Ears } from "./ear/ears.js";
import { toWav } from "./ear/wav.js";
import { Keep } from "./keep.js";
import { Link } from "./link.js";
import { Mouth } from "./mouth.js";
import { Outbox } from "./outbox.js";
import { Globe } from "./screen/globe.js";
import { Awake, Room } from "./screen/room.js";
import { View } from "./screen/view.js";
import { Talk } from "./talk/talk.js";
import { connectControls } from "./controls.js";

const options = new URLSearchParams(location.search);
const clock = { now: () => Date.now(), after: (ms, act) => setTimeout(act, ms), sleep: (ms) => new Promise((done) => setTimeout(done, ms)) };
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
const kind = /iPhone/.test(navigator.userAgent) ? "iphone" : /iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1 ? "ipad" : /Mac/.test(navigator.userAgent) ? "mac" : "device";

const keep = new Keep(options.has("demo") ? sessionStorage : localStorage, clock.now, newKey);
const device = keep.read("device", null) ?? `${kind}-${newKey().slice(0, 4)}`;
keep.write("device", device);

const link = options.has("demo") ? new (await import("./demo.js")).DemoLink() : new Link();
const outbox = options.has("demo") ? new Outbox(null) : await Outbox.open();
const mouth = new Mouth(document.getElementById("player"), { silence: toWav(new Float32Array(1600)) });

let view = null;
let due = false;
const changed = () => {                                             // many changes, one drawing
  if (due) return;
  due = true;
  queueMicrotask(() => { due = false; view?.render(); });
};

const ears = new Ears({
  playing: () => (talk.settings.interrupt ? mouth.level : null),      // otherwise the microphone was closed until now
  on: { heard: (frame) => { ears.level = frame.level; talk.heard(frame); }, lost: () => talk.earsLost() },
});
const talk = new Talk({ ears, mouth, link, outbox, clock, keep, device, changed, newKey });
if (options.has("room")) talk.settings.room = true;
if (options.get("mode") === "free") talk.settings.mode = "free";

const globe = new Globe(document.getElementById("glow"), () => mouth.bands ?? ears.bands);
document.body.classList.toggle("plain", !globe.works);
view = new View(talk, globe);
const awake = new Awake();
const room = new Room({ body: document.body, clock: document.getElementById("clock"), globe, changed });

const stayAwake = () => awake.keep(talk.visible && talk.free);
connectControls({ talk, link, keep, room, stayAwake });

const frame = () => { requestAnimationFrame(frame); view.place(); view.tick(); room.tick(talk.settings); };
requestAnimationFrame(frame);
globe.start();
view.render();
void stayAwake();
await talk.start();
if (options.has("listen") && !talk.free) { await talk.press(); talk.keepOn(); }     // from a Shortcut: listen at once
if ("serviceWorker" in navigator && !options.has("demo")) navigator.serviceWorker.register("sw.js").catch(() => {});
globalThis.orchestratorApp = { talk, globe };                       // for the tests in Chrome, and for a look with the inspector
