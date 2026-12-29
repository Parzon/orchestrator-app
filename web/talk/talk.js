// The conversation: when to listen, what to do with what was heard, and who has the floor. Knows neither the screen
// nor the browser; ears, mouth, link, clock and storage are given to it.
//
// One thing at a time: the microphone is closed while the answer is played, because iPhones cannot do both well
// (docs/iphone.md). A device with good echo cancelling may listen on; `interrupt: true` in the settings.
// The microphone opens only after a touch. In hands-free the touch begins a stretch of talking (`running`): it listens
// again after each answer, until a touch, two minutes of silence, or leaving the app ends it.
//
// The owner may speak over an answer. The voice is held at once; the orchestrator decides whether that was meant for it.
// A "mhm", a cough or the television: it goes on at the word where it stopped. Otherwise the answer ends there, and both
// sides know how far it was heard.

import { FRAME_MS } from "../ear/endpoint.js";
import { canStillGrow, isOwnVoice, isSettled, newEntry, spokenTo, verdictOf, wasNothing, wordsAround } from "./entries.js";
import { EntryList } from "./list.js";
import { Messenger } from "./messenger.js";
import { Speaker } from "./speaker.js";

const GROW_MS = 2500;                   // words that follow within this time belong to the same sentence
const EMPTY_IN_A_ROW = 3;               // recordings without words, then hands-free ends
const NOBODY_SPEAKS_MS = 9000;          // after a tap
const SILENCE_ENDS_MS = 120_000;        // hands-free
const FORGOTTEN_MS = 6000;              // of silence after words, when the second tap does not come
const REPORTED_MS = 1000;
const SOFT = 0.35;
const AFTER_LIFTING_MS = 300;           // the last syllable is often still spoken when the finger lifts
const SURELY_NOTHING = 0.15;            // no moment of the recording was more likely a voice than this
const JUDGED_FROM_SAMPLES = 24_000;     // 1.5 s: a quick "yes" under our own first sound is not judged here but sent
const SILENT = 0.0005;                  // the microphone gave nothing at all
const WORKING_SOUND_MS = 1200;          // most answers come sooner: then no sound at all
const MEANT_MS = 600;                   // held at least so long: that was meant to be a sentence

export class Talk {
  constructor({ ears, mouth, cues, link, outbox, clock, keep, device, changed, newKey }) {
    Object.assign(this, { ears, mouth, cues, clock, keep, link, newKey });
    this.changed = () => { this.tend(); changed(); };
    this.settings = keep.settings();
    this.mic = "closed";                // closed, opening, open, or why not: refused, missing, broken, untouched
    this.take = null;                   // { by: "hold" | "tap" | "free", at, over }: the owner speaks
    this.running = false;               // hands-free is going on
    this.visible = true;
    this.empties = 0;
    this.waiting = false;               // for an answer, in silence
    this.waits = 0;
    this.sign = null;                   // the sound that says it is the owner's turn, as soon as the ears are open
    this.lastTake = null;
    this.held = null;                   // { key, id, n, atMs }: this answer is held, because somebody spoke over it
    this.to = null;                     // { id, name } of the agent the next words go to; null is the Captain
    this.hint = null;                   // one line about the last touch, until the next one
    this.blocked = false;               // the browser wants a touch before it plays
    this.list = new EntryList(() => this.changed());
    this.messenger = new Messenger({ list: this.list, link, outbox, clock, keep, device, on: {
      link: (online) => this.linkChanged(online), aloud: () => this.settings.voice, news: (entry, isKnown) => this.newsCame(entry, isKnown), moved: (before, after) => this.moved(before, after) } });
    this.speaker = new Speaker({ list: this.list, mouth, link, clock, device, mayStart: () => this.mayAnswer(), on: {
      starts: (entry) => this.beforeSpeaking(entry), silent: () => this.afterSpeaking(), blocked: () => { this.blocked = true; this.changed(); } } });
  }

  get online() { return this.messenger.online; }
  get free() { return this.settings.free; }

  async start() {
    await this.messenger.restore();
    this.messenger.setAwake(true);
  }

  set(settings) {
    this.settings = { ...this.settings, ...settings };
    this.keep.saveSettings(this.settings);
    if (settings.voice === false) this.speaker.quiet();
    if (settings.sounds === false) this.cues.stopWorking();
    if (!this.free) this.end();
    this.changed();
  }

  // ---- the microphone ----

  /** Open the microphone and say whether it is open. */
  async openEars() {
    if (this.ears.isOpen) { this.mic = "open"; return true; }
    this.mic = "opening";
    this.changed();
    try {
      await this.ears.open();
      this.mic = this.ears.isOpen ? "open" : "closed";
    } catch (error) { this.mic = error.reason ?? "broken"; }
    this.changed();
    return this.mic === "open";
  }

  closeEars() {
    this.ears.close();
    if (this.mic === "open" || this.mic === "opening") this.mic = "closed";
    this.changed();
  }

  mayListen() { return this.running && this.visible && (!this.speaker.isSpeaking || this.settings.interrupt); }

  /** Hands-free: wait for the owner to say something. */
  async listen() {
    if (this.take || !this.mayListen()) return;
    if (!(await this.openEars())) { this.running = false; return; }
    if (this.take) return;
    this.quietSince = this.clock.now();
    if (!this.mayListen()) { this.closeEars(); return; }
    this.ears.listener.watch();
    if (this.sign) void this.cues.play(this.sign);
    this.sign = null;
  }

  /** The system has taken the microphone: a call, or another app. What was said until then is sent. */
  earsLost(samples) {
    this.mic = "closed";
    const { take } = this;
    this.take = null;
    if (take && samples) void this.said(samples, take); else if (take?.over) this.goOn(take.over);
    this.changed();
    if (this.running && this.visible) this.clock.after(1000, () => this.listen());
  }

  /** Hands-free is over: the microphone closes and nothing opens it but a touch. `byItself`: the owner hears it. */
  end(byItself = false) {
    if (!this.running) return;
    if (byItself) void this.cues.play("closed");
    this.running = false;
    if (this.take?.by === "free") { const { over } = this.take; this.take = null; if (over) this.goOn(over); }
    if (!this.take) this.closeEars();
    this.changed();
  }

  // ---- the owner speaks ----

  /** A finger goes down on the globe, or the space bar: speak while it is held. */
  async press() {
    if (this.take) return;
    this.hint = null;
    this.empties = 0;
    this.messenger.wake();
    const wasListening = this.running && this.ears.isOpen;
    this.cutShort();
    const take = this.begin("hold");
    take.wasListening = wasListening;
    if (!(await this.openEars())) { if (this.take === take) this.take = null; void this.cues.play("trouble"); this.changed(); return; }
    if (this.take !== take) { if (!this.running && !this.take) this.closeEars(); return; }
    take.at = this.clock.now();
    take.heard = true;
    this.ears.listener.record();
    void this.cues.play("listening");                      // after the recording has begun: it means "speak now"
    this.changed();
  }

  /** The finger is lifted. */
  release() { if (this.take?.by === "hold") this.finish(); }

  /** The hold was only a tap: go on listening until the next tap. In hands-free a tap begins or ends the talking. */
  keepOn() {
    const { take } = this;
    if (take?.by !== "hold") return;
    if (!this.free) { take.by = "tap"; this.changed(); return; }
    this.running = !take.wasListening;
    this.sign = this.running && !take.heard ? "listening" : null;
    this.discard();
  }

  begin(by, over = null) {
    this.take = { by, at: this.clock.now(), over, heard: by === "free", spoke: false, silentMs: 0 };
    return this.take;
  }

  /** The owner is done. The ears stay open a moment longer, then it is sent. */
  finish() {
    const { take } = this;
    if (!take || take.ending) return;
    if (!take.heard) { this.finishNow(); return; }
    take.ending = true;
    this.changed();
    this.clock.after(AFTER_LIFTING_MS, () => { if (this.take === take) this.finishNow(); });
  }

  finishNow() {
    const { take } = this;
    if (!take) return;
    const { listener } = this.ears;
    const samples = take.heard ? listener.finish() : null;
    const why = this.whyNothing(take, samples, listener);
    this.lastTake = { seconds: (samples?.length ?? 0) / 16000 };
    this.take = null;
    this.afterTake();
    if (!why) { void this.said(samples, take); return; }
    if (this.visible && this.clock.now() - take.at > MEANT_MS) { this.hint = why; void this.cues.play("nothing"); }
    void this.speaker.go();
    this.changed();
  }

  /** Null when there is something to send, otherwise what the owner should know. Saves a way over a slow link. */
  whyNothing(take, samples, { surest, loudest, net }) {
    if (!take.heard) return "The microphone was not open yet. Wait for the sound, then speak";
    if (!samples) return "That was too short. Hold while you speak";
    if (loudest < SILENT) return "Nothing came from the microphone. Please say it again";
    return net.isExact && samples.length > JUDGED_FROM_SAMPLES && surest < SURELY_NOTHING ? "I did not hear any words" : null;
  }

  /** Forget what was said. */
  discard() {
    const { take } = this;
    if (!take) return;
    this.take = null;
    this.ears.listener?.rest();
    if (take.over) this.goOn(take.over);
    this.afterTake();
    void this.speaker.go();
    this.changed();
  }

  afterTake() { if (this.running) void this.listen(); else this.closeEars(); }

  /** An answer is still being made: the silence is not the owner's. */
  get isAwaiting() { return this.list.all().some((entry) => entry.kind === "turn" && entry.by !== "server" && entry.state !== "confirm" && ["sending", "arrived"].includes(entry.delivery) && !isSettled(entry)); }

  /** Called at every change: a soft sound says that something is being worked on, but only when it takes a while, and
      never together with a voice. The microphone is closed meanwhile, unless this device can do both. */
  tend() {
    const waiting = this.visible && this.online && !this.take && !this.blocked && !this.speaker.isSpeaking && this.isAwaiting;
    if (waiting === this.waiting) return;
    this.waiting = waiting;
    this.waits += 1;
    if (!waiting) { this.cues.stopWorking(); return; }
    const wait = this.waits;
    this.clock.after(this.running ? GROW_MS : WORKING_SOUND_MS, () => {
      if (wait !== this.waits) return;
      if (!this.settings.interrupt) this.closeEars();
      void this.cues.startWorking();
    });
  }

  linkChanged(online) {
    if (!online && this.held && !this.take) this.goOn(this.held);                 // nobody will tell us now
    if (!online && this.list.all().some((entry) => entry.delivery !== "arrived")) void this.cues.play("trouble");
    this.changed();
  }

  /** Every 32 ms, from the ears. */
  heard({ probability, event, samples }) {
    const { take } = this;
    if (event === "begin") { this.messenger.wake(); this.begin("free", this.held ?? this.speaker.hold()); this.changed(); return; }
    if (event === "nothing") { this.take = null; if (take?.over) this.goOn(take.over); this.changed(); return; }
    if (event === "end" || event === "full") {
      this.take = null;
      this.quietSince = this.clock.now();
      if (!this.running) this.closeEars();
      void this.said(samples, take ?? { by: "free", at: this.clock.now() });
      return;
    }
    if (take?.by === "tap") this.watchTap(take, probability);
    if (!take && this.running && !this.isAwaiting && this.clock.now() - this.quietSince > SILENCE_ENDS_MS) this.end(true);
  }

  /** After a tap the second one sends. If it is forgotten, silence does. */
  watchTap(take, probability) {
    take.spoke ||= probability > 0.5;
    take.silentMs = probability < SOFT ? take.silentMs + FRAME_MS : 0;
    if (!take.spoke && this.clock.now() - take.at > NOBODY_SPEAKS_MS) this.discard();
    else if (take.spoke && take.silentMs > FORGOTTEN_MS) this.finishNow();
  }

  /** Words over an answer were not meant for us. */
  goOn(over) {
    this.held = null;
    if (this.speaker.current?.key === over.key) this.speaker.goOn();
  }

  async said(samples, take) {
    void this.cues.play("sent");
    const before = this.list.last;
    let whole = samples;
    if (take.by === "free" && before && canStillGrow(before) && take.at - (before.endedAt ?? 0) < GROW_MS) {
      whole = joined(before.samples, samples);
      void this.messenger.drop(before.key);
    }
    this.held = take.over;                                 // until it is known what the words were
    await this.send({ by: take.by, samples: whole, speechBegan: take.at, over: take.over });
  }

  /** `to` is an agent for these words only. */
  async type(text, to = this.to) {
    const words = text.trim();
    if (!words) return;
    this.cutShort();
    await this.send({ by: "typed", text: words, to });
  }

  /** The next words go to this agent, until somebody else is addressed. Null is the Captain. */
  address(to) { this.to = to; this.changed(); }

  async send({ over = null, to = this.to, ...what }) {
    const now = this.clock.now();
    await Promise.race([this.speaker.reports, this.clock.sleep(REPORTED_MS)]);       // first how far the last answer was heard
    const entry = { ...newEntry(this.newKey(), now, what), aloud: this.settings.voice, endedAt: now, over, to };
    await this.messenger.send(entry);
  }

  // ---- the orchestrator answers ----

  moved(before, after) {
    this.onSteps?.(before.steps, after.steps);             // the first page shows how work goes out and comes back
    if (!before.id) this.speaker.expect(after);
    if (!before.heard && after.heard) this.empties = 0;
    this.judgeOver(after);
    if (this.list.get(after.key) && wasNothing(after)) this.wasEmpty(after);
    if (before.state !== "failed" && after.state === "failed") void this.cues.play("trouble");
    void this.speaker.go();
  }

  /** Words over an answer: were they meant for us? The answer is held until this is known. */
  judgeOver(entry) {
    if (!entry.over || entry.judged) return;
    const interrupted = this.list.get(entry.over.key);
    const verdict = interrupted && entry.heard && isOwnVoice(entry.heard, interrupted.text, wordsAround(interrupted.sounds.find(({ n }) => n === entry.over.n), entry.over.atMs)) ? "echo" : verdictOf(entry);
    if (!verdict) return;
    this.list.change(entry.key, { judged: true });
    if (verdict === "echo") this.ears.listener.guard.forget();
    if (verdict !== "for-us") { this.takeBack(entry); return; }
    this.held = null;
    if (this.speaker.current?.key === entry.over.key) this.speaker.quiet(false);
    if (interrupted && interrupted.saidTo === null) this.list.change(interrupted.key, { saidTo: this.saidTo(interrupted, entry.over) });
    if (interrupted) void this.messenger.lookAgain(interrupted.key);
  }

  /** The owner ends the speaking himself. How far it was heard is told to the orchestrator and marked here. */
  cutShort() {
    const { current } = this.speaker;
    const entry = current && !current.over ? this.list.get(current.key) : null;
    if (entry) this.list.change(entry.key, { saidTo: this.saidTo(entry, { n: current.n, atMs: this.mouth.placeMs }) });
    this.held = null;
    this.speaker.quiet();
  }

  /** How far an answer was heard, by our own knowledge: until the orchestrator says it. */
  saidTo(entry, { n, atMs }) {
    const sound = entry.sounds.find((one) => one.n === n);
    return sound ? spokenTo(entry.text, sound, atMs) : null;
  }

  /** Speech without words. By hand the owner is told with a sound and a line; hands-free it is passed over. */
  wasEmpty(entry) {
    this.empties += 1;
    this.takeBack(entry);
    if (entry.by !== "free") { this.hint = "I did not hear any words"; void this.cues.play("nothing"); }
    if (this.empties >= EMPTY_IN_A_ROW) this.end(true);
  }

  takeBack(entry) {
    void this.messenger.drop(entry.key);
    if (entry.over) this.goOn(entry.over);
  }

  newsCame(entry, isKnown) {
    if (isKnown && this.settings.voice && !entry.playedAny) this.list.change(entry.key, { aloud: true });
    void this.speaker.go();
  }

  mayAnswer() { return this.visible && !this.take && !this.blocked && !this.held; }

  /** Awaited before each sentence. A result that comes by itself has a sound before it, so that nobody is startled. */
  async beforeSpeaking(entry) {
    if (!this.settings.interrupt) this.closeEars();
    if (entry.news !== null && !entry.playedAny) await this.cues.play("news");
    await this.cues.silence();
  }

  /** The last sentence was played to its end: in hands-free it is the owner's turn. */
  afterSpeaking() { this.sign = "again"; if (this.running) this.clock.after(0, () => this.listen()); }

  // ---- the other things the owner can do ----

  /** Any touch: from now on sounds may play. */
  touched() {
    this.mouth.unlock();
    if (this.blocked) { this.blocked = false; void this.speaker.go(); }
  }

  /** Be quiet; if nothing is said yet, stop the work on the last thing as well. */
  stop() {
    if (this.take) { this.discard(); return; }
    if (this.speaker.isSpeaking) { this.cutShort(); void this.listen(); return; }
    const { last } = this.list;
    if (last?.id && !isSettled(last)) { this.list.change(last.key, { aloud: false }); void this.link.stop(last.id).catch(() => {}); }
  }

  async answer(key, yes) {
    const entry = this.list.get(key);
    if (!entry?.confirm || entry.answering) return;
    this.speaker.quiet();
    this.list.change(key, { answering: true, notice: null, aloud: this.settings.voice, next: entry.sounds.length });
    try {
      this.messenger.move(key, await this.link.confirm(entry.id, entry.confirm.id, yes));
      void this.messenger.follow(key);
    } catch (error) { this.list.change(key, { notice: error.message }); }
    this.list.change(key, { answering: false });
  }

  /** Show the words of an agent that is locked. */
  async unlock(key) {
    this.list.change(key, { notice: null });
    try { await this.link.owner(); } catch (error) { this.list.change(key, { notice: error.message }); }
  }

  async stopWork(key) {
    const entry = this.list.get(key);
    if (entry?.id) await this.link.stopJob(entry.id).catch((error) => this.list.change(key, { notice: error.message }));
  }

  /** Clear the screen. What waits for the owner stays. */
  startAnew() {
    this.to = null;
    this.end();
    this.speaker.quiet();
    this.keep.forgetTurns();
    for (const entry of this.list.all()) if (entry.delivery === "arrived" && entry.state !== "confirm") this.list.remove(entry.key);
  }

  decide(key, send) { return this.messenger.decide(key, send); }

  /** The app was left or the screen locked: nothing listens to an owner who cannot see it. Speech so far is sent. */
  setVisible(visible) {
    if (visible === this.visible) return;
    if (!visible && this.take) this.finishNow();
    if (!visible && this.speaker.isSpeaking) this.cutShort();
    this.visible = visible;
    if (!visible) { this.running = false; this.closeEars(); this.cues.forget(); }
    this.messenger.setAwake(visible);
    if (visible) void this.speaker.go();
  }
}

function joined(first, second) {
  const gap = 4800;                                          // 300 ms: a pause, as it was
  const sound = new Float32Array(first.length + gap + second.length);
  sound.set(first);
  sound.set(second, first.length + gap);
  return sound;
}
