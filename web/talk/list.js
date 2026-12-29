// The entries on the screen, oldest first. The only place that changes them; tells one listener when it did.

import { isSettled } from "./entries.js";

const MOST = 40;

export class EntryList {
  constructor(changed) {
    this.entries = new Map();
    this.changed = changed;
  }

  all() { return [...this.entries.values()].sort((a, b) => a.at - b.at); }

  get(key) { return this.entries.get(key) ?? null; }

  withId(id) { return this.all().find((entry) => entry.id === id) ?? null; }

  get last() { return this.all().at(-1) ?? null; }

  put(entry) {
    this.entries.set(entry.key, entry);
    const old = this.all().filter(isSettled);
    if (this.entries.size > MOST && old.length) this.entries.delete(old[0].key);
    this.changed();
  }

  /** Replace some values, or apply a function. An entry that is gone stays gone. */
  change(key, how) {
    const entry = this.get(key);
    if (!entry) return;
    this.entries.set(key, typeof how === "function" ? how(entry) : { ...entry, ...how });
    this.changed();
  }

  remove(key) { if (this.entries.delete(key)) this.changed(); }
}
