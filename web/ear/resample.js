// From the microphone's rate (48000, 44100, or 24000 and 16000 with a headset) to 16 kHz, piece by piece.

export const RATE = 16000;
const SPREAD = 16;                                         // zero crossings on each side: sharper costs more

/** A streaming converter: call it with the next samples, get the samples that are ready. */
export class Resampler {
  constructor(fromRate) {
    this.step = fromRate / RATE;
    this.cut = Math.min(1, 1 / this.step) * 0.94;          // leave out what 16 kHz cannot hold, or it folds back
    this.half = Math.ceil(SPREAD / this.cut);
    this.held = new Float32Array(this.half);
    this.position = this.half;
  }

  next(samples) {
    if (this.step === 1) return Float32Array.from(samples);
    const sound = new Float32Array(this.held.length + samples.length);
    sound.set(this.held);
    sound.set(samples, this.held.length);
    const ready = [];
    while (this.position + this.half < sound.length) {
      ready.push(this.sampleAt(sound, this.position));
      this.position += this.step;
    }
    const done = Math.max(0, Math.floor(this.position) - this.half);
    this.held = sound.slice(done);
    this.position -= done;
    return Float32Array.from(ready);
  }

  sampleAt(sound, position) {
    let sum = 0;
    const last = Math.floor(position + this.half);
    for (let i = Math.ceil(position - this.half); i <= last; i += 1) {
      const x = (i - position) * this.cut;
      const wave = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const window = 0.5 + 0.5 * Math.cos((Math.PI * (i - position)) / this.half);
      sum += sound[i] * wave * window;
    }
    return sum * this.cut;
  }
}
