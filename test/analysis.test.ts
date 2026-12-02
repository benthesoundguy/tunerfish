// The tuner's core, fed synthetic voices instead of a microphone.
import { describe, expect, it } from "vitest";
import { ANALYSIS_TUNING, PitchAnalyser, FFT_SIZE } from "../src/analysis";
import { DEFAULTS } from "../src/settings";

const RATE = 48000;

/** A voice-like tone: the second harmonic louder than the fundamental. */
function voice(freq: number, amp = 0.3, harmonics = [0.6, 1, 0.5, 0.3, 0.15], offset = 0): Float32Array {
  const buf = new Float32Array(FFT_SIZE);
  for (let i = 0; i < buf.length; i++) {
    const t = (i + offset) / RATE;
    let v = 0;
    harmonics.forEach((a, h) => (v += a * Math.sin(2 * Math.PI * freq * (h + 1) * t)));
    buf[i] = (amp * v) / harmonics.reduce((x, y) => x + y, 0);
  }
  return buf;
}

function analyser(overrides: Partial<typeof DEFAULTS> = {}) {
  return new PitchAnalyser({ ...DEFAULTS, smoothing: 1, ...overrides });
}

describe("PitchAnalyser", () => {
  it("uses the setup that scored best on real singers", () => {
    // scripts/realvoice.ts: the stricter 0.95 bar made the needle drop out on quiet phone singing.
    expect(ANALYSIS_TUNING).toMatchObject({ blend: "median", snap: false, clarityStart: 0.9, clarityHold: 0.9 });
  });

  it("finds the note being sung, not its loudest harmonic", () => {
    const r = analyser().analyse(voice(220), RATE).reading;
    expect(r?.name).toBe("A3");
    expect(Math.abs(r!.cents)).toBeLessThan(2);
  });

  it("hears a few cents sharp", () => {
    const r = analyser().analyse(voice(220 * Math.pow(2, 8 / 1200)), RATE).reading;
    expect(r?.name).toBe("A3");
    expect(r!.cents).toBeGreaterThan(6);
    expect(r!.cents).toBeLessThan(10);
  });

  it("reads across a singer's range", () => {
    // E2 (low bass) to C6 (soprano high C)
    for (const [freq, name] of [
      [82.41, "E2"],
      [130.81, "C3"],
      [261.63, "C4"],
      [523.25, "C5"],
      [1046.5, "C6"],
    ] as const) {
      expect(analyser().analyse(voice(freq), RATE).reading?.name, name).toBe(name);
    }
  });

  it("stays quiet in silence and below the level gate", () => {
    const a = analyser();
    expect(a.analyse(new Float32Array(FFT_SIZE), RATE).reading).toBeNull();
    // about -66 dB: under the default -50 dB gate
    expect(a.analyse(voice(220, 0.0007), RATE).reading).toBeNull();
    // the same quiet note reads once the gate is lowered
    expect(analyser({ minLevelDb: -80 }).analyse(voice(220, 0.0007), RATE).reading?.name).toBe("A3");
  });

  it("rejects noise", () => {
    let seed = 1;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    const noise = new Float32Array(FFT_SIZE).map(() => rand() * 0.3);
    expect(analyser().analyse(noise, RATE).reading).toBeNull();
  });

  it("smooths over a stray frame", () => {
    const a = analyser({ smoothing: 5 });
    for (let k = 0; k < 4; k++) a.analyse(voice(220, 0.3, undefined, k * FFT_SIZE), RATE);
    // one frame an octave up (a crack) doesn't flip the reading
    expect(a.analyse(voice(440), RATE).reading?.name).toBe("A3");
  });
});
