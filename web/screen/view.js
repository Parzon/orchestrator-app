// Draws the state of the talk into the page. Reads, never decides.

import { faceOf } from "../talk/face.js";
import { isSettled } from "../talk/entries.js";
import { markdown } from "./markdown.js";

const ROOM_KEEPS_MS = 3 * 60_000;            // then the clock comes back

const $ = (id) => document.getElementById(id);

function make(name, className, ...children) {
  const made = document.createElement(name);
  if (className) made.className = className;
  made.append(...children);
  return made;
}

const button = (text, act, key) => { const made = make("button", "", text); made.type = "button"; Object.assign(made.dataset, { act, key }); return made; };

/** Write only what is different, so that nothing flickers and screen readers are not told twice. */
const say = (element, text) => { if (element.textContent !== text) element.textContent = text; };

export class View {
  constructor(talk, globe) {
    Object.assign(this, { talk, globe, drawn: new Map(), askedAt: 0 });
  }

  render() {
    const { talk } = this;
    const entries = talk.list.all();
    const entry = this.entryOfInterest(entries);
    const face = faceOf({
      mic: talk.mic, take: talk.take, muted: talk.muted, rested: talk.rested, free: talk.free, online: talk.online, wrong: talk.messenger.wrong,
      blocked: talk.blocked, hint: talk.hint, speaking: talk.speaker.isSpeaking, entry,
    });
    document.body.dataset.look = face.look;
    this.globe.setLook(face.look);
    this.globe.setAgents(entries.flatMap((one) => (isSettled(one) ? [] : one.steps.filter((step) => step.state === "working").map((step) => `${one.key}/${step.agent}`))));
    say($("line"), face.line);
    this.renderMic(face);
    this.renderQuestion(entries);
    this.renderEntries(entries);
    this.renderSettings(entries);
  }

  /** The exchange the line under the globe is about: the last one that is not finished. */
  entryOfInterest(entries) {
    return entries.findLast((entry) => entry.delivery !== "arrived" || entry.state === "confirm") ?? entries.findLast((entry) => entry.kind === "turn" && !isSettled(entry)) ?? null;
  }

  renderMic(face) {
    const { talk } = this;
    const open = talk.ears.isOpen;
    const mic = $("mic");
    mic.classList.toggle("open", open);
    say(mic.lastElementChild, open ? "Microphone open" : talk.free && !talk.muted && talk.speaker.isSpeaking ? "Microphone off while speaking" : "Microphone off");
    mic.disabled = !talk.free && !open;
    mic.ariaLabel = open ? "Microphone open. Turn it off" : "Microphone off. Turn it on";
    $("globe").firstElementChild.textContent = talk.take ? "Send" : face.look === "speaking" ? "Interrupt" : "Talk";
  }

  renderQuestion(entries) {
    const asking = this.asking = entries.findLast((entry) => entry.state === "confirm" && entry.confirm) ?? entries.findLast((entry) => entry.delivery === "asks") ?? null;
    const box = $("question");
    const name = asking ? `${asking.key}/${asking.confirm?.id ?? "send"}` : "";
    if (box.dataset.name !== name) { box.dataset.name = name; this.askedAt = performance.now(); }
    box.hidden = !asking;
    document.body.classList.toggle("asking", Boolean(asking));
    if (!asking) return;
    const isSpeech = asking.delivery === "asks";
    say($("question-text"), isSpeech ? (asking.typed ? `“${asking.typed}”` : `${Math.max(1, Math.round((asking.samples?.length ?? 0) / 16000))} seconds of speech`) : asking.confirm.text);
    say($("yes"), isSpeech ? "Send" : "Yes");
    say($("no"), isSpeech ? "Forget it" : "No");
    $("yes").disabled = $("no").disabled = Boolean(asking.answering);
  }

  renderEntries(entries) {
    const box = $("entries");
    const scroller = $("talk");
    const isOver = (entry) => this.talk.settings.room && isSettled(entry) && !this.talk.speaker.isSpeaking && this.talk.clock.now() - entry.at > ROOM_KEEPS_MS;
    const shown = entries.filter((entry) => (entry.heard || entry.text || entry.steps.length || entry.problem || entry.show) && !isOver(entry));
    const wasAtEnd = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 60;
    const more = shown.length > this.drawn.size;
    document.body.classList.toggle("empty", !shown.length && !this.asking);
    for (const [key, { item }] of this.drawn) if (!shown.some((entry) => entry.key === key)) { item.remove(); this.drawn.delete(key); }
    for (const entry of shown) this.renderEntry(box, entry);
    box.ariaLive = this.talk.settings.voice ? "off" : "polite";
    if (wasAtEnd || more) scroller.scrollTop = scroller.scrollHeight;
    const spoken = scroller.querySelector(".now");
    if (spoken && spoken.textContent !== this.spoken) this.bringIntoView(scroller, spoken);
    this.spoken = spoken?.textContent;
  }

  /** The sentence that is heard is the one to be seen. */
  bringIntoView(scroller, spoken) {
    const [top, bottom] = [spoken.offsetTop, spoken.offsetTop + spoken.offsetHeight];
    if (top < scroller.scrollTop + 40) scroller.scrollTop = top - 60;
    else if (bottom > scroller.scrollTop + scroller.clientHeight - 20) scroller.scrollTop = bottom - scroller.clientHeight + 40;
  }

  renderEntry(box, entry) {
    const now = this.talk.speaker.current?.key === entry.key ? this.talk.speaker.current : null;
    const { samples, version, ...visible } = entry;
    const signature = JSON.stringify([visible, now?.n]);
    let drawn = this.drawn.get(entry.key);
    if (drawn?.signature === signature) return;
    if (!drawn) { drawn = { item: make("li") }; box.append(drawn.item); this.drawn.set(entry.key, drawn); }
    if (drawn.text !== undefined && drawn.text !== entry.text) this.globe.pulse();
    Object.assign(drawn, { signature, text: entry.text });
    drawn.item.replaceChildren(...this.parts(entry, now));
  }

  parts(entry, now) {
    const parts = [];
    if (entry.heard) parts.push(make("p", "heard", make("span", "sr", "You: "), entry.heard));
    const steps = entry.steps.filter((step) => step.agent !== "voice" && !(isSettled(entry) && ["done", "stopped"].includes(step.state)));
    if (steps.length) parts.push(make("ul", "steps", ...steps.map((step) => make("li", step.state, make("i"), make("span", "", make("b", "", step.name), ` ${activity(step)}`)))));
    if (entry.text) parts.push(make("p", "said", ...sentences(entry, now)));
    if (entry.show) parts.push(make("div", "show", ...markdown(document, entry.show)));
    if (entry.problem || entry.notice) parts.push(make("p", "note", entry.notice ?? entry.problem));
    if (entry.state === "stopped" && !entry.text) parts.push(make("p", "quiet", "Stopped"));
    const acts = [];
    if (entry.kind === "work" && entry.state === "working") acts.push(button("Stop this work", "stop-work", entry.key));
    if (entry.more && this.talk.list.last?.key === entry.key) acts.push(button("Read me the rest", "rest", entry.key));
    if (acts.length) parts.push(make("div", "acts", ...acts));
    return parts;
  }

  renderSettings(entries) {
    const { settings } = this.talk;
    for (const one of document.querySelectorAll("#mode button")) { one.ariaChecked = String(one.dataset.mode === settings.mode); one.tabIndex = one.dataset.mode === settings.mode ? 0 : -1; }
    $("voice").ariaPressed = String(settings.voice);
    $("interrupt").checked = settings.interrupt;
    if (document.activeElement !== $("dim-from")) $("dim-from").value = settings.dimFrom;
    if (document.activeElement !== $("dim-to")) $("dim-to").value = settings.dimTo;
    document.body.classList.toggle("room", settings.room);
    document.body.classList.toggle("busy", Boolean(this.talk.take || this.talk.speaker.isSpeaking || this.entryOfInterest(entries)));
  }

  /** The part that changes with every picture: level of the microphone, and the scale round the globe. */
  tick() {
    const { talk } = this;
    const { ears, speaker, mouth, take } = talk;
    if (ears.isOpen && ears.level !== undefined) $("mic").style.setProperty("--level", Math.min(1, ears.level * 9).toFixed(2));
    let progress = null;
    if (speaker.current) progress = spokenShare(talk.list.get(speaker.current.key), speaker.current, speaker.current.over ? speaker.current.seconds : mouth.seconds);
    else if (take && (take.by === "free" || take.by === "question") && ears.listener?.pausePassed > 0.12) progress = 1 - ears.listener.pausePassed;
    this.globe.setProgress(progress);
  }

  /** Tell the globe where its button is. */
  place() {
    const box = $("globe").getBoundingClientRect();
    if (!box.width) return;
    const words = $("talk").getBoundingClientRect();
    const middle = box.left + box.width / 2;
    this.globe.place(middle, box.top + box.height / 2, box.width * 0.43, words.left > middle ? words.left - middle : Infinity);
  }
}

const WORDS = { waiting: "waits", done: "done", confirm: "asks you", failed: "did not manage it", stopped: "stopped", lost: "was cut off", unknown: "may not have been asked" };
const activity = (step) => (step.state === "working" ? step.activity || "at work" : WORDS[step.state] ?? step.activity);

/** The answer; while it is read out, the sentence that is heard now stands out from what is still to come. */
function sentences(entry, now) {
  if (!now) return [entry.text];
  const from = entry.text.indexOf(now.text);
  if (from < 0) return [entry.text];
  const end = from + now.text.length;
  return [make("span", "", entry.text.slice(0, from)), make("span", "now", now.text), make("span", "ahead", entry.text.slice(end))];
}

/** How much of the answer has been spoken, 0 to 1, by the seconds of its sounds. */
export function spokenShare(entry, current, seconds) {
  if (!entry) return null;
  const all = entry.sounds.reduce((sum, sound) => sum + sound.seconds, 0);
  const before = entry.sounds.filter((sound) => sound.n < current.n).reduce((sum, sound) => sum + sound.seconds, 0);
  return all ? Math.min(1, (before + seconds) / all) : null;
}
