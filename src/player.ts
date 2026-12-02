// The warmup player: schedules a parsed MIDI warmup on the chosen instrument,
// with a tempo you can change and a position you can move, mid-play.
import * as Tone from "tone";
import { playable } from "./transpose";
import { Clock, clamp, notesBetween } from "./transport";
import { midiToFreq } from "./pitch";
import type { LoadedInstrument, Voice } from "./instruments";
import type { Warmup } from "./warmup";

/** How far ahead (audio seconds) notes are handed to the audio engine. */
const LOOKAHEAD = 0.12;
const TICK_MS = 25;
/** Let the last note ring this long (song seconds) before calling it ended. */
const END_TAIL = 0.6;

export const MIN_BPM = 20;
export const MAX_BPM = 300;

interface Segment {
  voice: Voice;
  gate: Tone.Gain;
}

export class Player {
  private clock = new Clock();
  private warmup: Warmup | null = null;
  private instrument: LoadedInstrument | null = null;
  private segment: Segment | null = null;
  private timer: number | undefined;
  private scheduledTo = 0;
  private readonly out = new Tone.Volume(0).toDestination();
  /** Reference pitch for A4, so warmups match the tuner. */
  a4 = 440;
  /** Key shift in half steps, applied to every note as it is scheduled. */
  shift = 0;
  onEnded: (() => void) | null = null;

  get loaded(): Warmup | null {
    return this.warmup;
  }

  get playing(): boolean {
    return this.clock.playing;
  }

  get duration(): number {
    return this.warmup?.duration ?? 0;
  }

  /** Current position in the warmup, in seconds at its original tempo. */
  get position(): number {
    return clamp(this.clock.position(Tone.now()), 0, this.duration);
  }

  /** Playback position scaled to real seconds at the chosen tempo. */
  get originalBpm(): number {
    return this.warmup?.bpm ?? 120;
  }

  get bpm(): number {
    return this.originalBpm * this.clock.rate;
  }

  /** 0 to 1. */
  setVolume(v: number): void {
    const g = clamp(v, 0, 1);
    this.out.volume.rampTo(g <= 0.001 ? -Infinity : 20 * Math.log10(g), 0.05);
  }

  load(w: Warmup, bpm?: number): void {
    this.stopSegment(Tone.now());
    this.stopTimer();
    this.clock = new Clock();
    this.warmup = w;
    if (bpm) this.clock.setRate(clamp(bpm, MIN_BPM, MAX_BPM) / w.bpm, Tone.now());
  }

  setInstrument(inst: LoadedInstrument): void {
    const wasPlaying = this.playing;
    if (wasPlaying) this.pause();
    this.instrument = inst;
    if (wasPlaying) this.play();
  }

  setBpm(bpm: number): void {
    if (!this.warmup) return;
    this.clock.setRate(clamp(bpm, MIN_BPM, MAX_BPM) / this.warmup.bpm, Tone.now());
  }

  /** Must be called from a tap (browsers only start audio on a user gesture). */
  play(): void {
    if (!this.warmup || !this.instrument || this.playing) return;
    void Tone.start();
    const now = Tone.now();
    if (this.clock.position(now) >= this.duration) this.clock.seek(0, now);
    this.startSegment();
    this.scheduledTo = this.clock.position(now);
    // A short pre-roll keeps the first note from being clipped.
    this.clock.play(now + 0.05);
    this.timer = window.setInterval(() => this.tick(), TICK_MS);
    this.tick();
  }

  pause(): void {
    if (!this.playing) return;
    const now = Tone.now();
    this.stopTimer();
    this.clock.pause(now);
    this.stopSegment(now);
  }

  /** Jump to `pos` seconds (original tempo). Keeps playing if it was. */
  seek(pos: number): void {
    if (!this.warmup) return;
    const wasPlaying = this.playing;
    if (wasPlaying) this.pause();
    this.clock.seek(clamp(pos, 0, this.duration), Tone.now());
    if (wasPlaying) this.play();
  }

  /** Move by `delta` seconds of real time at the current tempo. */
  nudge(delta: number): void {
    this.seek(this.position + delta * this.clock.rate);
  }

  private tick(): void {
    const w = this.warmup;
    const seg = this.segment;
    if (!w || !seg) return;
    const now = Tone.now();
    const horizon = this.clock.position(now + LOOKAHEAD);
    if (horizon > this.scheduledTo) {
      for (const n of notesBetween(w.notes, this.scheduledTo, horizon)) {
        const t = Math.max(now, this.clock.toAudioTime(n.time));
        const midi = n.midi + this.shift;
        if (!playable(midi)) continue;
        try {
          seg.voice.triggerAttackRelease(midiToFreq(midi, this.a4), n.duration / this.clock.rate, t, n.velocity);
        } catch (err) {
          // One unplayable note must never stop the exercise.
          console.warn("skipped a note", midi, err);
        }
      }
      this.scheduledTo = horizon;
    }
    if (this.clock.position(now) >= w.duration + END_TAIL) {
      this.pause();
      this.clock.seek(0, Tone.now());
      this.onEnded?.();
    }
  }

  private startSegment(): void {
    if (!this.instrument) return;
    const gate = new Tone.Gain(1).connect(this.out);
    const voice = this.instrument.make();
    voice.connect(gate);
    this.segment = { voice, gate };
  }

  /** Fade out and throw away the current voice, cutting every note, even ones queued ahead. */
  private stopSegment(now: number): void {
    const seg = this.segment;
    if (!seg) return;
    this.segment = null;
    seg.gate.gain.cancelScheduledValues(now);
    seg.gate.gain.setValueAtTime(seg.gate.gain.getValueAtTime(now), now);
    seg.gate.gain.linearRampToValueAtTime(0, now + 0.03);
    window.setTimeout(() => {
      seg.voice.dispose();
      seg.gate.dispose();
    }, 400);
  }

  private stopTimer(): void {
    if (this.timer !== undefined) window.clearInterval(this.timer);
    this.timer = undefined;
  }
}
