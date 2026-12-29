// While an answer is played, the microphone hears it too. The browser takes most of it out again; how much is left
// depends on the device, its volume and the room. This guard learns that remainder and lets a voice through only when
// it is clearly louder than the echo can be. Pure: levels in, a decision out, one for each frame of 32 ms.

const MEMORY = 14;                  // frames, 450 ms: the way through a Bluetooth speaker and back takes up to 300 ms
const AT_FIRST = 0.35;              // before anything is known, expect a strong echo
const QUIET = 0.004;                // below this level the loudspeaker says nothing about the echo
const LOUDER = 1.8;                 // 5 dB above the expected echo
const BEGINS = 0.6;                 // surer than usual that it is speech: a wrong stop is worse than a late one
const NEEDED = 7;                   // of the last 10 frames: about a quarter of a second of speech
const LOOKED_AT = 10;
const FIRST_FRAMES = 20;            // 640 ms of the first answer teach how strong the echo is; a tap stops it even then

export class EchoGuard {
  constructor() { this.forget(); }

  /** Learn the room again: the guard was fooled by an echo, so the volume or the loudspeaker has changed. */
  forget() {
    this.share = AT_FIRST;          // of the loudspeaker's level that comes back
    this.taught = 0;
    this.start();
  }

  /** A new answer starts: what was learned about the room stays, the votes do not. */
  start() {
    this.played = [];
    this.votes = [];
  }

  /** True when the owner speaks over the answer. */
  next({ probability, heard, playing }) {
    this.played = [...this.played, playing].slice(-MEMORY);
    const loudest = Math.max(...this.played);
    const learning = this.taught < FIRST_FRAMES;
    const louder = !learning && heard > QUIET && heard > loudest * this.share * LOUDER;
    if (loudest > QUIET && !louder) this.learn(heard / loudest);
    this.votes = [...this.votes, louder && probability >= BEGINS].slice(-LOOKED_AT);
    return this.votes.filter(Boolean).length >= NEEDED;
  }

  /** Upwards fast, so that a louder volume is learned within a word; downwards slowly. */
  learn(share) {
    this.taught += 1;
    this.share += (share - this.share) * (share > this.share ? 0.3 : 0.03);
  }
}
