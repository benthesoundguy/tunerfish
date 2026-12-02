// Every number that shapes what the singer gets lives here, with its default,
// limits and the help text shown in the Settings panel.

export interface Settings {
  /** Reference pitch for A4 in Hz. Moves both the tuner and warmup playback. */
  a4: number;
  /** How many cents either side of the note still counts as in tune. */
  tolerance: number;
  /** Smoothness: how many recent readings are blended before showing. */
  smoothing: number;
  /** Quietest input (dB) the tuner reacts to. */
  minLevelDb: number;
  /** Ask the phone to cancel its own speaker sound from the mic. */
  echoCancel: boolean;
  /** Exercise instrument id (see instruments.ts). */
  instrument: string;
  /** Warmup volume, 0 to 1. */
  volume: number;
}

export const DEFAULTS: Settings = {
  a4: 440,
  tolerance: 10,
  smoothing: 15,
  minLevelDb: -50,
  echoCancel: true,
  instrument: "piano",
  volume: 0.8,
};

export interface NumberSpec {
  key: "a4" | "tolerance" | "smoothing" | "minLevelDb";
  /** Set from its own control on the main screen, so the Settings list skips it. */
  onMainScreen?: boolean;
  label: string;
  help: string;
  min: number;
  max: number;
  step: number;
  unit: string;
}

export const NUMBER_SPECS: NumberSpec[] = [
  {
    key: "a4",
    label: "Reference pitch (A4)",
    help: "Standard is 440. Change it to match a piano or choir tuned higher or lower. Exercises follow it too.",
    min: 415,
    max: 466,
    step: 1,
    unit: "Hz",
  },
  {
    key: "tolerance",
    label: "In-tune range",
    help: "How close counts as in tune, in cents either side (100 cents is a half step). Smaller is stricter. You can also slide the green band on the tuner meter.",
    min: 1,
    max: 50,
    step: 1,
    unit: "cents",
  },
  {
    key: "smoothing",
    label: "Smoothness",
    help: "How many readings get blended before the needle moves. Higher is calmer; a new note still shows right away.",
    min: 1,
    max: 30,
    step: 1,
    unit: "readings",
    onMainScreen: true,
  },
  {
    key: "minLevelDb",
    label: "Mic sensitivity",
    help: "The quietest sound the tuner listens to. Lower hears softer singing; raise it if room noise shows up as notes.",
    min: -80,
    max: -20,
    step: 1,
    unit: "dB",
  },
];

export const STORAGE_KEY = "vocal-trainer.settings.v1";
/** Bumped when a default changes enough that old saved values should give way. */
const SETTINGS_REV = 2;

type Reader = Pick<Storage, "getItem">;
type Writer = Pick<Storage, "setItem">;

function clampNum(v: unknown, spec: NumberSpec, fallback: number): number {
  // null, blank and missing are "not set", not zero.
  if (v === null || v === undefined || v === "") return fallback;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(spec.max, Math.max(spec.min, n));
}

/** Read saved settings, fixing anything missing or out of range. */
export function loadSettings(storage: Reader | null = globalThis.localStorage ?? null): Settings {
  let saved: Record<string, unknown> = {};
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (raw) saved = JSON.parse(raw) ?? {};
  } catch {
    saved = {};
  }
  // Rev 2 moved the smoothness default from 5 to 15 readings; older saves
  // pick up the new default, everything else they set is kept.
  if (saved.rev !== SETTINGS_REV) delete saved.smoothing;
  const out: Settings = { ...DEFAULTS };
  for (const spec of NUMBER_SPECS) out[spec.key] = clampNum(saved[spec.key], spec, DEFAULTS[spec.key]);
  out.smoothing = Math.round(out.smoothing);
  if (typeof saved.echoCancel === "boolean") out.echoCancel = saved.echoCancel;
  if (typeof saved.instrument === "string" && saved.instrument) out.instrument = saved.instrument;
  const vol = Number(saved.volume);
  if (saved.volume !== undefined && Number.isFinite(vol)) out.volume = Math.min(1, Math.max(0, vol));
  return out;
}

export function saveSettings(s: Settings, storage: Writer | null = globalThis.localStorage ?? null): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify({ ...s, rev: SETTINGS_REV }));
  } catch {
    // Private browsing can refuse storage; the app still works for this visit.
  }
}
