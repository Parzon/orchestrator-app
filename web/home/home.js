// The first page: the Captain in the middle, his agents round him, and what is going on in a few lines. Draws what
// crew.js made of the facts. Things move only when something happens: a ray runs while its agent works, a light goes
// out to an agent when work is handed over and comes back with the answer.

import { crewOf, headlineOf, howLong, linesOf, WORDS } from "./crew.js";
import { NO_LINK } from "../talk/face.js";
import { isWide, make } from "../screen/parts.js";
import { nearest, placesOf } from "./ring.js";

const $ = (id) => document.getElementById(id);
const SVG = "http://www.w3.org/2000/svg";
const NARROW = { ring: 1.32, spread: 88, mostRow: 46 };          // the ring in radii of the globe; the rest in points
const MIDDLE = { ring: 1.32, spread: 140, mostRow: 56 };
const WIDE = { ring: 1.26, spread: 226, mostRow: 66 };
const TRAVEL_MS = 520;

function draw(name, values) {
  const made = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(values)) made.setAttribute(key, value);
  return made;
}

const say = (element, text) => { if (element.textContent !== text) element.textContent = text; };

/** How an agent is, as a sign and not only as a colour: a point, a ring with a point, a cross. */
function signOf(state, x, y) {
  if (state === "broken") return [draw("path", { class: "sign", d: `M${x - 4} ${y - 4}l8 8m0-8l-8 8` })];
  if (state === "needs") return [draw("circle", { class: "sign hollow", cx: x, cy: y, r: 6.5 }), draw("circle", { class: "sign", cx: x, cy: y, r: 2.5 })];
  if (state === "working") return [draw("circle", { class: "sign", cx: x, cy: y, r: 4.5 })];
  return [];
}

export class Home {
  /** `open(member)` shows one agent. `spoken()` is what the Captain is called in a sentence. */
  constructor({ watch, talk, open, spoken, clock, calm = matchMedia("(prefers-reduced-motion: reduce)") }) {
    Object.assign(this, { watch, talk, open, spoken, clock, calm });
    this.places = [];
    this.crew = [];
    this.signature = "";
    this.under = null;                                          // the agent under the finger
    this.connectTouch();
    new ResizeObserver(() => { this.signature = ""; this.render(); }).observe($("ring"));
  }

  render() {
    this.crew = crewOf(this.watch.answer ?? {}, this.talk.list.all());
    const { title, text } = headlineOf(this.crew, this.watch.answer?.overall);
    say($("title"), title);
    say($("summary"), this.talk.online ? text : NO_LINK[this.talk.messenger.wrong]);
    this.renderLines();
    this.renderRing();
    this.renderMiddle();
  }

  renderLines() {
    const lines = linesOf(this.crew);
    const signature = JSON.stringify(lines.map((one) => [one.name, one.state, one.text, howLong(one.since, this.clock.now())]));
    if (signature === this.linesDrawn) return;
    this.linesDrawn = signature;
    $("lines").replaceChildren(...lines.map((one) => {
      const time = howLong(one.since, this.clock.now());
      const button = make("button", one.state, make("i"), make("b", "", one.name), make("span", "", `${one.state === "working" ? "" : `${WORDS[one.state]}: `}${one.text || WORDS[one.state]}${time ? `, ${time}` : ""}`));
      button.type = "button";
      button.addEventListener("click", () => this.open(one));
      return make("li", "", button);
    }));
  }

  get size() {
    const box = $("ring").getBoundingClientRect();
    const globe = $("globe").getBoundingClientRect().width * 0.43;
    const { ring, spread, mostRow } = isWide() ? WIDE : box.width >= 600 ? MIDDLE : NARROW;
    return { width: box.width, height: box.height, ring: globe * ring, spread: Math.min(spread, box.width / 2 - 100), mostRow, globe };
  }

  renderRing() {
    if (!document.body.classList.contains("home")) return;
    const { size } = this;
    const signature = JSON.stringify([size, this.crew.map((one) => [one.name, one.state, one.group])]);
    if (!size.width || signature === this.signature) return;
    this.signature = signature;
    this.places = placesOf(this.crew, size);
    const box = $("ring").getBoundingClientRect();
    document.body.style.setProperty("--home-x", `${box.left + box.width / 2}px`);
    document.body.style.setProperty("--home-y", `${box.top + box.height / 2 - document.body.getBoundingClientRect().top}px`);
    const [rays, names] = [[], []];
    rays.push(draw("circle", { class: "scale", cx: size.width / 2, cy: size.height / 2, r: size.ring }));
    for (const { one, side, x, y, from } of this.places) {
      const sign = side === "right" ? 1 : -1;
      const hasSign = ["needs", "working", "broken"].includes(one.state);
      const end = x - sign * (hasSign ? 9 : 5);
      rays.push(draw("line", { class: `ray ${one.state}`, x1: from[0], y1: from[1], x2: end, y2: y }));
      const group = draw("g", { class: one.state });
      group.append(...signOf(one.state, x, y));
      rays.push(group);
      const name = make("button", `name ${side} ${one.state}`, one.name);
      Object.assign(name, { type: "button", ariaLabel: `${one.name}, ${WORDS[one.state]}${one.text ? `: ${one.text}` : ""}` });
      name.style.top = `${y}px`;
      name.style[side === "right" ? "left" : "right"] = `${(side === "right" ? x : size.width - x) + (hasSign ? 13 : 3)}px`;
      name.addEventListener("click", (event) => { if (event.detail === 0) this.open(one); });      // keys and screen readers
      names.push(name);
    }
    $("rays").replaceChildren(...rays);
    $("names").replaceChildren(...names);
  }

  /** In the globe: whom one talks to, what he does, or the agent under the finger. */
  renderMiddle() {
    const { talk, under } = this;
    const doing = talk.blocked ? "Tap to hear the answer" : talk.take ? "Listening" : talk.speaker.isSpeaking ? "Speaking" : talk.isAwaiting ? "Thinking" : talk.ears.isOpen ? "Listening" : null;
    const text = under ? under.name : doing ?? `Talk to ${this.spoken()}`;
    say($("middle"), text);
    $("middle").classList.toggle("picked", Boolean(under));
  }

  // ---- touch ----

  connectTouch() {
    const ring = $("ring");
    const pick = (event) => {
      const box = ring.getBoundingClientRect();
      const found = nearest(this.places, event.clientX - box.left, event.clientY - box.top, this.size)?.one ?? null;
      if (found === this.under) return;
      this.under = found;
      for (const name of $("names").children) name.classList.toggle("under", found !== null && name.textContent === found.name);
      this.renderMiddle();
    };
    const leave = () => { this.isDown = false; if (this.under) { this.under = null; for (const name of $("names").children) name.classList.remove("under"); this.renderMiddle(); } };
    ring.addEventListener("pointerdown", (event) => { if (event.button !== 0) return; this.isDown = true; pick(event); });
    ring.addEventListener("pointermove", (event) => { if (this.isDown || event.pointerType === "mouse") pick(event); });
    ring.addEventListener("pointerup", () => { const { under, isDown } = this; leave(); if (isDown && under) this.open(under); });
    ring.addEventListener("pointercancel", leave);
    ring.addEventListener("pointerleave", leave);
  }

  // ---- work that is handed over ----

  /** `steps` before and after a change of an exchange: a light goes to an agent that begins, and comes back when it is done. */
  handOver(before, after) {
    for (const step of after) {
      const was = before.find((one) => one.agent === step.agent)?.state;
      if (step.state === was) continue;
      if (step.state === "working") this.send(step.agent, false);
      else if (was === "working" && ["done", "confirm"].includes(step.state)) this.send(step.agent, true);
    }
  }

  send(id, isBack) {
    const place = this.places.find(({ one }) => one.ids.includes(id));
    if (!place || this.calm.matches || !document.body.classList.contains("home")) return;
    const { width, height } = this.size;
    const light = draw("circle", { class: "light", cx: 0, cy: 0, r: 5 });
    $("rays").append(light);
    const at = [[width / 2, height / 2], place.from, [place.x, place.y]].map(([x, y]) => ({ transform: `translate(${x}px, ${y}px)` }));
    light.animate(isBack ? at.reverse() : at, { duration: TRAVEL_MS, easing: "ease-in-out", fill: "both" }).finished.finally(() => light.remove());
  }
}
