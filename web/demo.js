// ?demo: a pretend orchestrator inside the page, with invented exchanges (demo/script.json) and their real sounds.
// It has the same methods as Link. The microphone is the real one; what was said is not understood, only taken.

const WORDS_MS = 600;
const SENTENCE_MS = 500;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const wordsOf = (text) => new Set(text.toLowerCase().match(/\p{L}+/gu) ?? []);

export class DemoLink {
  constructor(where = new URL("./demo/", import.meta.url)) {
    this.where = where;
    this.script = fetch(new URL("script.json", where)).then((response) => response.json());
    this.turns = new Map();
    this.results = [];
    this.spoken = 0;
    this.waiting = new Set();
    this.version = 1;
  }

  change(turn, values) {
    Object.assign(turn, values, { version: turn.version + 1 });
    this.version += 1;
    for (const wake of this.waiting) wake();
  }

  /** Wait until `is()` gives something, at most 20 seconds. */
  async until(is) {
    const end = Date.now() + 20_000;
    while (is() === undefined && Date.now() < end) {
      let wake;
      const changed = new Promise((done) => { wake = done; this.waiting.add(done); });
      await Promise.race([changed, sleep(1000)]);
      this.waiting.delete(wake);
    }
    return is();
  }

  begin(values) {
    const turn = { id: `demo-${this.turns.size + 1}`, kind: "turn", at: new Date().toISOString(), version: 1, state: "thinking", heard: "", steps: [], text: "", show: "", sounds: [], sounds_complete: false, confirm: null, problem: null, news: null, ...values };
    this.turns.set(turn.id, turn);
    return turn;
  }

  async hear() {
    const { turns } = await this.script;
    const part = turns[this.spoken % turns.length];
    this.spoken += 1;
    const turn = this.begin({ state: "hearing" });
    void (async () => { await sleep(WORDS_MS); this.change(turn, { heard: part.heard, state: "thinking" }); await this.play(turn, part); })();
    return structuredClone(turn);
  }

  async say(text) {
    const { turns } = await this.script;
    const words = wordsOf(text);
    const score = (part) => [...wordsOf(part.heard)].filter((word) => words.has(word)).length;
    const turn = this.begin({ heard: text });
    void this.play(turn, turns.reduce((best, part) => (score(part) > score(best) ? part : best)));
    return structuredClone(turn);
  }

  async play(turn, part) {
    await sleep(500);
    const steps = part.steps.map(({ ms, ...step }) => ({ ...step, state: "working" }));
    if (part.result) { void this.work(turn, part); await this.speak(turn, part.sentences); this.change(turn, { state: "done", steps: [] }); return; }
    this.change(turn, { state: "working", steps });
    await sleep(part.steps[0].ms);
    if (turn.state === "stopped") return;
    this.change(turn, { steps: steps.map((step) => ({ ...step, state: part.confirm ? "confirm" : "done" })), show: part.show ?? "" });
    await this.speak(turn, part.sentences);
    if (part.rest) this.change(turn, { text: `${turn.text} ${part.rest}`, more: true });
    this.change(turn, part.confirm ? { state: "confirm", confirm: { id: `ask-${turn.id}`, ...part.confirm }, part } : { state: "done" });
  }

  async work(asked, part) {
    const work = this.begin({ kind: "work", state: "working", heard: asked.heard, steps: part.steps.map(({ ms, ...step }) => ({ ...step, state: "working" })) });
    this.results.push({ n: this.results.length + 1, work, open: false });
    const result = this.results.at(-1);
    this.change(work, { news: result.n });
    await sleep(part.steps[0].ms);
    if (work.state === "stopped") return;
    await this.speak(work, part.result.sentences);
    this.change(work, { state: "done", show: part.result.show, steps: work.steps.map((step) => ({ ...step, state: "done" })) });
    result.open = true;
    this.change(work, {});
  }

  async speak(turn, sentences) {
    const { sounds } = await this.script;
    for (const text of sentences) {
      if (turn.state === "stopped") return;
      const { file, seconds } = sounds[text];
      this.change(turn, { text: `${turn.text} ${text}`.trim(), sounds: [...turn.sounds, { n: turn.sounds.length, seconds, text, file }] });
      await sleep(SENTENCE_MS);
    }
    this.change(turn, { sounds_complete: true });
  }

  async turn(id, version) {
    const turn = this.turns.get(id);
    if (!turn) throw new Error("This turn is not known.");
    await this.until(() => (turn.version > version ? turn : undefined));
    const { part, ...seen } = turn;
    return structuredClone(seen);
  }

  async sound(id, n) {
    await this.until(() => this.turns.get(id).sounds[n]);
    return (await fetch(new URL(`sounds/${this.turns.get(id).sounds[n].file}`, this.where))).arrayBuffer();
  }

  async confirm(id, question, yes) {
    const turn = this.turns.get(id);
    if (turn.confirm?.id !== question) throw new Error("This question is not open any more.");
    this.change(turn, { state: "working", confirm: null, text: "", sounds_complete: false, steps: turn.steps.map((step) => ({ ...step, state: yes ? "done" : "stopped" })) });
    void this.speak(turn, turn.part[yes ? "yes" : "no"]).then(() => this.change(turn, { state: "done" }));
    return this.turn(id, 0);
  }

  async stop(id) { this.change(this.turns.get(id), { state: "stopped", sounds_complete: true, steps: [] }); }
  async stopJob(id) { await this.stop(id); }
  async played(entry, n, event) { if (entry.news !== null && event === "started") this.results[entry.news - 1].open = false; }
  async claim() { return true; }
  async health() { return { wrong: null, remembers: true }; }
  hurry() {}
  async wake() {}
  /** The invented state of the script, with what runs in the demo. */
  async crew(version) {
    const { agents, overall, captain } = await this.script;
    await this.until(() => (this.version > version ? true : undefined));
    const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
    const busy = new Map([...this.turns.values()].filter((turn) => turn.state === "working").flatMap((turn) => turn.steps.map((step) => [step.agent, step.activity])));
    return {
      version: this.version, overall, captain,
      agents: agents.map(({ doing, minutes, minutes_ago: minutesAgo, result, ...agent }) => (result ? { ...agent, last_at: ago(minutesAgo), results: [{ turn: "demo", at: ago(minutesAgo), ...result }] } : agent)),
      now: agents.flatMap(({ id, doing, minutes }) => (busy.has(id) ? [{ agent: id, text: busy.get(id), since: ago(0) }] : doing ? [{ agent: id, text: doing, since: ago(minutes) }] : [])),
    };
  }


  async news(after) {
    const found = await this.until(() => this.results.find((result) => result.open && result.n > after));
    return found ? { items: [structuredClone(found.work)], last: found.n } : { items: [], last: after };
  }
}
