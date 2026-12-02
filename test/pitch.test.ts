import { describe, expect, it } from "vitest";
import { freqToMidi, inTune, levelDb, midiToFreq, noteName, prettyName, readPitch, Smoother } from "../src/pitch";

describe("note math", () => {
  it("puts A4 at 440 Hz and middle C at C4", () => {
    expect(freqToMidi(440)).toBeCloseTo(69, 6);
    expect(noteName(60)).toBe("C4");
    expect(noteName(69)).toBe("A4");
    expect(midiToFreq(57)).toBeCloseTo(220, 6);
  });

  it("respects a different A4", () => {
    expect(freqToMidi(442, 442)).toBeCloseTo(69, 6);
    expect(readPitch(440, 442).cents).toBeCloseTo(-7.85, 1);
  });

  it("reads cents sharp and flat", () => {
    const sharp = readPitch(440 * Math.pow(2, 12 / 1200));
    expect(sharp.name).toBe("A4");
    expect(sharp.cents).toBeCloseTo(12, 6);
    const flat = readPitch(440 * Math.pow(2, -30 / 1200));
    expect(flat.name).toBe("A4");
    expect(flat.cents).toBeCloseTo(-30, 6);
    // Past the halfway mark it's the next note, flat.
    const over = readPitch(440 * Math.pow(2, 60 / 1200));
    expect(over.name).toBe("A#4");
    expect(over.cents).toBeCloseTo(-40, 6);
  });

  it("judges in tune against the tolerance", () => {
    expect(inTune(9.9, 10)).toBe(true);
    expect(inTune(-10.1, 10)).toBe(false);
  });

  it("prints sharps as the music sign", () => {
    expect(prettyName("C#4")).toBe("C\u266F4");
  });

  it("measures level in dB", () => {
    const full = new Float32Array(1024).fill(1);
    expect(levelDb(full)).toBeCloseTo(0, 6);
    expect(levelDb(new Float32Array(1024))).toBe(-Infinity);
  });
});

describe("Smoother", () => {
  const plain = { snap: false, blend: "median" as const };

  it("ignores one stray octave jump", () => {
    const s = new Smoother(5);
    s.push(220);
    s.push(220);
    expect(s.push(440)).toBeCloseTo(220, 6);
  });

  it("with snapping off, follows a note change once most readings agree", () => {
    const s = new Smoother(3, plain);
    s.push(220);
    s.push(330);
    expect(s.push(330)).toBeCloseTo(330, 6);
  });

  it("jumps to a new note after a few agreeing readings, even with a big window", () => {
    const s = new Smoother(15);
    for (let k = 0; k < 15; k++) s.push(220);
    const confirm = s.tuning.snapConfirm;
    for (let k = 0; k < confirm - 1; k++) expect(s.push(330)).toBeCloseTo(220, 6);
    expect(s.push(330)).toBeCloseTo(330, 6);
  });

  it("doesn't jump for readings that disagree with each other", () => {
    const s = new Smoother(15);
    for (let k = 0; k < 15; k++) s.push(220);
    for (const f of [330, 440, 300, 500, 262, 392]) expect(s.push(f)).toBeCloseTo(220, 6);
  });

  it("blends a held note's wobble to its middle", () => {
    const s = new Smoother(15);
    let out = 0;
    // 30 cents of wobble either side of A3
    for (let k = 0; k < 15; k++) out = s.pushMidi(57 + 0.3 * Math.sin((2 * Math.PI * k) / 15));
    expect(Math.abs(out - 57)).toBeLessThan(0.02);
  });
});
