// The microphone itself: ask for it, open it, close it, notice when the system takes it away. What is heard goes
// through the Listener. The sound context is made anew each time: on iPhones one that has been to the background can
// stay silent for ever (WebKit bug 291892).

import { FRAME, VoiceNet, readTensors } from "./net.js";
import { Listener, levelOf } from "./listener.js";
import { Resampler, RATE } from "./resample.js";
import { bandsOf } from "./spectrum.js";

const WEIGHTS = new URL("./silero-6.3.safetensors", import.meta.url);
const WORKLET = new URL("./worklet.js", import.meta.url);
const MUTED_MS = 1200;                          // iPhones mute a track for a moment when they change the way of the sound
const WANTED = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 };

/** Why the microphone cannot be used: "refused" by the owner or the browser, "missing", or "broken". */
export class NoMicrophone extends Error {
  constructor(reason) { super(reason); this.reason = reason; }
}

const REASONS = { NotAllowedError: "refused", SecurityError: "refused", NotFoundError: "missing", OverconstrainedError: "missing" };

/** Stands in until the voice detector has arrived: over mobile data that takes seconds, and the first press must not
    wait for it. It goes by loudness alone. */
class LateNet {
  hear(frame) { return this.net ? this.net.hear(frame) : levelOf(frame) > 0.012 ? 0.9 : 0.05; }
  reset() { this.net?.reset(); }
  get isExact() { return Boolean(this.net); }
}

export class Ears {
  /** `on.heard({level, probability, event, samples})` for each frame; `on.lost(samples)` when the microphone was taken away, with what was being said.
      `playing(at)` is how loud an echo of our own sounds may have been at that moment (ms of performance.now()), or
      null when there was none. A busy phone hands sounds over late: what is played NOW says nothing about them. */
  constructor({ on, playing }) {
    this.on = on;
    this.playing = playing;
    this.bands = null;
    this.opening = null;
    this.net = new LateNet();
    this.listener = new Listener(this.net);
    this.openedMs = null;                                     // how long the last opening took
  }

  get isOpen() { return Boolean(this.stream); }

  /** Read the voice detector, once; call it when the app starts. If it does not come, the next call tries again. */
  prepare() {
    this.ready ??= fetch(WEIGHTS)
      .then((response) => { if (!response.ok) throw new Error("the voice detector could not be loaded"); return response.arrayBuffer(); })
      .then((bytes) => { this.net.net = new VoiceNet(readTensors(bytes)); })
      .catch(() => { this.ready = null; });
    return this.ready;
  }

  /** Open the microphone. Throws NoMicrophone. Calling it again while it is open or opening does no harm. */
  async open() {
    if (this.isOpen) return;
    this.opening ??= this.reallyOpen().finally(() => { this.opening = null; });
    await this.opening;
  }

  async reallyOpen() {
    this.wanted = true;
    const began = performance.now();
    void this.prepare();
    if (!navigator.mediaDevices?.getUserMedia) throw new NoMicrophone("missing");
    const Context = window.AudioContext ?? window.webkitAudioContext;
    const context = new Context();
    void context.resume();                                    // still inside the touch, where iPhones allow it
    let stream;
    try {
      [stream] = await Promise.all([navigator.mediaDevices.getUserMedia({ audio: WANTED }), context.audioWorklet.addModule(WORKLET)]);
    } catch (error) {
      void context.close();
      throw new NoMicrophone(REASONS[error.name] ?? "broken");
    }
    if (!this.wanted) { stream.getTracks().forEach((track) => track.stop()); void context.close(); return; }
    await this.connect(context, stream);
    this.openedMs = Math.round(performance.now() - began);
  }

  async connect(context, stream) {
    const tap = new AudioWorkletNode(context, "tap", { numberOfOutputs: 0 });
    context.createMediaStreamSource(stream).connect(tap);
    const resampler = new Resampler(context.sampleRate);
    let rest = new Float32Array(0);
    let between = Infinity;                                   // ms from the clock of the sound to the clock of the page:
                                                              // the quickest message had the least delay
    tap.port.onmessage = ({ data: { samples, at: heardAt } }) => {
      if (this.stream !== stream) return;
      between = Math.min(between, performance.now() - heardAt * 1000);
      this.heardAt = heardAt * 1000 + between;
      const more = resampler.next(samples);
      const sound = new Float32Array(rest.length + more.length);
      sound.set(rest);
      sound.set(more, rest.length);
      let at = 0;
      for (; at + FRAME <= sound.length; at += FRAME) this.frame(sound.slice(at, at + FRAME));
      rest = sound.slice(at);
    };
    const [track] = stream.getAudioTracks();
    track.onended = () => this.lose(stream);
    track.onmute = () => setTimeout(() => { if (track.muted) this.lose(stream); }, MUTED_MS);
    context.onstatechange = () => { if (context.state === "interrupted") this.lose(stream); };
    if (context.state !== "running") await Promise.race([context.resume(), new Promise((done) => setTimeout(done, 800))]);
    if (context.state !== "running") { stream.getTracks().forEach((one) => one.stop()); void context.close(); throw new NoMicrophone("untouched"); }
    this.stream = stream;
    this.context = context;
    this.net.reset();
  }

  /** The system has taken the microphone away. What was said until then is not lost. */
  lose(stream) {
    if (this.stream !== stream) return;
    const samples = this.listener.finish();
    this.close();
    this.on.lost(samples);
  }

  frame(samples) {
    this.bands = bandsOf(samples, RATE);
    this.on.heard(this.listener.hear(samples, this.playing(this.heardAt)));
  }

  /** Let go of the microphone; the sign on the phone goes out. */
  close() {
    this.wanted = false;
    this.stream?.getTracks().forEach((track) => { track.onended = track.onmute = null; track.stop(); });
    if (this.context) { this.context.onstatechange = null; void this.context.close(); }
    this.stream = this.context = this.bands = null;
    this.listener.forget();
  }
}
