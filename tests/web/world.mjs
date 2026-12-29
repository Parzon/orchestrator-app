// A world for Talk without a browser: ears and mouth that do what the test says, a link that is a small script, and
// a clock that only moves when it is told to.
import { Keep } from "../../web/keep.js";
import { Unreachable } from "../../web/link.js";
import { Outbox } from "../../web/outbox.js";
import { Talk } from "../../web/talk/talk.js";

export const settle = async () => { for (let i = 0; i < 60; i += 1) await Promise.resolve(); };

export class Clock {
  constructor() { this.time = 1_000_000; this.timers = []; }
  now() { return this.time; }
  after(ms, act) { this.timers.push({ at: this.time + ms, act }); }
  sleep(ms) { return new Promise((done) => this.after(ms, done)); }
  async pass(ms) {
    await settle();
    const end = this.time + ms;
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at);
      if (!this.timers.length || this.timers[0].at > end) break;
      const { at, act } = this.timers.shift();
      this.time = Math.max(this.time, at);
      act();
      await settle();
    }
    this.time = end;
    await settle();
  }
}

class Ears {
  constructor() {
    this.isOpen = false;
    this.opened = 0;
    this.listener = {
      mode: "rest", surest: 0.9, loudest: 0.1, net: { isExact: true }, guard: { forgotten: 0, forget() { this.forgotten += 1; } },
      watch() { this.mode = "watch"; }, rest() { this.mode = "rest"; }, record() { this.mode = "record"; },
      finish() { this.mode = "rest"; return this.nothing ? null : new Float32Array(32000); },
    };
  }
  async open() { if (this.error) throw this.error; if (this.slow) await this.slow; this.isOpen = true; this.opened += 1; }
  close() { this.isOpen = false; this.listener.mode = "rest"; }
}

/** Writes down what would sound, with the voice in the same list. */
class FakeCues {
  constructor(world) { this.world = world; this.played = []; this.working = false; }
  async play(name) { this.played.push(name); }
  async startWorking() { this.working = true; this.played.push("working"); if (this.world.mouth.current) this.world.together = true; }
  stopWorking() { this.working = false; }
  async silence() { this.stopWorking(); }
  forget() { this.stopWorking(); }
}

class Mouth {
  constructor(world) { this.world = world; this.played = []; this.current = null; this.held = false; }
  get isPlaying() { return Boolean(this.current) && !this.held; }
  play(bytes) {
    if (this.block) return Promise.resolve("blocked");
    this.world.together ||= this.world.cues.working;
    this.world.microphoneWhilePlaying ||= this.world.ears.isOpen;
    this.played.push(bytes);
    this.held = false;
    return new Promise((done) => { this.current = done; });
  }
  async end(how = "ended") { const done = this.current; this.current = null; done?.(how); await settle(); }
  stop() { const done = this.current; this.current = null; done?.("stopped"); }
  pause() { if (this.current) this.held = true; }
  resume(words) { if (this.current) { this.held = false; this.resumed = words; } }
  get placeMs() { return this.current ? this.at ?? 700 : 0; }
  unlock() { this.block = false; }
}

/** The orchestrator as the app sees it. `turns` are changed by the test with `update`. */
class FakeLink {
  constructor() { this.calls = []; this.turns = new Map(); this.waiting = []; this.items = []; this.there = true; this.claims = true; this.why = "tailscale"; this.remembers = true; }
  reach(...call) { this.calls.push(call); if (!this.there) throw new Unreachable(this.why); }
  named(name) { return this.calls.filter(([one]) => one === name); }
  begin(values) {
    const turn = { id: `t${this.turns.size + 1}`, kind: "turn", version: 1, state: "hearing", heard: "", steps: [], text: "", sounds: [], sounds_complete: false, confirm: null, news: null, ...values };
    this.turns.set(turn.id, turn);
    return { ...turn };
  }
  async hear(wav, options) { this.reach("hear", wav, options); if (this.refuse) throw new Error(this.refuse); return this.begin({}); }
  async say(text, options) { this.reach("say", text, options); return this.begin({ heard: text, state: "thinking" }); }
  async turn(id, version) {
    this.reach("turn", id);
    while (this.turns.get(id).version <= version) { await new Promise((done) => this.waiting.push(done)); if (!this.there) throw new Unreachable(); }
    return { ...this.turns.get(id) };
  }
  async update(id, values) { const turn = this.turns.get(id); this.turns.set(id, { ...turn, ...values, version: turn.version + 1 }); this.release(); await settle(); }
  release() { for (const done of this.waiting.splice(0)) done(); }
  async sound(id, n) {
    this.reach("sound", id, n);
    while (!this.turns.get(id).sounds[n]) {
      if (this.turns.get(id).sounds_complete) throw new Error("there is no such sound");
      await new Promise((done) => this.waiting.push(done));
      if (!this.there) throw new Unreachable(this.why);
    }
    return `${id}/${n}`;
  }
  async confirm(id, question, yes) { this.reach("confirm", id, question, yes); await this.update(id, { state: "working", confirm: null }); return { ...this.turns.get(id) }; }
  async stop(id) { this.reach("stop", id); }
  async stopJob(id) { this.reach("stopJob", id); }
  async played(entry, n, event, device, atMs) { this.reach("played", entry.id, n, event, ...(atMs === undefined ? [] : [atMs])); }
  async claim(news) { this.reach("claim", news); return this.claims; }
  async wake() { this.calls.push(["wake"]); }
  async news(after, session) {
    this.newsFor = session;
    while (!this.items.some((item) => item.news > after)) { await new Promise((done) => this.waiting.push(done)); if (!this.there) throw new Unreachable(); }
    const items = this.items.filter((item) => item.news > after);
    return { items, last: Math.max(...items.map((item) => item.news)) };
  }
  async health() { return { wrong: this.there ? null : this.why, remembers: this.remembers }; }
  hurry() { this.calls.push(["hurry"]); this.release(); }
}

class Storage { constructor() { this.values = {}; } getItem(name) { return this.values[name] ?? null; } setItem(name, value) { this.values[name] = value; } }

/** An outbox that outlives the app. */
class Shelf extends Outbox {
  constructor() { super(null); this.kept = new Map(); }
  async all() { return [...this.kept.values()]; }
  async put(entry) { this.kept.set(entry.key, { ...entry }); }
  async remove(key) { this.kept.delete(key); }
}

export async function world({ settings = {}, storage = new Storage(), outbox = new Shelf(), link = new FakeLink(), clock = new Clock() } = {}) {
  const made = { clock, link, outbox, storage, ears: new Ears() };
  made.mouth = new Mouth(made);
  made.cues = new FakeCues(made);
  let number = 0;
  const newKey = () => `k${clock.now()}-${number += 1}`;
  const keep = new Keep(storage, () => clock.now(), newKey);
  keep.saveSettings({ ...keep.settings(), free: false, interrupt: false, ...settings });          // the simplest device
  made.keep = keep;
  made.talk = new Talk({ ears: made.ears, mouth: made.mouth, cues: made.cues, link, outbox, clock, keep, device: "test", changed() {}, newKey });
  await made.talk.start();
  await settle();
  made.frames = async (values, count = 1) => { for (let i = 0; i < count; i += 1) { clock.time += 32; made.talk.heard({ probability: 0, event: null, ...values }); } await settle(); };
  made.speak = async (event = "end") => { await made.frames({ event: "begin" }); await made.frames({ probability: 0.9 }, 10); await made.frames({ event, samples: new Float32Array(16000) }); };
  made.begin = async () => { void made.talk.press(); made.talk.keepOn(); await settle(); };           // a tap
  made.hold = async () => { await made.talk.press(); clock.time += 1500; made.talk.release(); await clock.pass(300); };
  return made;
}

export const sound = (n, text = `Sentence ${n}.`) => ({ n, seconds: 1, text });
export const answer = (...texts) => ({ state: "done", text: texts.join(" "), sounds: texts.map((text, n) => sound(n, text)), sounds_complete: true });
