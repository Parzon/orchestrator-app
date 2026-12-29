import assert from "node:assert/strict";
import { test } from "node:test";
import { faceOf } from "../../web/talk/face.js";
import { Link, Unreachable } from "../../web/link.js";
import { answer, settle, world } from "./world.mjs";
import { verdictOf } from "../../web/talk/entries.js";

const gone = async ({ link }) => { link.there = false; link.release(); await settle(); };
const back = async ({ link, clock }) => { link.there = true; await clock.pass(5000); };

test("words said without a connection are kept and go out by themselves when it returns", async () => {
  const made = await world();
  await made.hold();
  await made.link.update("t1", { heard: "x", ...answer("One.") });
  await gone(made);
  assert.equal(made.talk.online, false);
  await made.hold();
  assert.equal(made.talk.list.last.delivery, "kept");
  assert.equal(made.outbox.kept.size, 1);
  assert.equal(made.link.named("hear").length, 1, "nothing was tried");
  await back(made);
  assert.equal(made.link.named("hear").length, 2);
  await made.link.update("t2", { heard: "y", ...answer("Two.") });
  assert.equal(made.outbox.kept.size, 0, "and then they are deleted here");
});

test("words that may have arrived go out again under the same key", async () => {
  const made = await world();
  made.link.there = false;
  await made.hold();
  assert.equal(made.talk.list.last.delivery, "kept");
  await back(made);
  const [one, two] = made.link.named("hear");
  assert.equal(one[2].key, two[2].key);
  assert.deepEqual(new Uint8Array(one[1]), new Uint8Array(two[1]), "and with the same content");
  assert.equal(made.outbox.kept.size, 0);
});

test("an orchestrator that does not remember keys is never sent the same words by itself", async () => {
  const made = await world();
  made.link.remembers = false;
  made.link.there = false;
  await made.hold();
  await back(made);
  assert.equal(made.talk.list.last.delivery, "asks");
  assert.equal(made.link.named("hear").length, 1);
  await made.talk.decide(made.talk.list.last.key, true);
  assert.equal(made.link.named("hear").length, 2);
  assert.ok(made.link.named("hear")[1][2].startedMsAgo > 100_000, "an old yes must not count as an answer");
});

test("old words are not sent without asking", async () => {
  const made = await world();
  await gone(made);
  await made.hold();
  await made.clock.pass(180_000);
  await back(made);
  assert.equal(made.talk.list.last.delivery, "asks");
  assert.equal(made.link.named("hear").length, 0);
  await made.talk.decide(made.talk.list.last.key, false);
  assert.equal(made.talk.list.all().length, 0);
  assert.equal(made.outbox.kept.size, 0);
});

test("the app is killed with words that were not sent, or were on their way: the next start sends them, same key", async () => {
  for (const onTheirWay of [false, true]) {
    const first = await world();
    if (onTheirWay) first.link.hear = () => new Promise(() => {}); else await gone(first);
    await first.hold();
    const [{ key }] = await first.outbox.all();
    const second = await world({ storage: first.storage, outbox: first.outbox, clock: first.clock });
    assert.deepEqual(second.link.named("hear").map(([, , options]) => options.key), [key]);
  }
});

test("it says what is wrong: no network, Tailscale, or the service", async () => {
  const made = await world();
  for (const [why, words] of [["tailscale", /^Turn on Tailscale$/], ["network", /no network/], ["service", /does not answer/], ["server", /cannot be reached/], ["login", /log in again/]]) {
    made.link.why = why;
    await gone(made);
    await made.clock.pass(9000);
    const { talk } = made;
    assert.match(faceOf({ mic: "closed", online: talk.online, wrong: talk.messenger.wrong, entry: null }).line, words);
  }
  assert.match(faceOf({ mic: "closed", online: false, wrong: "tailscale", entry: { delivery: "kept" } }).line, /Turn on Tailscale. Your words are kept/);
});

test("the phone changes from Wi-Fi to mobile data in the middle of a turn: it asks again at once", async () => {
  const made = await world();
  await made.hold();
  await made.link.update("t1", { heard: "x", state: "working" });
  made.link.there = false;
  made.talk.messenger.networkChanged();
  await settle();
  assert.equal(made.talk.online, false);
  made.link.there = true;
  made.link.turns.set("t1", { ...made.link.turns.get("t1"), ...answer("One."), version: 9 });
  made.talk.messenger.networkChanged();
  await settle();
  assert.deepEqual(made.mouth.played, ["t1/0"], "without waiting for a timer");
});

test("the connection breaks in the middle of an answer and the turn goes on afterwards", async () => {
  const made = await world();
  await made.hold();
  await made.link.update("t1", { heard: "x", state: "working" });
  await gone(made);
  made.link.turns.set("t1", { ...made.link.turns.get("t1"), ...answer("One."), version: 9 });
  await back(made);
  assert.deepEqual(made.mouth.played, ["t1/0"]);
});

test("a refusal is shown in the words of the orchestrator and not tried again", async () => {
  const made = await world();
  made.link.refuse = "the body is too large";
  await made.hold();
  await made.clock.pass(10_000);
  assert.equal(made.talk.list.last.problem, "the body is too large");
  assert.equal(made.link.named("hear").length, 1);
  assert.equal(made.outbox.kept.size, 0);
});

test("after a new start the last turns are on the screen, silent", async () => {
  const first = await world();
  await first.hold();
  await first.link.update("t1", { heard: "x", ...answer("One.") });
  const second = await world({ storage: first.storage, outbox: first.outbox, clock: first.clock, link: first.link });
  assert.equal(second.talk.list.last.text, "One.");
  assert.equal(second.mouth.played.length, 0);
});

test("half an hour later the app opens empty", async () => {
  const first = await world();
  await first.hold();
  await first.link.update("t1", { heard: "x", ...answer("One.") });
  first.clock.time += 31 * 60_000;
  const second = await world({ storage: first.storage, outbox: first.outbox, clock: first.clock, link: first.link });
  assert.equal(second.talk.list.all().length, 0);
});

test("a talk has one name until half an hour has passed", async () => {
  const { keep, clock } = await world();
  const name = keep.session();
  clock.time += 29 * 60_000;
  assert.equal(keep.session(), name);
  clock.time += 31 * 60_000;
  assert.notEqual(keep.session(), name);
});

const answering = (status, body, type = "application/json") => new Link(async () => new Response(body, { status, headers: { "content-type": type } }));

test("the link: errors in words, a proxy without its service is no connection", async () => {
  await assert.rejects(answering(400, '{"error":"text must be a text"}').say("x", {}), /text must be a text/);
  await assert.rejects(answering(502, "<html>", "text/html").say("x", {}), Unreachable);
  await assert.rejects(answering(200, "<html>", "text/html").say("x", {}), Unreachable);
  await assert.rejects(new Link(async () => { throw new TypeError("Load failed"); }).say("x", {}), Unreachable);
  assert.equal(await answering(409, "{}").claim(1, "x"), false);
  assert.deepEqual(await answering(503, '{"error":"no"}').health(), { wrong: "service", remembers: false });
  assert.deepEqual(await answering(200, '{"remembers_keys":true}').health(), { wrong: null, remembers: true });
});

test("the orchestrator is woken when words are coming, not oftener than every ten seconds, and never needed", async () => {
  const made = await world();
  assert.equal(made.link.named("wake").length, 1, "the app has come to the front");
  await made.hold();
  assert.equal(made.link.named("wake").length, 1);
  await made.clock.pass(11_000);
  await made.talk.press();
  assert.equal(made.link.named("wake").length, 2);
  await answering(404, "{}").wake();
  await new Link(async () => { throw new TypeError("Load failed"); }).wake();
});

test("a door that wants a login: words and turns are kept, and nobody keeps knocking", async () => {
  const first = await world();
  await first.hold();
  await first.link.update("t1", { heard: "x", state: "working" });
  first.link.why = "login";
  await gone(first);
  const knocks = first.link.named("turn").length;
  await first.hold();
  assert.equal(first.outbox.kept.size, 1);
  await first.clock.pass(60_000);
  assert.equal(first.link.named("turn").length, knocks);
  assert.equal(first.talk.messenger.wrong, "login");
  first.link.there = true;                                                    // logged in: the page begins anew
  first.clock.time -= 60_000;
  const second = await world({ storage: first.storage, outbox: first.outbox, clock: first.clock, link: first.link });
  assert.equal(second.link.named("hear").length, 2);
  assert.ok(second.talk.list.withId("t1"), "the turn from before is on the screen again");
});

test("the link: 401 is a login and not an answer, and the door says where its pages are", async () => {
  const link = new Link(async () => new Response('{"error":"Please log in again."}', { status: 401, headers: { "content-type": "application/json", "x-front-door": "login" } }));
  await assert.rejects(link.say("x", {}), (error) => error instanceof Unreachable && error.why === "login");
  await assert.rejects(link.sound("t", 0), Unreachable);
  assert.equal((await link.health()).wrong, "login");
  const inside = new Link(async () => new Response("{}", { headers: { "content-type": "application/json", "x-front-door": "in", "x-front-door-panel": "/panel/" } }));
  await inside.health();
  assert.deepEqual(inside.door, { panel: "/panel/" });
});

test("a change that needs Face ID is sent again after it, once, and not at all without it", async () => {
  const asks = { status: 403, headers: { "content-type": "application/json", "x-front-door": "confirm" } };
  const linkWith = (isHim, answers) => {
    const sent = [];
    const link = new Link(async (path, { method }) => { sent.push(`${method} ${path}`); return answers.shift(); }, async () => { if (isHim === null) throw new TypeError("no such file"); return isHim; });
    link.onOwner = () => sent.push("it is him");
    return { link, sent };
  };
  const refusal = () => new Response('{"error":"This needs Face ID.","login":"mail"}', asks);
  const good = linkWith(true, [refusal(), new Response('{"id":"t1"}', { headers: { "content-type": "application/json" } })]);
  assert.deepEqual(await good.link.confirm("t1", "a", true), { id: "t1" });
  assert.deepEqual(good.sent, ["POST /api/turns/t1/confirm", "it is him", "POST /api/turns/t1/confirm"]);

  const stranger = linkWith(false, [refusal()]);
  await assert.rejects(stranger.link.confirm("t1", "a", true), /did not confirm/);
  assert.deepEqual(stranger.sent, ["POST /api/turns/t1/confirm"]);

  await assert.rejects(linkWith(null, [refusal()]).link.confirm("t1", "a", true), /could not be asked/);
  await assert.rejects(linkWith(true, [refusal(), refusal()]).link.confirm("t1", "a", true), /This needs Face ID/);

  const looking = linkWith(true, [refusal()]);
  await assert.rejects(looking.link.turn("t1", 0), /This needs Face ID/, "nothing the owner did not do himself brings up the question");
  assert.equal(looking.sent.length, 1);
});

test("the words of a locked agent come after the login, and results nobody told us of", async () => {
  const made = await world();
  await made.hold();
  await made.link.update("t1", { heard: "any mail?", state: "done", event: "no-answer", sounds_complete: true, locked: ["mail"] });
  const { key } = made.talk.list.last;
  assert.equal(verdictOf(made.talk.list.last), "for-us", "left out words are not no answer");
  made.link.owner = async () => { throw new Error("Face ID could not be asked for. Try again."); };
  await made.talk.unlock(key);
  assert.match(made.talk.list.get(key).notice, /could not be asked/);

  await made.link.update("t1", { event: "done", text: "Two letters.", locked: [] });
  made.link.news = async () => ({ items: [{ id: "t9", kind: "work", version: 3, state: "done", heard: "compare", text: "Done.", sounds: [], sounds_complete: true, news: 4 }], last: 4 });
  await made.talk.messenger.unlocked();
  assert.equal(made.talk.list.get(key).text, "Two letters.");
  assert.deepEqual(made.talk.list.get(key).locked, []);
  assert.equal(made.talk.list.withId("t9").text, "Done.");
});
