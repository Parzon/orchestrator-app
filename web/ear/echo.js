// While an answer is played, the microphone hears it too. The browser takes most of it out again; how much is left
// depends on the device, its volume and the room. This guard learns that remainder and lets a voice through only when
// it is clearly louder than the echo can be. Pure: levels in, a decision out, one for each frame of 32 ms.

const SECOND = 31;                  // frames: long enough to hold a loud syllable and its echo, which comes later
const QUIET = 0.004;                // below this level there is nothing to learn from and nobody speaks
const LEAST = 0.02;                 // never believe that there is no echo at all
const LIKE_SPEECH = 0.35;           // the echo of the answer is speech; what is not cannot teach how loud it is
export const GUARD = {
  louder: 1.8,                      // than the loudest echo: 5 dB
  begins: 0.6,                      // surer than usual that it is speech
  needed: 7,                        // of the last `lookedAt` frames: about a quarter of a second of speech
  lookedAt: 10,
};

export class EchoGuard {
  constructor() { this.forget(); }

  /** Learn the room again: the guard was fooled by an echo, so the volume or the loudspeaker has changed. */
  forget() {
    this.share = null;              // of the loudspeaker's level that comes back; null: not known yet
    this.start();
  }

  /** A new answer starts: what was learned about the room stays. */
  start() {
    this.played = [];
    this.heard = [];
    this.votes = [];
  }

  /** `playing`: how loud the answer was in the moments before this frame. True when the owner speaks over it. In the
      first second of the first answer nothing is known, and only a tap interrupts. */
  next({ probability, heard, playing }) {
    this.played = [...this.played, playing].slice(-SECOND);
    this.heard = [...this.heard, probability >= LIKE_SPEECH ? heard : 0].slice(-SECOND);      // dishes are no echo of a voice
    const loudest = Math.max(...this.played);
    const louder = this.share !== null && heard > QUIET && heard > loudest * this.share * GUARD.louder;
    if (!louder && loudest > QUIET && this.played.length === SECOND) this.learn(Math.max(...this.heard) / loudest);
    this.votes = [...this.votes, louder && probability >= GUARD.begins].slice(-GUARD.lookedAt);
    return this.votes.filter(Boolean).length >= GUARD.needed;
  }

  /** How many frames ago the voice was first noticed that has just been let through. */
  get since() { return this.votes.length - this.votes.indexOf(true); }

  /** Upwards fast, so that a louder volume is learned within a word; downwards slowly. */
  learn(share) {
    this.share ??= share;
    this.share = Math.max(LEAST, this.share + (share - this.share) * (share > this.share ? 0.3 : 0.02));
  }
}
