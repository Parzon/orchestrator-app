// Plays the sounds of tones.js with Web Audio. They obey the silent switch of the phone, as Web Audio does there. A
// sound context that slept through a locked screen can be dead without saying so (WebKit bug 291892): it is thrown away
// when the app is left, and when its clock stands still.

import { BREATH_SECONDS, CUES, breathOf, breathTone, toneOf } from "./tones.js";

const FADE_MS = 120;
const TOUCHES = { listening: 8, sent: 12, trouble: [18, 60, 18] };      // ms, only where a page may vibrate: not on iPhones

export class Cues {
  /** `isWanted()` is the switch in the settings. */
  constructor({ clock, isWanted, makeContext = () => new (globalThis.AudioContext ?? globalThis.webkitAudioContext)(), vibrate = (ms) => globalThis.navigator?.vibrate?.(ms) }) {
    Object.assign(this, { clock, isWanted, makeContext, vibrate });
    this.context = null;
    this.buffers = new Map();
    this.busyUntil = 0;
    this.bed = null;
    this.wait = 0;
  }

  /** One sound of CUES, now. */
  async play(name) {
    if (!this.isWanted()) return;
    this.vibrate(TOUCHES[name] ?? 0);
    this.busyUntil = this.clock.now() + CUES[name].seconds * 1000;
    const context = await this.ready();
    if (!context) { this.busyUntil = 0; return; }
    this.start(context, this.bufferOf(name, () => toneOf(name, context.sampleRate)), context.destination);
  }

  /** Whether one of the short sounds is in the air: the microphone hears it too. */
  get isSounding() { return this.clock.now() < this.busyUntil; }

  start(context, buffer, into, at = 0) {
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(into);
    source.start(at);
    return source;
  }

  bufferOf(name, make) {
    if (!this.buffers.has(name)) {
      const samples = make();
      const buffer = this.context.createBuffer(1, samples.length, this.context.sampleRate);
      buffer.copyToChannel(samples, 0);
      this.buffers.set(name, buffer);
    }
    return this.buffers.get(name);
  }

  /** A context that sounds, or null: before the first touch, or during a call. */
  async ready() {
    if (this.context && this.stands()) this.forget();
    try { this.context ??= this.makeContext(); } catch { return null; }
    const { context } = this;
    if (context.state !== "running") await Promise.race([context.resume().catch(() => {}), this.clock.sleep(250)]);
    return context.state === "running" && context === this.context ? context : null;
  }

  /** It says that it runs, but its clock has not moved since last time. */
  stands() {
    const [time, at] = [this.context.currentTime, this.clock.now()];
    const isDead = this.context.state === "closed" || (this.context.state === "running" && this.seen?.time === time && at - this.seen.at > 500);
    this.seen = { time, at };
    return isDead;
  }

  /** The app was left: begin with a fresh context next time. */
  forget() {
    this.wait += 1;
    this.bed = null;
    this.seen = null;
    this.buffers.clear();
    void this.context?.close?.().catch(() => {});
    this.context = null;
  }

  /** Something is being worked on. Goes on until `stopWorking`. */
  async startWorking(seed = Math.random()) {
    if (!this.isWanted() || this.bed) return;
    const wait = this.wait += 1;
    const context = await this.ready();
    if (!context || wait !== this.wait) return;
    const volume = context.createGain();
    volume.connect(context.destination);
    this.bed = { volume, sources: [] };
    const began = context.currentTime + 0.05;
    for (let n = 0; wait === this.wait; n += 1) {
      const { start, pitch, strength } = breathOf(n, seed);
      const wait_ms = (began + start - context.currentTime) * 1000 - 200;          // a little ahead: timers are late
      if (wait_ms > 0) await this.clock.sleep(wait_ms);
      if (wait !== this.wait) return;
      const loud = context.createGain();
      loud.gain.value = strength;
      loud.connect(volume);
      const source = this.start(context, this.bufferOf(`breath ${pitch}`, () => breathTone(pitch, context.sampleRate)), loud, Math.max(context.currentTime, began + start));
      this.bed.sources = [...this.bed.sources, source].slice(-Math.ceil(BREATH_SECONDS));
    }
  }

  /** The end of working: gone within FADE_MS. */
  stopWorking() {
    this.wait += 1;
    const { bed, context } = this;
    if (!bed) return;
    this.bed = null;
    const now = context.currentTime;
    bed.volume.gain.setValueAtTime(1, now);
    bed.volume.gain.linearRampToValueAtTime(0, now + FADE_MS / 1000);
    for (const source of bed.sources) source.stop(now + FADE_MS / 1000 + 0.02);
    this.busyUntil = Math.max(this.busyUntil, this.clock.now() + FADE_MS);
  }

  /** Resolves when nothing of ours sounds any more: a voice never begins over a sound. */
  async silence() {
    this.stopWorking();
    const left = this.busyUntil - this.clock.now();
    if (left > 0) await this.clock.sleep(left);
  }
}
