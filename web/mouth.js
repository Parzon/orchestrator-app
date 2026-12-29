// Plays the answer, one sentence at a time, with a single <audio> element that a touch has unlocked. Not with Web
// Audio: see docs/decisions/0003. The sound is also read here, so that the globe shows the voice that is really heard.

import { levelOf } from "./ear/listener.js";
import { bandsOf } from "./ear/spectrum.js";

const LOOK = 512;
const ECHO_MS = 700;                      // so long after a sound its echo can still come out of the microphone: the way
                                          // through a Bluetooth speaker, and frames that a busy device handles late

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

export class Mouth {
  constructor(element, { silence, now = () => performance.now() }) {
    this.element = element;
    this.now = now;
    this.tail = { until: 0, level: 0 };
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
    const sound = readWav(bytes);
    const url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
    this.sound = sound;
    const over = new Promise((resolve) => {
      this.finish = (how) => {
        if (this.sound !== sound) return;
        this.tail = { until: this.now() + ECHO_MS, level: this.loudest() };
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
    try { await this.element.play(); this.unlocked = true; } catch (error) {
      if (this.sound === sound && error.name === "NotAllowedError") this.finish("blocked");
    }
    return over;
  }

  /** Hold it, as somebody has begun to speak. */
  pause() { if (this.sound) this.element.pause(); }

  /** It was only a noise: a little back, and on. */
  resume() {
    if (!this.sound) return;
    this.element.currentTime = Math.max(0, this.element.currentTime - 0.4);
    this.element.play().catch(() => this.finish("blocked"));
  }

  stop() { this.finish?.("stopped"); }

  /** The seconds of this sentence that have been played. */
  get seconds() { return this.sound ? this.element.currentTime : 0; }

  piece() {
    const { rate, samples } = this.sound;
    const from = Math.floor(this.element.currentTime * rate);
    return samples.subarray(from, from + Math.round((LOOK * rate) / 16000));
  }

  /** The loudest moment of what was played in the last ECHO_MS. */
  loudest() {
    const { rate, samples } = this.sound;
    const end = Math.floor(this.element.currentTime * rate) + LOOK;
    let level = 0;
    for (let from = Math.max(0, end - Math.round((ECHO_MS / 1000) * rate)); from < Math.min(end, samples.length); from += LOOK) level = Math.max(level, levelOf(samples.subarray(from, from + LOOK)));
    return level;
  }

  /** How loud an echo of the answer may be now, or null when there can be none any more. */
  get level() {
    const tail = this.now() < this.tail.until ? this.tail.level : null;
    return this.isPlaying ? Math.max(this.loudest(), tail ?? 0) : tail;
  }

  get bands() { return this.isPlaying ? bandsOf(this.piece(), this.sound.rate) : null; }
}
