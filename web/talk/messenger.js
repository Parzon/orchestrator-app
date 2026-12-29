// Brings what the owner said to the orchestrator and follows what comes of it. Words are kept on the device until
// they have arrived, and are sent again under the same key, so that nothing is done twice. The owner is asked first
// when the words have become old (the wish may be over), or when the orchestrator does not remember keys and may have
// got them already.

import { toWav } from "../ear/wav.js";
import { FRESH_MS, absorb, entryOfResult, entryOfTurn, isForUs, isSettled } from "./entries.js";
import { Unreachable } from "../link.js";

const WAKE_AGAIN_MS = 10_000;
const LOOK_AGAIN_MS = [500, 1000, 2000, 4000];

export class Messenger {
  /** `on.link(online)` when the connection comes or goes; `on.news(entry, isKnown)` for a result nobody has heard;
      `on.aloud()` says whether to read such a result out;
      `on.moved(before, after)` whenever an entry has changed. */
  constructor({ list, link, outbox, clock, keep, device, on }) {
    Object.assign(this, { list, link, outbox, clock, keep, device, on });
    this.online = true;
    this.wrong = null;                          // why there is no connection, see link.js
    this.awake = true;
    this.following = new Set();
    this.failures = 0;
    this.wokeAt = -Infinity;
  }

  /** What was not delivered before the app was closed. */
  async restore() {
    for (const saved of await this.outbox.all()) this.list.put({ ...saved, delivery: "kept" });
  }

  async send(entry) {
    await this.outbox.put(entry);
    this.list.put(entry);
    if (this.online) await this.deliver(entry.key);
    else { this.list.change(entry.key, { delivery: "kept" }); this.lookForLink(); }
  }

  async deliver(key) {
    const entry = this.list.get(key);
    if (!entry) return;
    this.list.change(key, { delivery: "sending", tried: true });
    await this.outbox.put(this.list.get(key));            // before it leaves: after a crash it counts as sent
    let turn;
    try {
      const with_ = { key, session: this.keep.session(), speak: entry.aloud, device: this.device, agent: entry.to?.id, over: entry.over };
      turn = entry.samples
        ? await this.link.hear(toWav(entry.samples), { ...with_, startedMsAgo: Math.max(0, Math.round(this.clock.now() - entry.speechBegan)) })
        : await this.link.say(entry.typed, with_);
    } catch (error) {
      await this.notDelivered(key, error);
      return;
    }
    if (!this.list.get(key)) { await this.outbox.remove(key); void this.link.stop(turn.id).catch(() => {}); return; }   // joined or dropped meanwhile
    this.move(key, turn);
    this.keep.remember(turn.id);
    await this.outbox.remove(key);
    void this.follow(key);
  }

  async notDelivered(key, error) {
    if (error instanceof Unreachable) {
      this.list.change(key, { delivery: "kept" });
      this.lost(error);
      return;
    }
    await this.outbox.remove(key);
    this.list.change(key, { delivery: "arrived", state: "failed", problem: error.message, soundsComplete: true, samples: null });
  }

  isOld(entry) { return this.clock.now() - entry.at > FRESH_MS; }

  /** Ask again and again (the server answers when something is new) until nothing more can come. */
  async follow(key) {
    if (this.following.has(key)) return;
    this.following.add(key);
    try {
      while (this.awake) {
        const entry = this.list.get(key);
        if (!entry || isSettled(entry)) break;
        let turn;
        try { turn = await this.link.turn(entry.id, entry.version); this.found(); } catch (error) {
          if (!(error instanceof Unreachable)) { this.list.change(key, { state: "failed", problem: error.message, soundsComplete: true }); break; }
          this.lost(error);
          await this.whenOnline();
          continue;
        }
        this.move(key, turn);
        if (turn.version === entry.version) await this.clock.sleep(250);      // a server that does not wait
      }
    } finally { this.following.delete(key); }
  }

  /** Something about a finished turn has changed: how far it was heard. */
  async lookAgain(key) {
    const entry = this.list.get(key);
    if (!entry?.id) return;
    try { this.move(key, await this.link.turn(entry.id, entry.version)); } catch { /* we keep our own estimate */ }
  }

  /** The owner has shown that it is him: get the words that were left out, and the results nobody told us of. */
  async unlocked() {
    for (const entry of this.list.all()) {
      if (!entry.locked.length) continue;
      try { this.move(entry.key, await this.link.turn(entry.id, 0)); } catch { /* it stays locked, with its button */ }
    }
    const { items } = await this.link.news(0, this.keep.sessionNow()).catch(() => ({ items: [] }));
    for (const item of items) if (!this.list.withId(item.id)) this.takeNews(item);
  }

  move(key, turn) {
    const before = this.list.get(key);
    if (!before) return;
    this.list.change(key, absorb(before, turn));
    const after = this.list.get(key);
    this.on.moved(before, after);
  }

  /** Follow everything that is still going on; after a start, or when the app is looked at again. */
  async catchUp() {
    for (const id of this.keep.turns()) {
      if (this.list.withId(id)) continue;
      try { this.list.put(entryOfTurn(await this.link.turn(id, 0), this.clock.now())); } catch (error) {
        if (error instanceof Unreachable) { this.lost(error); return; }
        this.keep.forget(id);
      }
    }
    for (const entry of this.list.all()) if (entry.id && !isSettled(entry)) void this.follow(entry.key);
  }

  /** Wait for results of slow work, for as long as the app is looked at. */
  async watchNews() {
    if (this.watching) return;
    this.watching = true;
    try {
      while (this.awake) {
        await this.whenOnline();
        const asked = this.clock.now();
        try {
          const { items, last } = await this.link.news(this.keep.newsSeen(), this.keep.sessionNow());
          for (const item of items) this.takeNews(item);
          this.keep.sawNews(last);
          if (this.clock.now() - asked < 1000) await this.clock.sleep(1500);      // a server that does not wait
        } catch (error) {
          if (error instanceof Unreachable) this.lost(error);
          await this.clock.sleep(4000);
        }
      }
    } finally { this.watching = false; }
  }

  takeNews(turn) {
    const known = this.list.withId(turn.id);
    if (!known && !isForUs(turn, this.keep.sessionNow())) return;
    if (known) this.list.change(known.key, absorb(known, turn));
    else this.list.put(entryOfResult(turn, this.clock.now(), this.on.aloud()));
    this.on.news(this.list.withId(turn.id), Boolean(known));
  }

  setAwake(awake) {
    this.awake = awake;
    if (!awake) return;
    this.wake();
    void this.catchUp();
    void this.watchNews();
    void this.sendKept();
  }

  /** Words will come soon. */
  wake() {
    if (!this.online || this.clock.now() - this.wokeAt < WAKE_AGAIN_MS) return;
    this.wokeAt = this.clock.now();
    void this.link.wake();
  }

  lost({ why }) {
    if (this.online || why !== this.wrong) { this.online = false; this.wrong = why; this.on.link(false); }
    this.lookForLink();
  }

  found() {
    this.failures = 0;
    if (this.online) return;
    this.online = true;
    this.wrong = null;
    this.on.link(true);
    this.backOnline?.();
    this.backOnline = this.returning = null;
    void this.sendKept();
  }

  /** The device has another network than before, or one again. */
  networkChanged() {
    this.failures = 0;
    this.link.hurry();
    if (!this.online) void this.link.health().then(({ wrong }) => (wrong ? this.lost({ why: wrong }) : this.found()));
  }

  whenOnline() {
    if (this.online) return Promise.resolve();
    this.returning ??= new Promise((resolve) => { this.backOnline = resolve; });
    return this.returning;
  }

  async lookForLink() {
    if (this.looking) return;
    this.looking = true;
    while (!this.online && this.wrong !== "login") {        // after a login the page begins anew
      await this.clock.sleep(LOOK_AGAIN_MS[Math.min(this.failures, LOOK_AGAIN_MS.length - 1)]);
      this.failures += 1;
      const { wrong } = await this.link.health();
      if (wrong) this.lost({ why: wrong }); else this.found();
    }
    this.looking = false;
  }

  async sendKept() {
    const kept = this.list.all().filter((one) => one.delivery === "kept");
    if (!this.online || !kept.length) return;
    const { wrong, remembers } = await this.link.health();
    if (wrong) { this.lost({ why: wrong }); return; }
    for (const entry of kept) {
      if (this.isOld(entry) || (entry.tried && !remembers)) this.list.change(entry.key, { delivery: "asks" });
      else await this.deliver(entry.key);
    }
  }

  /** The owner has decided about words that may not have arrived. */
  async decide(key, send) {
    if (send) { this.list.change(key, { speechBegan: 0 }); await this.deliver(key); } else await this.drop(key);
  }

  async drop(key) {
    const entry = this.list.get(key);
    this.list.remove(key);
    await this.outbox.remove(key);
    if (entry?.id && !isSettled(entry)) await this.link.stop(entry.id).catch(() => {});
  }
}
