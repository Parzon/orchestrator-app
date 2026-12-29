import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { markdown } from "../../web/screen/markdown.js";
import { Awake } from "../../web/screen/awake.js";
import { spokenShare } from "../../web/screen/view.js";
import { isOwnVoice, newEntry, nextToSpeak, wordsAround } from "../../web/talk/entries.js";

const WEB = new URL("../../web/", import.meta.url);
const files = readdirSync(WEB, { recursive: true, withFileTypes: true }).filter((file) => file.isFile()).map((file) => `${file.path ?? file.parentPath}/${file.name}`.replace(/\/+/g, "/").slice(WEB.pathname.length));

/** Just enough of a document to see what comes out. */
const document = { createElement: (name) => ({ name, children: [], append(...parts) { this.children.push(...parts); }, get html() {
  const inside = this.children.map((part) => (typeof part === "string" ? part.replace(/</g, "&lt;") : part.html)).join("");
  return `<${name}${this.href ? ` ${this.href}` : ""}>${inside}</${name}>`;
} }) };
const html = (text) => markdown(document, text).map((block) => block.html).join("");

test("Markdown becomes elements", () => {
  assert.equal(html("# A\n- **b** and `c`\n- d\n\ntext\nmore"), "<h3>A</h3><ul><li><strong>b</strong> and <code>c</code></li><li>d</li></ul><p>text more</p>");
  assert.equal(html("| a | b |\n|---|---|\n| 1 | 2 |"), "<div><table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table></div>");
  assert.equal(html("```\n<x>\n```"), "<pre>&lt;x></pre>");
});

test("nothing from outside becomes HTML or a strange link, and nothing hangs", () => {
  assert.equal(html("<img src=x onerror=alert(1)>"), "<p>&lt;img src=x onerror=alert(1)></p>");
  assert.ok(!html("[x](javascript:alert(1))").includes("<a"));
  for (const text of ["```", "|", "| a |\n|---|", "#", "- ", "****", "[](", "\n\n"]) html(text);
});

test("every file of the app is kept for a start without connection", () => {
  const kept = [...readFileSync(new URL("sw.js", WEB), "utf8").matchAll(/"([\w./-]+\.\w+)"/g)].map(([, name]) => name);
  const needed = files.filter((name) => /\.(js|css|woff2|webmanifest|safetensors)$/.test(name) && !["sw.js", "demo.js"].includes(name));
  assert.deepEqual(needed.filter((name) => !kept.includes(name)), [], "missing in sw.js");
  assert.deepEqual(kept.filter((name) => !files.includes(name)), [], "in sw.js but not there: the app could never be installed");
});

test("the page asks nobody else for anything", () => {
  for (const name of files.filter((one) => /\.(js|css|html|webmanifest)$/.test(one))) {
    const found = [...readFileSync(new URL(name, WEB), "utf8").matchAll(/(?:src|href|url|fetch|import)\s*[=(:]?\s*["'(]*(https?:)?\/\/[\w.]+/g)];
    assert.deepEqual(found.map(([text]) => text), [], name);
  }
});

test("the screen is kept on again after the system let it go", async () => {
  let asked = 0;
  const awake = new Awake({ request: async () => { asked += 1; return { released: false, async release() { this.released = true; } }; } });
  await awake.keep(true); await awake.keep(true);
  assert.equal(asked, 1);
  await awake.lock.release();
  await awake.keep(true);
  assert.equal(asked, 2);
  await awake.keep(false);
  assert.equal(awake.lock, null);
  await new Awake({ request: async () => { throw new Error("low battery"); } }).keep(true);
  await new Awake(undefined).keep(true);
});

test("the scale is the spoken part of the whole answer", () => {
  const entry = { sounds: [{ n: 0, seconds: 1 }, { n: 1, seconds: 3 }] };
  assert.equal(spokenShare(entry, { n: 1 }, 1), 0.5);
  assert.equal(spokenShare(null, { n: 0 }, 0), null);
});

test("who speaks first: the last answer, then open questions, then results", () => {
  const entry = (key, at, values) => ({ ...newEntry(key, at, { by: "hold" }), aloud: true, heard: "x", state: "done", sounds: [{ n: 0 }], ...values });
  const all = [entry("result", 1, { kind: "work" }), entry("question", 2, { state: "confirm", confirm: {} }), entry("old", 3), entry("new", 4)];
  const order = [];
  while (all.length) { const next = nextToSpeak(all); order.push(next.key); all.splice(all.indexOf(next), 1); }
  assert.deepEqual(order, ["new", "old", "question", "result"]);
});

test("its own voice is known by its words, the owner's is not", () => {
  const said = "The dentist is at eleven, and Mira comes for dinner at seven.";
  assert.equal(isOwnVoice("dentist is at eleven and Mira comes", said), true);
  assert.equal(isOwnVoice("at eleven", said), false, "short words are thrown away only when they were being said just then");
  assert.equal(isOwnVoice("At eleven.", said, "dentist is at eleven, and"), true);
  assert.equal(isOwnVoice("stop", said, "dentist is at eleven, and"), false);
  assert.equal(isOwnVoice("eleven at", said, "dentist is at eleven, and"), false);
  assert.equal(isOwnVoice("", said, ""), false);
  const sound = { text: "The dentist is at eleven, and Mira comes.", words: [[0, 3], [300, 11], [800, 14], [3000, 17], [3300, 25], [3900, 29], [4200, 34], [4600, 41]] };
  assert.equal(wordsAround(sound, 3500).trim(), "at eleven,");
  assert.equal(wordsAround({ text: "x" }, 100), "");
  assert.equal(isOwnVoice("move the dentist to twelve please", said), false);
});
