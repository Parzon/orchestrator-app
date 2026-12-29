import assert from "node:assert/strict";
import { test } from "node:test";
import { faceOf } from "../../web/talk/face.js";
import { pauseAfter } from "../../web/talk/speaker.js";
import { answer, settle, sound, world } from "./world.mjs";
import { spokenTo, verdictOf } from "../../web/talk/entries.js";

test("hold, speak, let go: it is sent, answered aloud, and reported as played", async () => {
  const { talk, link, mouth, ears, clock } = await world();
  await talk.press();
  assert.equal(ears.listener.mode, "record");
  clock.time += 1500;
  talk.release();
  await clock.pass(280);
  assert.equal(ears.isOpen, true, "the last syllable is still taken");
  assert.equal(link.named("hear").length, 0);
  await clock.pass(30);
  assert.equal(ears.isOpen, false);
  const [, , options] = link.named("hear")[0];
  assert.equal(options.speak, true);
  assert.equal(options.startedMsAgo, 1800);
  await link.update("t1", { heard: "what is on", ...answer("One.", "Two.") });
  assert.deepEqual(mouth.played, ["t1/0"]);
  await mouth.end();
  await clock.pass(500);
  await mouth.end();
  assert.deepEqual(link.named("played").map(([, , n, event]) => `${n} ${event}`), ["0 started", "0 ended", "1 started", "1 ended"]);
  assert.equal(talk.list.last.heard, "what is on");
});

test("the first sentence is played while the rest is still being made", async () => {
  const { hold, link, mouth, clock } = await world();
  await hold();
  await link.update("t1", { heard: "x", state: "working", text: "One.", sounds: [sound(0, "One.")] });
  assert.deepEqual(mouth.played, ["t1/0"]);
  await mouth.end();
  assert.equal(mouth.played.length, 1);
  await link.update("t1", answer("One.", "Two."));
  await clock.pass(500);
  assert.deepEqual(mouth.played, ["t1/0", "t1/1"]);
});

test("a pause like between people: after a sentence, longer after a question, none when the next one is late", async () => {
  assert.deepEqual(["It is off.", "Really?", "He said “now.”", "Everything is fine,", "and then"].map(pauseAfter), [430, 600, 430, 220, 150]);
  const { hold, link, mouth, clock } = await world();
  await hold();
  await link.update("t1", { heard: "x", ...answer("One.", "Two?", "Three.") });
  await mouth.end();
  await clock.pass(230);
  assert.equal(mouth.played.length, 1, "it holds the next one back");
  await clock.pass(40);
  assert.equal(mouth.played.length, 2);
  await mouth.end();
  await clock.pass(400);
  assert.equal(mouth.played.length, 2);
  await clock.pass(40);
  assert.equal(mouth.played.length, 3);
});

test("a sentence that is made late begins at once", async () => {
  const { hold, link, mouth, clock } = await world();
  await hold();
  await link.update("t1", { heard: "x", state: "working", text: "One.", sounds: [sound(0, "One.")] });
  await mouth.end();
  await clock.pass(900);
  await link.update("t1", answer("One.", "Two."));
  assert.equal(mouth.played.length, 2);
});

test("the owner who speaks in the pause between two sentences is not talked over", async () => {
  const { talk, hold, link, mouth, clock } = await world();
  await hold();
  await link.update("t1", { heard: "x", ...answer("One.", "Two.") });
  await mouth.end();
  await talk.press();
  await clock.pass(2000);
  assert.equal(mouth.played.length, 1);
});

test("the words are done long before their sounds: they are still played", async () => {
  for (const state of ["done", "failed"]) {
    const { hold, link, mouth } = await world();
    await hold();
    await link.update("t1", { heard: "x", state, text: "One." });
    await link.update("t1", { sounds: [sound(0, "One.")] });
    await link.update("t1", { sounds_complete: true });
    assert.deepEqual(mouth.played, ["t1/0"], state);
  }
});

test("a recording that cannot hold a word is answered here at once, with a line and a sound", async () => {
  for (const [listener, words] of [[{ nothing: true }, /too short/], [{ loudest: 0 }, /Nothing came from the microphone/], [{ surest: 0.05 }, /did not hear any words/]]) {
    const { talk, ears, hold, link, cues } = await world();
    Object.assign(ears.listener, listener);
    await hold();
    assert.equal(link.named("hear").length, 0);
    assert.match(talk.hint, words);
    assert.deepEqual(cues.played, ["listening", "nothing"]);
    await talk.press();
    assert.equal(talk.hint, null);
  }
});

test("a soft voice is sent as long as the voice detector is not there to judge it", async () => {
  const { ears, hold, link } = await world();
  Object.assign(ears.listener, { surest: 0.05, net: { isExact: false } });
  await hold();
  assert.equal(link.named("hear").length, 1);
});

test("the finger is lifted before the microphone was open: it says so", async () => {
  const { talk, ears, clock, cues, link } = await world();
  let allow;
  ears.slow = new Promise((done) => { allow = done; });
  void talk.press();
  clock.time += 900;
  talk.release();
  allow();
  await settle();
  assert.match(talk.hint, /not open yet/);
  assert.deepEqual(cues.played, ["nothing"]);
  assert.equal(link.named("hear").length, 0);
});

test("a call takes the microphone away in the middle of a sentence: the half is sent", async () => {
  const { talk, link, clock } = await world();
  await talk.press();
  clock.time += 2000;
  talk.earsLost(new Float32Array(32000));
  await settle();
  assert.equal(link.named("hear").length, 1);
  assert.equal(talk.take, null);
});

test("the first sound is asked for before it exists, and once", async () => {
  const { hold, link, mouth } = await world();
  await hold();
  assert.deepEqual(link.named("sound"), [["sound", "t1", 0]]);
  await link.update("t1", { heard: "x", ...answer("One.") });
  assert.deepEqual(mouth.played, ["t1/0"]);
  assert.equal(link.named("sound").length, 1);
});

test("a tap starts and the next tap sends", async () => {
  const { talk, link, clock } = await world();
  void talk.press();
  talk.keepOn();
  await settle();
  assert.equal(talk.take.by, "tap");
  talk.finish();
  talk.finish();
  await clock.pass(300);
  assert.equal(link.named("hear").length, 1);
});

test("a tap that is forgotten: silence sends the words, and without words it is dropped", async () => {
  const one = await world();
  await one.talk.press(); one.talk.keepOn();
  await one.frames({ probability: 0.9 }, 30);
  await one.frames({ probability: 0.1 }, 180);
  assert.equal(one.link.named("hear").length, 0, "5.8 seconds of thinking are allowed");
  await one.frames({ probability: 0.1 }, 10);
  assert.equal(one.link.named("hear").length, 1);
  const two = await world();
  await two.talk.press(); two.talk.keepOn();
  await two.frames({ probability: 0.1 }, 300);
  assert.equal(two.link.named("hear").length, 0);
  assert.equal(two.ears.isOpen, false);
});

test("sliding away forgets what was said", async () => {
  const { talk, link, ears } = await world();
  await talk.press();
  talk.discard();
  await settle();
  assert.equal(link.named("hear").length, 0);
  assert.equal(ears.isOpen, false);
});

test("the finger is lifted while the phone still asks for permission: nothing stays open", async () => {
  const { talk, ears, link } = await world();
  let allow;
  ears.slow = new Promise((done) => { allow = done; });
  const pressed = talk.press();
  talk.release();
  allow();
  await pressed;
  await settle();
  assert.equal(ears.isOpen, false);
  assert.equal(talk.take, null);
  assert.equal(link.named("hear").length, 0);
});

test("the microphone is never open while the answer is played", async () => {
  const made = await world({ settings: { free: true } });
  await made.begin();
  const { talk, link, mouth, ears, clock } = made;
  assert.equal(ears.listener.mode, "watch");
  await made.speak();
  await link.update("t1", { heard: "x", ...answer("One.", "Two.") });
  assert.equal(ears.isOpen, false);
  await mouth.end();
  assert.equal(ears.isOpen, false);
  await clock.pass(500);
  await mouth.end();
  await clock.pass(10);
  assert.equal(ears.listener.mode, "watch", "and afterwards it listens again");
  assert.ok(!made.microphoneWhilePlaying);
  assert.equal(talk.mic, "open");
});

test("a touch interrupts the answer and listens at once; the work is not stopped", async () => {
  const { talk, hold, link, mouth, ears, clock } = await world();
  await hold();
  await link.update("t1", { heard: "x", ...answer("One.", "Two.") });
  await talk.press();
  assert.equal(mouth.current, null);
  assert.equal(ears.listener.mode, "record");
  assert.equal(link.named("stop").length, 0);
  talk.release();
  await clock.pass(300);
  assert.equal(mouth.played.length, 1, "the rest of the first answer is not read out later");
});

const TALK = { settings: { free: true, interrupt: true } };
const LONG = "The dentist is at eleven today.";
const spokenTo_ = [[0, 3], [300, 11], [650, 14], [800, 17], [950, 24], [1300, 31]];

/** An answer of two sentences is being spoken in hands-free. */
async function speaking() {
  const made = await world(TALK);
  await made.begin();
  await made.speak();
  const { text, sounds, ...rest } = answer(LONG, "Two.");
  await made.link.update("t1", { heard: "x", event: "answering", text, sounds: [{ ...sounds[0], words: spokenTo_ }, sounds[1]], ...rest });
  assert.equal(made.ears.isOpen, true, "it goes on listening");
  assert.ok(made.mouth.isPlaying);
  return made;
}

test("he speaks over the answer: it is held at once, and ends when the words were meant for us", async () => {
  const made = await speaking();
  await made.frames({ event: "begin" });
  assert.equal(made.mouth.held, true);
  await made.frames({ event: "end", samples: new Float32Array(16000) });
  const [, , options] = made.link.named("hear")[1];
  assert.deepEqual(options.over, { key: made.talk.list.withId("t1").key, id: "t1", n: 0, atMs: 700 });
  await made.link.update("t2", { heard: "no, tell me about tomorrow", event: "sent", state: "thinking" });
  assert.equal(made.mouth.held, true, "nothing is known yet");
  await made.link.update("t2", { event: "working", state: "thinking", steps: [{ agent: "voice", state: "working" }] });
  assert.equal(made.mouth.held, true, "nor now: the Captain thinks about it");
  await made.link.update("t2", { event: "working", state: "working", steps: [{ agent: "day", state: "working" }] });
  assert.equal(made.mouth.current, null);
  assert.equal(made.talk.list.withId("t1").saidTo, 14, "he heard: The dentist is");
  assert.deepEqual(made.link.named("played").at(-1), ["played", "t1", 0, "started"], "the words themselves said where he interrupted");
  await made.link.update("t1", { interrupted: true, said_to: 11 });
  assert.equal(made.talk.list.withId("t1").saidTo, 11, "the orchestrator knows better");
  await made.link.update("t2", answer("Tomorrow is free."));
  await made.clock.pass(1000);
  assert.deepEqual(made.mouth.played, ["t1/0", "t2/0"], "the second sentence of the first answer is never spoken");
});

test("a mhm, a cough, the television: the answer goes on at the word where it stopped", async () => {
  for (const values of [{ heard: "mhm", event: "no-answer", state: "done" }, { event: "nothing-heard", state: "done" }]) {
    const made = await speaking();
    await made.speak();
    assert.equal(made.mouth.held, true);
    await made.link.update("t2", values);
    assert.equal(made.mouth.held, false);
    assert.deepEqual(made.mouth.resumed, spokenTo_);
    assert.equal(made.talk.list.all().length, 1, "and nothing of it is on the screen");
    await made.mouth.end();
    await made.clock.pass(500);
    assert.deepEqual(made.mouth.played, ["t1/0", "t1/1"]);
  }
});

test("a sound that is over before it is a word: on it goes, and nothing was sent", async () => {
  const made = await speaking();
  await made.frames({ event: "begin" });
  await made.frames({ event: "nothing" });
  assert.equal(made.mouth.held, false);
  assert.equal(made.link.named("hear").length, 1);
});

test("its own voice in the microphone is not an interruption, and the guard learns the room again", async () => {
  const made = await speaking();
  await made.speak();
  await made.link.update("t2", { heard: "dentist is at eleven today", event: "working", state: "working" });
  assert.equal(made.mouth.held, false);
  assert.equal(made.ears.listener.guard.forgotten, 1);
});

test("he goes on speaking before it is known what the first words were: one sentence, still over the same place", async () => {
  const made = await speaking();
  await made.speak();
  await made.speak();
  await settle();
  const sent = made.link.named("hear");
  assert.equal(sent.length, 3);
  assert.ok(sent[2][1].byteLength > sent[1][1].byteLength * 1.8);
  assert.equal(sent[2][2].over.atMs, 700);
  assert.equal(made.mouth.held, true);
});

test("the connection breaks while the answer is held: it is not held for ever", async () => {
  const made = await speaking();
  made.link.there = false;
  await made.speak();
  await made.clock.pass(9000);
  assert.equal(made.mouth.held, false);
});

test("a tap says how far it was heard, once, before the new words are sent", async () => {
  const made = await speaking();
  made.mouth.at = 960;
  await made.talk.press();
  assert.deepEqual(made.link.named("played").at(-1), ["played", "t1", 0, "interrupted", 960]);
  assert.equal(made.talk.list.withId("t1").saidTo, 24);
  made.clock.time += 1500;
  made.talk.release();
  await made.clock.pass(1400);
  const names = made.link.calls.map(([name, , , event]) => (name === "played" ? event : name));
  assert.ok(names.lastIndexOf("interrupted") < names.lastIndexOf("hear"));
  assert.equal(names.filter((name) => name === "interrupted").length, 1);
  assert.equal(made.link.named("hear")[1][2].over, null);
});

test("words that follow a short pause join the sentence before", async () => {
  const made = await world({ settings: { free: true } });
  await made.begin();
  await made.speak();
  await made.speak();
  await settle();
  const sent = made.link.named("hear");
  assert.equal(sent.length, 2);
  assert.ok(sent[1][1].byteLength > sent[0][1].byteLength * 2, "the second one holds both");
  assert.deepEqual(made.link.named("stop").map(([, id]) => id), ["t1"]);
  assert.equal(made.talk.list.all().length, 1);
});

test("but not when an agent has begun", async () => {
  const made = await world({ settings: { free: true } });
  await made.begin();
  await made.speak();
  await made.link.update("t1", { heard: "x", state: "working", steps: [{ agent: "house", name: "House", state: "working" }] });
  await made.speak();
  assert.equal(made.link.named("stop").length, 0);
  assert.equal(made.talk.list.all().length, 2);
});

test("three recordings without words end hands-free without a word; a tap begins it again", async () => {
  const made = await world({ settings: { free: true } });
  await made.begin();
  for (const id of ["t1", "t2", "t3"]) { await made.speak(); await made.link.update(id, { state: "done", sounds_complete: true }); }
  assert.equal(made.ears.isOpen, false);
  assert.equal(made.talk.running, false);
  assert.equal(made.mouth.played.length, 0);
  assert.equal(made.talk.list.all().length, 0);
  await made.begin();
  assert.equal(made.ears.listener.mode, "watch");
});

test("nothing but a touch opens the microphone: not a question, not a setting, not the start, not coming back", async () => {
  const made = await world({ settings: { free: true } });
  assert.equal(made.ears.opened, 0);
  made.talk.set({ free: false }); made.talk.set({ free: true });
  await made.hold();
  await made.link.update("t1", { heard: "x", ...answer("Which one?") });
  await made.mouth.end();
  await made.clock.pass(5000);
  assert.equal(made.ears.opened, 1, "only the hold");
  await made.begin();
  assert.equal(made.ears.isOpen, true);
  made.talk.setVisible(false); made.talk.setVisible(true);
  await made.clock.pass(5000);
  assert.equal(made.ears.isOpen, false);
});

test("a tap begins hands-free, and a tap while it listens ends it", async () => {
  const made = await world({ settings: { free: true } });
  await made.begin();
  assert.equal(made.ears.listener.mode, "watch");
  await made.begin();
  assert.equal(made.ears.isOpen, false);
  assert.equal(made.link.named("hear").length, 0);
});

test("hands-free ends after two minutes of silence, but not while an answer is made", async () => {
  const made = await world({ settings: { free: true, interrupt: true } });
  await made.begin();
  await made.frames({}, 3650);
  assert.equal(made.ears.isOpen, true, "117 seconds");
  await made.speak();
  await made.frames({}, 4500);
  assert.equal(made.ears.isOpen, true, "144 seconds of waiting for the answer");
  await made.link.update("t1", { heard: "x", ...answer("One.") });
  await made.mouth.end();
  await made.clock.pass(10);
  await made.frames({}, 3650);
  assert.equal(made.ears.isOpen, true);
  await made.frames({}, 200);
  assert.equal(made.ears.isOpen, false);
  assert.equal(made.talk.running, false);
});

test("yes is sent once, however often it is touched", async () => {
  const made = await world();
  await made.hold();
  await made.link.update("t1", { heard: "x", ...answer("Unlock the door?"), state: "confirm", confirm: { id: "a", text: "Unlock the door?", tap: true } });
  await made.mouth.end();
  void made.talk.answer("nobody", true);
  await made.talk.answer(made.talk.list.last.key, true);
  await made.talk.answer(made.talk.list.last.key, true);
  assert.deepEqual(made.link.named("confirm"), [["confirm", "t1", "a", true]]);
});

test("a new conversation clears the screen and keeps a question that waits", async () => {
  const made = await world();
  await made.hold();
  await made.link.update("t1", { heard: "x", ...answer("One.") });
  await made.hold();
  await made.link.update("t2", { heard: "y", ...answer("Unlock?"), state: "confirm", confirm: { id: "a", text: "Unlock?", tap: true } });
  made.talk.startAnew();
  assert.deepEqual(made.talk.list.all().map((entry) => entry.id), ["t2"]);
  assert.deepEqual(made.keep.turns(), []);
});

test("leaving the app sends what was said so far and closes the microphone", async () => {
  const made = await world();
  await made.talk.press();
  made.talk.setVisible(false);
  await settle();
  assert.equal(made.ears.isOpen, false);
  assert.equal(made.link.named("hear").length, 1);
  await made.link.update("t1", { heard: "x", ...answer("One.") });
  assert.equal(made.mouth.played.length, 0, "it does not talk to an empty room");
  made.talk.setVisible(true);
  await settle();
  assert.deepEqual(made.mouth.played, ["t1/0"]);
});

test("the system takes the microphone (a call): it opens again by itself", async () => {
  const made = await world({ settings: { free: true } });
  await made.begin();
  made.ears.close();
  made.talk.earsLost();
  await made.clock.pass(1500);
  assert.equal(made.ears.listener.mode, "watch");
});

test("a browser that wants a touch first gets one, and no sentence is lost", async () => {
  const made = await world();
  made.mouth.block = true;
  await made.hold();
  await made.link.update("t1", { heard: "x", ...answer("One.") });
  assert.equal(made.talk.blocked, true);
  made.talk.touched();
  await settle();
  assert.deepEqual(made.mouth.played, ["t1/0"]);
});

test("without voice nothing is played, and the orchestrator need not speak", async () => {
  const made = await world({ settings: { voice: false } });
  await made.talk.type("  what is on  ");
  assert.deepEqual(made.link.named("say")[0].slice(1, 2), ["what is on"]);
  assert.equal(made.link.named("say")[0][2].speak, false);
  await made.link.update("t1", answer("One."));
  assert.equal(made.mouth.played.length, 0);
  await made.talk.type("   ");
  assert.equal(made.link.named("say").length, 1);
});

test("a result of slow work waits its turn, is claimed, and is read once", async () => {
  const made = await world();
  await made.hold();
  await made.link.update("t1", { heard: "x", ...answer("One.") });
  const result = made.link.begin({ kind: "work", heard: "compare", news: 7, ...answer("Ready.") });
  made.link.items = [result];
  made.link.release();
  await settle();
  assert.deepEqual(made.mouth.played, ["t1/0"], "not into the answer");
  await made.mouth.end();
  assert.deepEqual(made.mouth.played, ["t1/0", "t2/0"]);
  assert.equal(made.link.named("claim").length, 1);
  assert.equal(made.keep.newsSeen(), 7);
});

test("a result does not speak while an answer is awaited, and stands last on the screen", async () => {
  const made = await world();
  await made.hold();
  await made.link.update("t1", { heard: "x", state: "working" });
  made.link.items = [made.link.begin({ kind: "work", news: 1, at: new Date(made.clock.now() - 3_600_000).toISOString(), ...answer("Ready.") })];
  made.link.release();
  await settle();
  assert.equal(made.mouth.played.length, 0);
  assert.equal(made.talk.list.last.text, "Ready.");
  await made.link.update("t1", answer("One."));
  await made.mouth.end();
  assert.deepEqual(made.mouth.played, ["t1/0", "t2/0"]);
});

test("an answer that somebody else asked for is neither read out nor shown; our own is", async () => {
  const made = await world();
  const { session } = (await made.hold(), made.link.named("hear")[0][2]);
  await made.link.update("t1", { heard: "x", ...answer("One.") });
  await made.mouth.end();
  made.link.items = [made.link.begin({ kind: "turn", session: "a-test", news: 1, heard: "what time is it", ...answer("It is nine.") }), made.link.begin({ kind: "turn", session, news: 2, heard: "and?", ...answer("Two.") })];
  made.link.release();
  await settle();
  await made.clock.pass(1000);
  assert.deepEqual(made.mouth.played, ["t1/0", "t3/0"]);
  assert.ok(!made.talk.list.all().some((entry) => entry.text === "It is nine."));
  assert.equal(made.keep.newsSeen(), 2);
});

test("results from days ago are shown to a new device, not read out", async () => {
  const made = await world();
  made.link.items = [made.link.begin({ kind: "work", news: 1, at: new Date(made.clock.now() - 48 * 3_600_000).toISOString(), ...answer("Old.") })];
  made.link.release();
  await settle();
  assert.equal(made.talk.list.last.text, "Old.");
  assert.equal(made.mouth.played.length, 0);
});

test("a result that another device has claimed is shown, not read", async () => {
  const made = await world();
  made.link.claims = false;
  made.link.items = [made.link.begin({ kind: "work", news: 1, ...answer("Ready.") })];
  made.link.release();
  await settle();
  assert.equal(made.mouth.played.length, 0);
  assert.equal(made.talk.list.last.text, "Ready.");
});

test("a result arrives while the owner presses the globe: the microphone stays open and the result waits", async () => {
  const made = await world();
  let arrive;
  const { sound: real } = made.link;
  made.link.sound = async (...given) => { await new Promise((done) => { arrive = done; }); return real.apply(made.link, given); };
  made.link.items = [made.link.begin({ kind: "work", news: 1, ...answer("Ready.") })];
  made.link.release();
  await settle();
  await made.talk.press();
  arrive();
  await settle();
  assert.equal(made.ears.listener.mode, "record");
  assert.equal(made.mouth.played.length, 0);
  made.talk.discard();
  await settle();
  assert.deepEqual(made.mouth.played, ["t1/0"]);
});

test("Escape: first the speaking, then the work", async () => {
  const made = await world();
  await made.hold();
  await made.link.update("t1", { heard: "x", state: "working", text: "One.", sounds: [sound(0, "One.")] });
  made.talk.stop();
  assert.equal(made.link.named("stop").length, 0);
  await settle();
  made.talk.stop();
  assert.deepEqual(made.link.named("stop"), [["stop", "t1"]]);
});

test("the microphone line never lies", () => {
  const state = { mic: "closed", take: null, free: true, running: true, online: true, blocked: false, speaking: false, entry: null };
  assert.match(faceOf({ ...state, mic: "open" }).line, /^Listening/);
  for (const change of [{}, { running: false }, { mic: "refused" }, { mic: "opening" }, { speaking: true }]) assert.doesNotMatch(faceOf({ ...state, ...change }).line, /Listening/, JSON.stringify(change));
  assert.match(faceOf({ ...state, mic: "refused" }).line, /not allowed/);
  assert.equal(faceOf({ ...state, take: { by: "hold" }, mic: "opening" }).look, "ready", "not yet hearing");
  assert.equal(faceOf({ ...state, speaking: true, held: { n: 0 } }).line, "Making out the words", "it is silent, so it does not say that it speaks");
  assert.equal(faceOf({ ...state, entry: { delivery: "arrived", state: "confirm", confirm: { tap: true } } }).look, "needs");
});

test("which characters have been spoken: by the word times, by length without them, and not at all when the text differs", () => {
  const text = "First. The dentist is at eleven.";
  const sound_ = { text: "The dentist is at eleven.", seconds: 2, words: [[0, 3], [300, 11], [650, 14], [800, 17], [950, 25]] };
  assert.equal(text.slice(0, spokenTo(text, sound_, 700)), "First. The dentist is");
  assert.equal(spokenTo(text, sound_, 0), 10);
  assert.equal(spokenTo(text, { ...sound_, words: undefined }, 1000), 7 + 13);
  assert.equal(spokenTo("**First.** other", sound_, 700), null);
});

test("what came of words over an answer", () => {
  const entry = { delivery: "arrived", state: "hearing", heard: "", kind: "turn", event: null, steps: [], locked: [] };
  const considered = { ...entry, heard: "yes", state: "thinking", event: "working", steps: [{ agent: "voice", state: "working" }] };
  assert.equal(verdictOf(considered), null, "the Captain still thinks about whether that was meant for him");
  assert.equal(verdictOf({ ...considered, steps: [...considered.steps, { agent: "news", state: "working" }] }), "for-us");
  assert.equal(verdictOf(entry), null);
  assert.equal(verdictOf({ ...entry, event: "no-answer", heard: "mhm", state: "done" }), "not-for-us");
  assert.equal(verdictOf({ ...entry, heard: "stop", event: "done", state: "done" }), "for-us");
  assert.equal(verdictOf({ ...entry, heard: "stop", state: "thinking" }), "for-us", "an orchestrator without events");
  assert.equal(verdictOf({ ...entry, state: "done" }), "not-for-us");
});
