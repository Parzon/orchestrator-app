// Touches, keys and buttons.

const $ = (id) => document.getElementById(id);
const TAP_MS = 320;                         // shorter than this is a tap: listen until the next one
const TOO_SOON_MS = 450;                    // a finger that was on its way to the globe must not answer a question

export function connectControls({ talk, link, keep, room, stayAwake }) {
  connectGlobe(talk);
  connectKeys(talk);
  connectTyping(talk);
  connectSheet({ talk, link, keep });
  const set = (settings) => { talk.set(settings); room.tick(talk.settings); void stayAwake(); };

  for (const kind of ["pointerup", "click", "keydown"]) document.addEventListener(kind, () => { talk.touched(); void stayAwake(); }, { capture: true, passive: true });
  document.addEventListener("visibilitychange", () => { talk.setVisible(document.visibilityState === "visible"); void stayAwake(); });
  for (const kind of ["online", "offline"]) window.addEventListener(kind, () => talk.messenger.networkChanged());
  window.addEventListener("pagehide", () => talk.setVisible(false));
  window.addEventListener("pageshow", () => talk.setVisible(document.visibilityState === "visible"));

  $("mode").addEventListener("click", ({ target }) => { if (target.dataset.mode) set({ mode: target.dataset.mode }); });
  $("mode").addEventListener("keydown", (event) => {
    if (!event.key.startsWith("Arrow")) return;
    event.preventDefault();
    set({ mode: talk.settings.mode === "hold" ? "free" : "hold" });
    document.querySelector('#mode [aria-checked="true"]')?.focus();
  });
  $("mic").addEventListener("click", () => (talk.free ? talk.setMuted(talk.ears.isOpen) : talk.discard()));
  $("voice").addEventListener("click", () => set({ voice: !talk.settings.voice }));
  $("room").addEventListener("click", () => { set({ room: true }); document.documentElement.requestFullscreen?.().catch(() => {}); });
  $("leave").addEventListener("click", () => { $("leave").hidden = true; set({ room: false }); if (document.fullscreenElement) void document.exitFullscreen(); });
  document.addEventListener("pointerup", ({ target }) => { if (talk.settings.room && target !== $("leave")) showLeave(); });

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

let hideLeave = 0;
function showLeave() {
  $("leave").hidden = false;
  clearTimeout(hideLeave);
  hideLeave = setTimeout(() => { $("leave").hidden = true; }, 5000);
}

function connectGlobe(talk) {
  const globe = $("globe");
  let down = null;
  let touchedAt = -Infinity;
  const start = () => { if (talk.take) { talk.finish(); return null; } void talk.press(); return { at: performance.now() }; };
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

/** On a computer: hold the space bar to talk, Escape to stop, M for the microphone. */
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
    } else if (event.key.toLowerCase() === "m" && talk.free) talk.setMuted(talk.ears.isOpen);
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
  text.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); submit(); } });
  $("form").addEventListener("submit", (event) => { event.preventDefault(); submit(); });
  $("type").addEventListener("click", () => { if (document.body.classList.toggle("typing")) text.focus(); });
  // iPhones lay the keyboard over the page; what is left to see is the visual viewport
  const view = window.visualViewport;
  const fitScreen = () => {
    const keyboard = window.innerHeight - view.height > 140;
    document.body.classList.toggle("keyboard", keyboard);
    document.body.style.setProperty("--height", keyboard ? `${view.height}px` : "100dvh");
    if (keyboard) window.scrollTo(0, 0);
  };
  view?.addEventListener("resize", fitScreen);
}

function connectSheet({ talk, link, keep }) {
  const sheet = $("sheet");
  $("more").addEventListener("click", async () => {
    sheet.showModal();
    try { showAgents(await link.agents()); } catch (error) { $("agents").replaceChildren(Object.assign(document.createElement("li"), { className: "quiet", textContent: error.message })); }
  });
  $("close").addEventListener("click", () => sheet.close());
  sheet.addEventListener("click", ({ target }) => {
    if (target === sheet) sheet.close();
    if (target.dataset.ask) { sheet.close(); void talk.type(target.dataset.ask); }
  });
  $("interrupt").addEventListener("change", ({ target }) => talk.set({ interrupt: target.checked }));
  $("dim-from").addEventListener("change", ({ target }) => { if (target.value) talk.set({ dimFrom: target.value }); });
  $("dim-to").addEventListener("change", ({ target }) => { if (target.value) talk.set({ dimTo: target.value }); });
  $("fresh").addEventListener("click", () => { keep.forgetTurns(); for (const entry of talk.list.all()) if (entry.delivery === "arrived") talk.list.remove(entry.key); sheet.close(); });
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
