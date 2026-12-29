import assert from "node:assert/strict";
import { test } from "node:test";
import { Cues } from "../../web/cue/cues.js";
import { CUES, breathOf, breathTone, toneOf, workingSound } from "../../web/cue/tones.js";
import { BANDS, bandsOf } from "../../web/ear/spectrum.js";
import { Listener, OWN_SOUND } from "../../web/ear/listener.js";
import { frames, join, levelOf, mix, net, silence, speech } from "./sound.mjs";
import { Clock, answer, settle, sound, world } from "./world.mjs";

const RATE = 16000;
const peakOf = (samples) => samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);

test("every sound is short, soft at both ends, and quieter than a voice", () => {
  const voice = levelOf(speech("kitchen"));
  for (const name of Object.keys(CUES)) {
    const tone = toneOf(name, RATE);
    assert.ok(tone.length / RATE < 0.4, name);
    assert.ok(peakOf(tone) <= 0.2501, `${name}: at most -12 dBFS`);
    assert.ok(Math.abs(tone[0]) < 0.001 && Math.abs(tone.at(-1)) < 0.001, `${name} clicks`);
    assert.ok(levelOf(tone) < voice * 0.75, name);
    const steepest = tone.reduce((most, sample, i) => Math.max(most, Math.abs(sample - (tone[i - 1] ?? 0))), 0);
    assert.ok(steepest < 0.12, `${name}: a jump of ${steepest}`);
  }
});

test("no beeps: hardly anything above 2 kHz", () => {
  for (const name of Object.keys(CUES)) {
    const bands = bandsOf(toneOf(name, RATE).slice(1600, 2112), RATE);
    assert.ok(Math.max(...bands.slice(Math.round(BANDS * 0.75))) < 0.3, `${name}: ${[...bands].map((band) => band.toFixed(1))}`);
  }
});

test("working is far below a voice, never quite still at first, sparser later, and no tune", () => {
  const bed = workingSound(60, RATE);
  assert.ok(peakOf(bed) < 0.07);
  const loudness = (from, to) => { const parts = []; for (let s = from; s < to; s += 0.5) parts.push(levelOf(bed.slice(s * RATE, (s + 0.5) * RATE))); return parts; };
  assert.ok(Math.min(...loudness(3, 18)) > 0.003, "it breathes, it does not stop");
  assert.ok(Math.min(...loudness(28, 58)) < 0.001, "later there is air");
  const order = Array.from({ length: 30 }, (_, n) => breathOf(n, 0.4).pitch);
  order.forEach((pitch, n) => assert.notEqual(pitch, order[n + 1], "the same breath twice"));
  for (const length of [1, 2, 3, 4]) assert.ok(order.some((pitch, n) => n + length < order.length && pitch !== order[n + length]), `it repeats after ${length}`);
  assert.ok(Math.abs(breathTone(220, RATE)[0]) < 1e-6);
});

test("the listening sound in the microphone is not taken for a voice", () => {
  const listener = new Listener(net());
  listener.record();
  let ms = 0;
  for (const frame of frames(join(toneOf("listening", RATE), silence(1)))) { listener.hear(frame, ms < 390 ? OWN_SOUND : null); ms += 32; }
  assert.ok(listener.surest < 0.15, `${listener.surest}: a recording with only this sound must count as empty`);
  const waiting = new Listener(net());
  waiting.watch();
  ms = 0;
  for (const frame of frames(join(toneOf("again", RATE), silence(2)))) { assert.equal(waiting.hear(frame, ms < 340 ? OWN_SOUND : null).event, null); ms += 32; }
  const spoken = new Listener(net());
  spoken.record();
  const words = speech("kitchen");
  for (const frame of frames(mix(words, join(toneOf("listening", RATE), silence(9)), 0.3))) spoken.hear(frame);
  assert.ok(spoken.surest > 0.9);
});

class FakeContext {
  constructor(state = "running") { this.state = state; this.sampleRate = 8000; this.destination = "out"; this.started = []; this.stopped = []; this.clock = null; }
  get currentTime() { return this.isDead ? 5 : this.clock.now() / 1000; }
  async resume() { if (this.mayRun) this.state = "running"; }
  async close() { this.state = "closed"; }
  createBuffer(_, length) { return { length, copyToChannel() {} }; }
  createGain() { return { gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime: (value, at) => { this.fade = { value, at }; } }, connect() {} }; }
  createBufferSource() { return { connect() {}, start: (at) => this.started.push(at), stop: (at) => this.stopped.push(at) }; }
}

function player(states = [], wanted = true) {
  const clock = new Clock();
  const made = [];
  const cues = new Cues({ clock, isWanted: () => wanted, vibrate() {}, makeContext: () => { const context = Object.assign(new FakeContext(states[made.length]), { clock, mayRun: states[made.length] !== "stuck" }); made.push(context); return context; } });
  return { clock, cues, made };
}

test("the switch silences everything", async () => {
  const { cues, made } = player([], false);
  await cues.play("sent");
  await cues.startWorking();
  assert.equal(made.length, 0);
});

test("a voice waits for the end of a sound, at most 0.4 s", async () => {
  const { cues, clock } = player();
  await cues.play("news");
  let isStill = false;
  void cues.silence().then(() => { isStill = true; });
  await clock.pass(300);
  assert.equal(isStill, false);
  await clock.pass(100);
  assert.equal(isStill, true);
});

test("working fades out within 150 ms and does not come back", async () => {
  const { cues, clock, made } = player();
  void cues.startWorking(0.2);
  await clock.pass(6000);
  const { length } = made[0].started;
  assert.ok(length >= 2);
  const at = clock.now() / 1000;
  let isStill = false;
  void cues.silence().then(() => { isStill = true; });
  assert.deepEqual([made[0].fade.value, made[0].fade.at - at < 0.15], [0, true]);
  await clock.pass(150);
  assert.equal(isStill, true);
  await clock.pass(20_000);
  assert.equal(made[0].started.length, length);
});

test("after a locked screen a dead context is replaced, and one that may not sound yet does no harm", async () => {
  const { cues, clock, made } = player();
  await cues.play("sent");
  made[0].isDead = true;
  await cues.play("sent");
  await clock.pass(2000);
  await cues.play("sent");
  assert.equal(made.length, 2);
  cues.forget();
  await cues.play("sent");
  assert.equal(made.length, 3);
  const before = player(["suspended", "suspended"]);
  before.made.length = 0;
  before.cues.makeContext = () => Object.assign(new FakeContext("suspended"), { clock: before.clock });
  const playing = before.cues.play("sent");
  await before.clock.pass(300);
  await playing;
  await before.cues.silence();                             // does not wait for a sound that never was
});

// ---- when what sounds ----

test("a question with a quick answer: listening, sent, and nothing else", async () => {
  const made = await world();
  await made.hold();
  await made.clock.pass(600);
  await made.link.update("t1", { heard: "x", ...answer("One.") });
  await made.mouth.end();
  assert.deepEqual(made.cues.played, ["listening", "sent"]);
});

test("a long wait sounds after 1.2 s, never under the voice, and comes back in a second wait", async () => {
  const made = await world();
  await made.hold();
  await made.clock.pass(1000);
  assert.equal(made.cues.working, false);
  await made.clock.pass(400);
  assert.equal(made.cues.working, true);
  await made.link.update("t1", { heard: "x", state: "working", text: "One.", sounds: [sound(0, "One.")] });
  assert.equal(made.cues.working, false);
  await made.mouth.end();
  await made.clock.pass(1300);
  assert.equal(made.cues.working, true, "the next piece takes long as well");
  await made.link.update("t1", answer("One.", "Two."));
  await made.mouth.end();
  await made.clock.pass(5000);
  assert.equal(made.cues.working, false);
  assert.ok(!made.together, "never at the same time as the voice");
});

test("no working sound while a question waits for the owner, without a connection, or when the app is left", async () => {
  const made = await world();
  await made.hold();
  await made.link.update("t1", { heard: "x", ...answer("Really?"), state: "confirm", confirm: { id: "a", text: "Really?", tap: true } });
  await made.mouth.end();
  await made.clock.pass(5000);
  assert.equal(made.cues.working, false);
  await made.hold();
  await made.clock.pass(1300);
  assert.equal(made.cues.working, true);
  made.talk.setVisible(false);
  assert.equal(made.cues.working, false);
});

test("hands-free: the microphone closes under the working sound, listens again with its own soft sign, and says when it ends", async () => {
  const made = await world({ settings: { free: true } });
  await made.begin();
  await made.speak();
  await made.clock.pass(2600);
  assert.equal(made.cues.working, true);
  assert.equal(made.ears.isOpen, false);
  await made.link.update("t1", { heard: "x", ...answer("One.") });
  await made.mouth.end();
  await made.clock.pass(10);
  assert.equal(made.ears.isOpen, true);
  await made.frames({}, 3800);
  assert.deepEqual(made.cues.played, ["listening", "sent", "working", "again", "closed"]);
});

test("a result has its sound before the voice; a failure has two low notes, once", async () => {
  const made = await world();
  made.link.items = [made.link.begin({ kind: "work", news: 1, ...answer("Ready.", "Done.") })];
  made.link.release();
  await settle();
  await made.mouth.end();
  assert.deepEqual(made.cues.played, ["news"]);
  await made.hold();
  await made.link.update("t2", { heard: "x", state: "failed", problem: "The notes are locked.", ...{ sounds_complete: true } });
  await made.link.update("t2", { problem: "The notes are locked." });
  assert.deepEqual(made.cues.played, ["news", "listening", "sent", "trouble"]);
});

test("words that cannot be sent: trouble, once", async () => {
  const made = await world();
  made.link.there = false;
  await made.hold();
  await made.clock.pass(9000);
  assert.deepEqual(made.cues.played, ["listening", "sent", "trouble"]);
});

test("what an agent does is shown and never spoken", async () => {
  const made = await world();
  await made.hold();
  await made.link.update("t1", { heard: "x", state: "working", sounds: [{ ...sound(0, "One moment."), kind: "progress" }] });
  assert.equal(made.mouth.played.length, 0);
  await made.link.update("t1", { state: "done", text: "One.", sounds: [{ ...sound(0, "One moment."), kind: "progress" }, sound(1, "One.")], sounds_complete: true });
  assert.deepEqual(made.mouth.played, ["t1/1"]);
});

test("nothing is said about a recording without words", async () => {
  const made = await world();
  await made.hold();
  await made.link.update("t1", { state: "done", text: "I did not hear anything.", sounds: [sound(0, "I did not hear anything.")], sounds_complete: true });
  assert.equal(made.mouth.played.length, 0);
  assert.deepEqual(made.cues.played, ["listening", "sent", "nothing"]);
  assert.match(made.talk.hint, /did not hear/);
});
