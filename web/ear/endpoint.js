// When does somebody begin to speak, and when have they finished? One decision for each frame of 32 ms, from how
// likely the frame is speech and how loud it is. Pure: no clock, no microphone. All times are in frames that were given to it.

import { FRAME } from "./net.js";
import { RATE } from "./resample.js";

export const FRAME_MS = (FRAME / RATE) * 1000;
export const LIMITS = {
  begins: 0.5,                 // more likely speech than not ...
  beginsMs: 96,                // ... for this long: a click is shorter
  ends: 0.35,                  // lower than `begins`, so that a soft syllable does not end the sentence
  pauseMs: 800,                // silence that means "I am finished"; people pause for about half a second to think
  shortestMs: 190,             // less speech than this in total is a cough or a door; "yes" has about 250
  longestMs: 60_000,
  background: 0.3,             // more than 10 dB softer than the speaker: somebody else, or the television
};
const LEVEL_FRAMES = 4;        // a level is the loudest of the last 130 ms, so that the gaps inside a word do not count

const FADE = 0.995;            // the speaker may lean back: half as loud after four seconds is still the speaker

/** next(probability, level) returns null, or {event: "begin"}, {event: "end"}, {event: "nothing"} (it was only a noise). */
export class Endpoint {
  constructor(limits = LIMITS) {
    this.limits = limits;
    this.reset();
  }

  reset() {
    this.speaking = false;
    this.above = 0;
    this.spokenMs = 0;
    this.silenceMs = 0;
    this.lengthMs = 0;
    this.levels = [];
    this.speaker = 0;
  }

  /** How much of the pause that ends a sentence has passed, 0 to 1; 0 when nobody has spoken. */
  get pausePassed() { return this.speaking ? Math.min(1, this.silenceMs / this.limits.pauseMs) : 0; }

  next(probability, level) {
    this.levels = [...this.levels, level].slice(-LEVEL_FRAMES);
    return this.speaking ? this.whileSpeaking(probability) : this.whileQuiet(probability);
  }

  whileQuiet(probability) {
    this.above = probability >= this.limits.begins ? this.above + FRAME_MS : 0;
    if (this.above < this.limits.beginsMs) return null;
    this.speaking = true;
    this.spokenMs = this.lengthMs = this.above;
    this.silenceMs = 0;
    this.speaker = Math.max(...this.levels);
    return { event: "begin" };
  }

  whileSpeaking(probability) {
    this.lengthMs += FRAME_MS;
    const level = Math.max(...this.levels);
    const isSpeaker = level >= this.speaker * this.limits.background;
    if (isSpeaker) this.speaker = Math.max(level, this.speaker * FADE);
    if (probability >= this.limits.begins && isSpeaker) this.spokenMs += FRAME_MS;
    this.silenceMs = probability < this.limits.ends || !isSpeaker ? this.silenceMs + FRAME_MS : 0;
    if (this.silenceMs < this.limits.pauseMs && this.lengthMs < this.limits.longestMs) return null;
    const event = this.spokenMs >= this.limits.shortestMs ? "end" : "nothing";
    this.reset();
    return { event };
  }
}
