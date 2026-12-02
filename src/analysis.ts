// One frame of mic audio in, one note reading (or none) out.
// No browser APIs here, so it's unit tested with synthetic voices.
//
// Why not just take the biggest peak of a Fourier transform? A sung note's
// loudest frequency is often a harmonic (an octave or a fifth up), so the
// biggest FFT bin lies about which note you're singing. pitchy uses the
// McLeod Pitch Method instead: it finds the waveform's repeating period with
// an autocorrelation (computed with FFTs), which is the fundamental, the
// note you're actually singing.
import { PitchDetector } from "pitchy";
import {
  freqToMidi,
  levelDb,
  midiToFreq,
  readPitch,
  Smoother,
  SMOOTHER_TUNING,
  type Reading,
  type SmootherTuning,
} from "./pitch";
import type { Settings } from "./settings";

export const FFT_SIZE = 2048; // about 43 ms at 48 kHz: long enough for a low bass note
export const MIN_HZ = 55; // A1
export const MAX_HZ = 1600; // past a soprano's top notes
/** Silent frames in a row before a new note stops blending with the last. */
const RESET_AFTER = 8;

export interface Frame {
  reading: Reading | null;
  /** Input level in dB (full scale = 0). */
  level: number;
}

export type AnalysisSettings = Pick<Settings, "a4" | "smoothing" | "minLevelDb">;

export interface AnalysisTuning extends SmootherTuning {
  /** Detector confidence (0 to 1) needed before a brand-new note shows. */
  clarityStart: number;
  /** Lower confidence accepted while a note is showing and the reading stays near it. */
  clarityHold: number;
}

/**
 * Not a setting: there's one best answer, so the singer never has to find it.
 *
 * Picked on real singers (scripts/realvoice.ts: 40 vocadito recordings, clean
 * and quiet-with-room-noise). A plain median with one 0.9 confidence bar beat
 * every snapping and two-level-confidence variant. The 0.95 bar the synthetic
 * simulation chose read only 57% of quiet phone singing against 68% here, so
 * the needle kept dropping out. The snapping smoother stays available for
 * experiments but is off.
 */
export const ANALYSIS_TUNING: AnalysisTuning = {
  ...SMOOTHER_TUNING,
  blend: "median",
  snap: false,
  clarityStart: 0.9,
  clarityHold: 0.9,
};

export class PitchAnalyser {
  private readonly detector: PitchDetector<Float32Array>;
  private readonly smoother: Smoother;
  private misses = 0;
  readonly tuning: AnalysisTuning;

  constructor(
    public settings: AnalysisSettings,
    readonly size = FFT_SIZE,
    tuning: Partial<AnalysisTuning> = {},
  ) {
    this.tuning = { ...ANALYSIS_TUNING, ...tuning };
    this.smoother = new Smoother(settings.smoothing, this.tuning);
    this.detector = PitchDetector.forFloat32Array(size);
  }

  reset(): void {
    this.smoother.reset();
    this.misses = 0;
  }

  /** Raw detector output for one buffer: [Hz, clarity 0 to 1, level dB]. */
  detect(buf: Float32Array, sampleRate: number): [number, number, number] {
    const level = levelDb(buf);
    if (level < this.settings.minLevelDb) return [0, 0, level];
    const [pitch, clarity] = this.detector.findPitch(buf, sampleRate);
    return [pitch, clarity, level];
  }

  analyse(buf: Float32Array, sampleRate: number): Frame {
    const [pitch, clarity, level] = this.detect(buf, sampleRate);
    return this.take(pitch, clarity, level);
  }

  /** Everything after the detector, split out so the simulation can replay it. */
  take(pitch: number, clarity: number, level: number): Frame {
    const s = this.settings;
    const t = this.tuning;
    this.smoother.size = Math.round(s.smoothing);
    let reading: Reading | null = null;
    if (level >= s.minLevelDb && pitch >= MIN_HZ && pitch <= MAX_HZ) {
      const m = freqToMidi(pitch, s.a4);
      // Once a note is showing, a slightly breathier reading of that same note
      // still counts; a new note has to be clear before it appears.
      const near = this.smoother.holding && Math.abs(m - this.smoother.center()) <= t.snapJump;
      if (clarity >= (near ? t.clarityHold : t.clarityStart)) {
        reading = readPitch(midiToFreq(this.smoother.pushMidi(m), s.a4), s.a4);
      }
    }
    if (reading) this.misses = 0;
    else if (++this.misses > RESET_AFTER) this.smoother.reset();
    return { reading, level };
  }
}
