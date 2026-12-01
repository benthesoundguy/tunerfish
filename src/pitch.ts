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

/**
 * Median of the last few readings, in note space, so one stray frame
 * (a consonant, an octave slip) doesn't throw the needle around.
 */
export class Smoother {
  private values: number[] = [];
  constructor(public size = 5) {}

  push(freq: number, a4 = 440): number {
    this.values.push(freqToMidi(freq, a4));
    while (this.values.length > Math.max(1, this.size)) this.values.shift();
    const sorted = [...this.values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    return midiToFreq(median, a4);
  }

  reset(): void {
    this.values = [];
  }
}
