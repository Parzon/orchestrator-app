// Touches, keys and buttons.

const $ = (id) => document.getElementById(id);
const TAP_MS = 320;                         // shorter than this is a tap: listen until the next one
const KEYBOARD_PX = 140;                    // the bars of the browser take less from the height, a keyboard takes more
const LOGIN_AGAIN_MS = 30_000;
const TOO_SOON_MS = 450;                    // a finger that was on its way to the globe must not answer a question

export function connectControls({ talk, link, stayAwake }) {
  connectGlobe(talk);
  connectKeys(talk);
  connectTyping(talk);
  connectLogin(talk);
  connectSheet({ talk, link });

  for (const kind of ["pointerup", "click", "keydown"]) document.addEventListener(kind, () => { talk.touched(); void stayAwake(); }, { capture: true, passive: true });
  document.addEventListener("visibilitychange", () => { talk.setVisible(document.visibilityState === "visible"); void stayAwake(); });
  for (const kind of ["online", "offline"]) window.addEventListener(kind, () => talk.messenger.networkChanged());
  window.addEventListener("pagehide", () => talk.setVisible(false));
  window.addEventListener("pageshow", () => talk.setVisible(document.visibilityState === "visible"));

  $("mic").addEventListener("click", () => { if (talk.take) talk.discard(); talk.end(); });
  $("voice").addEventListener("click", () => talk.set({ voice: !talk.settings.voice }));
  $("fresh").addEventListener("click", () => talk.startAnew());

  const answer = (yes) => {
    const box = $("question");
    const key = box.dataset.name.slice(0, box.dataset.name.lastIndexOf("/"));
    const entry = talk.list.get(key);
    if (!entry || performance.now() - (box.shownAt ?? 0) < TOO_SOON_MS) return;
    void (entry.delivery === "asks" ? talk.decide(key, yes) : talk.answer(key, yes));
  };
  new MutationObserver(() => { $("question").shownAt = performance.now(); }).observe($("question"), { attributes: true, attributeFilter: ["data-name"] });
  $("yes").addEventListener("click", () => answer(true));
  $("no").addEventListener("click", () => answer(false));

  $("entries").addEventListener("click", ({ target }) => {
    if (target.dataset.act === "stop-work") void talk.stopWork(target.dataset.key);
    if (target.dataset.act === "rest") void talk.type("more");
  });
}

function connectGlobe(talk) {
  const globe = $("globe");
  let down = null;
  let touchedAt = -Infinity;
  const start = () => { if (talk.messenger.wrong === "login") return null; if (talk.take) { talk.finish(); return null; } void talk.press(); return { at: performance.now() }; };
  const end = () => {
    touchedAt = performance.now();
    if (!down) return;
    const { at, leaving } = down;
    down = null;
    if (leaving) talk.discard();
    else if (performance.now() - at < TAP_MS) talk.keepOn();
    else talk.release();
  };
  globe.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    touchedAt = performance.now();
    try { globe.setPointerCapture(event.pointerId); } catch { /* the finger is gone already */ }
    down = start();
  });
  globe.addEventListener("pointermove", (event) => {
    if (!down || !talk.take) return;
    const box = globe.getBoundingClientRect();
    const far = Math.hypot(event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2) > box.width * 0.72;
    if (far === Boolean(down.leaving)) return;
    down.leaving = talk.take.leaving = far;
    talk.changed();
  });
  globe.addEventListener("pointerup", end);
  globe.addEventListener("pointercancel", end);
  globe.addEventListener("contextmenu", (event) => event.preventDefault());
  globe.addEventListener("click", (event) => {                        // a screen reader or the Enter key: no pointer
    if (event.detail !== 0 || performance.now() - touchedAt < 1500) return;      // or the click that follows a touch
    if (talk.take) talk.finish(); else { void talk.press(); talk.keepOn(); }
  });
}

/** The door in front of the server wants a login. It has its page at our own address, and brings us back here. */
function connectLogin(talk) {
  const isBusy = () => talk.take || talk.speaker.isSpeaking || $("text").value;
  const go = () => { if (talk.messenger.wrong === "login") location.replace(location.pathname + location.search); };
  const byItself = () => {
    if (talk.messenger.wrong !== "login" || isBusy()) return;
    let last = 0;
    try { last = Number(sessionStorage.getItem("login")); sessionStorage.setItem("login", String(Date.now())); } catch { return; }
    if (Date.now() - last > LOGIN_AGAIN_MS) go();                                       // never round and round
  };
  setInterval(byItself, 1000);
  $("globe").addEventListener("click", go);
  $("line").addEventListener("click", go);
}

/** On a computer: hold the space bar to talk, Escape to stop. */
function connectKeys(talk) {
  let heldSince = null;
  const isFree = ({ target }) => !target.closest?.("input, textarea, dialog, button:not(#globe)");
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !$("sheet").open) talk.stop();
    if (!isFree(event) || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.code === "Space") {
      event.preventDefault();
      if (event.repeat) return;
      if (talk.take) talk.finish(); else { heldSince = performance.now(); void talk.press(); }
    }
  });
  document.addEventListener("keyup", (event) => {
    if (event.code !== "Space" || heldSince === null) return;
    event.preventDefault();
    if (performance.now() - heldSince < TAP_MS) talk.keepOn(); else talk.release();
    heldSince = null;
  });
}

function connectTyping(talk) {
  const [text, send] = [$("text"), $("send")];
  const fit = () => { send.disabled = !text.value.trim(); };
  const submit = () => { const { value } = text; if (!value.trim()) return; text.value = ""; fit(); void talk.type(value); };
  fit();
  text.addEventListener("input", fit);
  for (const kind of ["focus", "blur"]) text.addEventListener(kind, () => talk.changed());       // the globe makes room
  text.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); submit(); } });
  $("form").addEventListener("submit", (event) => { event.preventDefault(); submit(); });
  send.addEventListener("pointerdown", (event) => event.preventDefault());                        // the keyboard stays
  connectKeyboard();
}

/** iPhones lay the keyboard over the page and push the page up. What is left to see is the visual viewport: the page
    takes exactly that place. */
function connectKeyboard() {
  const view = window.visualViewport;
  const { body } = document;
  const fitScreen = () => {
    const isOpen = window.innerHeight - view.height > KEYBOARD_PX;
    body.classList.toggle("keyboard", isOpen);
    body.style.height = isOpen ? `${view.height}px` : "";
    body.style.top = isOpen ? `${view.offsetTop}px` : "";
  };
  view?.addEventListener("resize", fitScreen);
  view?.addEventListener("scroll", fitScreen);
}

function connectSheet({ talk, link }) {
  const sheet = $("sheet");
  $("more").addEventListener("click", async () => {
    sheet.showModal();
    $("door").hidden = !link.door;
    $("panel").hidden = !link.door?.panel;
    if (link.door?.panel) $("panel").href = link.door.panel;
    try { showAgents(await link.agents()); } catch (error) { $("agents").replaceChildren(Object.assign(document.createElement("li"), { className: "quiet", textContent: error.message })); }
  });
  $("close").addEventListener("click", () => sheet.close());
  sheet.addEventListener("click", ({ target }) => {
    if (target === sheet) sheet.close();
    if (target.dataset.ask) { sheet.close(); void talk.type(target.dataset.ask); }
  });
  $("interrupt").addEventListener("change", ({ target }) => talk.set({ interrupt: target.checked }));
  $("sounds").addEventListener("change", ({ target }) => { talk.set({ sounds: target.checked }); void talk.cues.play("listening"); });
  $("free").addEventListener("change", ({ target }) => talk.set({ free: target.checked }));
}

/** Each agent with three of its sentences; a tap asks one. */
function showAgents(agents) {
  $("agents").replaceChildren(...agents.map((agent) => {
    const item = document.createElement("li");
    const about = Object.assign(document.createElement("p"), { textContent: agent.name });
    item.append(about, ...(agent.examples ?? []).slice(0, 3).map((example) => {
      const one = Object.assign(document.createElement("button"), { type: "button", textContent: example });
      one.dataset.ask = example;
      return one;
    }));
    return item;
  }));
}
