// From frames of sound to "somebody said this". Holds what was heard until it is known whether it matters:
// the moment before a voice is noticed belongs to the sentence too. Everything stays in memory and is dropped here.

import { EchoGuard } from "./echo.js";
import { Endpoint, FRAME_MS } from "./endpoint.js";
import { FRAME } from "./net.js";

const BEFORE = Math.ceil(480 / FRAME_MS);               // frames kept from before the voice was noticed
const BEFORE_OVER_ANSWER = Math.ceil(1000 / FRAME_MS);  // over an answer, or just after it, it takes longer to be sure
const BEFORE_PRESS = Math.ceil(320 / FRAME_MS);         // a finger comes down while the first word is already begun
const BEFORE_WORD = Math.ceil(320 / FRAME_MS);          // before the first noticed frame of a voice over an answer: recognisers
                                                        // lose a short word in a long silence, and soft first sounds
const SOFT_START = 2;                                   // frames of it that may hold a soft first sound; what is before them is
                                                        // only the rest of our own voice, and would be written down as words
const AFTER = Math.ceil(260 / FRAME_MS);                // of the silence at the end; the rest only costs time
const LONGEST = Math.ceil(120_000 / FRAME_MS);

const SHORTEST_MS = 500;                                // no word is shorter, with the moment before and after it

export const OWN_SOUND = Infinity;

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
    this.surest = this.loudest = 0;                     // of the recording: how likely a voice, how loud
    this.rest();
  }

  /** Only measure; keep nothing but the last moment. */
  rest() { this.mode = "rest"; this.take = null; this.endpoint.reset(); }

  /** The microphone is closed: the last moment is not a part of what comes next time. */
  forget() { this.rest(); this.before = []; }

  /** Wait for a voice, and give what it said when it stops. */
  watch() { this.mode = "watch"; this.take = null; this.endpoint.reset(); }

  /** Keep everything from now on until `finish`: the owner holds the button. */
  record() { this.mode = "record"; this.take = this.before.slice(-BEFORE_PRESS); this.surest = 0; this.loudest = 0; }

  /** What has been kept so far, and rest. Null when there is too little to be a word. */
  finish() {
    const { take } = this;
    this.rest();
    return take && take.length * FRAME_MS >= SHORTEST_MS ? join(take) : null;
  }

  get pausePassed() { return this.mode === "watch" ? this.endpoint.pausePassed : 0; }

  /**
   * One frame of FRAME samples. `playing` is how loud an echo of the answer may be in it, null when there is none, and
   * OWN_SOUND when one of our short sounds is in the air: then nobody can say who that was.
   * Returns { level, probability, event: null | "begin" | "nothing" | "end" | "full", samples }.
   */
  hear(frame, playing = null) {
    const level = levelOf(frame);
    const probability = this.net.hear(frame);
    this.before = [...this.before, frame].slice(-BEFORE_OVER_ANSWER);
    this.loudest = Math.max(this.loudest, level);
    if (playing === null) this.surest = Math.max(this.surest, probability);      // our own sounds are no voice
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
    if (playing === OWN_SOUND) return { event: null };
    if (playing !== null) return this.overAnswer(probability, level, playing);
    if (this.endpoint.next(probability, level)?.event !== "begin") return { event: null };
    this.take = this.before.slice(this.sinceAnswer < BEFORE ? -BEFORE_OVER_ANSWER : -BEFORE);
    return { event: "begin" };
  }

  overAnswer(probability, level, playing) {
    if (!this.guard.next({ probability, heard: level, playing })) return { event: null };
    this.take = this.before.slice(-(this.guard.since + BEFORE_WORD)).map((frame, i, all) => (i < all.length - this.guard.since - SOFT_START ? new Float32Array(frame.length) : frame));
    this.endpoint.assume(level, this.guard.since * FRAME_MS);
    this.endpoint.isOver = true;
    this.guard.start();
    return { event: "begin" };
  }

  follow(frame, probability, level) {
    this.take.push(frame);
    const result = this.endpoint.next(probability, level);
    if (!result) return { event: null };
    const take = this.take;
    this.take = null;
    if (result.event === "nothing") return { event: "nothing" };
    const silence = Math.max(0, Math.round(result.silenceMs / FRAME_MS) - AFTER);
    return { event: "end", samples: join(take.slice(0, take.length - silence)) };
  }
}

function join(frames) {
  const sound = new Float32Array(frames.length * FRAME);
  frames.forEach((frame, i) => sound.set(frame, i * FRAME));
  return sound;
}
