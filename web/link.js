// The orchestrator over HTTP, as in ORCHESTRATOR_CONTRACT.md. Every answer that is not a success becomes an error
// with one sentence for the owner; no answer at all becomes Unreachable.

const ANSWER_MS = 20_000;
const WAIT_SECONDS = 20;

export class Unreachable extends Error {
  constructor() { super("The orchestrator cannot be reached."); }
}

export class Link {
  constructor(fetcher = (...given) => fetch(...given)) { this.fetcher = fetcher; }

  async ask(path, { method = "GET", body, type, within = ANSWER_MS } = {}) {
    const headers = method === "POST" ? { "X-Orchestrator": "1", "Content-Type": type } : {};
    let response;
    try {
      response = await this.fetcher(path, { method, headers, body, cache: "no-store", signal: AbortSignal.timeout(within) });
    } catch { throw new Unreachable(); }
    if ([502, 503, 504].includes(response.status) && !(response.headers.get("content-type") ?? "").includes("json")) throw new Unreachable();
    return response;
  }

  async json(path, options) {
    const response = await this.ask(path, options);
    let value;
    try { value = await response.json(); } catch { throw response.ok ? new Unreachable() : new Error(`The orchestrator answered with ${response.status}.`); }
    if (!response.ok) throw new Error(value.error ?? `The orchestrator answered with ${response.status}.`);
    return value;
  }

  post(path, value) { return this.json(path, { method: "POST", type: "application/json", body: JSON.stringify(value) }); }

  say(text, { session, speak, device }) { return this.post("/api/say", { text, session, speak, device }); }

  hear(wav, { session, speak, device, startedMsAgo }) {
    const query = new URLSearchParams({ session, speak: speak ? "1" : "0", device, started_ms_ago: String(startedMsAgo) });
    return this.json(`/api/hear?${query}`, { method: "POST", type: "audio/wav", body: wav, within: 60_000 });
  }

  /** The turn as soon as it is newer than `version`, or as it is after a while. */
  turn(id, version) {
    return this.json(`/api/turns/${id}?after=${version}&wait=${version ? WAIT_SECONDS : 0}`, { within: (WAIT_SECONDS + 10) * 1000 });
  }

  async sound(id, n) {
    const response = await this.ask(`/api/turns/${id}/sounds/${n}`);
    if (!response.ok) throw new Error("This sentence could not be spoken.");
    try { return await response.arrayBuffer(); } catch { throw new Unreachable(); }
  }

  confirm(id, question, yes) { return this.post(`/api/turns/${id}/confirm`, { id: question, yes }); }

  stop(id) { return this.post(`/api/turns/${id}/stop`, {}); }

  stopJob(id) { return this.post(`/api/jobs/${id}/stop`, {}); }

  played(entry, n, event, device) {
    const path = entry.news === null ? `/api/turns/${entry.id}/played` : `/api/news/${entry.news}/played`;
    return this.post(path, { n, event, device });
  }

  /** True when this device is the one that reads the result out. */
  async claim(news, device) {
    const response = await this.ask(`/api/news/${news}/claim`, { method: "POST", type: "application/json", body: JSON.stringify({ device }) });
    return response.ok || response.status === 404;
  }

  async news(after) {
    const { items = [], last = after } = await this.json(`/api/news?after=${after}&wait=${WAIT_SECONDS}`, { within: (WAIT_SECONDS + 10) * 1000 });
    return { items, last };
  }

  async agents() { return (await this.json("/api/agents")).agents ?? []; }

  async isThere() {
    try { return (await this.ask("/health", { within: 4000 })).ok; } catch { return false; }
  }
}
