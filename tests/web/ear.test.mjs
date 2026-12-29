import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { EchoGuard } from "../../web/ear/echo.js";
import { Endpoint, FRAME_MS } from "../../web/ear/endpoint.js";
import { Listener } from "../../web/ear/listener.js";
import { readTensors } from "../../web/ear/net.js";
import { Resampler } from "../../web/ear/resample.js";
import { BANDS, bandsOf } from "../../web/ear/spectrum.js";
import { toWav } from "../../web/ear/wav.js";
import { Mouth, readWav, trimmed } from "../../web/mouth.js";
import { FRAME, frames, join, levelOf, louder, mix, net, pink, silence, speech } from "./sound.mjs";

const tone = (hertz, rate, seconds) => Float32Array.from({ length: rate * seconds }, (_, i) => Math.sin((2 * Math.PI * hertz * i) / rate) * 0.5);

test("the voice detector gives the numbers of the original", () => {
  const reference = JSON.parse(readFileSync(new URL("../speech/today-silero-onnx.json", import.meta.url)));
  const detector = net();
  const ours = [...frames(speech("today"))].map((frame) => detector.hear(frame));
  assert.equal(ours.length, reference.length);
  ours.forEach((value, i) => assert.ok(Math.abs(value - reference[i]) < 0.0005, `frame ${i}: ${value} instead of ${reference[i]}`));
});

test("a damaged file of weights is refused", () => assert.throws(() => readTensors(new ArrayBuffer(64).slice(0, 9)), Error));

test("the rate is changed without a new tone, whatever the pieces", () => {
  for (const rate of [48000, 44100, 24000, 16000]) {
    const sound = tone(1000, rate, 0.5);
    const whole = new Resampler(rate).next(sound);
    const inPieces = new Resampler(rate);
    const pieces = [];
    for (let i = 0; i < sound.length; i += 1024) pieces.push(inPieces.next(sound.slice(i, i + 1024)));
    const joined = join(...pieces);
    assert.ok(Math.abs(whole.length - 8000) < 80, `${rate}: ${whole.length} samples`);
    assert.ok(joined.every((sample, i) => Math.abs(sample - (whole[i] ?? sample)) < 1e-4), `${rate}: pieces differ from the whole`);
    assert.ok(Math.abs(levelOf(whole.slice(500, 7000)) - 0.3535) < 0.01, `${rate}: level ${levelOf(whole.slice(500, 7000))}`);
  }
  assert.ok(levelOf(new Resampler(48000).next(tone(11000, 48000, 0.5)).slice(500)) < 0.004, "a tone above 8 kHz must not fold back");
});

test("a recording comes back from its file as it was", () => {
  const { rate, samples } = readWav(toWav(Float32Array.from([0, 0.5, -0.5, 2, -2])));
  assert.equal(rate, 16000);
  [0, 0.5, -0.5, 1, -1].forEach((value, i) => assert.ok(Math.abs(samples[i] - value) < 0.001));
  assert.throws(() => readWav(new ArrayBuffer(100)), /not a WAV/);
});

test("the bands show where the sound is", () => {
  const strongest = (hertz) => { const bands = bandsOf(tone(hertz, 16000, 0.1), 16000); return bands.indexOf(Math.max(...bands)); };
  assert.ok(strongest(200) < strongest(1000) && strongest(1000) < strongest(4000));
  assert.deepEqual([...bandsOf(silence(0.1), 16000)], Array(BANDS).fill(0));
});

/** What a Listener that waits for a voice makes of a sound. */
function hear(sound, { playing } = {}) {
  const listener = new Listener(net());
  listener.watch();
  const events = [];
  let i = 0;
  for (const frame of frames(sound)) {
    const result = listener.hear(frame, playing?.(i) ?? null);
    if (result.event) events.push({ at: (i * FRAME_MS) / 1000, ...result });
    i += 1;
  }
  return events;
}

const today = speech("today");
const seconds = today.length / 16000;

test("a sentence is taken whole and once, a second after it ended", () => {
  const events = hear(join(silence(1), today, silence(2)));
  assert.deepEqual(events.map(({ event }) => event), ["begin", "end"]);
  const [, end] = events;
  assert.ok(end.at > 1 + seconds + 0.7 && end.at < 1 + seconds + 1.3, `ended at ${end.at}, the words at ${1 + seconds}`);
  assert.ok(end.samples.length / 16000 > seconds, "nothing is cut off");
  assert.ok(end.samples.length / 16000 < seconds + 1.2, "the silence is not sent");
});

test("it works over noise that is only 6 dB softer", () => {
  const noise = louder(pink(5), levelOf(today) * 0.5);
  const events = hear(mix(join(silence(1), today, silence(2)), noise));
  assert.deepEqual(events.map(({ event }) => event), ["begin", "end"]);
  assert.ok(events[1].at < 1 + seconds + 1.4, `ended at ${events[1].at}`);
});

test("noise, a click and a knock are not speech", () => {
  assert.deepEqual(hear(louder(pink(8), 0.1)), []);
  const click = silence(2);
  click.fill(0.9, 8000, 8040);
  assert.ok(hear(click).every(({ event }) => event !== "end"));
});

test("a softer voice in the background does not keep the microphone waiting", () => {
  const television = louder(join(speech("kitchen"), speech("interrupt"), speech("kitchen")), 0.08);
  const events = hear(mix(join(silence(0.3), today, silence(3)), television));
  assert.ok(events.some(({ event, at }) => event === "end" && at < 0.3 + seconds + 1.6), JSON.stringify(events.map(({ event, at }) => [event, at])));
});

test("a pause to think of 0.7 s does not end the sentence, and 1.1 s does", () => {
  const events = (pause) => { const endpoint = new Endpoint(); const p = [...Array(20).fill(0.9), ...Array(Math.round(pause / FRAME_MS)).fill(0.1), ...Array(20).fill(0.9), ...Array(40).fill(0.1)]; return p.map((value) => endpoint.next(value, 0.1)?.event).filter(Boolean); };
  assert.deepEqual(events(700), ["begin", "end"]);
  assert.deepEqual(events(1100), ["begin", "end", "begin", "end"]);
});

test("speech without end is cut after a minute", () => {
  const endpoint = new Endpoint();
  const first = Array.from({ length: 2000 }, () => endpoint.next(0.9, 0.1)?.event).indexOf("end");
  assert.ok(Math.abs(first * FRAME_MS - 60_000) < 200);
});

/** The room: the answer comes back from the loudspeaker 120 ms later, `share` as loud, with some of the room in it. */
function echoOf(answer, share) {
  const late = 1920;
  return answer.map((_, i) => (answer[i - late] ?? 0) * share + (answer[i - late * 2] ?? 0) * share * 0.3);
}
const levels = (sound) => [...frames(sound)].map(levelOf);

test("the answer does not interrupt itself, even without any echo cancelling", () => {
  const answer = join(speech("kitchen"), silence(0.3), speech("interrupt"), silence(0.3), speech("kitchen"));
  for (const share of [0.05, 0.3, 0.8, 1.5]) {
    const playing = levels(answer);
    assert.deepEqual(hear(mix(echoOf(answer, share), pink(2), 0.002), { playing: (i) => playing[i] ?? 0 }).map(({ at }) => at), [], `echo ${share}`);
  }
});

test("an echo that comes late, after a silent beginning, is still an echo", () => {
  const answer = join(speech("kitchen"), silence(0.3), speech("interrupt"));
  for (const late of [0.05, 0.25, 0.45]) {
    const played = levels(join(answer, silence(1)));
    const heard = mix(join(silence(late), louder(answer, 0.6), silence(1 - late)), pink(2), 0.002);
    const loudestBefore = (i) => Math.max(...played.slice(Math.max(0, i - 22), i + 2));
    assert.deepEqual(hear(heard, { playing: (i) => (i < played.length ? loudestBefore(i) : null) }).map(({ at }) => at), [], `${late} s late`);
  }
});

test("the owner who speaks over the answer is heard, with the first word", () => {
  const answer = join(speech("kitchen"), silence(0.2), speech("kitchen"), silence(0.2), speech("kitchen"));
  const playing = levels(answer);
  const owner = join(silence(2.5), louder(speech("interrupt"), 1.2), silence(2));
  let begun = Infinity;                                                 // the answer is held as soon as somebody speaks
  const listener = new Listener(net());
  listener.watch();
  let end = null;
  const echo = echoOf(answer, 0.15);
  [...frames(owner)].forEach((frame, i) => {
    const heard = i < begun ? frame.map((sample, k) => sample + (echo[i * FRAME + k] ?? 0)) : frame;
    const result = listener.hear(heard, i < begun ? playing[i] ?? 0 : null);
    if (result.event === "begin") begun = i;
    if (result.event === "end") end = result;
  });
  assert.ok(begun * FRAME_MS > 2500 && begun * FRAME_MS < 3300, `noticed after ${begun * FRAME_MS} ms, spoken from 2500 on`);
  assert.ok(end.samples.length / 16000 > speech("interrupt").length / 16000 - 0.1);
});

test("an owner who answers at once, while an echo is still possible, keeps the first word", () => {
  const listener = new Listener(net());
  listener.watch();
  const [first] = frames(speech("interrupt"));
  let begun = null;
  [...frames(join(speech("interrupt"), silence(2)))].forEach((frame, i) => {
    const { event } = listener.hear(frame, i < 22 ? 0.1 : null);         // 700 ms of possible echo
    if (event === "begin") begun = listener.take[0];
  });
  assert.deepEqual(begun, first);
});

test("the guard learns again after it was fooled", () => {
  const guard = new EchoGuard();
  for (let i = 0; i < 60; i += 1) guard.next({ probability: 0.9, heard: 0.01, playing: 0.1 });
  assert.ok(Math.abs(guard.share - 0.1) < 0.01);
  guard.forget();
  assert.equal(guard.share, null);
});

test("an echo too faint to be taken for speech does not teach that there is none", () => {
  const guard = new EchoGuard();
  for (let i = 0; i < 120; i += 1) guard.next({ probability: 0.9, heard: 0.01, playing: 0.1 });
  const { share } = guard;
  for (let i = 0; i < 200; i += 1) guard.next({ probability: 0.1, heard: 0.002, playing: 0.1 });
  assert.equal(guard.share, share);
  let interrupts = false;
  for (let i = 0; i < 30; i += 1) interrupts ||= guard.next({ probability: 0.99, heard: 0.011, playing: 0.1 });
  assert.equal(interrupts, false);
});

test("a hold keeps everything, a touch keeps nothing", () => {
  const listener = new Listener(net());
  listener.record();
  for (const frame of frames(today)) listener.hear(frame);
  assert.ok(listener.finish().length >= today.length - FRAME);
  listener.record();
  listener.hear(new Float32Array(FRAME));
  assert.equal(listener.finish(), null);
  assert.equal(listener.finish(), null);
});

test("an echo is judged by what was in the air when it was heard, however late the page gets to it", async () => {
  let now = 1000;
  const element = { currentTime: 0, paused: true, async play() { this.paused = false; }, pause() { this.paused = true; } };
  const mouth = new Mouth(element, { silence: new ArrayBuffer(0), now: () => now });
  assert.equal(mouth.levelAt(now), null);
  const played = mouth.play(toWav(join(tone(300, 16000, 1), silence(2))));
  await Promise.resolve();
  now = 9000;                                                                  // the page slept, and wakes up long after
  element.currentTime = 3;
  assert.ok(mouth.levelAt(1500) > 0.3, "in the middle of the word");
  assert.ok(mouth.levelAt(2600) > 0.3, "0.6 s after it, the last word still comes back");
  assert.ok(mouth.levelAt(3000) < 0.01, "in the silence at the end of the sentence no echo is expected");
  assert.equal(mouth.levelAt(900), null, "before it began");
  now = 4000;
  element.onended();
  assert.equal(await played, "ended");
  assert.notEqual(mouth.levelAt(4500), null);
  assert.equal(mouth.levelAt(4800), null);
  assert.ok(mouth.levelAt(1500) > 0.3, "and what was true stays true");
});

test("held and taken up again: the pause is silent", async () => {
  let now = 0;
  const element = { currentTime: 0, paused: true, async play() { this.paused = false; }, pause() { this.paused = true; } };
  const mouth = new Mouth(element, { silence: new ArrayBuffer(0), now: () => now });
  void mouth.play(toWav(tone(300, 16000, 4)));
  await Promise.resolve();
  now = 1000; element.currentTime = 1; mouth.pause();
  now = 5000; mouth.resume();
  await Promise.resolve();
  assert.equal(mouth.levelAt(3000), null);
  assert.ok(mouth.levelAt(5200) > 0.3);
});

test("the silence round a sentence is cut, the words are not", () => {
  const words = speech("kitchen");
  const { samples, cut } = trimmed({ rate: 16000, samples: join(silence(0.4), words, silence(0.8)) });
  assert.ok(cut > 0.3 && cut < 0.6, `${cut}`);
  assert.ok(samples.length < words.length + 1600);
  const again = trimmed({ rate: 16000, samples });
  assert.ok(Math.abs(again.samples.length - samples.length) < 400, "nothing more to cut");
  assert.equal(trimmed({ rate: 16000, samples: silence(0.3) }).samples.length, 4800, "silence alone stays as it is");
  assert.ok(levelOf(samples) > levelOf(words) * 0.95);
});
