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
import { levelDb, readPitch, Smoother, type Reading } from "./pitch";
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

export type AnalysisSettings = Pick<Settings, "a4" | "smoothing" | "minLevelDb" | "clarity">;

export class PitchAnalyser {
  private readonly detector: PitchDetector<Float32Array>;
  private readonly smoother = new Smoother(5);
  private misses = 0;

  constructor(
    public settings: AnalysisSettings,
    readonly size = FFT_SIZE,
  ) {
    this.detector = PitchDetector.forFloat32Array(size);
  }

  reset(): void {
    this.smoother.reset();
    this.misses = 0;
  }

  analyse(buf: Float32Array, sampleRate: number): Frame {
    const s = this.settings;
    this.smoother.size = Math.round(s.smoothing);
    const level = levelDb(buf);
    let reading: Reading | null = null;
    if (level >= s.minLevelDb) {
      const [pitch, clarity] = this.detector.findPitch(buf, sampleRate);
      if (clarity >= s.clarity && pitch >= MIN_HZ && pitch <= MAX_HZ) {
        reading = readPitch(this.smoother.push(pitch, s.a4), s.a4);
      }
    }
    if (reading) this.misses = 0;
    else if (++this.misses > RESET_AFTER) this.smoother.reset();
    return { reading, level };
  }
}
