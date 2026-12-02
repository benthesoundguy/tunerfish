import { describe, expect, it } from "vitest";
import { knobValue } from "../src/knob";

const r = { min: 1, max: 30, step: 1, home: 15 };

describe("knobValue", () => {
  it("clamps to the ends", () => {
    expect(knobValue(-4, r)).toBe(1);
    expect(knobValue(99, r)).toBe(30);
  });

  it("lands on a step", () => {
    expect(knobValue(7.4, r)).toBe(7);
    expect(knobValue(7.6, r)).toBe(8);
  });

  it("holds at the default inside its catch", () => {
    expect(knobValue(14.2, r)).toBe(15);
    expect(knobValue(15.85, r)).toBe(15);
  });

  it("lets single steps pass the catch", () => {
    expect(knobValue(14, r)).toBe(14);
    expect(knobValue(16, r)).toBe(16);
  });
});
