// Who speaks, and when. Plays the sounds of the entries in the right order, tells the orchestrator what was really
// played, and claims a result before reading it out, so that two devices do not both do it.

import { isSpoken, nextSound, nextToSpeak } from "./entries.js";

const PAUSES_MS = [[/\?["”’)]?$/, 600], [/[.!…]["”’)]?$/, 430], [/[,;:–-]$/, 220]];      // after the last word, as people do
const OTHER_PAUSE_MS = 150;
const SOUND_BEGINS_MS = 170;                    // of a pause passes by itself: silence left round each sentence (130 ms),
                                                // and the element that begins

/** The pause that belongs after a sentence, from its last word to the next first one. Pure. */
export const pauseAfter = (text) => (PAUSES_MS.find(([ending]) => ending.test(text.trim())) ?? [null, OTHER_PAUSE_MS])[1];

export class Speaker {
  /** `list` holds the entries. `mayStart()` says whether the room is ours; `on.starts(entry)` is awaited before each
      sentence (the microphone must be closed and our other sounds over by then); `on.silent(entry, how)` follows the last one. */
  constructor({ list, mouth, link, clock, device, mayStart, on }) {
    Object.assign(this, { list, mouth, link, clock, device, mayStart, on });
    this.ended = null;                          // { key, text, at }: the sentence before
    this.floor = null;                          // key of the entry that is being read out
    this.current = null;                        // { key, n, seconds, text }
    this.fetched = new Map();
    this.busy = false;
    this.reports = Promise.resolve();
  }

  get isSpeaking() { return this.current !== null; }

  /** Look whether there is something to say. Safe to call at any time. */
  async go() {
    this.asked = true;                          // also while it is just about to find nothing: then it looks again
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.asked) {
        this.asked = false;
        while (await this.sayNext());
      }
    } finally { this.busy = false; if (this.current?.over) this.current = null; }
  }

  /** Say one sentence. False when there is nothing to say now. */
  async sayNext() {
    const floor = this.floor && this.list.get(this.floor);
    if (floor && isSpoken(floor)) this.floor = null;
    if (!this.mayStart()) return false;
    const entry = this.floor ? this.list.get(this.floor) : nextToSpeak(this.list.all());
    const sound = entry && nextSound(entry);
    if (!sound) return false;
    if (!(await this.claimed(entry))) { this.list.change(entry.key, { aloud: false }); return true; }
    this.floor = entry.key;
    const bytes = await this.bytesOf(entry, sound.n);
    if (!bytes) { this.list.change(entry.key, { aloud: false }); return true; }
    if (!this.mayStart()) return false;         // fetching takes time: the owner may have begun to speak
    await this.on.starts(entry);
    await this.breathe(entry.key);
    if (!this.mayStart() || nextSound(this.list.get(entry.key) ?? entry)?.n !== sound.n) return false;
    return this.play(entry.key, sound, bytes);
  }

  /** The pause between two sentences of one answer. A sentence that comes late has had its pause already. */
  async breathe(key) {
    if (this.ended?.key !== key) return;
    const left = this.ended.at + pauseAfter(this.ended.text) - SOUND_BEGINS_MS - this.clock.now();
    if (left > 0) await this.clock.sleep(left);
  }

  async play(key, sound, bytes) {
    this.current = { key, ...sound };
    this.list.change(key, { next: sound.n + 1, playedAny: true });
    this.report(key, sound.n, "started");
    this.prepare(key, sound.n + 1);
    const how = await this.mouth.play(bytes);
    const after = this.list.get(key);
    this.ended = how === "ended" ? { key, text: sound.text, at: this.clock.now() } : null;
    this.current = how === "ended" && after && nextSound(after) ? { ...this.current, over: true } : null;     // no flicker between two sentences
    if (how === "ended") this.report(key, sound.n, "ended");
    if (how === "blocked") { this.list.change(key, { next: sound.n }); this.on.blocked(); return false; }
    const entry = this.list.get(key);
    if (how === "ended" && entry && isSpoken(entry)) { this.floor = null; this.on.silent(entry); }
    this.list.changed();
    return how === "ended";
  }

  /** End the speaking of the entry that has the floor. The work behind it goes on. A result that has not begun yet
      only waits: nobody has heard it. The orchestrator is told how far it was heard (`tell`), unless the owner's words
      say so themselves. */
  quiet(tell = true) {
    if (tell && this.current && !this.current.over) this.report(this.current.key, this.current.n, "interrupted", this.mouth.placeMs);
    const entry = this.list.get(this.current?.key ?? this.floor);
    this.floor = null;
    if (entry && (entry.kind === "turn" || entry.playedAny)) this.list.change(entry.key, { aloud: false });
    this.mouth.stop();
  }

  /** Hold the voice because somebody speaks. What is needed to go on, or to tell the orchestrator where it was. */
  hold() {
    const { current } = this;
    if (!current || current.over) return null;
    this.mouth.pause();
    return { key: current.key, id: this.list.get(current.key)?.id ?? null, n: current.n, atMs: this.mouth.placeMs };
  }

  /** It was not meant for us: go on where it stopped. */
  goOn() { this.mouth.resume(this.current?.words ?? null); }

  /** A result of slow work belongs to one device. Without an answer it is ours: better twice than never. */
  async claimed(entry) {
    if (entry.news === null || entry.playedAny) return true;
    return this.link.claim(entry.news, this.device).catch(() => true);
  }

  report(key, n, event, atMs) {
    const entry = this.list.get(key);
    if (!entry?.id) return;
    // one after the other: over a slow way "ended" must not arrive after the "started" of the next sentence
    this.reports = this.reports.then(() => this.link.played(entry, n, event, this.device, atMs)).catch(() => {});
  }

  prepare(key, n) {
    const entry = this.list.get(key);
    if (entry?.sounds.some((sound) => sound.n === n)) void this.bytesOf(entry, n);
  }

  /** The turn has just begun and will be spoken: ask for its first sound now. It saves one way to the server and back. */
  expect(entry) { if (entry.aloud && entry.id) void this.bytesOf(entry, 0); }

  /** The sound as bytes, or null when it cannot be had. */
  bytesOf(entry, n) {
    const name = `${entry.id}/${n}`;
    if (!this.fetched.has(name)) {
      if (this.fetched.size > 12) this.fetched.delete(this.fetched.keys().next().value);
      this.fetched.set(name, this.link.sound(entry.id, n).catch(() => { this.fetched.delete(name); return null; }));
    }
    return this.fetched.get(name);
  }
}
