// One entry is one exchange on the screen: what the owner said, and the turn the orchestrator made of it. Pure.

export const SETTLED = ["done", "failed", "stopped"];
export const FRESH_MS = 120_000;                   // older speech is not sent by itself: the wish may be over
const STALE_RESULT_MS = 12 * 3_600_000;            // an older result is shown but not read out: a new device would tell
                                                   // the story of the last two weeks

/** `key` is ours and exists before the orchestrator has given the turn an id. */
export function newEntry(key, at, { by, samples = null, text = "", speechBegan = at }) {
  return {
    key, at, by, samples, typed: text, speechBegan,
    id: null, kind: "turn", version: 0, delivery: "sending",          // sending, kept, asks, arrived
    state: "hearing", heard: text, steps: [], text: "", show: "", sounds: [], soundsComplete: false,
    confirm: null, problem: null, more: false, news: null,
    locked: [],                                                      // agents whose words are shown only after a login
    event: null, saidTo: null,                                       // characters of the text that were heard, when it was cut short
    aloud: false, next: 0, playedAny: false,
  };
}

/** An entry for a turn that already exists on the server. */
export const entryOfTurn = (turn, at) => absorb({ ...newEntry(turn.id, at, { by: "server" }), at: Date.parse(turn.at) || at }, turn);

/** Whether something that nobody has heard concerns this device. The result of slow work does, wherever it was asked
    for. A plain answer belongs to the talk in which it was asked: elsewhere it is an answer without a question. */
export const isForUs = (turn, session) => turn.kind === "work" || turn.session === session;

/** An entry for a result of slow work: it belongs where the talk is now, not where the work began. */
export function entryOfResult(turn, now, aloud) {
  const began = Date.parse(turn.at) || now;
  return { ...entryOfTurn(turn, now), at: now, aloud: aloud && now - began < STALE_RESULT_MS };
}

/** The entry with what the orchestrator says about it now. An older answer that arrives late changes nothing. */
export function absorb(entry, turn) {
  if (entry.id && turn.version && turn.version < entry.version) return entry;
  return {
    ...entry,
    id: turn.id, kind: turn.kind ?? "turn", version: turn.version ?? entry.version, delivery: "arrived",
    state: turn.state, heard: turn.heard || entry.typed, steps: turn.steps ?? [], text: turn.text ?? "", show: turn.show ?? "",
    sounds: turn.sounds ?? [], soundsComplete: Boolean(turn.sounds_complete), confirm: turn.confirm ?? null,
    locked: turn.locked ?? [], problem: turn.problem ?? null, event: turn.event ?? null, saidTo: turn.interrupted ? turn.said_to ?? entry.saidTo : entry.saidTo, more: Boolean(turn.more), news: turn.news ?? entry.news,
    samples: ["hearing", "thinking"].includes(turn.state) ? entry.samples : null,
  };
}

/** Nothing more comes. "done" alone is not the end: the words are often there two seconds before their sounds. */
export const isSettled = (entry) => SETTLED.includes(entry.state) && (entry.soundsComplete || !entry.aloud || entry.state === "stopped");

/** Speech was sent and there were no words in it. */
export const wasNothing = (entry) => entry.delivery === "arrived" && ["done", "failed"].includes(entry.state) && !entry.heard && entry.kind === "turn";

/** What came of words that were spoken over an answer: "not-for-us" (a noise, a "mhm"), "for-us", or null: not known yet. */
export function verdictOf(entry) {
  if (entry.locked.length) return "for-us";                // its words are left out, which looks like no answer
  if (["no-answer", "nothing-heard"].includes(entry.event) || wasNothing(entry)) return "not-for-us";
  if (!entry.heard || entry.delivery !== "arrived") return entry.state === "failed" ? "for-us" : null;
  if (entry.event === "sent") return null;
  const isConsidered = entry.event === "working" && !entry.steps.some((step) => step.agent !== "voice");
  return isConsidered ? null : "for-us";                   // the main agent still thinks about whether it is one
}

/** Still so early that more words belong to the same sentence: nothing has been started or said. */
export const canStillGrow = (entry) => entry.by === "free" && Boolean(entry.samples) && !entry.sounds.length
  && ["hearing", "thinking"].includes(entry.state) && !entry.steps.some((step) => step.state !== "waiting");

/** A recording without words (yet): perhaps a door, or a finger lifted too soon. A sound says so, never a voice. */
const isWordless = (entry) => !entry.heard && entry.kind === "turn" && entry.by !== "typed";

/** The sound to play next, or null when there is none yet or none left. What an agent is doing is shown, not spoken. */
export const nextSound = (entry) => (entry.aloud && !isWordless(entry) ? entry.sounds.find((sound) => sound.n >= entry.next && sound.kind !== "progress") ?? null : null);

/** Nothing more will be said for this entry. */
export const isSpoken = (entry) => !nextSound(entry) && (!entry.aloud || entry.soundsComplete || isSettled(entry));

/** The owner has asked something and the answer is still being made. */
const isAwaited = (entry) => entry.kind === "turn" && entry.by !== "server" && !isSettled(entry) && entry.state !== "confirm" && ["sending", "arrived"].includes(entry.delivery);

/** Who speaks next: the answer to what was said last, then questions that wait, then results of slow work, and these
    never while an answer is awaited. */
export function nextToSpeak(entries) {
  const awaited = entries.some(isAwaited);
  const waiting = entries.filter((entry) => nextSound(entry) && !(awaited && entry.news !== null));
  const rank = (entry) => (entry.kind === "turn" && entry.state !== "confirm" ? 0 : entry.confirm ? 1 : 2);
  return waiting.sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? b.at - a.at : a.at - b.at))[0] ?? null;
}

const wordsOf = (text) => text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];

/**
 * Whether `heard` is only our own voice coming back. Four words or more that were spoken in this order anywhere in
 * `spoken`; or fewer, when they are exactly what was being said at that moment (`around`).
 */
export function isOwnVoice(heard, spoken, around = "") {
  const [words, said] = [wordsOf(heard), wordsOf(spoken)];
  if (!words.length) return false;
  if (words.length < 4) return ` ${wordsOf(around).join(" ")} `.includes(` ${words.join(" ")} `);
  let found = 0;
  let from = 0;
  for (const word of words) {
    const at = said.indexOf(word, from);
    if (at >= 0 && at - from < 6) { found += 1; from = at + 1; }
  }
  return found / words.length >= 0.8;
}

const AROUND_MS = [2500, 400];                             // before and after the place where the voice was held

/** The words of `sound` that were in the air around `atMs`. "" without word times: then nobody knows. */
export function wordsAround(sound, atMs) {
  const words = sound?.words ?? [];
  const near = words.map(([startMs, end], i) => ({ startMs, end, begin: i ? words[i - 1][1] : 0 }))
    .filter(({ startMs }) => startMs > atMs - AROUND_MS[0] && startMs < atMs + AROUND_MS[1]);
  return near.length ? sound.text.slice(near[0].begin, near.at(-1).end) : "";
}

/** How many characters of `text` have been spoken when `sound` ({ text, words }) has been played up to `placeMs`. Null when
    the sentence cannot be found there: then nothing is marked. Without word times it goes by the length of the text. */
export function spokenTo(text, sound, placeMs) {
  const from = text.indexOf(sound.text);
  if (from < 0) return null;
  const { words } = sound;
  if (!words?.length) return from + Math.round(sound.text.length * Math.min(1, placeMs / 1000 / (sound.seconds || 1)));
  return from + (words.findLast(([startMs]) => startMs <= placeMs)?.[1] ?? 0);
}
