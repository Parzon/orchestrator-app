import assert from "node:assert/strict";
import { test } from "node:test";
import { crewOf, headlineOf, howLong, linesOf } from "../../web/home/crew.js";
import { nearest, placesOf, sidesOf } from "../../web/home/ring.js";
import { CrewWatch } from "../../web/home/watch.js";
import { Clock, settle } from "./world.mjs";

const agent = (id, values = {}) => ({ id, name: id, group: "server", about: "it does: this and that", examples: [`${id} one`, `${id} two`], state: "ready", problem: null, last_at: null, results: [], ...values });

test("two entries with one name are one agent, with the louder state and the questions of both", () => {
  const [one, ...others] = crewOf({ agents: [
    agent("video", { name: "Studio", results: [{ turn: "a", at: "2026-12-29T10:00:00Z" }] }),
    agent("app", { group: "hidden" }),
    agent("progress", { name: "Studio", state: "broken", problem: "It is not installed.", results: [{ turn: "b", at: "2026-12-29T11:00:00Z" }] }),
  ] });
  assert.equal(others.length, 0);
  assert.deepEqual([one.state, one.text, one.ids], ["broken", "It is not installed.", ["video", "progress"]]);
  assert.deepEqual(one.examples.map(({ id }) => id), ["video", "progress", "video", "progress"]);
  assert.deepEqual(one.results.map(({ turn }) => turn), ["b", "a"]);
  assert.equal(one.about, "It does.");
});

test("who works, who needs the owner: from the orchestrator and from the talk of this device", () => {
  const entries = [
    { state: "confirm", confirm: { text: "Send the film?" }, steps: [{ agent: "publisher", state: "confirm" }] },
    { state: "working", steps: [{ agent: "news", state: "working", activity: "Reading the news" }] },
  ];
  const answer = { agents: ["publisher", "news", "night", "notes", "post"].map((id) => agent(id, id === "post" ? { state: "needs-you", needs: "Two drafts wait." } : {})), now: [{ agent: "night", text: "Task 3 of 9", since: "2026-12-29T14:00:00Z" }] };
  const crew = crewOf(answer, entries);
  assert.deepEqual(crew.map(({ name, state, text }) => [name, state, text]), [["publisher", "needs", "Send the film?"], ["news", "working", "Reading the news"], ["night", "working", "Task 3 of 9"], ["notes", "ready", ""], ["post", "needs", "Two drafts wait."]]);
  assert.deepEqual(linesOf(crew).map(({ name }) => name), ["publisher", "post", "news", "night"]);
  assert.deepEqual(headlineOf(crew, { well: true, text: "x" }), { title: "5 agents, 2 at work", text: "2 agents need you. The server is well." });
});

test("the headline says nothing that nobody has said", () => {
  const quiet = crewOf({ agents: [agent("a")] });
  assert.deepEqual(headlineOf(quiet, undefined), { title: "1 agent, all quiet", text: "Nothing waits for you." });
  assert.equal(headlineOf(quiet, { well: false, text: "The backup failed." }).text, "Nothing waits for you. The backup failed.");
  assert.deepEqual(headlineOf([], { well: true }), { title: "", text: "" });
  assert.deepEqual(crewOf({}), []);
});

test("how long", () => {
  const now = Date.parse("2026-12-29T15:00:00Z");
  assert.deepEqual(["2026-12-29T14:59:30Z", "2026-12-29T14:48:00Z", "2026-12-29T11:59:00Z", "2026-12-26T15:00:00Z", null, "nonsense"].map((since) => howLong(since, now)), ["", "12 min", "3 h", "3 days", "", ""]);
});

const crewWith = (everyDay, making, server, other = 0) => crewOf({ agents: [["every-day", everyDay], ["making", making], ["server", server], ["", other]].flatMap(([group, number]) => Array.from({ length: number }, (_, i) => agent(`${group}${i}`, { group }))) });
const PHONE = { width: 393, height: 352, ring: 78, spread: 94 };

test("sixteen agents: eight on each side, each with 40 points of height or more, none under another", () => {
  const places = placesOf(crewWith(6, 6, 4), PHONE);
  assert.equal(places.length, 16);
  for (const side of ["right", "left"]) {
    const column = places.filter((place) => place.side === side);
    assert.equal(column.length, 8);
    column.slice(1).forEach((place, i) => assert.ok(place.y - column[i].y >= 40, `${place.y - column[i].y}`));
    assert.ok(column[0].y > 0 && column.at(-1).y < PHONE.height);
  }
  for (const { x, side } of places) assert.ok(side === "right" ? x < 393 - 100 : x > 100, `100 points for the name, not ${x}`);
});

test("an agent keeps its place whatever it does, and any number fits", () => {
  const crew = crewWith(6, 6, 4);
  const before = placesOf(crew, PHONE).map(({ x, y }) => [x, y]);
  assert.deepEqual(placesOf(crew.map((one) => ({ ...one, state: "working" })), PHONE).map(({ x, y }) => [x, y]), before);
  for (const numbers of [[0, 0, 0], [1, 0, 0], [0, 0, 0, 21], [9, 3, 8], [1, 12, 0, 1]]) for (const place of placesOf(crewWith(...numbers), PHONE)) assert.ok(Number.isFinite(place.x + place.y + place.from[0]) && place.y > 0 && place.y < PHONE.height, JSON.stringify(numbers));
  assert.deepEqual(Object.values(sidesOf(crewWith(0, 0, 0, 5))).map((side) => side.length), [3, 2]);
});

test("a finger picks the nearest name, the globe and the space above pick none", () => {
  const places = placesOf(crewWith(6, 6, 4), PHONE);
  for (const place of places) assert.equal(nearest(places, place.x + (place.side === "right" ? 60 : -60), place.y + 15, PHONE), place);
  assert.equal(nearest(places, PHONE.width / 2 + 10, PHONE.height / 2, PHONE), null);
  assert.equal(nearest(places, 300, -80, PHONE), null);
  assert.equal(nearest([], 300, 100, PHONE), null);
});

test("it asks for news of the agents only while somebody looks, and keeps what it knows when the link breaks", async () => {
  const clock = new Clock();
  const asked = [];
  let answers = [{ version: 1, agents: [] }, { version: 2, agents: [agent("a")] }];
  const watch = new CrewWatch({ clock, changed() {}, link: { crew: async (version) => { asked.push(version); if (!answers.length) throw new Error("gone"); return answers.shift(); } } });
  watch.look(true); watch.look(true);
  await clock.pass(1000);
  assert.deepEqual(asked, [0, 1]);
  await clock.pass(1000);
  assert.equal(watch.answer.version, 2);
  watch.look(false);
  await clock.pass(60_000);
  const { length } = asked;
  assert.ok(length <= 4);
  answers = [{ version: 3, agents: [] }];
  watch.look(true);
  await settle();
  assert.equal(watch.answer.version, 3);
});
