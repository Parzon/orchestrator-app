// When does somebody begin to speak, and when have they finished? One decision for each frame of 32 ms, from how
// likely the frame is speech and how loud it is. Pure: no clock, no microphone. Times are counted in frames.

import { FRAME } from "./net.js";
import { RATE } from "./resample.js";

export const FRAME_MS = (FRAME / RATE) * 1000;
export const LIMITS = {
  begins: 0.5,                 // more likely speech than not ...
  beginsMs: 96,                // ... for this long: a click is shorter
  ends: 0.35,                  // lower than `begins`, so that a soft syllable does not end the sentence
  pauseMs: 1000,               // silence that means "I am finished"; the lead's decision 12, people pause to think
  shortWordMs: 900,            // over an answer: no more speech than this is perhaps only a "mhm" or a "stop" ...
  shortPauseMs: 480,           // ... and is asked about sooner, because the voice is silent meanwhile
  shortestMs: 190,             // less speech than this in total is a cough or a door; "yes" has about 250
  longestMs: 60_000,
};
const LEVEL_FRAMES = 6;               // a level is the loudest of the last 190 ms, so that the gaps inside a word do not count
const FADE = 0.995;            // the speaker may lean back: half as loud after four seconds is still the speaker
const ABOVE_OTHERS = 1.5;      // the speaker is at least this much louder than other voices in the room
const SOFTEST = 0.2;            // of the speaker's own level: softer is a voice far away, or the television
const LOUDEST = 0.5;           // never ask for more than half of it, or a pause inside a sentence ends it
const OTHERS_MS = 700;           // a first voice shorter than this was the soft beginning of a sentence
const SOMEBODY_NEAR = 2.2;     // so much louder than what was heard so far: the owner has begun, over the television

/** next(probability, level) returns null, or {event: "begin"}, "end", or "nothing" (it was only a noise). */
export class Endpoint {
  constructor(limits = LIMITS) {
    this.limits = limits;
    this.reset();
  }

  /** Nobody speaks. */
  reset() {
    this.speaking = false;
    this.above = this.spokenMs = this.silenceMs = this.lengthMs = 0;
    this.levels = [];
    this.speaker = 0;                                      // how loud the one who speaks is
    this.background = 0;                                   // how loud other voices are, if there are any
    this.isOver = false;                                   // somebody speaks over an answer
  }

  /** The silence that ends this sentence. */
  get pauseMs() { return this.isOver && this.spokenMs < this.limits.shortWordMs ? this.limits.shortPauseMs : this.limits.pauseMs; }

  /** How much of the pause that ends a sentence has passed, 0 to 1; 0 when nobody has spoken. */
  get pausePassed() { return this.speaking ? Math.min(1, this.silenceMs / this.pauseMs) : 0; }

  /** Softer than this is not the one who speaks to us. */
  get softest() {
    return Math.min(this.speaker * LOUDEST, Math.max(this.speaker * SOFTEST, this.background * ABOVE_OTHERS));
  }

  next(probability, level) {
    this.levels = [...this.levels, level].slice(-LEVEL_FRAMES);
    return this.speaking ? this.whileSpeaking(probability) : this.whileQuiet(probability);
  }

  whileQuiet(probability) {
    this.above = probability >= this.limits.begins ? this.above + FRAME_MS : 0;
    if (this.above < this.limits.beginsMs) return null;
    this.assume(Math.max(...this.levels), this.above);
    return { event: "begin" };
  }

  /** Somebody speaks with this level, and has for so long: seen here, or by whoever watched instead. */
  assume(level, spokenMs = 7 * FRAME_MS) {
    this.reset();
    this.levels = [level];
    this.speaking = true;
    this.spokenMs = this.lengthMs = spokenMs;
    this.speaker = level;
  }

  whileSpeaking(probability) {
    this.lengthMs += FRAME_MS;
    const level = Math.max(...this.levels);
    if (level > this.speaker * SOMEBODY_NEAR && this.lengthMs > OTHERS_MS) this.background = Math.max(this.background, this.speaker);
    const isSpeaker = level >= this.softest;
    if (isSpeaker) this.speaker = Math.max(level, this.speaker * FADE);
    if (isSpeaker && probability >= this.limits.begins) this.spokenMs += FRAME_MS;
    this.silenceMs = isSpeaker && probability >= this.limits.ends ? 0 : this.silenceMs + FRAME_MS;
    if (this.silenceMs < this.pauseMs && this.lengthMs < this.limits.longestMs) return null;
    const event = this.spokenMs >= this.limits.shortestMs ? "end" : "nothing";
    const { silenceMs } = this;
    this.reset();
    return { event, silenceMs };
  }
}
