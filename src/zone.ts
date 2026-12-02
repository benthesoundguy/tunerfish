// The in-tune band on the tuner meter, made draggable.
//
// The meter spans 50 cents flat to 50 cents sharp, and the green band in the
// middle is the in-tune range. Put a finger anywhere on the meter and slide
// sideways: away from the centre widens the band, toward it narrows it. The
// band's edge moves exactly with the finger, so grabbing the edge feels like
// pulling it. A tap shows what the band is (a little slop keeps a wobbly tap
// from nudging it), a double tap goes back to the default, and arrow keys work
// when it has focus. While it moves, a readout floats above the meter so the
// thumb doesn't hide the number. Vertical swipes still scroll the page.

const SLOP_PX = 6;
const DOUBLE_TAP_MS = 350;
const POP_LINGER_MS = 1100;
/** The meter's full width, in cents (50 flat to 50 sharp). */
export const METER_SPAN_CENTS = 100;

export interface ZoneRange {
  min: number;
  max: number;
  /** The default, for the double tap. */
  home: number;
}

/** Where the band lands: whole cents, inside its range. */
export function zoneValue(v: number, r: ZoneRange): number {
  return Math.min(r.max, Math.max(r.min, Math.round(v)));
}

/**
 * The band's half-width after a sideways drag.
 *
 * `from` is the half-width when the drag began. `startX` and `x` are where the
 * finger was then and is now, as a fraction of the meter's width (0 is the
 * left end, 1 the right). Moving away from the centre widens the band, toward
 * it narrows it, one cent per hundredth of the meter, so the edge tracks the
 * finger. The side is fixed when the drag begins: the half the finger went
 * down on, or `side` when given (1 right, -1 left).
 */
export function dragZone(from: number, startX: number, x: number, r: ZoneRange, side?: 1 | -1): number {
  const s = side ?? (startX >= 0.5 ? 1 : -1);
  return zoneValue(from + s * (x - startX) * METER_SPAN_CENTS, r);
}

export interface ZoneOptions extends ZoneRange {
  value: number;
  onInput: (v: number) => void;
}

interface Drag {
  id: number;
  x0: number;
  y0: number;
  left: number;
  width: number;
  from: number;
  startX: number;
  side: 1 | -1;
  moved: boolean;
}

export class ZoneBand {
  private value: number;
  private drag: Drag | null = null;
  private lastTap = 0;
  private popTimer = 0;
  private readonly pop: HTMLDivElement;
  private readonly popMain: HTMLElement;
  private readonly popSub: HTMLElement;

  constructor(
    private readonly meter: HTMLElement,
    private readonly band: HTMLElement,
    private readonly o: ZoneOptions,
  ) {
    this.value = zoneValue(o.value, o);
    meter.tabIndex = 0;
    meter.setAttribute("role", "slider");
    meter.setAttribute("aria-label", "In-tune range");
    meter.setAttribute("aria-valuemin", String(o.min));
    meter.setAttribute("aria-valuemax", String(o.max));

    // The meter clips its contents, so the readout sits on the wrapper.
    this.pop = document.createElement("div");
    this.pop.className = "zone-pop";
    this.pop.setAttribute("aria-hidden", "true");
    const name = document.createElement("small");
    name.textContent = "In-tune range";
    this.popMain = document.createElement("b");
    this.popSub = document.createElement("span");
    this.pop.append(name, this.popMain, this.popSub);
    (meter.parentElement ?? meter).append(this.pop);

    meter.addEventListener("pointerdown", this.down);
    meter.addEventListener("pointermove", this.move);
    meter.addEventListener("pointerup", this.up);
    meter.addEventListener("pointercancel", this.up);
    meter.addEventListener("keydown", this.key);
    meter.addEventListener("blur", () => this.hidePop(0));
    this.draw(false);
  }

  get current(): number {
    return this.value;
  }

  /** Set from code (the settings sheet, a reset). Doesn't call onInput. */
  set(v: number): void {
    this.value = zoneValue(v, this.o);
    this.draw(false);
  }

  private setTo(v: number): void {
    const next = zoneValue(v, this.o);
    if (next === this.value) return;
    this.value = next;
    this.draw(true);
    this.o.onInput(next);
    if ("vibrate" in navigator) navigator.vibrate(next === this.o.home ? 14 : 4);
  }

  private draw(adjusting: boolean): void {
    const half = this.value;
    this.band.style.left = `${50 - half}%`;
    this.band.style.width = `${half * 2}%`;
    this.popMain.textContent = `\u00b1${half} ${half === 1 ? "cent" : "cents"}`;
    if (adjusting) this.popSub.textContent = half === this.o.home ? "Default" : "Double-tap for default";
    this.meter.setAttribute("aria-valuenow", String(half));
    this.meter.setAttribute("aria-valuetext", `${half} cents either side`);
    this.meter.classList.toggle("at-home", half === this.o.home);
  }

  private showPop(): void {
    clearTimeout(this.popTimer);
    this.pop.classList.add("show");
  }

  private hidePop(ms: number): void {
    clearTimeout(this.popTimer);
    this.popTimer = window.setTimeout(() => {
      if (!this.drag?.moved) this.pop.classList.remove("show");
    }, ms);
  }

  private down = (e: PointerEvent): void => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    this.meter.focus({ preventScroll: true });
    const r = this.meter.getBoundingClientRect();
    const width = r.width || 1;
    this.drag = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      left: r.left,
      width,
      from: this.value,
      // Measured from where the finger went down, so the slop below isn't
      // lost and the edge stays under the finger.
      startX: (e.clientX - r.left) / width,
      side: 1,
      moved: false,
    };
  };

  private move = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    const x = (e.clientX - d.left) / d.width;
    if (!d.moved) {
      // A little slop so a tap doesn't nudge the band, and an up-down swipe
      // is left to the page to scroll.
      const dx = Math.abs(e.clientX - d.x0);
      const dy = Math.abs(e.clientY - d.y0);
      if (dx < SLOP_PX || dy > dx) return;
      d.moved = true;
      // Which edge this drag pulls: the half the finger went down on, or, if
      // it went down on the centre line, the way it first moved.
      const off = (d.startX - 0.5) * d.width;
      d.side = Math.abs(off) > SLOP_PX ? (off > 0 ? 1 : -1) : e.clientX >= d.x0 ? 1 : -1;
      this.meter.setPointerCapture(e.pointerId);
      this.meter.classList.add("adjusting");
      this.draw(true);
      this.showPop();
    }
    this.setTo(dragZone(d.from, d.startX, x, this.o, d.side));
  };

  private up = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    this.meter.classList.remove("adjusting");
    if (e.type === "pointerup" && !d.moved) {
      const now = performance.now();
      if (now - this.lastTap < DOUBLE_TAP_MS) {
        this.lastTap = 0;
        this.setTo(this.o.home);
        this.draw(true);
      } else {
        this.lastTap = now;
        this.popSub.textContent = "Slide sideways to change";
      }
      this.showPop();
    }
    this.hidePop(POP_LINGER_MS);
  };

  private key = (e: KeyboardEvent): void => {
    const { min, max } = this.o;
    const by: Record<string, number> = {
      ArrowUp: 1,
      ArrowRight: 1,
      ArrowDown: -1,
      ArrowLeft: -1,
      PageUp: 5,
      PageDown: -5,
    };
    let v: number;
    if (e.key in by) v = this.value + by[e.key];
    else if (e.key === "Home") v = min;
    else if (e.key === "End") v = max;
    else return;
    e.preventDefault();
    this.setTo(v);
    this.draw(true);
    this.showPop();
    this.hidePop(POP_LINGER_MS);
  };
}
