import { describe, expect, it } from "vitest";
import { Midi } from "@tonejs/midi";
import { parseWarmup, warmupNameFromFile } from "../src/warmup";
import { Clock, formatTime, notesBetween } from "../src/transport";
import { loadSettings, saveSettings, DEFAULTS, STORAGE_KEY } from "../src/settings";

function midiFile(opts: { bpm?: number; drums?: boolean; melody?: boolean } = {}): Uint8Array {
  const m = new Midi();
  if (opts.bpm) m.header.setTempo(opts.bpm);
  if (opts.melody !== false) {
    const t = m.addTrack();
    t.channel = 0;
    [60, 62, 64].forEach((n, i) => t.addNote({ midi: n, time: i * 0.5, duration: 0.4 }));
  }
  if (opts.drums) {
    const d = m.addTrack();
    d.channel = 9;
    [36, 38, 42].forEach((n, i) => d.addNote({ midi: n, time: i * 0.25, duration: 0.1 }));
  }
  return m.toArray();
}

describe("parseWarmup", () => {
  it("reads notes, length and tempo", () => {
    const w = parseWarmup(midiFile({ bpm: 90 }), "Scale");
    expect(w.notes.map((n) => n.midi)).toEqual([60, 62, 64]);
    expect(w.bpm).toBe(90);
    expect(w.duration).toBeCloseTo(1.4, 2);
  });

  it("falls back to 120 BPM when the file has no tempo", () => {
    expect(parseWarmup(midiFile(), "x").bpm).toBe(120);
  });

  it("leaves drums out of a song with a melody", () => {
    const w = parseWarmup(midiFile({ drums: true }), "x");
    expect(w.notes.map((n) => n.midi)).toEqual([60, 62, 64]);
  });

  it("keeps drums when that's all there is", () => {
    expect(parseWarmup(midiFile({ drums: true, melody: false }), "x").notes).toHaveLength(3);
  });

  it("says plainly when a file isn't MIDI", () => {
    expect(() => parseWarmup(new TextEncoder().encode("not midi at all"), "x")).toThrow(/MIDI/);
  });

  it("tidies file names for the menu", () => {
    expect(warmupNameFromFile("lip_trill_scale.MID")).toBe("lip trill scale");
    expect(warmupNameFromFile(".mid")).toBe("Untitled exercise");
  });
});

describe("Clock", () => {
  it("runs at the chosen tempo and changes speed without jumping", () => {
    const c = new Clock();
    c.play(10);
    expect(c.position(12)).toBeCloseTo(2, 9);
    c.setRate(0.5, 12); // half speed from here
    expect(c.position(12)).toBeCloseTo(2, 9);
    expect(c.position(14)).toBeCloseTo(3, 9);
    expect(c.toAudioTime(4)).toBeCloseTo(16, 9);
  });

  it("holds still while paused and seeks anywhere", () => {
    const c = new Clock();
    c.play(0);
    c.pause(3);
    expect(c.position(100)).toBeCloseTo(3, 9);
    c.seek(42, 100);
    expect(c.position(200)).toBe(42);
    c.seek(-5, 200);
    expect(c.position(200)).toBe(0);
  });

  it("finds the notes in a window", () => {
    const notes = [0, 0.5, 1, 1.5].map((time, i) => ({ time, duration: 0.4, midi: 60 + i, velocity: 1 }));
    expect(notesBetween(notes, 0.5, 1.5).map((n) => n.midi)).toEqual([61, 62]);
  });

  it("formats times", () => {
    expect(formatTime(65.9)).toBe("1:05");
    expect(formatTime(-1)).toBe("0:00");
  });
});

describe("settings", () => {
  it("fixes anything missing, broken or out of range", () => {
    const store = { getItem: () => JSON.stringify({ rev: 2, a4: 9999, tolerance: "7", smoothing: 2.6, minLevelDb: null }) };
    const s = loadSettings(store);
    expect(s.a4).toBe(466); // top of the 415-466 Hz range
    expect(s.tolerance).toBe(7);
    expect(s.smoothing).toBe(3);
    expect(s.minLevelDb).toBe(DEFAULTS.minLevelDb);
    expect(s.instrument).toBe("piano");
    expect(loadSettings({ getItem: () => "{not json" })).toEqual(DEFAULTS);
  });

  it("moves older saves to the new smoothness default and keeps the rest", () => {
    const old = { getItem: () => JSON.stringify({ a4: 442, smoothing: 5, clarity: 0.8 }) };
    const s = loadSettings(old);
    expect(s.smoothing).toBe(15);
    expect(s.a4).toBe(442);
    expect("clarity" in s).toBe(false);
  });

  it("defaults to 15 readings of smoothness", () => {
    expect(DEFAULTS.smoothing).toBe(15);
  });

  it("round-trips through storage", () => {
    let saved = "";
    saveSettings({ ...DEFAULTS, volume: 0.3, instrument: "cello" }, { setItem: (k, v) => k === STORAGE_KEY && (saved = v) });
    const s = loadSettings({ getItem: () => saved });
    expect(s.volume).toBe(0.3);
    expect(s.instrument).toBe("cello");
  });
});
