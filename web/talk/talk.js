// The conversation: when to listen, what to do with what was heard, and who has the floor. Knows neither the screen
// nor the browser; ears, mouth, link, clock and storage are given to it.
//
// One thing at a time: the microphone is closed while the answer is played, because iPhones cannot do both well
// (docs/iphone.md). A device with good echo cancelling may listen on; `interrupt: true` in the settings.

import { FRAME_MS } from "../ear/endpoint.js";
import { canStillGrow, isOwnVoice, isSettled, newEntry, wasNothing } from "./entries.js";
import { EntryList } from "./list.js";
import { Messenger } from "./messenger.js";
import { Speaker } from "./speaker.js";

const GROW_MS = 2500;                   // words that follow within this time belong to the same sentence
const EMPTY_IN_A_ROW = 3;               // recordings without words, then hands-free ends
const NOBODY_SPEAKS_MS = 9000;          // after a tap, or after a question of ours
const FORGOTTEN_MS = 6000;              // of silence after words, when the second tap does not come
const SOFT = 0.35;
const MEANT_MS = 600;                   // held at least so long: that was meant to be a sentence

export class Talk {
  constructor({ ears, mouth, link, outbox, clock, keep, device, changed, newKey }) {
    Object.assign(this, { ears, mouth, clock, keep, link, newKey });
    this.changed = changed;
    this.settings = keep.settings();
    this.mic = "closed";                // closed, opening, open, or why not: refused, missing, broken, untouched
    this.take = null;                   // { by: "hold" | "tap" | "question" | "free", at, over }: the owner speaks
    this.muted = false;
    this.rested = false;                // hands-free has ended by itself
    this.visible = true;
    this.empties = 0;
    this.hint = null;                   // one line about the last touch, until the next one
    this.blocked = false;               // the browser wants a touch before it plays
    this.list = new EntryList(() => this.changed());
    this.messenger = new Messenger({ list: this.list, link, outbox, clock, keep, device, on: {
      link: () => this.changed(), aloud: () => this.settings.voice, news: (entry, isKnown) => this.newsCame(entry, isKnown), moved: (before, after) => this.moved(before, after) } });
    this.speaker = new Speaker({ list: this.list, mouth, link, device, mayStart: () => this.mayAnswer(), on: {
      starts: () => this.beforeSpeaking(), silent: (entry) => this.afterSpeaking(entry), blocked: () => { this.blocked = true; this.changed(); } } });
  }

  get online() { return this.messenger.online; }
  get free() { return this.settings.mode === "free" || this.settings.room; }

  async start() {
    await this.messenger.restore();
    this.messenger.setAwake(true);
    if (this.free) await this.listen();
  }

  set(settings) {
    const wasFree = this.free;
    this.settings = { ...this.settings, ...settings };
    this.keep.saveSettings(this.settings);
    if (settings.voice === false) this.speaker.quiet();
    if (this.free && !wasFree) { this.wakeUp(); void this.listen(); }
    if (!this.free && wasFree) { this.take = null; this.closeEars(); }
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

  mayListen() { return this.visible && !this.muted && !this.rested && (!this.speaker.isSpeaking || this.settings.interrupt); }

  /** Hands-free: wait for the owner to say something. */
  async listen() {
    if (!this.free || this.take || !this.mayListen()) return;
    if (!(await this.openEars())) return;
    if (this.take) return;
    if (this.free && this.mayListen()) this.ears.listener.watch();
    else this.closeEars();
  }

  /** The system has taken the microphone: a call, or another app. */
  earsLost() {
    this.mic = "closed";
    const { take } = this;
    this.take = null;
    if (take?.over) this.mouth.resume();
    this.changed();
    if (this.free && this.visible) this.clock.after(1000, () => this.listen());
  }

  setMuted(muted) {
    this.muted = muted;
    this.wakeUp();
    if (muted) { this.take = null; this.closeEars(); } else void this.listen();
    this.changed();
  }

  wakeUp() { this.rested = false; this.empties = 0; }

  // ---- the owner speaks ----

  /** A finger goes down on the globe, or the space bar: speak while it is held. */
  async press() {
    if (this.take) return;
    this.muted = false;
    this.hint = null;
    this.wakeUp();
    this.speaker.quiet();
    const take = this.begin("hold");
    if (!(await this.openEars())) { if (this.take === take) this.take = null; this.changed(); return; }
    if (this.take !== take) { if (!this.free && !this.take) this.closeEars(); return; }
    take.at = this.clock.now();
    take.heard = true;
    this.ears.listener.record();
    this.changed();
  }

  /** The finger is lifted. */
  release() { if (this.take?.by === "hold") this.finish(); }

  /** The hold was only a tap: go on listening until the next tap. */
  keepOn() {
    if (this.take?.by !== "hold") return;
    if (this.free) this.discard(); else { this.take.by = "tap"; this.changed(); }
  }

  begin(by, over = null) {
    this.take = { by, at: this.clock.now(), over, heard: by === "free" || by === "question", spoke: false, silentMs: 0 };
    return this.take;
  }

  /** Send what was said. */
  finish() {
    const { take } = this;
    if (!take) return;
    const samples = take.heard ? this.ears.listener.finish() : null;
    this.take = null;
    this.afterTake();
    if (samples) void this.said(samples, take); else {
      if (this.clock.now() - take.at > MEANT_MS && this.visible) this.hint = take.heard ? "Nothing came from the microphone. Please say it again" : "The microphone was not open yet. Please say it again";
      void this.speaker.go();
    }
    this.changed();
  }

  /** Forget what was said. */
  discard() {
    const { take } = this;
    if (!take) return;
    this.take = null;
    this.ears.listener?.rest();
    if (take.over) this.mouth.resume();
    this.afterTake();
    void this.speaker.go();
    this.changed();
  }

  afterTake() { if (this.free) { if (this.ears.isOpen) this.ears.listener.watch(); else void this.listen(); } else this.closeEars(); }

  /** Every 32 ms, from the ears. */
  heard({ probability, event, samples }) {
    const { take } = this;
    if (event === "begin") { this.begin(this.asked ? "question" : "free", this.mouth.isPlaying ? this.speaker.current?.key : null); this.mouth.pause(); this.changed(); return; }
    if (event === "nothing") { this.take = null; if (take?.over) this.mouth.resume(); this.changed(); return; }
    if (event === "end" || event === "full") {
      this.take = null;
      this.asked = false;
      if (!this.free) this.closeEars();
      void this.said(samples, take ?? { by: "free", at: this.clock.now() });
      return;
    }
    if (take?.by === "tap") this.watchTap(take, probability);
    if (!take && this.asked && this.clock.now() - this.askedAt > NOBODY_SPEAKS_MS) { this.asked = false; this.closeEars(); }
  }

  /** After a tap the second one sends. If it is forgotten, silence does. */
  watchTap(take, probability) {
    take.spoke ||= probability > 0.5;
    take.silentMs = probability < SOFT ? take.silentMs + FRAME_MS : 0;
    if (!take.spoke && this.clock.now() - take.at > NOBODY_SPEAKS_MS) this.discard();
    else if (take.spoke && take.silentMs > FORGOTTEN_MS) this.finish();
  }

  async said(samples, take) {
    const before = this.list.last;
    let whole = samples;
    if (take.by === "free" && before && canStillGrow(before) && take.at - (before.endedAt ?? 0) < GROW_MS) {
      whole = joined(before.samples, samples);
      void this.messenger.drop(before.key);
    }
    await this.send({ by: take.by, samples: whole, speechBegan: take.at, over: take.over });
  }

  async type(text) {
    const words = text.trim();
    if (!words) return;
    this.speaker.quiet();
    await this.send({ by: "typed", text: words });
  }

  async send({ over = null, ...what }) {
    const now = this.clock.now();
    const entry = { ...newEntry(this.newKey(), now, what), aloud: this.settings.voice, endedAt: now, over };
    await this.messenger.send(entry);
  }

  // ---- the orchestrator answers ----

  moved(before, after) {
    if (!before.id) this.speaker.expect(after);
    if (!before.heard && after.heard) this.heardWords(after);
    if (wasNothing(after)) this.wasEmpty(after);
    void this.speaker.go();
  }

  heardWords(entry) {
    this.empties = 0;
    if (!entry.over) return;
    const interrupted = this.list.get(entry.over);
    if (interrupted && isOwnVoice(entry.heard, interrupted.text)) { this.ears.listener?.guard.forget(); this.takeBack(entry); return; }
    this.speaker.quiet();
  }

  /** Speech without words. By hand the owner is told; hands-free it is passed over. */
  wasEmpty(entry) {
    this.empties += 1;
    if (entry.by === "free" || entry.by === "question") this.takeBack(entry);
    else if (!entry.text) this.list.change(entry.key, { problem: "I did not hear any words." });
    if (this.empties >= EMPTY_IN_A_ROW && this.free) { this.rested = true; this.closeEars(); }
  }

  takeBack(entry) {
    void this.messenger.drop(entry.key);
    if (entry.over) this.mouth.resume();
  }

  newsCame(entry, isKnown) {
    if (isKnown && this.settings.voice && !entry.playedAny) this.list.change(entry.key, { aloud: true });
    void this.speaker.go();
  }

  mayAnswer() { return this.visible && !this.take && !this.blocked; }

  async beforeSpeaking() { if (!this.settings.interrupt) this.closeEars(); }

  /** The last sentence was played to its end: the owner's turn. A question of ours opens the ears once. */
  async afterSpeaking(entry) {
    if (this.free) { this.clock.after(0, () => this.listen()); return; }
    const isQuestion = entry.confirm ? !entry.confirm.tap : /\?\s*$/.test(entry.text);
    if (!isQuestion || entry.by === "question" || entry.by === "typed" || entry.kind === "work" || !this.visible) return;
    if (!(await this.openEars())) return;
    if (this.take) return;
    this.asked = true;
    this.askedAt = this.clock.now();
    this.ears.listener.watch();
  }

  // ---- the other things the owner can do ----

  /** Any touch: from now on sounds may play. */
  touched() {
    this.mouth.unlock();
    if (this.blocked) { this.blocked = false; void this.speaker.go(); }
    if (this.free && this.mic === "untouched") void this.listen();
  }

  /** Be quiet; if nothing is said yet, stop the work on the last thing as well. */
  stop() {
    if (this.take) { this.discard(); return; }
    if (this.speaker.isSpeaking) { this.speaker.quiet(); void this.listen(); return; }
    const { last } = this.list;
    if (last?.id && !isSettled(last)) { this.list.change(last.key, { aloud: false }); void this.link.stop(last.id).catch(() => {}); }
  }

  async answer(key, yes) {
    const entry = this.list.get(key);
    if (!entry?.confirm || entry.answering) return;
    this.speaker.quiet();
    this.list.change(key, { answering: true, aloud: this.settings.voice, next: entry.sounds.length });
    try {
      this.messenger.move(key, await this.link.confirm(entry.id, entry.confirm.id, yes));
      void this.messenger.follow(key);
    } catch (error) { this.list.change(key, { notice: error.message }); }
    this.list.change(key, { answering: false });
  }

  async stopWork(key) {
    const entry = this.list.get(key);
    if (entry?.id) await this.link.stopJob(entry.id).catch((error) => this.list.change(key, { notice: error.message }));
  }

  decide(key, send) { return this.messenger.decide(key, send); }

  /** The app was left or the screen locked: nothing listens to an owner who cannot see it. Speech so far is sent. */
  setVisible(visible) {
    if (visible === this.visible) return;
    if (!visible && this.take) this.finish();
    this.visible = visible;
    if (!visible) { this.asked = false; this.closeEars(); }
    this.messenger.setAwake(visible);
    if (visible) { void this.speaker.go(); void this.listen(); }
  }
}

function joined(first, second) {
  const gap = 4800;                                          // 300 ms: a pause, as it was
  const sound = new Float32Array(first.length + gap + second.length);
  sound.set(first);
  sound.set(second, first.length + gap);
  return sound;
}
