// While an answer is played, the microphone hears it too. The browser takes most of it out again; how much is left
// depends on the device, its volume and the room. This guard learns that remainder and lets a voice through only when
// it is clearly louder than the echo can be. Pure: levels in, a decision out, one for each frame of 32 ms.

const SECOND = 31;                  // frames: long enough to hold a loud syllable and its echo, which comes later
const QUIET = 0.004;                // below this level there is nothing to learn from and nobody speaks
const AT_FIRST = 60;                // frames of learning, two seconds
const LEAST = 0.02;                 // never believe that there is no echo at all
const LIKE_SPEECH = 0.35;           // the echo of the answer is speech; what is not cannot teach how loud it is
export const GUARD = {
  louder: 1.8,                      // than the loudest echo: 5 dB
  begins: 0.92,                     // surely speech: dishes and a fan reach 0.7. A voice is that sure from its first sound on
  needed: 5,                        // of the last `lookedAt` frames: 160 ms. Tuned on the practice half of 816 scenes
  lookedAt: 7,
};

export class EchoGuard {
  constructor() { this.forget(); }

  /** Learn the room again: the guard was fooled by an echo, so the volume or the loudspeaker has changed. */
  forget() {
    this.taught = 0;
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
    this.heard = [...this.heard, { heard, isSpeech: probability >= LIKE_SPEECH }].slice(-SECOND);
    const loudest = Math.max(...this.played);
    const louder = this.share !== null && heard > QUIET && heard > loudest * this.share * GUARD.louder;
    if (!louder && loudest > QUIET && this.played.length === SECOND) this.look(loudest);
    this.votes = [...this.votes, louder && probability >= GUARD.begins].slice(-GUARD.lookedAt);
    return this.votes.filter(Boolean).length >= GUARD.needed;
  }

  /** How many frames ago the voice was first noticed that has just been let through. */
  get since() { return this.votes.length - this.votes.indexOf(true); }

  /** What the last second says about the echo. Dishes are no echo of a voice; and when nothing in it was like speech, it
      says nothing, except at the beginning: then nothing was louder than this. */
  look(loudest) {
    const speech = this.heard.filter(({ isSpeech }) => isSpeech);
    if (!speech.length && this.share !== null) return;
    this.learn(Math.max(...(speech.length ? speech : this.heard).map(({ heard }) => heard)) / loudest);
  }

  /** Quickly in the first two seconds; afterwards slowly, because the owner's own voice looks like a louder echo. If
      the volume has really been turned up, the answer is held once for a moment, and `forget` begins anew. */
  learn(share) {
    this.taught += 1;
    this.share ??= share;
    const speed = share < this.share ? 0.02 : this.taught < AT_FIRST ? 0.3 : 0.008;
    this.share = Math.max(LEAST, this.share + (share - this.share) * speed);
  }
}
