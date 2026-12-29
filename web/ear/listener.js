// From frames of sound to "somebody said this". Holds what was heard until it is known whether it matters:
// the moment before a voice is noticed belongs to the sentence too. Everything stays in memory and is dropped here.

import { EchoGuard } from "./echo.js";
import { Endpoint, FRAME_MS } from "./endpoint.js";
import { FRAME } from "./net.js";

const BEFORE = Math.ceil(480 / FRAME_MS);               // frames kept from before the voice was noticed
const BEFORE_OVER_ANSWER = Math.ceil(1000 / FRAME_MS);  // over an answer, or just after it, it takes longer to be sure
const AFTER = Math.ceil(260 / FRAME_MS);                // of the silence at the end; the rest only costs time
const LONGEST = Math.ceil(120_000 / FRAME_MS);

export const levelOf = (samples) => {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / (samples.length || 1));
};

export class Listener {
  /** `net.hear(frame)` says how likely a frame is speech. */
  constructor(net) {
    this.net = net;
    this.endpoint = new Endpoint();
    this.guard = new EchoGuard();
    this.before = [];
    this.sinceAnswer = Infinity;                        // frames
    this.rest();
  }

  /** Only measure; keep nothing but the last moment. */
  rest() { this.mode = "rest"; this.take = null; this.endpoint.reset(); }

  /** Wait for a voice, and give what it said when it stops. */
  watch() { this.mode = "watch"; this.take = null; this.endpoint.reset(); }

  /** Keep everything from now on until `finish`: the owner holds the button. */
  record() { this.mode = "record"; this.take = [...this.before.slice(-3)]; }

  /** What has been kept so far, and rest. Null when there is too little to be a word. */
  finish() {
    const { take } = this;
    this.rest();
    return take && take.length * FRAME_MS >= 300 ? join(take) : null;
  }

  get pausePassed() { return this.mode === "watch" ? this.endpoint.pausePassed : 0; }

  /**
   * One frame of FRAME samples. `playing` is the level of the answer that is being played, or null.
   * Returns { level, probability, event: null | "begin" | "nothing" | "end" | "full", samples }.
   */
  hear(frame, playing = null) {
    const level = levelOf(frame);
    const probability = this.net.hear(frame);
    this.before = [...this.before, frame].slice(-BEFORE_OVER_ANSWER);
    if (this.mode === "record") return { level, probability, ...this.keepOn(frame) };
    if (this.mode === "rest") return { level, probability, event: null };
    return { level, probability, ...this.watchFrame(frame, probability, level, playing) };
  }

  keepOn(frame) {
    this.take.push(frame);
    return this.take.length < LONGEST ? { event: null } : { event: "full", samples: this.finish() };
  }

  watchFrame(frame, probability, level, playing) {
    if (this.take) return this.follow(frame, probability, level);
    this.sinceAnswer = playing === null ? this.sinceAnswer + 1 : 0;
    if (playing !== null) return this.overAnswer(probability, level, playing);
    if (this.endpoint.next(probability, level)?.event !== "begin") return { event: null };
    this.take = this.before.slice(this.sinceAnswer < BEFORE ? -BEFORE_OVER_ANSWER : -BEFORE);
    return { event: "begin" };
  }

  overAnswer(probability, level, playing) {
    if (!this.guard.next({ probability, heard: level, playing })) return { event: null };
    this.guard.start();
    this.endpoint.assume(level);
    this.take = [...this.before];
    return { event: "begin" };
  }

  follow(frame, probability, level) {
    this.take.push(frame);
    const result = this.endpoint.next(probability, level);
    if (!result) return { event: null };
    const take = this.take;
    this.take = null;
    if (result.event === "nothing") return { event: "nothing" };
    const silence = Math.max(0, Math.round(this.endpoint.limits.pauseMs / FRAME_MS) - AFTER);
    return { event: "end", samples: join(take.slice(0, take.length - silence)) };
  }
}

function join(frames) {
  const sound = new Float32Array(frames.length * FRAME);
  frames.forEach((frame, i) => sound.set(frame, i * FRAME));
  return sound;
}
