// What this device remembers between two visits: settings, the name of the running session, which turns were on the
// screen. Small things in localStorage; losing them costs nothing but comfort.

const SESSION_ENDS_MS = 30 * 60_000;                        // after half an hour a new talk begins
const MOST_TURNS = 20;
const DEFAULTS = { voice: true, sounds: true, free: true, interrupt: true };
const VERSION = 2;                                          // since then hands-free is a real talk, and the default

export class Keep {
  constructor(storage, now, newKey) {
    Object.assign(this, { storage, now, newKey });
  }

  read(name, otherwise) {
    try { return JSON.parse(this.storage.getItem(name)) ?? otherwise; } catch { return otherwise; }
  }

  write(name, value) { try { this.storage.setItem(name, JSON.stringify(value)); } catch { /* private window: nothing is remembered */ } }

  settings() {
    const { version, ...saved } = this.read("settings", {});
    if (version !== VERSION) { delete saved.free; delete saved.interrupt; }
    return Object.fromEntries(Object.entries(DEFAULTS).map(([name, value]) => [name, saved[name] ?? value]));
  }

  saveSettings(settings) { this.write("settings", { ...settings, version: VERSION }); }

  /** The name of this talk. It changes after a long silence, so that old subjects do not come up again. */
  session() {
    let { name, at } = this.read("session", {});
    if (!name || this.now() - at > SESSION_ENDS_MS) name = this.newKey();
    this.write("session", { name, at: this.now() });
    return name;
  }

  /** Its name, without making it last longer. */
  sessionNow() { return this.read("session", {}).name ?? null; }

  /** The turns of this talk, or none when it is over: then the app opens empty. */
  turns() { return this.now() - (this.read("session", {}).at ?? 0) > SESSION_ENDS_MS ? [] : this.read("turns", []); }

  remember(id) { this.write("turns", [...this.turns().filter((one) => one !== id), id].slice(-MOST_TURNS)); }

  forget(id) { this.write("turns", this.turns().filter((one) => one !== id)); }

  forgetTurns() { this.write("turns", []); this.write("session", {}); }

  newsSeen() { return this.read("news", 0); }

  sawNews(last) { if (last > this.newsSeen()) this.write("news", last); }
}
