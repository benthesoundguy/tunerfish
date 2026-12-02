import { describe, expect, it } from "vitest";
import { dragZone, zoneValue } from "../src/zone";

const r = { min: 1, max: 50, home: 10 };

describe("zoneValue", () => {
  it("clamps to the ends", () => {
    expect(zoneValue(-3, r)).toBe(1);
    expect(zoneValue(0, r)).toBe(1);
    expect(zoneValue(80, r)).toBe(50);
  });

  it("lands on whole cents", () => {
    expect(zoneValue(12.4, r)).toBe(12);
    expect(zoneValue(12.6, r)).toBe(13);
  });
});

describe("dragZone", () => {
  it("widens when the right edge moves right", () => {
    // Band at +-10 has its right edge at 60% of the meter.
    expect(dragZone(10, 0.6, 0.7, r)).toBe(20);
  });

  it("narrows when the right edge moves toward the centre", () => {
    expect(dragZone(10, 0.6, 0.55, r)).toBe(5);
  });

  it("widens when the left edge moves left", () => {
    expect(dragZone(10, 0.4, 0.25, r)).toBe(25);
  });

  it("narrows when the left edge moves toward the centre", () => {
    expect(dragZone(10, 0.4, 0.46, r)).toBe(4);
  });

  it("tracks the finger one cent per hundredth of the meter", () => {
    expect(dragZone(10, 0.6, 0.61, r)).toBe(11);
    expect(dragZone(10, 0.6, 0.6, r)).toBe(10);
  });

  it("stops at both ends", () => {
    expect(dragZone(10, 0.6, 1.4, r)).toBe(50);
    expect(dragZone(10, 0.6, 0.0, r)).toBe(1);
    expect(dragZone(10, 0.4, -0.9, r)).toBe(50);
    expect(dragZone(10, 0.4, 1.0, r)).toBe(1);
  });

  it("uses the side it is given, for a drag that starts on the centre line", () => {
    expect(dragZone(10, 0.5, 0.45, r, -1)).toBe(15);
    expect(dragZone(10, 0.5, 0.55, r, 1)).toBe(15);
    expect(dragZone(10, 0.5, 0.45, r, 1)).toBe(5);
  });

  it("keeps the side it started on, even past the centre", () => {
    // Started right of centre, so sliding left keeps narrowing to the minimum.
    expect(dragZone(10, 0.6, 0.3, r)).toBe(1);
  });
});
