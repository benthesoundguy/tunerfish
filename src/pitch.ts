// Pitch math: frequency <-> MIDI note, note names, cents off.
// Pure functions, no browser APIs, so they're unit tested directly.

export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** Fractional MIDI note number for a frequency (69 = A4). */
export function freqToMidi(freq: number, a4 = 440): number {
  return 69 + 12 * Math.log2(freq / a4);
}

export function midiToFreq(midi: number, a4 = 440): number {
  return a4 * 2 ** ((midi - 69) / 12);
}

/** "A4", "C#3" and so on. Middle C (MIDI 60) is C4. */
export function noteName(midi: number): string {
  const m = Math.round(midi);
  const pc = ((m % 12) + 12) % 12;
  return NOTE_NAMES[pc] + (Math.floor(m / 12) - 1);
}

/** "A#4" -> "A♯4" for display. */
export function prettyName(name: string): string {
  return name.replace("#", "\u266F");
}

export interface Reading {
  /** Nearest whole MIDI note. */
  midi: number;
  name: string;
  /** How far off the nearest note, -50 to +50. Positive is sharp. */
  cents: number;
  freq: number;
}

export function readPitch(freq: number, a4 = 440): Reading {
  const m = freqToMidi(freq, a4);
  const nearest = Math.round(m);
  return { midi: nearest, name: noteName(nearest), cents: (m - nearest) * 100, freq };
}

export function inTune(cents: number, tolerance: number): boolean {
  return Math.abs(cents) <= tolerance;
}

/** Root-mean-square level of a buffer in decibels (full scale = 0 dB). */
export function levelDb(buf: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  const rms = Math.sqrt(sum / buf.length);
  return rms > 0 ? 20 * Math.log10(rms) : -Infinity;
}

export type Blend = "median" | "trimmed" | "mean" | "hann" | "midrange" | "midquantile";

export interface SmootherTuning {
  /** How the window of readings is blended into one. */
  blend: Blend;
  /** Jump straight to a new note instead of dragging the old readings along. */
  snap: boolean;
  /** How far (semitones) a reading must land from the current one to count as a new note. */
  snapJump: number;
  /** How many readings in a row must agree before the new note takes over. */
  snapConfirm: number;
  /** How closely (semitones, highest minus lowest) those readings must agree. */
  snapAgree: number;
}

/** Picked by scripts/simulate.ts; results in docs/tuner-simulation.md. */
export const SMOOTHER_TUNING: SmootherTuning = {
  blend: "midquantile",
  snap: true,
  snapJump: 0.6,
  snapConfirm: 4,
  snapAgree: 0.25,
};

/**
 * Blends the last `size` readings, in note space, so vibrato, a consonant or an
 * octave slip doesn't throw the needle around. A held note gets the full
 * window; a real move to a new note is spotted after a few agreeing readings
 * and the window restarts there, so a big window stays calm without lagging.
 */
export class Smoother {
  private values: number[] = [];
  private pending: number[] = [];
  readonly tuning: SmootherTuning;

  constructor(
    public size = 15,
    tuning: Partial<SmootherTuning> = {},
  ) {
    this.tuning = { ...SMOOTHER_TUNING, ...tuning };
  }

  get holding(): boolean {
    return this.values.length > 0;
  }

  /** The blended reading right now, as a fractional MIDI note. */
  center(): number {
    const v = this.values;
    if (!v.length) return NaN;
    const blend = this.tuning.blend;
    if (blend === "mean") return v.reduce((a, b) => a + b, 0) / v.length;
    if (blend === "hann") {
      // Weighted toward the middle of the window: a gentler filter than a
      // flat average, with much less ripple left over from vibrato.
      let sum = 0;
      let w = 0;
      for (let k = 0; k < v.length; k++) {
        const wk = Math.sin((Math.PI * (k + 0.5)) / v.length) ** 2;
        sum += wk * v[k];
        w += wk;
      }
      return sum / w;
    }
    const sorted = [...v].sort((a, b) => a - b);
    if (this.tuning.blend === "median") {
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }
    if (blend === "midrange") return (sorted[0] + sorted[sorted.length - 1]) / 2;
    if (blend === "midquantile") {
      // Halfway between the 15% and 85% marks: the middle of the vibrato's
      // swing, whatever point of the cycle the window happens to start on.
      const q = (f: number) => sorted[Math.min(sorted.length - 1, Math.round(f * (sorted.length - 1)))];
      return (q(0.15) + q(0.85)) / 2;
    }
    // Trimmed mean: drop the top and bottom quarter, average the middle.
    // Shrugs off stray readings like a median, but glides instead of stepping.
    const cut = Math.floor(sorted.length / 4);
    const mid = sorted.slice(cut, sorted.length - cut);
    return mid.reduce((a, b) => a + b, 0) / mid.length;
  }

  /** Add a reading (fractional MIDI note) and get the blended one back. */
  pushMidi(m: number): number {
    const t = this.tuning;
    if (t.snap && this.values.length) {
      if (Math.abs(m - this.center()) > t.snapJump) {
        this.pending.push(m);
        if (this.pending.length > t.snapConfirm) this.pending.shift();
        if (this.pending.length >= t.snapConfirm && spread(this.pending) <= t.snapAgree) {
          this.values = this.pending;
          this.pending = [];
        }
        return this.center();
      }
      this.pending = [];
    }
    this.values.push(m);
    while (this.values.length > Math.max(1, Math.round(this.size))) this.values.shift();
    return this.center();
  }

  push(freq: number, a4 = 440): number {
    return midiToFreq(this.pushMidi(freqToMidi(freq, a4)), a4);
  }

  reset(): void {
    this.values = [];
    this.pending = [];
  }
}

function spread(v: number[]): number {
  return Math.max(...v) - Math.min(...v);
}
