// What the main agent is called. The orchestrator says it (one setting there, so that voice and page never differ);
// until it has, and without a connection, the last known name or these words.

const FIRST = { name: "Captain", spoken: "the Captain" };

export class Captain {
  constructor(keep) {
    this.keep = keep;
    Object.assign(this, FIRST, keep.read("captain", {}));
  }

  learn(names) {
    if (!names?.name || !names.spoken || (names.name === this.name && names.spoken === this.spoken)) return;
    Object.assign(this, { name: String(names.name), spoken: String(names.spoken) });
    this.keep.write("captain", { name: this.name, spoken: this.spoken });
  }

  /** At the beginning of a sentence. */
  get first() { return this.spoken.charAt(0).toUpperCase() + this.spoken.slice(1); }
}
