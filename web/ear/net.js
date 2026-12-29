// The voice detector: Silero VAD 6.3 (MIT), its 16 kHz network worked out in plain JavaScript.
// 309 thousand weights are few enough to need no runtime: one frame of 32 ms takes well under a millisecond.
// The weights are the file as Silero publishes it; tests/web/net.test.mjs compares the results with theirs.

export const FRAME = 512;                 // samples at 16 kHz: 32 ms
const CONTEXT = 64;                       // each frame is seen together with the end of the one before
const PAD = 64;
const WINDOW = 256;
const HOP = 128;
const BINS = 129;
const SLICES = 4;
const CELLS = 128;

/** Read a .safetensors file: { name: Float32Array }. Throws if it is not one. */
export function readTensors(buffer) {
  const size = Number(new DataView(buffer).getBigUint64(0, true));
  if (size > buffer.byteLength - 8) throw new Error("the voice detector's file is damaged");
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, size)));
  const body = buffer.slice(8 + size);
  return Object.fromEntries(Object.entries(header).filter(([name]) => name !== "__metadata__")
    .map(([name, { data_offsets: [from, to] }]) => [name, new Float32Array(body, from, (to - from) / 4)]));
}

/** One convolution over time with three taps and a rectifier. Rows are channels. */
function convolve(input, channelsIn, length, weight, bias, channelsOut, stride) {
  const lengthOut = Math.floor((length - 1) / stride) + 1;
  const output = new Float32Array(channelsOut * lengthOut);
  for (let out = 0; out < channelsOut; out += 1) {
    for (let t = 0; t < lengthOut; t += 1) {
      const middle = t * stride;
      const hasLeft = middle > 0;
      const hasRight = middle + 1 < length;
      let sum = bias[out];
      let w = out * channelsIn * 3;
      for (let i = middle; i < channelsIn * length; i += length, w += 3) {
        sum += weight[w + 1] * input[i];
        if (hasLeft) sum += weight[w] * input[i - 1];
        if (hasRight) sum += weight[w + 2] * input[i + 1];
      }
      output[out * lengthOut + t] = sum > 0 ? sum : 0;
    }
  }
  return output;
}

const sigmoid = (x) => 1 / (1 + Math.exp(-x));

export class VoiceNet {
  constructor(tensors) {
    this.w = tensors;
    this.reset();
  }

  /** Forget everything heard so far. */
  reset() {
    this.hidden = new Float32Array(CELLS);
    this.cell = new Float32Array(CELLS);
    this.context = new Float32Array(CONTEXT);
  }

  /** How likely it is that somebody speaks in this frame of FRAME samples, 0 to 1. Frames must come in order. */
  hear(frame) {
    const w = this.w;
    let x = this.magnitudes(frame);
    x = convolve(x, BINS, 4, w["conv1.weight"], w["conv1.bias"], 128, 1);
    x = convolve(x, 128, 4, w["conv2.weight"], w["conv2.bias"], 64, 2);
    x = convolve(x, 64, 2, w["conv3.weight"], w["conv3.bias"], 64, 2);
    x = convolve(x, 64, 1, w["conv4.weight"], w["conv4.bias"], CELLS, 1);
    this.remember(x);
    let sum = w["final_conv.bias"][0];
    for (let i = 0; i < CELLS; i += 1) if (this.hidden[i] > 0) sum += w["final_conv.weight"][i] * this.hidden[i];
    return sigmoid(sum);
  }

  magnitudes(frame) {
    const sound = new Float32Array(CONTEXT + FRAME + PAD);
    sound.set(this.context);
    sound.set(frame, CONTEXT);
    const end = CONTEXT + FRAME;
    for (let i = 0; i < PAD; i += 1) sound[end + i] = sound[end - 2 - i];       // mirrored, as in training
    this.context = sound.slice(FRAME, FRAME + CONTEXT);
    const waves = this.w["stft_conv.weight"];
    const output = new Float32Array(BINS * SLICES);
    for (let slice = 0; slice < SLICES; slice += 1) {
      for (let bin = 0; bin < BINS; bin += 1) {
        let real = 0;
        let imaginary = 0;
        const r = bin * WINDOW;
        const i = (bin + BINS) * WINDOW;
        for (let n = 0; n < WINDOW; n += 1) {
          const value = sound[slice * HOP + n];
          real += waves[r + n] * value;
          imaginary += waves[i + n] * value;
        }
        output[bin * SLICES + slice] = Math.sqrt(real * real + imaginary * imaginary);
      }
    }
    return output;
  }

  /** One step of the network's memory (an LSTM cell). */
  remember(x) {
    const { w, hidden, cell } = this;
    const [wx, wh, bx, bh] = [w["lstm_cell.weight_ih"], w["lstm_cell.weight_hh"], w["lstm_cell.bias_ih"], w["lstm_cell.bias_hh"]];
    const gates = new Float32Array(CELLS * 4);
    for (let g = 0; g < CELLS * 4; g += 1) {
      let sum = bx[g] + bh[g];
      const row = g * CELLS;
      for (let i = 0; i < CELLS; i += 1) sum += wx[row + i] * x[i] + wh[row + i] * hidden[i];
      gates[g] = sum;
    }
    for (let i = 0; i < CELLS; i += 1) {
      cell[i] = sigmoid(gates[CELLS + i]) * cell[i] + sigmoid(gates[i]) * Math.tanh(gates[CELLS * 2 + i]);
      hidden[i] = sigmoid(gates[CELLS * 3 + i]) * Math.tanh(cell[i]);
    }
  }
}
