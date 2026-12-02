/**
 * Key shift for exercise playback: whole octaves plus half steps, each
 * limited either way. Pure, so it can be tested without audio.
 */

export const MAX_OCTAVES = 10;
export const MAX_HALF_STEPS = 24;

/** MIDI note numbers the app will play (C-1 to G9). Notes shifted past this are skipped. */
export const LOWEST_MIDI = 0;
export const HIGHEST_MIDI = 127;

export interface Shift {
  octaves: number;
  halfSteps: number;
}

export const NO_SHIFT: Shift = { octaves: 0, halfSteps: 0 };

function whole(v: unknown, max: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.round(v) : 0;
  return Math.min(max, Math.max(-max, n));
}

export function clampShift(s: Partial<Shift> | null | undefined): Shift {
  return { octaves: whole(s?.octaves, MAX_OCTAVES), halfSteps: whole(s?.halfSteps, MAX_HALF_STEPS) };
}

/** Total shift in half steps. */
export function semitones(s: Shift): number {
  return s.octaves * 12 + s.halfSteps;
}

export function isShifted(s: Shift): boolean {
  return s.octaves !== 0 || s.halfSteps !== 0;
}

export function playable(midi: number): boolean {
  return midi >= LOWEST_MIDI && midi <= HIGHEST_MIDI;
}

/** Lowest and highest note after the shift, and how many notes fall outside what can be played. */
export function shiftedRange(notes: readonly { midi: number }[], s: Shift): { low: number; high: number; skipped: number } | null {
  if (notes.length === 0) return null;
  const by = semitones(s);
  let low = Infinity;
  let high = -Infinity;
  let skipped = 0;
  for (const n of notes) {
    const m = n.midi + by;
    low = Math.min(low, m);
    high = Math.max(high, m);
    if (!playable(m)) skipped++;
  }
  return { low, high, skipped };
}

const STORAGE_KEY = "vocal-trainer.shift.v1";

export function loadShift(storage: Pick<Storage, "getItem"> | null = globalThis.localStorage ?? null): Shift {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    return raw ? clampShift(JSON.parse(raw) as Partial<Shift>) : { ...NO_SHIFT };
  } catch {
    return { ...NO_SHIFT };
  }
}

export function saveShift(s: Shift, storage: Pick<Storage, "setItem"> | null = globalThis.localStorage ?? null): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(clampShift(s)));
  } catch {
    // Private mode or full storage: the shift just won't survive a reload.
  }
}
