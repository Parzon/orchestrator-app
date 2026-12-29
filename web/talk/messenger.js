// Brings what the owner said to the orchestrator and follows what comes of it. Words are kept on the device until
// they have arrived. Something that may have arrived already is never sent again by itself: the owner is asked.

import { toWav } from "../ear/wav.js";
import { FRESH_MS, absorb, entryOfTurn, isSettled } from "./entries.js";
import { Unreachable } from "../link.js";

const LOOK_AGAIN_MS = [500, 1000, 2000, 4000];

export class Messenger {
  /** `on.link(online)` when the connection comes or goes; `on.news(entry)` for a result nobody has heard;
      `on.moved(before, after)` whenever an entry has changed. */
  constructor({ list, link, outbox, clock, keep, device, on }) {
    Object.assign(this, { list, link, outbox, clock, keep, device, on });
    this.online = true;
    this.awake = true;
    this.following = new Set();
    this.failures = 0;
  }

  /** What was not delivered before the app was closed. */
  async restore() {
    for (const saved of await this.outbox.all()) this.list.put({ ...saved, delivery: this.afterFailure(saved, false) });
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
    this.list.change(key, { delivery: "sending" });
    await this.outbox.put({ ...entry, tried: true });
    let turn;
    try {
      const with_ = { session: this.keep.session(), speak: entry.aloud, device: this.device };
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
    void this.follow(key);
  }

  async notDelivered(key, error) {
    if (error instanceof Unreachable) {
      this.list.change(key, (entry) => ({ ...entry, delivery: this.afterFailure(entry, true) }));
      this.lost();
      return;
    }
    await this.outbox.remove(key);
    this.list.change(key, { delivery: "arrived", state: "failed", problem: error.message, soundsComplete: true, samples: null });
  }

  /** "kept" goes out by itself later; "asks" waits for the owner. */
  afterFailure(entry, tried) {
    return tried || entry.tried || this.clock.now() - entry.at > FRESH_MS ? "asks" : "kept";
  }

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
          this.lost();
          await this.whenOnline();
          continue;
        }
        this.move(key, turn);
        if (turn.version === entry.version) await this.clock.sleep(250);      // a server that does not wait
      }
    } finally { this.following.delete(key); }
  }

  move(key, turn) {
    const before = this.list.get(key);
    if (!before) return;
    this.list.change(key, absorb(before, turn));
    const after = this.list.get(key);
    if ((!before.heard && after.heard) || isSettled(after)) void this.outbox.remove(key);
    this.on.moved(before, after);
  }

  /** Follow everything that is still going on; after a start, or when the app is looked at again. */
  async catchUp() {
    for (const id of this.keep.turns()) {
      if (this.list.withId(id)) continue;
      try { this.list.put(entryOfTurn(await this.link.turn(id, 0), this.clock.now())); } catch (error) {
        if (error instanceof Unreachable) { this.lost(); return; }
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
          const { items, last } = await this.link.news(this.keep.newsSeen());
          for (const item of items) this.takeNews(item);
          this.keep.sawNews(last);
          if (this.clock.now() - asked < 1000) await this.clock.sleep(1500);      // a server that does not wait
        } catch (error) {
          if (error instanceof Unreachable) this.lost();
          await this.clock.sleep(4000);
        }
      }
    } finally { this.watching = false; }
  }

  takeNews(turn) {
    const known = this.list.withId(turn.id);
    if (known) this.list.change(known.key, absorb(known, turn));
    else this.list.put(entryOfTurn(turn, this.clock.now()));
    this.on.news(this.list.withId(turn.id));
  }

  setAwake(awake) {
    this.awake = awake;
    if (!awake) return;
    void this.catchUp();
    void this.watchNews();
    void this.sendKept();
  }

  lost() {
    if (this.online) { this.online = false; this.on.link(false); }
    this.lookForLink();
  }

  found() {
    this.failures = 0;
    if (this.online) return;
    this.online = true;
    this.on.link(true);
    this.backOnline?.();
    this.backOnline = this.returning = null;
    void this.sendKept();
  }

  whenOnline() {
    if (this.online) return Promise.resolve();
    this.returning ??= new Promise((resolve) => { this.backOnline = resolve; });
    return this.returning;
  }

  async lookForLink() {
    if (this.looking) return;
    this.looking = true;
    while (!this.online) {
      await this.clock.sleep(LOOK_AGAIN_MS[Math.min(this.failures, LOOK_AGAIN_MS.length - 1)]);
      this.failures += 1;
      if (await this.link.isThere()) this.found();
    }
    this.looking = false;
  }

  async sendKept() {
    if (!this.online) return;
    for (const entry of this.list.all().filter((one) => one.delivery === "kept")) {
      if (this.afterFailure(entry, false) === "asks") this.list.change(entry.key, { delivery: "asks" });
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
