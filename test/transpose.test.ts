import { describe, expect, it } from "vitest";
import { clampShift, isShifted, loadShift, MAX_HALF_STEPS, MAX_OCTAVES, saveShift, semitones, shiftedRange } from "../src/transpose";

describe("key shift", () => {
  it("allows 10 octaves and 24 half steps either way, no further", () => {
    expect(MAX_OCTAVES).toBe(10);
    expect(MAX_HALF_STEPS).toBe(24);
    expect(clampShift({ octaves: 11, halfSteps: 25 })).toEqual({ octaves: 10, halfSteps: 24 });
    expect(clampShift({ octaves: -11, halfSteps: -30 })).toEqual({ octaves: -10, halfSteps: -24 });
    expect(clampShift({ octaves: -10, halfSteps: 24 })).toEqual({ octaves: -10, halfSteps: 24 });
  });

  it("rounds to whole steps and treats junk as zero", () => {
    expect(clampShift({ octaves: 1.6, halfSteps: -2.4 })).toEqual({ octaves: 2, halfSteps: -2 });
    expect(clampShift({ octaves: NaN })).toEqual({ octaves: 0, halfSteps: 0 });
    expect(clampShift(null)).toEqual({ octaves: 0, halfSteps: 0 });
  });

  it("adds octaves and half steps into one shift", () => {
    expect(semitones({ octaves: 1, halfSteps: 2 })).toBe(14);
    expect(semitones({ octaves: -1, halfSteps: 3 })).toBe(-9);
    expect(isShifted({ octaves: 0, halfSteps: 0 })).toBe(false);
    expect(isShifted({ octaves: 0, halfSteps: -1 })).toBe(true);
  });

  it("reports the shifted range and notes past what can be played", () => {
    const notes = [{ midi: 60 }, { midi: 67 }, { midi: 64 }];
    expect(shiftedRange(notes, { octaves: 0, halfSteps: 2 })).toEqual({ low: 62, high: 69, skipped: 0 });
    expect(shiftedRange(notes, { octaves: 5, halfSteps: 0 })).toEqual({ low: 120, high: 127, skipped: 0 });
    expect(shiftedRange(notes, { octaves: 6, halfSteps: 0 })).toEqual({ low: 132, high: 139, skipped: 3 });
    expect(shiftedRange([], { octaves: 0, halfSteps: 0 })).toBeNull();
  });

  it("remembers the shift and survives bad saved data", () => {
    const box = new Map<string, string>();
    const store = { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v) };
    saveShift({ octaves: -1, halfSteps: 5 }, store);
    expect(loadShift(store)).toEqual({ octaves: -1, halfSteps: 5 });
    box.set("vocal-trainer.shift.v1", "{not json");
    expect(loadShift(store)).toEqual({ octaves: 0, halfSteps: 0 });
    box.set("vocal-trainer.shift.v1", JSON.stringify({ octaves: 40, halfSteps: -99 }));
    expect(loadShift(store)).toEqual({ octaves: 10, halfSteps: -24 });
  });
});
