#!/usr/bin/env node
// Writes every sound as a WAV file, and one page with all of them to listen to:
//     node tools/render-sounds.mjs FOLDER [RATE]
// The app needs no files, it makes the sounds itself (web/cue/tones.js). These are for other devices and for ears.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { toWav } from "../web/ear/wav.js";
import { CUES, toneOf, workingSound } from "../web/cue/tones.js";

const MEANING = {
  listening: "Listening begins: speak now",
  again: "Listening again, in hands-free after an answer",
  sent: "Your words are on their way",
  working: "It is working. Begins after 1.2 seconds; from second 20 there is more air in it",
  news: "A result is about to be read out",
  nothing: "No words were heard",
  trouble: "It did not work",
  closed: "The microphone has closed by itself",
  muted: "Microphone off (room device)",
  unmuted: "Microphone on (room device)",
};

const [folder, rateGiven] = process.argv.slice(2);
if (!folder) { console.error("usage: render-sounds.mjs FOLDER [RATE]"); process.exit(2); }
const rate = Number(rateGiven ?? 48000);
mkdirSync(folder, { recursive: true });

const sounds = {
  ...Object.fromEntries(Object.keys(CUES).map((name) => [name, toneOf(name, rate)])),
  working: workingSound(40, rate),
  thinking: workingSound(18.2, rate, { loop: true }),
};
for (const [name, samples] of Object.entries(sounds)) writeFileSync(join(folder, `${name}.wav`), Buffer.from(toWav(samples, rate)));

const small = (name) => toWav(name === "working" ? workingSound(40, 24000) : toneOf(name, 24000), 24000);
const rows = Object.entries(MEANING).map(([name, text]) => `<li><p>${text}</p><audio controls preload="metadata" src="data:audio/wav;base64,${Buffer.from(small(name)).toString("base64")}"></audio></li>`);
writeFileSync(join(folder, "sounds.html"), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sounds</title>
<style>body{margin:0;padding:28px 20px;background:#05080a;color:#e9eef0;font:17px/1.5 system-ui,sans-serif}h1{font-size:22px;margin:0 0 20px}ul{list-style:none;padding:0;margin:0;display:grid;gap:22px;max-width:560px}p{margin:0 0 8px}audio{width:100%;color-scheme:dark}</style>
<h1>The sounds of the orchestrator</h1><ul>${rows.join("\n")}</ul></html>\n`);
console.log(`${Object.keys(sounds).length} files and sounds.html in ${folder}`);
