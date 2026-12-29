// Plays the answer, one sentence at a time, with a single <audio> element that a touch has unlocked. Not with Web
// Audio: see docs/decisions/0003. The sound is also read here, so that the globe shows the voice that is really heard.

import { levelOf } from "./ear/listener.js";
import { bandsOf } from "./ear/spectrum.js";
import { toWav } from "./ear/wav.js";

const LOOK = 512;
const ECHO_MS = 700;                      // so long after a sound its echo can still come out of the microphone: the way
                                          // through a Bluetooth speaker takes a third of a second
const LATE_MS = 60;                       // the two clocks are not better known than this
const KEPT_MS = 20_000;                   // sentences played longer ago than this are forgotten

/** The samples and rate of a WAV file with 16-bit samples. Throws if it is something else. */
export function readWav(buffer) {
  const view = new DataView(buffer);
  const word = (at) => String.fromCharCode(...new Uint8Array(buffer, at, 4));
  if (buffer.byteLength < 44 || word(0) !== "RIFF" || word(8) !== "WAVE") throw new Error("the answer's sound is not a WAV file");
  let [rate, channels, bits] = [0, 1, 0];
  for (let at = 12; at + 8 <= buffer.byteLength;) {
    const size = view.getUint32(at + 4, true);
    if (word(at) === "fmt ") [channels, rate, bits] = [view.getUint16(at + 10, true), view.getUint32(at + 12, true), view.getUint16(at + 22, true)];
    if (word(at) === "data") {
      if (bits !== 16 || !rate) throw new Error("the answer's sound does not have 16 bits");
      const count = Math.floor(Math.min(size, buffer.byteLength - at - 8) / 2 / channels);
      return { rate, samples: Float32Array.from({ length: count }, (_, i) => view.getInt16(at + 8 + i * 2 * channels, true) / 32768) };
    }
    at += 8 + size + (size % 2);
  }
  throw new Error("the answer's sound is empty");
}

const SILENT_SHARE = 0.02;                // of the loudest moment: -34 dB, below it there is no speech
const BEFORE_S = 0.04;                    // of the silence round a sentence that stays: soft consonants live there
const AFTER_S = 0.09;
const CUT_MS = 120;                       // a word that was heard for less than this was not heard

/** The sentence without the silence round it: voices put very different pauses there, and the first sound should not
    begin with one. `cut` is what was taken away at the beginning, in seconds. */
export function trimmed({ rate, samples }) {
  const step = Math.round(rate / 100);
  const levels = Array.from({ length: Math.ceil(samples.length / step) }, (_, i) => levelOf(samples.subarray(i * step, (i + 1) * step)));
  const least = levels.reduce((most, level) => Math.max(most, level), 0) * SILENT_SHARE;
  const first = levels.findIndex((level) => level > least);
  if (first < 0) return { rate, samples, cut: 0 };
  const from = Math.max(0, first * step - Math.round(BEFORE_S * rate));
  const to = Math.min(samples.length, (levels.findLastIndex((level) => level > least) + 1) * step + Math.round(AFTER_S * rate));
  return { rate, samples: samples.slice(from, to), cut: from / rate };
}

export class Mouth {
  constructor(element, { silence, now = () => performance.now() }) {
    this.element = element;
    this.now = now;
    this.spans = [];                      // what was in the air: { sound, began, until }, times in ms of now()
    this.silence = silence;
    this.sound = null;
    this.unlocked = false;
  }

  /** Call inside a touch: from then on this element may play by itself. */
  unlock() {
    if (this.unlocked || this.sound) return;
    this.element.src = URL.createObjectURL(new Blob([this.silence], { type: "audio/wav" }));
    this.element.play().then(() => { this.unlocked = true; }, () => {});
  }

  get isPlaying() { return Boolean(this.sound) && !this.element.paused; }

  /** Play one WAV file. Resolves with "ended", "stopped" or "blocked" (the browser wants a touch first). */
  async play(bytes) {
    this.stop();
    const sound = trimmed(readWav(bytes));
    const url = URL.createObjectURL(new Blob([toWav(sound.samples, sound.rate)], { type: "audio/wav" }));
    this.sound = sound;
    const over = new Promise((resolve) => {
      this.finish = (how) => {
        if (this.sound !== sound) return;
        this.rests();
        this.sound = null;
        this.element.onended = this.element.onerror = null;
        this.element.pause();
        URL.revokeObjectURL(url);
        resolve(how);
      };
    });
    this.element.onended = () => this.finish("ended");
    this.element.onerror = () => this.finish("stopped");
    this.element.src = url;                                   // set again each time, which some iPhones need
    try { await this.element.play(); this.unlocked = true; this.sounds(); } catch (error) {
      if (this.sound === sound && error.name === "NotAllowedError") this.finish("blocked");
    }
    return over;
  }

  /** Hold it, as somebody has begun to speak. */
  pause() { if (this.sound) { this.rests(); this.element.pause(); } }

  /** It was only a noise: on, from the beginning of the word that was cut, or a little before when `words` (as
      [[start_ms, end_character], ...]) are not known. */
  resume(words = null) {
    if (!this.sound) return;
    const at = this.placeMs - CUT_MS;
    const start = words?.findLast(([startMs]) => startMs <= at)?.[0] ?? at - 300;
    this.element.currentTime = Math.max(0, start / 1000 - this.sound.cut);
    this.element.play().then(() => this.sounds(), () => this.finish("blocked"));
  }

  stop() { this.finish?.("stopped"); }

  /** The seconds of this sentence that have been played. */
  get seconds() { return this.sound ? this.element.currentTime : 0; }

  /** The same as a place in the file that the orchestrator sent, in ms. */
  get placeMs() { return this.sound ? Math.round((this.element.currentTime + this.sound.cut) * 1000) : 0; }

  piece() {
    const { rate, samples } = this.sound;
    const from = Math.floor(this.element.currentTime * rate);
    return samples.subarray(from, from + Math.round((LOOK * rate) / 16000));
  }

  /** From now on this sentence is in the air. */
  sounds() {
    if (!this.sound) return;
    const now = this.now();
    this.spans = [...this.spans.filter(({ until }) => until > now - KEPT_MS), { sound: this.sound, began: now - this.element.currentTime * 1000, from: now, until: Infinity }];
  }

  /** And now it is not any more. */
  rests() {
    const span = this.spans.at(-1);
    if (span?.until === Infinity) span.until = this.now();
  }

  /** How loud an echo of the answer may have been at the moment `at`, or null when there was none: the loudest of the
      ECHO_MS before it, read from the sound itself and not from how it goes on now. */
  levelAt(at) {
    let level = null;
    for (const { sound: { rate, samples }, began, from, until } of this.spans) {
      const [first, last] = [Math.max(from, at - ECHO_MS), Math.min(until, at + LATE_MS)];
      if (first > last) continue;
      level ??= 0;
      const end = Math.min(samples.length, ((last - began) / 1000) * rate);
      for (let i = Math.max(0, Math.floor(((first - began) / 1000) * rate)); i < end; i += LOOK) level = Math.max(level, levelOf(samples.subarray(i, i + LOOK)));
    }
    return level;
  }

  get bands() { return this.isPlaying ? bandsOf(this.piece(), this.sound.rate) : null; }
}
