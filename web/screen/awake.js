// While hands-free runs nobody touches the screen, and it must not go dark in the middle of an answer.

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
