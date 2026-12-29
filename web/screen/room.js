// A device that stands in a room: the screen stays on, is dim at night, and nothing burns into it.

const DRIFT = [[0, 0], [5, 2], [2, 6], [-4, 4], [-6, -1], [-2, -5], [4, -4]];

/** Whether the time of day `now` ("23:10") lies in the dark hours; these may go over midnight. Pure. */
export const isDark = (now, from, to) => (from === to ? false : from < to ? now >= from && now < to : now >= from || now < to);

export const timeOf = (date) => `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

export class Awake {
  constructor(wakeLock = globalThis.navigator?.wakeLock) { this.wakeLock = wakeLock; }

  /** Keep the screen on, or let it go. The system takes the lock away when the page is hidden: call this again. */
  async keep(wanted) {
    this.wanted = wanted;
    if (!wanted) { await this.lock?.release(); this.lock = null; return; }
    if (this.lock && !this.lock.released) return;
    try {
      this.lock = await this.wakeLock?.request("screen");
      if (!this.wanted) { await this.lock?.release(); this.lock = null; }
    } catch { this.lock = null; }                      // refused, for example in power saving; the next touch tries again
  }
}

export class Room {
  constructor({ body, clock, globe, changed, now = () => new Date() }) { Object.assign(this, { body, clock, globe, changed, now, minute: "" }); }

  /** Call often; does something once a minute, or when `settings` or what goes on have changed. */
  tick(settings) {
    const date = this.now();
    const time = timeOf(date);
    const dark = settings.room && isDark(time, settings.dimFrom, settings.dimTo);
    const strength = !dark ? 1 : this.body.classList.contains("busy") ? 0.5 : 0.22;
    if (strength !== this.strength) { this.strength = strength; this.globe.setStrength(strength); }
    if (time === this.minute && dark === this.dark) return;
    Object.assign(this, { minute: time, dark });
    this.body.classList.toggle("night", dark);
    this.clock.textContent = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const [x, y] = settings.room ? DRIFT[date.getMinutes() % DRIFT.length] : [0, 0];
    this.body.style.setProperty("--drift", `${x}px ${y}px`);
    this.changed();
  }
}
