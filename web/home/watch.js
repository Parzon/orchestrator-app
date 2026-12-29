// Asks how the agents are, for as long as somebody looks at them. The orchestrator answers when something is new.

const PAUSE_MS = 1000;
const AFTER_ERROR_MS = 5000;

export class CrewWatch {
  constructor({ link, clock, changed }) {
    Object.assign(this, { link, clock, changed });
    this.answer = null;                         // the last thing we know; stays when the connection is gone
    this.wanted = false;
  }

  /** Begin or end looking. */
  look(wanted) {
    this.wanted = wanted;
    if (wanted && !this.looking) void this.keepLooking();
  }

  /** Ask at once, whatever we know: the owner has logged in, and more may be shown. */
  async again() {
    if (!this.wanted) { if (this.answer) this.answer.version = 0; return; }
    try { this.answer = await this.link.crew(0); this.changed(); } catch { /* the next look brings it */ }
  }

  async keepLooking() {
    this.looking = true;
    while (this.wanted) {
      let pause = PAUSE_MS;
      try {
        const answer = await this.link.crew(this.answer?.version ?? 0);
        if (answer.version !== this.answer?.version || !answer.version) { this.answer = answer; this.changed(); }
      } catch { pause = AFTER_ERROR_MS; }       // the talk says what is wrong with the connection
      await this.clock.sleep(pause);
    }
    this.looking = false;
  }
}
