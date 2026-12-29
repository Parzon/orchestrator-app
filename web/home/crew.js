// The agents as the owner thinks of them, made from what the orchestrator says about its registry. Pure.
// Entries with the same name are one agent. The registry is the only list; nothing about agents is written down here.

export const WORDS = { working: "at work", needs: "needs you", broken: "broken", ready: "ready", off: "switched off" };
const LOUDEST_FIRST = ["needs", "working", "broken", "ready", "off"];
const STATES = { "needs-you": "needs", working: "working", broken: "broken", off: "off" };
const MOST_LINES = 4;

const sentence = (text) => { const [first] = text.split(/[:;]/); return first.charAt(0).toUpperCase() + first.slice(1).trim() + (/[.!?]$/.test(first) ? "" : "."); };

/** `answer` is GET /api/agents; `entries` are the exchanges of this device. A question that is open here needs the owner. */
export function crewOf(answer, entries = []) {
  const asking = new Map(entries.filter((entry) => entry.state === "confirm" && entry.confirm)
    .flatMap((entry) => entry.steps.filter((step) => step.state === "confirm").map((step) => [step.agent, entry.confirm.text])));
  const doing = new Map(entries.filter((entry) => ["thinking", "working"].includes(entry.state))
    .flatMap((entry) => entry.steps.filter((step) => step.state === "working").map((step) => [step.agent, { text: step.activity, since: null }])));
  for (const now of answer.now ?? []) doing.set(now.agent, now);
  const crew = new Map();
  for (const agent of answer.agents ?? []) {
    if (agent.group === "hidden") continue;
    const one = memberOf(agent, asking.get(agent.id), doing.get(agent.id));
    const known = crew.get(agent.name);
    crew.set(agent.name, known ? together(known, one) : one);
  }
  return [...crew.values()];
}

function memberOf(agent, question, now) {
  const state = question ? "needs" : now ? "working" : STATES[agent.state] ?? "ready";
  const text = { needs: question ?? agent.needs ?? "", working: now?.text ?? "", broken: agent.problem ?? "", off: agent.problem ?? "" }[state] ?? "";
  return {
    name: agent.name, id: agent.id, ids: [agent.id], group: agent.group ?? "", about: sentence(agent.about ?? agent.good_for ?? ""),
    state, text, since: now?.since ?? null, lastAt: agent.last_at ?? null, examples: (agent.examples ?? []).map((text_) => ({ id: agent.id, text: text_ })), results: agent.results ?? [],
  };
}

/** Two entries of the registry, one agent for the owner: the louder state, the questions of both by turns. */
function together(one, other) {
  const [loud, soft] = LOUDEST_FIRST.indexOf(other.state) < LOUDEST_FIRST.indexOf(one.state) ? [other, one] : [one, other];
  const examples = one.examples.flatMap((example, i) => [example, other.examples[i]]).filter(Boolean);
  const results = [...one.results, ...other.results].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 3);
  return { ...one, ids: [...one.ids, ...other.ids], state: loud.state, text: loud.text, since: loud.since, group: one.group || other.group, examples, results, lastAt: [one.lastAt, soft.lastAt, loud.lastAt].filter(Boolean).sort().at(-1) ?? null };
}

const count = (number, one, many) => `${number} ${number === 1 ? one : many}`;

/** The two lines at the top. "The server is well" only when the orchestrator says so. */
export function headlineOf(crew, overall) {
  const number = (state) => crew.filter((one) => one.state === state).length;
  const [atWork, waiting] = [number("working"), number("needs")];
  const parts = [waiting ? `${count(waiting, "agent needs", "agents need")} you.` : "Nothing waits for you.", overall ? (overall.well ? "The server is well." : overall.text) : ""];
  return { title: crew.length ? `${count(crew.length, "agent", "agents")}, ${atWork ? `${atWork} at work` : "all quiet"}` : "", text: crew.length ? parts.filter(Boolean).join(" ") : "" };
}

/** What is going on, those who need the owner first. */
export const linesOf = (crew) => crew.filter((one) => ["needs", "working", "broken"].includes(one.state))
  .sort((a, b) => LOUDEST_FIRST.indexOf(a.state) - LOUDEST_FIRST.indexOf(b.state)).slice(0, MOST_LINES);

/** "12 min", "3 h", "2 days"; "" for less than a minute or an unknown time. */
export function howLong(since, now) {
  const minutes = Math.floor((now - Date.parse(since ?? "")) / 60_000);
  if (!(minutes >= 1)) return "";
  if (minutes < 60) return `${minutes} min`;
  return minutes < 48 * 60 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 1440)} days`;
}
