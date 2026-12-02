// Real singers, real microphones: runs the tuner's analysis over vocadito
// (40 solo singing clips, 29 singers, phones and other everyday mics, with
// pitch marked by trained musicians; CC BY 4.0, Bittner et al. 2021,
// https://doi.org/10.5281/zenodo.5578807) and scores what the needle would show.
//
// The clips aren't in the repo. Get them, convert to 48 kHz mono float32, then:
//   VOCADITO=/path/to/vocadito npx vite-node scripts/realvoice.ts
// GAIN=0.3 NOISE=0.003 turns it into quiet singing in a room with a fan going.
// where the folder holds Annotations/F0/vocadito_<n>_f0.csv and raw/<n>.f32.
import { readFileSync } from "node:fs";
import { FFT_SIZE, PitchAnalyser, type AnalysisTuning } from "../src/analysis";
import { freqToMidi, levelDb } from "../src/pitch";
import { PitchDetector } from "pitchy";

const DIR = process.env.VOCADITO ?? "/root/data/vocadito";
const RATE = 48000;
const HOP = RATE / 60; // one reading per screen refresh
const SHOW_MS = 600; // the needle stays up this long after the last reading
const NOISE = Number(process.env.NOISE ?? 0);
const GAINS = (process.env.GAINS ?? "1,0.1").split(",").map(Number);

interface Raw {
  pitch: number;
  clarity: number;
  level: number;
  truth: number; // MIDI note at the window's centre, NaN if unvoiced
  voiced: boolean; // voiced across the whole window
}

function loadTrack(id: number, gain: number): Raw[] {
  const b = readFileSync(`${DIR}/raw/${id}.f32`);
  const audio = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const rows = readFileSync(`${DIR}/Annotations/F0/vocadito_${id}_f0.csv`, "utf8")
    .trim()
    .split(/\r?\n/)
    .map((l) => l.split(",").map(Number));
  const dt = rows[1][0] - rows[0][0];
  const hz = (t: number) => rows[Math.max(0, Math.min(rows.length - 1, Math.round(t / dt)))][1];
  const det = PitchDetector.forFloat32Array(FFT_SIZE);
  // Steady hiss, like a fan or a phone's own noise floor, at NOISE (RMS).
  let seed = id * 7919;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  const noise = Float32Array.from({ length: 1 << 16 }, () => rnd() * NOISE * Math.sqrt(3));
  const buf = new Float32Array(FFT_SIZE);
  const out: Raw[] = [];
  for (let end = FFT_SIZE; end <= audio.length; end += HOP) {
    for (let i = 0; i < FFT_SIZE; i++) buf[i] = audio[end - FFT_SIZE + i] * gain + noise[(end - FFT_SIZE + i) % noise.length];
    const level = levelDb(buf);
    const [pitch, clarity] = det.findPitch(buf, RATE);
    const t0 = (end - FFT_SIZE) / RATE;
    const t1 = end / RATE;
    const mid = hz((t0 + t1) / 2);
    out.push({
      pitch,
      clarity,
      level,
      truth: mid > 0 ? freqToMidi(mid) : NaN,
      voiced: mid > 0 && hz(t0) > 0 && hz(t1) > 0,
    });
  }
  return out;
}

interface Score {
  fresh: number; // % of voiced frames with a new reading
  wrong: number; // % of voiced frames where the needle is up on the wrong note (over 50 cents off)
  heldWrong: number; // the same, on held notes only
  heldErr: number; // median cents off on held notes
  jitter: number; // cents, median needle move per frame on held notes
  jumps: number; // needle jumps over 50 cents per minute of held singing
  stuck: number; // times per minute the needle sat on a wrong note for half a second or more
  ghost: number; // % of silent frames with a reading
  cost: number;
}

type Pipe = { take(p: number, c: number, l: number): { reading: { midi: number; cents: number } | null } };

function score(tracks: Raw[][], make: () => Pipe): Score {
  let voiced = 0, fresh = 0, wrong = 0, held = 0, heldWrong = 0, unv = 0, ghost = 0, stuck = 0, jumps = 0;
  const moves: number[] = [];
  const errs: number[] = [];
  for (const tr of tracks) {
    const p = make();
    let last = -1e9;
    let shown = NaN;
    let prevShown = NaN;
    let wrongRun = 0;
    tr.forEach((f, i) => {
      const r = p.take(f.pitch, f.clarity, f.level).reading;
      const ms = (i * 1000) / 60;
      if (r) {
        last = ms;
        shown = r.midi + r.cents / 100;
      }
      const up = ms - last <= SHOW_MS;
      let isHeld = f.voiced && i >= 18;
      for (let k = i - 18; isHeld && k < i; k++) isHeld = tr[k].voiced && Math.abs(tr[k].truth - f.truth) < 0.5;
      if (f.voiced) {
        voiced++;
        if (r) fresh++;
        const e = up ? Math.abs(shown - f.truth) * 100 : NaN;
        const bad = e > 50;
        if (bad) wrong++;
        if (bad) wrongRun++;
        else {
          if (wrongRun >= 30) stuck++;
          wrongRun = 0;
        }
        if (isHeld) {
          held++;
          if (bad) heldWrong++;
          if (up) errs.push(e);
          if (up && !Number.isNaN(prevShown)) {
            const mv = Math.abs(shown - prevShown) * 100;
            moves.push(mv);
            if (mv > 50) jumps++;
          }
        }
      } else {
        if (wrongRun >= 30) stuck++;
        wrongRun = 0;
        if (Number.isNaN(f.truth)) {
          unv++;
          if (r) ghost++;
        }
      }
      prevShown = up ? shown : NaN;
    });
  }
  const med = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : NaN);
  const s = {
    fresh: (100 * fresh) / voiced,
    wrong: (100 * wrong) / voiced,
    heldWrong: (100 * heldWrong) / Math.max(1, held),
    heldErr: med(errs),
    jitter: med(moves),
    jumps: jumps / (held / 3600),
    stuck: stuck / (voiced / 3600),
    ghost: (100 * ghost) / Math.max(1, unv),
    cost: 0,
  };
  void 0;
  // Wrong notes cost most; then misses, stuck spells, ghosts, wobble and held error.
  s.cost = 3 * s.heldWrong + 0.5 * (100 - s.fresh) + 3 * s.stuck + s.ghost + s.jumps + 2 * s.jitter;
  return s;
}

const S = { a4: 440, smoothing: 15, minLevelDb: -50 };
const current = (smoothing = 15, t: Partial<AnalysisTuning> = {}) => () =>
  new PitchAnalyser({ ...S, smoothing }, FFT_SIZE, t) as unknown as Pipe;

const row = (name: string, s: Score) =>
  `| ${name} | ${s.fresh.toFixed(0)} | ${s.wrong.toFixed(1)} | ${s.heldWrong.toFixed(1)} | ${s.heldErr.toFixed(0)} | ${s.jitter.toFixed(1)} | ${s.jumps.toFixed(1)} | ${s.stuck.toFixed(1)} | ${s.ghost.toFixed(1)} | ${s.cost.toFixed(1)} |`;
const HEAD = "| pipeline | reads % | wrong note % | wrong on held notes % | held note off (cents) | wobble (cents/frame) | jumps /min | stuck spells /min | ghost % | cost |\n|---|---|---|---|---|---|---|---|---|---|";

const gain = Number(process.env.GAIN ?? 1);
const all = Array.from({ length: 40 }, (_, i) => i + 1).map((id) => ({ id, raw: loadTrack(id, gain) }));
const every = all.map((t) => t.raw);
const cl = every.flat().filter((f) => f.voiced && f.pitch > 0).map((f) => f.clarity).sort((a, b) => a - b);
const at = (q: number) => cl[Math.floor(q * (cl.length - 1))].toFixed(2);
const over = (x: number) => ((100 * cl.filter((c) => c >= x).length) / cl.length).toFixed(0);
console.log(`gain ${gain}, noise ${NOISE}: voiced clarity 10/25/50% = ${at(0.1)}/${at(0.25)}/${at(0.5)}; share at or over 0.95 ${over(0.95)}%, 0.9 ${over(0.9)}%, 0.8 ${over(0.8)}%\n`);
console.log(HEAD);
const MEDIAN: Partial<AnalysisTuning> = { blend: "median", snap: false, clarityStart: 0.9, clarityHold: 0.9 };
const rows: [string, number, Partial<AnalysisTuning>][] = [
  ["shipped (median of 15, 0.9)", 15, {}],
  ["median of 5, 0.9 (the first version)", 5, MEDIAN],
  ["median of 15, 0.85", 15, { ...MEDIAN, clarityStart: 0.85, clarityHold: 0.85 }],
  ["snap, start .95, hold .6 (the synthetic-sim pick)", 15, { blend: "midquantile", snap: true, clarityStart: 0.95, clarityHold: 0.6 }],
  ["snap, flat .9", 15, { blend: "midquantile", snap: true, clarityStart: 0.9, clarityHold: 0.9 }],
  ["median+snap, flat .9", 15, { blend: "median", snap: true, clarityStart: 0.9, clarityHold: 0.9 }],
];
for (const [n, size, t] of rows) console.log(row(n, score(every, current(size, t))));
