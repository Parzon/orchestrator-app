// Which of the two pages is seen: the agents (home) or the talk. One document, so that a talk and the permission for
// the microphone live on while one goes back and forth. The back gesture of the phone leads from the talk to the agents.

export class Page {
  /** `changed()` is called after each change. */
  constructor({ body, history, window, changed }) {
    Object.assign(this, { body, history, changed });
    window.addEventListener("popstate", ({ state }) => this.show(state?.page === "talk" ? "talk" : "home"));
    if (history.state?.page === "talk") this.show("talk");
  }

  get isHome() { return this.body.classList.contains("home"); }

  talk() {
    if (!this.isHome) return;
    this.history.pushState({ page: "talk" }, "");
    this.show("talk");
  }

  home() {
    if (this.isHome) return;
    if (this.history.state?.page === "talk") this.history.back(); else this.show("home");
  }

  show(page) {
    this.body.classList.toggle("home", page === "home");
    this.changed();
  }
}
