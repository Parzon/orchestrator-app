// Sounds for the tests: read from tests/speech, or made here. The random numbers are the same in every run.
import { readFileSync } from "node:fs";
import { readTensors, VoiceNet, FRAME } from "../../web/ear/net.js";
import { levelOf } from "../../web/ear/listener.js";
import { readWav } from "../../web/mouth.js";

const bytes = (path) => { const file = readFileSync(new URL(path, import.meta.url)); return file.buffer.slice(file.byteOffset, file.byteOffset + file.length); };
export const wavBytes = (name) => bytes(`../speech/${name}.wav`);
export const speech = (name) => readWav(wavBytes(name)).samples;
const weights = readTensors(bytes("../../web/ear/silero-6.3.safetensors"));
export const net = () => new VoiceNet(weights);

export const silence = (seconds) => new Float32Array(Math.round(seconds * 16000));
export function join(...parts) {
  const sound = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { sound.set(part, at); at += part.length; }
  return sound;
}
export const louder = (sound, factor) => sound.map((sample) => sample * factor);
export const mix = (one, other, factor = 1) => one.map((sample, i) => sample + other[i % other.length] * factor);

export function random(seed = 1) { let state = seed; return () => { state = (state * 1664525 + 1013904223) % 4294967296; return state / 4294967296; }; }

/** Pink noise with the level 1: rain, a fan, a street. */
export function pink(seconds) {
  const next = random(7);
  const rows = new Float32Array(12);
  const sound = silence(seconds).map((_, i) => { const row = Math.min(11, Math.clz32(i & -i) ^ 31); rows[Math.max(0, row)] = next() - 0.5; return rows.reduce((a, b) => a + b, 0); });
  return louder(sound, 1 / levelOf(sound));
}

export function* frames(sound) { for (let i = 0; i + FRAME <= sound.length; i += FRAME) yield sound.slice(i, i + FRAME); }
export { levelOf, FRAME };
