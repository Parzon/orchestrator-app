// The orchestrator over HTTP, as in ORCHESTRATOR_CONTRACT.md. Every answer that is not a success becomes an error
// with one sentence for the owner; no answer at all becomes Unreachable.

const ANSWER_MS = 12_000;
const WAIT_SECONDS = 20;
const TURN_WAIT_SECONDS = 8;                                // shorter: a link that died while the phone changed from
                                                           // Wi-Fi to mobile data is noticed only when time is up
const SLACK_MS = 4000;

/** `why`: "network" (this device has none), "tailscale" or "server" (the way there is closed), "service" (the server is
    there, the orchestrator is not), or "login" (the door in front of it wants a login; nothing was lost). */
export class Unreachable extends Error {
  constructor(why = "tailscale") { super("The orchestrator cannot be reached."); this.why = why; }
}

const host = () => globalThis.location?.hostname ?? "";
const isHere = () => /^(127\.|localhost$)/.test(host());
const whyLost = () => (globalThis.navigator?.onLine === false ? "network" : isHere() ? "service" : host().endsWith(".ts.net") ? "tailscale" : "server");

/** The question of the login in front of us, front-door: Face ID or the password. True when it was him. */
const byTheDoor = async (why) => (await import("/front-door/confirm.js")).confirmOwner(why);

export class Link {
  constructor(fetcher = (...given) => fetch(...given), showFace = byTheDoor) {
    this.fetcher = fetcher;
    this.showFace = showFace;
    this.onOwner = () => {};                                // the owner has just shown that it is him
    this.waits = new Set();
    this.door = null;                                       // { panel }: where the login in front of us has its pages
  }

  /** The network has changed: what waits on the old one is given up now and asked again. */
  hurry() { for (const wait of this.waits) wait.abort(); }

  async ask(path, { method = "GET", body, type, within = ANSWER_MS } = {}) {
    const headers = method === "POST" ? { "X-Orchestrator": "1", "Content-Type": type } : {};
    const wait = new AbortController();
    const timer = setTimeout(() => wait.abort(), within);
    if (method === "GET") this.waits.add(wait);
    let response;
    try {
      response = await this.fetcher(path, { method, headers, body, cache: "no-store", signal: wait.signal });
    } catch { throw new Unreachable(whyLost()); } finally { clearTimeout(timer); this.waits.delete(wait); }
    if (response.headers.has("x-front-door")) this.door = { panel: response.headers.get("x-front-door-panel") };
    if (response.status === 401) throw new Unreachable("login");
    if ([502, 503, 504].includes(response.status) && !(response.headers.get("content-type") ?? "").includes("json")) throw new Unreachable("service");
    return response;
  }

  /** Let the owner show that it is him. Some agents are locked until then. */
  async owner(why) {
    let isHim;
    try { isHim = await this.showFace(why); } catch { throw new Error("Face ID could not be asked for. Try again."); }
    if (isHim) this.onOwner();
    return isHim;
  }

  /** Only what the owner sends may bring up the question whether it is him, and once: then the same is sent again. */
  async json(path, options, mayAsk = options?.method === "POST") {
    const response = await this.ask(path, options);
    if (mayAsk && response.status === 403 && response.headers.get("x-front-door") === "confirm") {
      if (!(await this.owner())) throw new Error("Not done, because you did not confirm that it is you.");
      return this.json(path, options, false);
    }
    let value;
    try { value = await response.json(); } catch { throw response.ok ? new Unreachable(whyLost()) : new Error(`The orchestrator answered with ${response.status}.`); }
    if (!response.ok) throw new Error(value.error ?? `The orchestrator answered with ${response.status}.`);
    return value;
  }

  post(path, value) { return this.json(path, { method: "POST", type: "application/json", body: JSON.stringify(value) }); }

  /** `key` is the name of this request, 32 hexadecimal digits. The same one again is the same request: the orchestrator
      does it once and answers with the turn it has, however often the link breaks. With `agent` the words go to that
      agent and nobody chooses. */
  say(text, { key, session, speak, device, agent }) {
    return this.post(`/api/say?${new URLSearchParams({ key, ...(agent ? { agent } : {}) })}`, { text, session, speak, device });
  }

  /** `over`: the owner spoke over this turn { id, n, atMs }, which was held at that place. The orchestrator decides whether
      that was meant for it. */
  hear(wav, { key, session, speak, device, startedMsAgo, agent, over }) {
    const query = new URLSearchParams({ key, session, speak: speak ? "1" : "0", device, started_ms_ago: String(startedMsAgo), ...(agent ? { agent } : {}), ...(over?.id ? { over: over.id, over_n: String(over.n), over_ms: String(over.atMs) } : {}) });
    return this.json(`/api/hear?${query}`, { method: "POST", type: "audio/wav", body: wav, within: 60_000 });
  }

  /** The turn as soon as it is newer than `version`, or as it is after a while. */
  turn(id, version) {
    return this.json(`/api/turns/${id}?after=${version}&wait=${version ? TURN_WAIT_SECONDS : 0}`, { within: TURN_WAIT_SECONDS * 1000 + SLACK_MS });
  }

  /** One sentence. It may be asked for before it exists: the orchestrator answers as soon as it does. */
  async sound(id, n) {
    const response = await this.ask(`/api/turns/${id}/sounds/${n}?wait=${WAIT_SECONDS}`, { within: WAIT_SECONDS * 1000 + SLACK_MS });
    if (!response.ok) throw new Error("This sentence could not be spoken.");
    try { return await response.arrayBuffer(); } catch { throw new Unreachable(whyLost()); }
  }

  confirm(id, question, yes) { return this.post(`/api/turns/${id}/confirm`, { id: question, yes }); }

  stop(id) { return this.post(`/api/turns/${id}/stop`, {}); }

  stopJob(id) { return this.post(`/api/jobs/${id}/stop`, {}); }

  /** `atMs` with "interrupted": how far into this sound the owner heard it. */
  played(entry, n, event, device, atMs) {
    const path = entry.news === null ? `/api/turns/${entry.id}/played` : `/api/news/${entry.news}/played`;
    return this.post(path, { n, event, device, ...(atMs === undefined ? {} : { at_ms: atMs }) });
  }

  /** True when this device is the one that reads the result out. */
  async claim(news, device) {
    const response = await this.ask(`/api/news/${news}/claim`, { method: "POST", type: "application/json", body: JSON.stringify({ device }) });
    return response.ok || response.status === 404;
  }

  /** The owner is about to speak: the model may read its instructions meanwhile. It saves seconds, and nothing depends
      on it. */
  async wake() { try { await this.post("/api/wake", {}); } catch { /* an older orchestrator, or no connection */ } }

  async news(after, session) {
    const { items = [], last = after } = await this.json(`/api/news?after=${after}${session ? `&session=${session}` : ""}&wait=${WAIT_SECONDS}`, { within: WAIT_SECONDS * 1000 + SLACK_MS });
    return { items, last };
  }

  /** The agents, what they do and what is going on; as soon as it is newer than `version`, or after a while. */
  crew(version) { return this.json(`/api/agents${version ? `?after=${version}` : ""}`, { within: WAIT_SECONDS * 1000 + SLACK_MS }); }

  /** `wrong` is null when the orchestrator answers, otherwise why not. Only one that remembers keys may be sent the same
      request twice. */
  async health() {
    try {
      const response = await this.ask("/health", { within: 4000 });
      const { remembers_keys: remembers = false } = await response.json().catch(() => ({}));
      return { wrong: response.ok ? null : "service", remembers };
    } catch (error) { return { wrong: error.why, remembers: false }; }
  }
}
