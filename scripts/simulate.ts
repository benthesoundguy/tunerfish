// Tuner simulation: synthetic singers through the app's real pitch detector,
// then a sweep of the smoothing and confidence choices to find the best ones.
//
//   npx vite-node scripts/simulate.ts            full run, writes docs/tuner-simulation.md
//   npx vite-node scripts/simulate.ts --quick    smaller, for a fast look
//
// The detector runs once per frame; everything after it (PitchAnalyser.take)
// is replayed for each candidate, so the sweep is cheap. Tuning happens on one
// set of singers and is checked on a second, unseen set (different seed).
import { mkdirSync, writeFileSync } from "node:fs";
import { ANALYSIS_TUNING, FFT_SIZE, PitchAnalyser, type AnalysisTuning } from "../src/analysis";
import { freqToMidi } from "../src/pitch";

const RATE = 48000;
const FPS = 60; // the tuner reads once per screen refresh
const HOP = RATE / FPS;
const QUICK = process.argv.includes("--quick");

type Rand = () => number;
function makeRand(seed: number): Rand {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(r: Rand): number {
  return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
}

interface Singer {
  name: string;
  low: number;
  high: number;
  vibRate: number; // Hz
  vibCents: number; // peak swing either side
  jitterCents: number; // slow random wander
  breath: number; // noise RMS relative to the voice
  scoopCents: number; // how far below a note an onset starts
  aimCents: number; // how far off center a note lands (std dev)
  harmonics: number[]; // relative strength of each harmonic
  room: number; // background noise RMS (0.0005 is quiet, 0.003 is a fan or a TV)
}

const ROOM = 0.0005;
const NOISY = 0.003;

const SINGERS: Singer[] = [
  // Weak fundamental: the 2nd harmonic is louder than the note itself.
  { name: "bass", low: 40, high: 58, vibRate: 5.0, vibCents: 40, jitterCents: 6, breath: 0.06, scoopCents: 80, aimCents: 12, harmonics: [0.5, 1, 0.8, 0.6, 0.4, 0.3, 0.2, 0.15, 0.1, 0.08], room: ROOM },
  { name: "baritone", low: 45, high: 62, vibRate: 5.4, vibCents: 35, jitterCents: 5, breath: 0.05, scoopCents: 70, aimCents: 10, harmonics: [0.8, 1, 0.6, 0.4, 0.3, 0.2, 0.1], room: ROOM },
  { name: "tenor", low: 50, high: 67, vibRate: 5.8, vibCents: 35, jitterCents: 5, breath: 0.05, scoopCents: 60, aimCents: 10, harmonics: [1, 0.8, 0.5, 0.4, 0.25, 0.15, 0.1], room: NOISY },
  { name: "alto", low: 55, high: 72, vibRate: 5.6, vibCents: 45, jitterCents: 5, breath: 0.07, scoopCents: 60, aimCents: 10, harmonics: [1, 0.6, 0.35, 0.2, 0.1, 0.05], room: ROOM },
  { name: "soprano", low: 62, high: 81, vibRate: 6.0, vibCents: 60, jitterCents: 4, breath: 0.05, scoopCents: 50, aimCents: 8, harmonics: [1, 0.4, 0.2, 0.1, 0.05], room: ROOM },
  // Operatic: wide, fast vibrato, which is the hardest case for a steady needle.
  { name: "opera mezzo", low: 55, high: 76, vibRate: 6.3, vibCents: 90, jitterCents: 4, breath: 0.04, scoopCents: 40, aimCents: 8, harmonics: [1, 0.7, 0.5, 0.3, 0.2, 0.1], room: ROOM },
  // Straight tone that wanders, breathy, scoops a lot, lands further off.
  { name: "beginner", low: 48, high: 64, vibRate: 4.5, vibCents: 8, jitterCents: 14, breath: 0.18, scoopCents: 120, aimCents: 22, harmonics: [1, 0.7, 0.4, 0.2, 0.1], room: NOISY },
];

interface Note {
  start: number;
  end: number;
  midi: number; // the note's true center, fractional
  legato: boolean;
}

const PATTERNS = [
  [0, 2, 4, 5, 7, 5, 4, 2, 0],
  [0, 4, 7, 12, 7, 4, 0],
  [0, 2, 4, 2, 0],
  [0, 7, 0],
  [0, 1, 2, 3, 4, 3, 2, 1, 0],
  [0],
];

function exercises(s: Singer, r: Rand): Note[] {
  const notes: Note[] = [];
  let t = 0.3;
  const rounds = QUICK ? 6 : 12;
  for (let k = 0; k < rounds; k++) {
    const pat = PATTERNS[k % PATTERNS.length];
    const span = Math.max(...pat);
    const root = s.low + Math.floor(r() * Math.max(1, s.high - s.low - span));
    const dur = pat.length === 1 ? 2.5 : [0.3, 0.45, 0.7, 1.0][Math.floor(r() * 4)];
    const legato = r() < 0.5;
    pat.forEach((step, i) => {
      const len = dur * (0.9 + 0.2 * r());
      notes.push({ start: t, end: t + len, midi: root + step + (gauss(r) * s.aimCents) / 100, legato: legato && i > 0 });
      t += len + (legato ? 0 : 0.08 + 0.15 * r());
    });
    t += 0.6;
  }
  return notes;
}

function sing(s: Singer, notes: Note[], r: Rand): Float32Array {
  const n = Math.ceil((notes[notes.length - 1].end + 0.4) * RATE);
  const dry = new Float32Array(n);
  const h = s.harmonics;
  const hRms = Math.sqrt(h.reduce((a, b) => a + b * b, 0) / 2);
  const phi = h.map(() => r() * 2 * Math.PI);
  let phase = 0;
  let vibPhase = r() * 2 * Math.PI;
  let wander = 0; // unit-variance random walk with a 0.1 s memory
  const wStep = Math.sqrt(2 / (RATE * 0.1));
  notes.forEach((note, i) => {
    const a = Math.floor(note.start * RATE);
    const b = Math.floor(note.end * RATE);
    const prev = notes[i - 1];
    const from = note.legato && prev ? prev.midi : note.midi - ((s.scoopCents / 100) * (0.3 + 0.9 * r()) * (r() < 0.8 ? 1 : -0.5));
    const tau = note.legato ? 0.03 + 0.03 * r() : 0.04 + 0.05 * r();
    const level = 0.15 + 0.25 * r();
    const consonant = !note.legato && r() < 0.4;
    const vibRate = s.vibRate * (0.9 + 0.2 * r());
    for (let j = a; j < b && j < n; j++) {
      const age = (j - a) / RATE;
      const left = (b - j) / RATE;
      const nextLegato = notes[i + 1]?.legato;
      const env = level * (note.legato ? 1 : Math.min(1, age / 0.04)) * (nextLegato ? 1 : Math.min(1, left / 0.05));
      const vib = Math.min(1, Math.max(0, (age - 0.15) / 0.3)) * (s.vibCents / 100);
      vibPhase += (2 * Math.PI * vibRate) / RATE;
      wander += -wander / (RATE * 0.1) + wStep * gauss(r);
      const m = note.midi + (from - note.midi) * Math.exp(-age / tau) + vib * Math.sin(vibPhase) + (wander * s.jitterCents) / 100;
      const f = 440 * 2 ** ((m - 69) / 12);
      phase += (2 * Math.PI * f) / RATE;
      let v = 0;
      for (let k = 0; k < h.length && f * (k + 1) < 18000; k++) v += h[k] * Math.sin((k + 1) * phase + phi[k]);
      let x = env * (v / hRms + s.breath * gauss(r));
      if (consonant && age < 0.05) x += level * 0.6 * gauss(r) * (1 - age / 0.05);
      dry[j] = 0.3 * x;
    }
  });
  // A small room: three reflections, plus a quiet noise floor.
  const out = new Float32Array(n);
  for (let j = 0; j < n; j++) {
    out[j] = dry[j] + 0.25 * (dry[j - 720] ?? 0) + 0.15 * (dry[j - 1650] ?? 0) + 0.08 * (dry[j - 2900] ?? 0) + s.room * gauss(r);
  }
  return out;
}

interface Take {
  singer: string;
  notes: Note[];
  pitch: Float32Array;
  clarity: Float32Array;
  level: Float32Array;
  time: Float32Array; // seconds, at the end of each frame's buffer
}

function record(seed: number): Take[] {
  const r = makeRand(seed);
  return SINGERS.map((s) => {
    const notes = exercises(s, r);
    const audio = sing(s, notes, r);
    const det = new PitchAnalyser({ a4: 440, smoothing: 1, minLevelDb: -50 }, FFT_SIZE);
    const frames = Math.floor((audio.length - FFT_SIZE) / HOP) + 1;
    const take: Take = {
      singer: s.name,
      notes,
      pitch: new Float32Array(frames),
      clarity: new Float32Array(frames),
      level: new Float32Array(frames),
      time: new Float32Array(frames),
    };
    for (let i = 0; i < frames; i++) {
      const end = i * HOP + FFT_SIZE;
      const [p, c, l] = det.detect(audio.subarray(end - FFT_SIZE, end), RATE);
      take.pitch[i] = p;
      take.clarity[i] = c;
      take.level[i] = l;
      take.time[i] = end / RATE;
    }
    return take;
  });
}

interface Score {
  holdErr: number; // cents, mean distance from a held note's true center
  jitter: number; // cents, RMS needle movement per frame on a held note
  settleMed: number; // ms until the needle lands on a new note (median)
  settleP90: number; // ms, 90th percentile (the slow ones)
  wrongPct: number; // % of frames showing the wrong note once it should have landed
  missPct: number; // % of sung frames showing nothing
  cost: number;
}

/** One number to rank by: cents of error, plus lag and mistakes priced in cents. */
function cost(s: Omit<Score, "cost">): number {
  return s.holdErr + s.jitter + s.settleMed / 25 + s.settleP90 / 50 + 3 * s.wrongPct + 0.5 * s.missPct;
}

function evaluate(takes: Take[], smoothing: number, tuning: Partial<AnalysisTuning>): Score {
  let errSum = 0, errN = 0, jitSum = 0, jitN = 0, wrong = 0, wrongN = 0, miss = 0, missN = 0;
  const settles: number[] = [];
  for (const t of takes) {
    const a = new PitchAnalyser({ a4: 440, smoothing, minLevelDb: -50 }, FFT_SIZE, tuning);
    const shown = new Float32Array(t.pitch.length);
    for (let i = 0; i < t.pitch.length; i++) {
      const f = a.take(t.pitch[i], t.clarity[i], t.level[i]);
      shown[i] = f.reading ? freqToMidi(f.reading.freq, 440) : NaN;
    }
    let i = 0;
    for (const note of t.notes) {
      while (i < t.time.length && t.time[i] < note.start) i++;
      const first = i;
      let last = first;
      while (last < t.time.length && t.time[last] < note.end) last++;
      let settled = -1;
      let prev = NaN;
      for (let k = first; k < last; k++) {
        const age = t.time[k] - note.start;
        const left = note.end - t.time[k];
        const d = shown[k];
        const off = Math.abs(d - note.midi);
        if (settled < 0 && off < 0.15) {
          let holds = true;
          for (let q = k + 1; q < Math.min(last, k + 7); q++) if (!(Math.abs(shown[q] - note.midi) < 0.25)) holds = false;
          if (holds) settled = age;
        }
        if (age >= 0.15 && left >= 0.05) {
          missN++;
          if (Number.isNaN(d)) miss++;
        }
        if (age >= 0.25 && !Number.isNaN(d)) {
          wrongN++;
          if (off > 0.5) wrong++;
        }
        if (age >= 0.4 && !Number.isNaN(d)) {
          errSum += off * 100;
          errN++;
          if (!Number.isNaN(prev)) {
            jitSum += ((d - prev) * 100) ** 2;
            jitN++;
          }
        }
        prev = d;
      }
      settles.push(settled < 0 ? note.end - note.start : settled);
    }
  }
  settles.sort((x, y) => x - y);
  const s = {
    holdErr: errSum / Math.max(1, errN),
    jitter: Math.sqrt(jitSum / Math.max(1, jitN)),
    settleMed: 1000 * settles[Math.floor(settles.length / 2)],
    settleP90: 1000 * settles[Math.floor(settles.length * 0.9)],
    wrongPct: (100 * wrong) / Math.max(1, wrongN),
    missPct: (100 * miss) / Math.max(1, missN),
  };
  return { ...s, cost: cost(s) };
}

// ---------------------------------------------------------------- the sweep

interface Candidate {
  smoothing: number;
  tuning: AnalysisTuning;
}

const label = (c: Candidate): string => {
  const t = c.tuning;
  const snap = t.snap ? `snap ${t.snapConfirm}x within ${t.snapAgree}, jump ${t.snapJump}` : "no snap";
  return `${c.smoothing} readings, ${t.blend}, ${snap}, clarity ${t.clarityStart}/${t.clarityHold}`;
};

function best(takes: Take[], list: Candidate[]): { c: Candidate; s: Score }[] {
  return list
    .map((c) => ({ c, s: evaluate(takes, c.smoothing, c.tuning) }))
    .sort((x, y) => x.s.cost - y.s.cost);
}

const fmt = (s: Score): string =>
  `${s.holdErr.toFixed(1)} | ${s.jitter.toFixed(1)} | ${s.settleMed.toFixed(0)} | ${s.settleP90.toFixed(0)} | ${s.wrongPct.toFixed(2)} | ${s.missPct.toFixed(1)} | ${s.cost.toFixed(1)}`;
const HEAD = "| hold error (cents) | needle jitter (cents/frame) | lands on new note, median (ms) | slowest 10% (ms) | wrong note (%) | blank (%) | cost |";
const RULE = "|---|---|---|---|---|---|---|";

const t0 = Date.now();
const train = record(1);
const test = record(2);
const frames = train.reduce((a, t) => a + t.pitch.length, 0);
const notes = train.reduce((a, t) => a + t.notes.length, 0);
console.log(`recorded ${frames} frames, ${notes} notes per set, ${((Date.now() - t0) / 1000).toFixed(1)} s`);

let cur: Candidate = { smoothing: 15, tuning: { ...ANALYSIS_TUNING } };
const log: string[] = [];

for (let pass = 1; pass <= 2; pass++) {
  // 1. Detector confidence: how sure before a new note shows, and while holding one.
  const clar: Candidate[] = [];
  for (const start of [0.8, 0.85, 0.9, 0.93, 0.95, 0.97])
    for (const hold of [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95])
      if (hold <= start) clar.push({ smoothing: cur.smoothing, tuning: { ...cur.tuning, clarityStart: start, clarityHold: hold } });
  cur = best(train, clar)[0].c;

  // 2. How the window is blended, and when it jumps to a new note.
  const shape: Candidate[] = [];
  for (const blend of ["median", "trimmed", "mean", "hann", "midrange", "midquantile"] as const) {
    shape.push({ smoothing: cur.smoothing, tuning: { ...cur.tuning, blend, snap: false } });
    for (const snapConfirm of [2, 3, 4, 5, 6])
      for (const snapJump of [0.4, 0.5, 0.6, 0.75, 1])
        for (const snapAgree of [0.15, 0.25, 0.4, 0.6])
          shape.push({ smoothing: cur.smoothing, tuning: { ...cur.tuning, blend, snap: true, snapConfirm, snapJump, snapAgree } });
  }
  cur = best(train, shape)[0].c;
  log.push(`pass ${pass}: ${label(cur)}`);
  console.log(log[log.length - 1]);
}

// Each blend at every window size (other choices as chosen), unseen singers.
const blends = ["median", "trimmed", "mean", "hann", "midrange", "midquantile"] as const;
const blendRows = [5, 9, 11, 13, 15, 17, 19, 21, 25, 29].map((n) => ({
  n,
  costs: blends.map((blend) => evaluate(test, n, { ...cur.tuning, blend }).cost),
}));
console.log("\nreadings | " + blends.join(" | "));
for (const r of blendRows) console.log(`${String(r.n).padStart(8)} | ${r.costs.map((c) => c.toFixed(1)).join(" | ")}`);

// 3. Window size with everything else at its best: does 15 hold up?
const sizes = Array.from({ length: 30 }, (_, k) => k + 1);
const bySize = sizes.map((n) => ({ n, train: evaluate(train, n, cur.tuning), test: evaluate(test, n, cur.tuning) }));
const oldTuning: AnalysisTuning = { ...cur.tuning, blend: "median", snap: false, clarityStart: 0.9, clarityHold: 0.9 };
const oldBySize = sizes.map((n) => ({ n, test: evaluate(test, n, oldTuning) }));
const bestSize = [...bySize].sort((x, y) => x.test.cost - y.test.cost)[0];

const final15 = evaluate(test, 15, cur.tuning);
const old5 = evaluate(test, 5, oldTuning);
const old15 = evaluate(test, 15, oldTuning);

console.log("\nchosen tuning:", JSON.stringify(cur.tuning));
console.log("best window on unseen singers:", bestSize.n, "cost", bestSize.test.cost.toFixed(2));
console.log("\nreadings | train cost | test cost | old method test cost");
for (let k = 0; k < sizes.length; k++)
  console.log(`${String(sizes[k]).padStart(8)} | ${bySize[k].train.cost.toFixed(1).padStart(10)} | ${bySize[k].test.cost.toFixed(1).padStart(9)} | ${oldBySize[k].test.cost.toFixed(1)}`);
console.log("\nold app (5, median, clarity 0.9):", fmt(old5));
console.log("old method at 15:                ", fmt(old15));
console.log("new at 15:                       ", fmt(final15));

if (!QUICK) {
  const perSinger = SINGERS.map((s) => {
    const t = test.filter((x) => x.singer === s.name);
    const o = evaluate(t, 5, oldTuning);
    const n = evaluate(t, 15, cur.tuning);
    return `| ${s.name} | ${o.holdErr.toFixed(1)} | ${n.holdErr.toFixed(1)} | ${o.jitter.toFixed(1)} | ${n.jitter.toFixed(1)} | ${o.settleMed.toFixed(0)} | ${n.settleMed.toFixed(0)} | ${o.wrongPct.toFixed(2)} | ${n.wrongPct.toFixed(2)} | ${n.missPct.toFixed(1)} |`;
  });
  console.log("\nper singer (old 5 vs new 15):\n" + perSinger.join("\n"));
  const md = `# Tuner simulation

Generated by \`scripts/simulate.ts\` (run \`npx vite-node scripts/simulate.ts\`). Numbers below are from the last run.

## What it does

Seven synthetic singers (bass, baritone, tenor, alto, soprano, an operatic mezzo with wide fast vibrato, and a breathy beginner with no vibrato and a wandering pitch; the tenor and the beginner sing in a noisy room) sing scales, arpeggios, fifths, chromatic half steps and held notes. Each voice has its own harmonics (the bass's fundamental is weaker than its second harmonic, the classic octave trap), vibrato that fades in after the onset, slow pitch wander, breath noise, a scoop up into most notes, legato glides, consonant noise bursts, a small room's reflections and a noise floor. Every note also lands a little off center, the way real singing does; the "true" pitch of a held note is its center, which is what the needle should show.

The audio runs through the app's actual detector (pitchy's McLeod method, 2048-sample frames, 60 readings a second). Everything after the detector, the part that decides what the needle shows, is swept. The search runs on one set of singers (${notes} notes) and every number below is checked on a second set the search never saw.

## How a setting is scored

- Hold error: on a note held past 0.4 s, how far the needle sits from the note's true center, in cents.
- Needle jitter: how much the needle moves frame to frame on that held note.
- Lands on new note: time from a note's start until the needle is within 15 cents and stays put. This includes the singer's own scoop, so it can't reach zero.
- Wrong note: frames, from 0.25 s into a note, where the needle shows a different note.
- Blank: sung frames with no reading.
- Cost: hold error + jitter + median landing time / 25 + slowest-10% landing time / 50 + 3 x wrong note % + 0.5 x blank %. Lower is better. Lag and mistakes are priced in cents so one number ranks everything.

## Result

Chosen and built in (\`SMOOTHER_TUNING\` in \`src/pitch.ts\`, \`ANALYSIS_TUNING\` in \`src/analysis.ts\`): ${label({ smoothing: 15, tuning: cur.tuning })}.

Search path: ${log.join("; ")}.

| setup | ${HEAD.slice(2)}
|---${RULE}
| old app: 5 readings, median, clarity 0.9 | ${fmt(old5)} |
| old method at 15 readings | ${fmt(old15)} |
| new method at 15 readings | ${fmt(final15)} |

Best window on the unseen singers: ${bestSize.n} readings (cost ${bestSize.test.cost.toFixed(1)}; 15 scores ${final15.cost.toFixed(1)}).

## Window size

Cost by Smoothness setting with the chosen method, on both sets, next to the old method.

| readings | tuning set | unseen set | old method, unseen |
|---|---|---|---|
${sizes.map((n, k) => `| ${n} | ${bySize[k].train.cost.toFixed(1)} | ${bySize[k].test.cost.toFixed(1)} | ${oldBySize[k].test.cost.toFixed(1)} |`).join("\n")}

Full detail at 15 readings, chosen method, unseen set:

${HEAD}
${RULE}
| ${fmt(final15)} |

## By singer (unseen set)

Old app (5 readings, median, clarity 0.9) against the new method at 15 readings.

| singer | hold error, old | new | jitter, old | new | lands, old (ms) | new (ms) | wrong note %, old | new | blank %, new |
|---|---|---|---|---|---|---|---|---|---|
${perSinger.join("\n")}

## Limits

Synthetic voices aren't real ones. Real rooms, phone microphones, echo cancellation and the warm-up playing from the phone's own speaker aren't modeled beyond simple reflections and noise. Ben's own testing on a real voice picked 15 readings, and real testing beats this; the simulation's job here is to tune the parts he can't feel by ear (the blend, the jump to a new note, and how sure the detector must be).
`;
  mkdirSync("docs", { recursive: true });
  writeFileSync("docs/tuner-simulation.md", md);
  console.log("\nwrote docs/tuner-simulation.md");
}
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
