// One agent: what it does, how it is, three things to ask, its last results, and a way to talk to it alone.
// On a phone a sheet from below, on a wide screen a column at the side of the ring.

import { folded, make } from "../screen/parts.js";
import { markdown } from "../screen/markdown.js";
import { WORDS, howLong } from "./crew.js";

const $ = (id) => document.getElementById(id);
const QUESTIONS = 3;
const OPENING_MS = 500;

export class Card {
  /** `ask({id, name}, text)` asks at once; `address({id, name})` lets the next words go to this agent. */
  constructor({ ask, address, clock }) {
    Object.assign(this, { ask, address, clock, member: null });
    const card = $("card");
    $("card-close").addEventListener("click", () => card.close());
    // the click that follows the touch which opened it falls on what is beside it
    card.addEventListener("click", ({ target }) => { if (target === card && clock.now() - this.openedAt > OPENING_MS) card.close(); });
    card.addEventListener("close", () => { this.member = null; });
  }

  show(member) {
    const card = $("card");
    this.member = member.name;
    this.fill(member);
    if (card.open) return;
    this.openedAt = this.clock.now();
    if (matchMedia("(min-width: 1280px) and (min-height: 700px)").matches) card.show(); else card.showModal();
  }

  /** The agents have changed: what is open follows. */
  update(crew) {
    const member = crew.find((one) => one.name === this.member);
    if (member && $("card").open) this.fill(member);
  }

  fill(member) {
    const signature = JSON.stringify(member);
    if (signature === this.signature) return;
    this.signature = signature;
    const time = howLong(member.since, this.clock.now());
    $("card-name").textContent = member.name;
    $("card-state").className = member.state;
    $("card-state").textContent = member.text ? `${member.state === "working" ? "" : `${WORDS[member.state]}: `}${member.text}${time ? `, ${time}` : ""}` : WORDS[member.state];
    $("card-about").textContent = member.about;
    $("card-ask").replaceChildren(...member.examples.slice(0, QUESTIONS).map(({ id, text }) => {
      const button = make("button", "", /[.?!]$/.test(text) ? text : `${text.charAt(0).toUpperCase()}${text.slice(1)}`);
      button.type = "button";
      button.disabled = member.state === "off";
      button.addEventListener("click", () => { $("card").close(); this.ask({ id, name: member.name }, text); });
      return button;
    }));
    $("card-results").replaceChildren(...member.results.map((result) => this.resultOf(result)));
    $("card-results-title").hidden = !member.results.length;
    $("card-talk").textContent = `Talk to ${member.name}`;
    $("card-talk").disabled = member.state === "off";
    $("card-talk").onclick = () => { $("card").close(); this.address({ id: member.id, name: member.name }); };
  }

  resultOf({ at, asked, text, show }) {
    const ago = howLong(at, this.clock.now());
    const parts = [make("p", "asked", `${asked}${ago ? `, ${ago} ago` : ""}`), make("p", "", text)];
    if (show) parts.push(folded(markdown(document, show)));
    return make("li", "", ...parts);
  }
}
