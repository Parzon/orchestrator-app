// Sound as the globe shows it: 32 bands from 80 Hz to 7 kHz, each 0 to 1. The same for the microphone and for the
// voice that is played, so that both look like what they are.

export const BANDS = 32;
const SIZE = 512;
const LOWEST = 80;
const HIGHEST = 7000;
const FLOOR_DB = -62;
const RANGE_DB = 46;

const windowed = Float32Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));

/** The strength of each band in SIZE samples at `rate`. Fewer samples are filled up with silence. */
export function bandsOf(samples, rate) {
  const real = new Float32Array(SIZE);
  const imaginary = new Float32Array(SIZE);
  for (let i = 0; i < Math.min(SIZE, samples.length); i += 1) real[i] = samples[i] * windowed[i];
  transform(real, imaginary);
  const edge = (band) => (LOWEST * (HIGHEST / LOWEST) ** (band / BANDS) * SIZE) / rate;
  return Float32Array.from({ length: BANDS }, (_, band) => {
    const from = Math.max(1, Math.floor(edge(band)));
    const to = Math.max(from + 1, Math.ceil(edge(band + 1)));
    let loudest = 0;
    for (let i = from; i < to; i += 1) loudest = Math.max(loudest, Math.hypot(real[i], imaginary[i]) / (SIZE / 4));
    const db = 20 * Math.log10(loudest + 1e-9) + (band / BANDS) * 14;       // a voice falls off towards the top
    return Math.max(0, Math.min(1, (db - FLOOR_DB) / RANGE_DB));
  });
}

/** Fast Fourier transform in place; the length is a power of two. */
function transform(real, imaginary) {
  const n = real.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [real[i], real[j]] = [real[j], real[i]];
  }
  for (let size = 2; size <= n; size *= 2) {
    const angle = (-2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < size / 2; k += 1) {
        const [cos, sin] = [Math.cos(angle * k), Math.sin(angle * k)];
        const [a, b] = [start + k, start + k + size / 2];
        const r = real[b] * cos - imaginary[b] * sin;
        const i = real[b] * sin + imaginary[b] * cos;
        [real[b], imaginary[b]] = [real[a] - r, imaginary[a] - i];
        [real[a], imaginary[a]] = [real[a] + r, imaginary[a] + i];
      }
    }
  }
}
