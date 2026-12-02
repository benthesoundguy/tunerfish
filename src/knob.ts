// A console-style rotary knob for the front screen, built for thumbs.
//
// It looks like the LED-ring encoders on a digital mixing desk: a ring of
// segments lit up to the value, a cap with a pointer, the number in the middle
// and a short name in the gap at the bottom. The segment for the default value
// has a small dot beside it, which lights up when you're on it.
//
// Drag up or right to turn it up, down or left to turn it down, the way knobs
// work in audio apps, so a thumb never has to trace the circle. The default has
// a soft catch on the way past, a double tap jumps back to it, a tap shows what
// the knob is, and arrow keys and a mouse wheel work too. While it moves, a
// readout floats beside it so the thumb doesn't hide the value. Phones that let
// web pages vibrate (Android) tick once per step; iPhones don't allow it.

const SVG_NS = "http://www.w3.org/2000/svg";
const SWEEP = 270; // degrees of travel, from 7:30 round to 4:30
const PX_PER_STEP = 9; // drag distance for one step
const CATCH = 0.9; // the default holds within this many steps either side
const DOUBLE_TAP_MS = 350;
const POP_LINGER_MS = 1100;

export interface KnobRange {
  min: number;
  max: number;
  step: number;
  /** The default. Marked on the ring, with a soft catch. */
  home: number;
}

/** Where a turn lands: clamped, on a step, and held at the default inside its catch. */
export function knobValue(raw: number, r: KnobRange): number {
  const v = Math.min(r.max, Math.max(r.min, raw));
  if (Math.abs(v - r.home) <= CATCH * r.step) return r.home;
  const stepped = r.min + Math.round((v - r.min) / r.step) * r.step;
  return Math.min(r.max, Math.max(r.min, stepped));
}

export interface KnobOptions extends KnobRange {
  value: number;
  /** Short name printed on the knob, e.g. "Smooth". */
  label: string;
  /** Full name, for the readout and screen readers. */
  name: string;
  /** Readout lines for a value: the main one and a small note under it. */
  describe: (v: number) => [string, string];
  /** Called on every change the user makes. */
  onInput: (v: number) => void;
}

let uid = 0;

function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

/** A point on the dial, `angle` in degrees clockwise from straight up. */
function at(angle: number, r: number): [number, number] {
  const a = (angle * Math.PI) / 180;
  return [50 + r * Math.sin(a), 50 - r * Math.cos(a)];
}

function arc(a0: number, a1: number, r: number): string {
  const [x0, y0] = at(a0, r);
  const [x1, y1] = at(a1, r);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

export class Knob {
  private value: number;
  private readonly segs: SVGPathElement[] = [];
  private readonly pointer: SVGGElement;
  private readonly num: SVGTextElement;
  private readonly pop: HTMLDivElement;
  private readonly popMain: HTMLElement;
  private readonly popSub: HTMLElement;
  private drag: { id: number; x: number; y: number; from: number; moved: boolean } | null = null;
  private lastTap = 0;
  private popTimer = 0;

  constructor(
    private readonly host: HTMLElement,
    private readonly o: KnobOptions,
  ) {
    this.value = knobValue(o.value, o);
    host.classList.add("knob");
    host.tabIndex = 0;
    host.setAttribute("role", "slider");
    host.setAttribute("aria-label", o.name);
    host.setAttribute("aria-valuemin", String(o.min));
    host.setAttribute("aria-valuemax", String(o.max));

    const id = `knob${++uid}`;
    const face = el("svg", { viewBox: "0 0 100 100", class: "knob-face", "aria-hidden": "true" });
    const defs = el("defs");
    const grad = el("radialGradient", { id: `${id}-cap`, cx: "38%", cy: "28%", r: "78%" });
    for (const [offset, color] of [
      ["0%", "#4d5465"],
      ["55%", "#2b2f3a"],
      ["100%", "#191c23"],
    ]) {
      grad.append(el("stop", { offset, "stop-color": color }));
    }
    const glow = el("filter", { id: `${id}-glow`, x: "-20%", y: "-20%", width: "140%", height: "140%" });
    glow.append(el("feGaussianBlur", { stdDeviation: 1.3, result: "blur" }));
    const merge = el("feMerge");
    merge.append(el("feMergeNode", { in: "blur" }), el("feMergeNode", { in: "SourceGraphic" }));
    glow.append(merge);
    defs.append(grad, glow);
    face.append(defs);

    // The LED ring: one segment per step, shading from cyan (quick) to
    // indigo (smooth).
    const ring = el("g", { class: "knob-ring", filter: `url(#${id}-glow)` });
    const n = Math.round((o.max - o.min) / o.step) + 1;
    const each = SWEEP / n;
    for (let i = 0; i < n; i++) {
      const a0 = -SWEEP / 2 + i * each + 1.1;
      const seg = el("path", { d: arc(a0, a0 + each - 2.2, 43), class: "seg" });
      const t = n === 1 ? 1 : i / (n - 1);
      seg.style.setProperty("--lit", `hsl(${(194 + 60 * t).toFixed(0)} 100% ${(62 + 6 * t).toFixed(0)}%)`);
      ring.append(seg);
      this.segs.push(seg);
    }
    const [hx, hy] = at(this.angleOf(o.home), 49.5);
    ring.append(el("circle", { cx: hx.toFixed(2), cy: hy.toFixed(2), r: 1.7, class: "knob-home" }));
    face.append(ring);

    face.append(el("circle", { cx: 50, cy: 53, r: 34, class: "knob-shadow" }));
    face.append(el("circle", { cx: 50, cy: 50, r: 33, class: "knob-cap", fill: `url(#${id}-cap)` }));
    face.append(el("circle", { cx: 50, cy: 50, r: 27, class: "knob-dish" }));
    this.pointer = el("g");
    this.pointer.append(el("line", { x1: 50, y1: 21.5, x2: 50, y2: 28, class: "knob-pointer" }));
    face.append(this.pointer);
    this.num = el("text", { x: 50, y: 51, class: "knob-num" });
    face.append(this.num);
    const label = el("text", { x: 50, y: 96, class: "knob-label" });
    label.textContent = o.label.toUpperCase();
    face.append(label);
    host.append(face);

    this.pop = document.createElement("div");
    this.pop.className = "knob-pop";
    this.pop.setAttribute("aria-hidden", "true");
    const popName = document.createElement("small");
    popName.textContent = o.name;
    this.popMain = document.createElement("b");
    this.popSub = document.createElement("span");
    this.pop.append(popName, this.popMain, this.popSub);
    host.append(this.pop);

    host.addEventListener("pointerdown", this.down);
    host.addEventListener("pointermove", this.move);
    host.addEventListener("pointerup", this.up);
    host.addEventListener("pointercancel", this.up);
    host.addEventListener("keydown", this.key);
    host.addEventListener("wheel", this.wheel, { passive: false });
    host.addEventListener("blur", () => this.hidePop(0));
    this.draw();
  }

  get current(): number {
    return this.value;
  }

  /** Set from code (a settings reset, say). Doesn't call onInput. */
  set(v: number): void {
    this.value = knobValue(v, this.o);
    this.draw();
  }

  private turnTo(v: number): void {
    const next = knobValue(v, this.o);
    if (next === this.value) return;
    this.value = next;
    this.draw();
    this.o.onInput(next);
    if ("vibrate" in navigator) navigator.vibrate(next === this.o.home ? 14 : 4);
  }

  private angleOf(v: number): number {
    const n = this.segs.length || Math.round((this.o.max - this.o.min) / this.o.step) + 1;
    const i = Math.round((v - this.o.min) / this.o.step);
    return -SWEEP / 2 + (i + 0.5) * (SWEEP / n);
  }

  private draw(): void {
    const lit = Math.round((this.value - this.o.min) / this.o.step);
    this.segs.forEach((s, i) => s.classList.toggle("on", i <= lit));
    this.pointer.setAttribute("transform", `rotate(${this.angleOf(this.value).toFixed(2)} 50 50)`);
    this.num.textContent = String(this.value);
    const [main, sub] = this.o.describe(this.value);
    this.popMain.textContent = main;
    this.popSub.textContent = sub;
    this.host.setAttribute("aria-valuenow", String(this.value));
    this.host.setAttribute("aria-valuetext", `${main}, ${sub}`);
    this.host.classList.toggle("at-home", this.value === this.o.home);
  }

  private showPop(): void {
    clearTimeout(this.popTimer);
    this.pop.classList.add("show");
  }

  private hidePop(ms: number): void {
    clearTimeout(this.popTimer);
    this.popTimer = window.setTimeout(() => {
      if (!this.drag) this.pop.classList.remove("show");
    }, ms);
  }

  private down = (e: PointerEvent): void => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    this.host.focus({ preventScroll: true });
    this.host.setPointerCapture(e.pointerId);
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, from: this.value, moved: false };
    this.host.classList.add("active");
  };

  private move = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.moved) {
      // A little slop so a tap doesn't nudge the value.
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
      d.moved = true;
      d.x = e.clientX;
      d.y = e.clientY;
      this.showPop();
      return;
    }
    const steps = (e.clientX - d.x - (e.clientY - d.y)) / PX_PER_STEP;
    this.turnTo(d.from + steps * this.o.step);
  };

  private up = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    this.host.classList.remove("active");
    if (e.type === "pointerup" && !d.moved) {
      const now = performance.now();
      if (now - this.lastTap < DOUBLE_TAP_MS) {
        this.turnTo(this.o.home);
        this.lastTap = 0;
      } else {
        this.lastTap = now;
      }
      this.showPop();
    }
    this.hidePop(POP_LINGER_MS);
  };

  private key = (e: KeyboardEvent): void => {
    const { step, min, max } = this.o;
    const by: Record<string, number> = {
      ArrowUp: step,
      ArrowRight: step,
      ArrowDown: -step,
      ArrowLeft: -step,
      PageUp: 5 * step,
      PageDown: -5 * step,
    };
    let v: number;
    if (e.key in by) v = this.value + by[e.key];
    else if (e.key === "Home") v = min;
    else if (e.key === "End") v = max;
    else return;
    e.preventDefault();
    this.turnTo(v);
    this.showPop();
    this.hidePop(POP_LINGER_MS);
  };

  private wheel = (e: WheelEvent): void => {
    if (e.deltaY === 0) return;
    e.preventDefault();
    this.turnTo(this.value + (e.deltaY < 0 ? 1 : -1) * this.o.step);
    this.showPop();
    this.hidePop(POP_LINGER_MS);
  };
}
