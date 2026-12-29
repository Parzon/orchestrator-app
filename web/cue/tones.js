// The sounds of the app, worked out as samples: one family, like soft mallets on wood and felt. Low to middle pitch,
// a gentle start, a short warm end, only notes that agree with each other (G A B D E). The loudspeaker of a phone plays
// almost nothing below 300 Hz, so the partials carry the low notes there. Pure: the phone, the files for
// other devices (tools/render-sounds.mjs) and the tests all get exactly these.

const PARTIALS = [[1, 1, 1], [2, 0.42, 0.6], [3, 0.17, 0.4], [4.02, 0.06, 0.25]];      // times the pitch, strength, how long
const WOOD = [[1, 1, 1], [1.58, 0.7, 0.75], [2.7, 0.4, 0.5]];                           // a tap: hardly a pitch
const BEAT_HZ = 0.9;                                   // a second mallet a hair beside the first: warmth
const ROOM = [[0.0297, 0.16], [0.0371, 0.13], [0.0433, 0.1]];                           // seconds, share that comes back
const START = 0.014;                                   // seconds: faster is a click, slower is a whisper
const END = 0.05;

/** Each note: when it starts (s), pitch (Hz), strength, how long it rings (s). `level` is the peak of the whole. */
export const CUES = {
  listening: { seconds: 0.39, level: 0.25, notes: [[0, 293.7, 0.75, 0.1], [0.085, 440, 1, 0.13]] },
  again: { seconds: 0.34, level: 0.13, notes: [[0, 329.6, 0.75, 0.08], [0.07, 440, 1, 0.11]] },
  sent: { seconds: 0.36, level: 0.2, notes: [[0, 440, 0.9, 0.08], [0.08, 293.7, 1, 0.12]] },
  nothing: { seconds: 0.2, level: 0.25, notes: [[0, 246.9, 1, 0.055]], wood: true },
  trouble: { seconds: 0.39, level: 0.25, notes: [[0, 246.9, 0.95, 0.085], [0.15, 220, 1, 0.12]] },
  closed: { seconds: 0.39, level: 0.2, notes: [[0, 293.7, 0.9, 0.09], [0.11, 220, 1, 0.12]] },
  news: { seconds: 0.39, level: 0.2, notes: [[0, 293.7, 0.7, 0.08], [0.075, 392, 0.85, 0.09], [0.15, 440, 1, 0.11]] },
  muted: { seconds: 0.24, level: 0.22, notes: [[0, 329.6, 0.9, 0.045], [0.07, 246.9, 1, 0.055]], wood: true },
  unmuted: { seconds: 0.24, level: 0.22, notes: [[0, 246.9, 0.9, 0.045], [0.07, 329.6, 1, 0.055]], wood: true },
};

const smooth = (x) => { const y = Math.max(0, Math.min(1, x)); return y * y * (3 - 2 * y); };

/** The samples of one sound of CUES at `rate`. */
export function toneOf(name, rate) {
  const { seconds, level, notes, wood } = CUES[name];
  const sound = new Float32Array(Math.round(seconds * rate));
  for (const [start, pitch, strength, ring] of notes) {
    for (const [times, share, lasts] of wood ? WOOD : PARTIALS) {
      const step = (2 * Math.PI * pitch * times) / rate;
      const beat = (2 * Math.PI * BEAT_HZ) / rate;
      for (let i = Math.round(start * rate), t = 0; i < sound.length; i += 1, t += 1) {
        const time = t / rate;
        const shape = smooth(time / START) * Math.exp(-time / (ring * lasts));
        sound[i] += strength * share * shape * (Math.sin(step * t) + 0.5 * Math.sin((step + beat) * t));
      }
    }
  }
  return toLevel(ended(inRoom(sound, rate), rate), level);
}

/** A little of a small room: without it the notes stand in nothing. */
function inRoom(sound, rate) {
  for (const [seconds, share] of ROOM) {
    const late = Math.round(seconds * rate);
    let dull = 0;                                      // what comes back has lost its brightness
    for (let i = late; i < sound.length; i += 1) { dull += (sound[i - late] - dull) * 0.3; sound[i] += dull * share; }
  }
  return sound;
}

function ended(sound, rate) {
  const last = Math.round(END * rate);
  for (let i = 0; i < last; i += 1) sound[sound.length - 1 - i] *= smooth(i / last);
  return sound;
}

function toLevel(sound, level) {
  const peak = sound.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
  return sound.map((sample) => (sample / peak) * level);
}

// ---- while something is being worked on: slow breaths, each a soft chord that comes and goes ----

export const BREATH_SECONDS = 4.6;
export const BREATH_LEVEL = 0.034;                     // far below a voice
const BREATHS = [293.7, 392, 329.6, 440, 246.9];
const EVERY_SECONDS = 2.6;                             // they overlap: it never quite stops
const LATER_EVERY_SECONDS = 5.4;                       // after twenty seconds: single breaths with air between them
const LATER_FROM_SECONDS = 20;
const GOLDEN = 0.618034;

/** Breath number n of a wait that began with `seed` (0 to 1): when, which pitch, how strong. The order never comes
    round again, so there is no tune to get tired of. */
export function breathOf(n, seed) {
  const early = Math.ceil(LATER_FROM_SECONDS / EVERY_SECONDS);
  const start = n < early ? n * EVERY_SECONDS : early * EVERY_SECONDS + (n - early) * LATER_EVERY_SECONDS;
  const place = (seed + n * GOLDEN) % 1;
  return { start, pitch: BREATHS[Math.floor(place * BREATHS.length)], strength: 0.72 + 0.28 * ((seed + n * 0.3819) % 1) };
}

/** The samples of one breath with this pitch. */
export function breathTone(pitch, rate) {
  const sound = new Float32Array(Math.round(BREATH_SECONDS * rate));
  const voices = [[1, 1, 0], [1, 0.8, 0.31], [0.5, 0.35, 0.17], [2, 0.3, 0.43], [3, 0.08, 0.2]];     // times, share, beside
  for (const [times, share, beside] of voices) {
    const step = (2 * Math.PI * (pitch * times + beside)) / rate;
    for (let i = 0; i < sound.length; i += 1) sound[i] += share * Math.sin(step * i + times);
  }
  for (let i = 0; i < sound.length; i += 1) {
    const x = i / sound.length;
    sound[i] *= smooth(x / 0.38) * smooth((1 - x) / 0.62);
  }
  return toLevel(sound, BREATH_LEVEL);
}

/** A stretch of working as one piece of sound. With `loop` its end runs into its beginning. */
export function workingSound(seconds, rate, { seed = 0.2, loop = false } = {}) {
  const sound = new Float32Array(Math.round(seconds * rate));
  for (let n = 0; breathOf(n, seed).start < seconds; n += 1) {
    const { start, pitch, strength } = breathOf(n, seed);
    breathTone(pitch, rate).forEach((sample, i) => {
      const at = Math.round(start * rate) + i;
      if (loop || at < sound.length) sound[at % sound.length] += sample * strength;
    });
  }
  return sound;
}
