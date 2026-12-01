// Playback clock and note lookup for the warmup player.
// Positions are in the MIDI file's own seconds (its original tempo).
// rate = chosen BPM / original BPM, so rate 0.5 plays at half speed.
// Pure logic, no audio, so it's unit tested directly.

export interface NoteEvent {
  /** Start, in seconds at the file's original tempo. */
  time: number;
  duration: number;
  midi: number;
  velocity: number;
}

export class Clock {
  private anchorPos = 0;
  private anchorTime = 0;
  rate = 1;
  playing = false;

  /** Song position at audio time `now`. */
  position(now: number): number {
    return this.playing ? this.anchorPos + (now - this.anchorTime) * this.rate : this.anchorPos;
  }

  /** Audio time at which song position `pos` will be reached. */
  toAudioTime(pos: number): number {
    return this.anchorTime + (pos - this.anchorPos) / this.rate;
  }

  play(now: number): void {
    if (this.playing) return;
    this.anchorTime = now;
    this.playing = true;
  }

  pause(now: number): void {
    if (!this.playing) return;
    this.anchorPos = Math.max(0, this.position(now));
    this.anchorTime = now;
    this.playing = false;
  }

  seek(pos: number, now: number): void {
    this.anchorPos = Math.max(0, pos);
    this.anchorTime = now;
  }

  /** Change speed without jumping: re-anchor at the current position. */
  setRate(rate: number, now: number): void {
    if (!(rate > 0)) throw new Error("rate must be positive");
    this.anchorPos = this.position(now);
    this.anchorTime = now;
    this.rate = rate;
  }
}

/** Index of the first note starting at or after `pos` (notes sorted by time). */
export function firstIndexAtOrAfter(notes: NoteEvent[], pos: number): number {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].time < pos) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Notes that start in [from, to). */
export function notesBetween(notes: NoteEvent[], from: number, to: number): NoteEvent[] {
  const out: NoteEvent[] = [];
  for (let i = firstIndexAtOrAfter(notes, from); i < notes.length && notes[i].time < to; i++) {
    out.push(notes[i]);
  }
  return out;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** "1:05" style time. */
export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds + 1e-6));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
