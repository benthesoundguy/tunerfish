// Writes public/warmups/five-note-scale.mid, the built-in example warmup.
// Run with: npm run example
//
// The classic 1-2-3-4-5-4-3-2-1 scale. Each round starts with a chord to give
// the key, then moves up a half step, five rounds from middle C. Lower voices
// sing it an octave down.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import midiPkg from "@tonejs/midi";

const { Midi } = midiPkg;
const BPM = 120;
const beat = 60 / BPM;
const START = 60; // middle C
const ROUNDS = 5;
const STEPS = [0, 2, 4, 5, 7, 5, 4, 2, 0];

const midi = new Midi();
midi.header.setTempo(BPM); // before adding notes, so seconds map to ticks at this tempo
midi.header.name = "Five-note scale";
const track = midi.addTrack();
track.name = "Piano";
track.channel = 0;

let t = 0;
for (let r = 0; r < ROUNDS; r++) {
  const root = START + r;
  for (const n of [0, 4, 7]) track.addNote({ midi: root + n - 12, time: t, duration: beat * 1.8, velocity: 0.55 });
  t += beat * 2;
  STEPS.forEach((s, i) => {
    const last = i === STEPS.length - 1;
    track.addNote({ midi: root + s, time: t, duration: (last ? 2 : 1) * beat * 0.95, velocity: 0.75 });
    t += last ? beat * 2 : beat;
  });
  t += beat; // a breath
}

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "warmups", "five-note-scale.mid");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, Buffer.from(midi.toArray()));
console.log(`wrote ${out} (${track.notes.length} notes, ${t.toFixed(1)} s at ${BPM} BPM)`);
