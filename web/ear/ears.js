// The microphone itself: ask for it, open it, close it, notice when the system takes it away. What is heard goes
// through the Listener. The sound context is made anew each time: on iPhones one that has been to the background can
// stay silent for ever (WebKit bug 291892).

import { FRAME, VoiceNet, readTensors } from "./net.js";
import { Listener } from "./listener.js";
import { Resampler, RATE } from "./resample.js";
import { bandsOf } from "./spectrum.js";

const WEIGHTS = new URL("./silero-6.3.safetensors", import.meta.url);
const WORKLET = new URL("./worklet.js", import.meta.url);
const WANTED = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 };

/** Why the microphone cannot be used: "refused" by the owner or the browser, "missing", or "broken". */
export class NoMicrophone extends Error {
  constructor(reason) { super(reason); this.reason = reason; }
}

const REASONS = { NotAllowedError: "refused", SecurityError: "refused", NotFoundError: "missing", OverconstrainedError: "missing" };

export class Ears {
  /** `on.heard({level, probability, event, samples})` for each frame; `on.lost()` when the microphone was taken away.
      `playing()` is the level of the answer now, or null. */
  constructor({ on, playing }) {
    this.on = on;
    this.playing = playing;
    this.bands = null;
    this.opening = null;
  }

  get isOpen() { return Boolean(this.stream); }

  /** Read the voice detector, once. */
  async prepare() {
    this.ready ??= fetch(WEIGHTS)
      .then((response) => { if (!response.ok) throw new Error("the voice detector could not be loaded"); return response.arrayBuffer(); })
      .then((bytes) => { this.listener = new Listener(new VoiceNet(readTensors(bytes))); });
    try { await this.ready; } catch (error) { this.ready = null; throw error; }
  }

  /** Open the microphone. Throws NoMicrophone. Calling it again while it is open or opening does no harm. */
  async open() {
    if (this.isOpen) return;
    this.opening ??= this.reallyOpen().finally(() => { this.opening = null; });
    await this.opening;
  }

  async reallyOpen() {
    this.wanted = true;
    if (!navigator.mediaDevices?.getUserMedia) throw new NoMicrophone("missing");
    const Context = window.AudioContext ?? window.webkitAudioContext;
    const context = new Context();
    void context.resume();                                    // still inside the touch, where iPhones allow it
    let stream;
    try {
      [stream] = await Promise.all([navigator.mediaDevices.getUserMedia({ audio: WANTED }), this.prepare(), context.audioWorklet.addModule(WORKLET)]);
    } catch (error) {
      void context.close();
      throw new NoMicrophone(REASONS[error.name] ?? "broken");
    }
    if (!this.wanted) { stream.getTracks().forEach((track) => track.stop()); void context.close(); return; }
    await this.connect(context, stream);
  }

  async connect(context, stream) {
    const tap = new AudioWorkletNode(context, "tap", { numberOfOutputs: 0 });
    context.createMediaStreamSource(stream).connect(tap);
    const resampler = new Resampler(context.sampleRate);
    let rest = new Float32Array(0);
    tap.port.onmessage = ({ data }) => {
      if (this.stream !== stream) return;
      const more = resampler.next(data);
      const sound = new Float32Array(rest.length + more.length);
      sound.set(rest);
      sound.set(more, rest.length);
      let at = 0;
      for (; at + FRAME <= sound.length; at += FRAME) this.frame(sound.slice(at, at + FRAME));
      rest = sound.slice(at);
    };
    const [track] = stream.getAudioTracks();
    track.onended = track.onmute = () => { if (this.stream === stream) { this.close(); this.on.lost(); } };
    context.onstatechange = () => { if (this.stream === stream && context.state === "interrupted") { this.close(); this.on.lost(); } };
    if (context.state !== "running") await Promise.race([context.resume(), new Promise((done) => setTimeout(done, 800))]);
    if (context.state !== "running") { stream.getTracks().forEach((one) => one.stop()); void context.close(); throw new NoMicrophone("untouched"); }
    this.stream = stream;
    this.context = context;
    this.listener.net.reset();
  }

  frame(samples) {
    this.bands = bandsOf(samples, RATE);
    this.on.heard(this.listener.hear(samples, this.playing()));
  }

  /** Let go of the microphone; the sign on the phone goes out. */
  close() {
    this.wanted = false;
    this.stream?.getTracks().forEach((track) => { track.onended = track.onmute = null; track.stop(); });
    if (this.context) { this.context.onstatechange = null; void this.context.close(); }
    this.stream = this.context = this.bands = null;
    this.listener?.rest();
  }
}
