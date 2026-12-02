// Wires the screen to the tuner and the warmup player.
import "./style.css";
import * as Tone from "tone";
import { MAX_BPM, MIN_BPM, Player } from "./player";
import { Tuner } from "./tuner";
import type { Frame } from "./analysis";
import { INSTRUMENTS, findInstrument, loadInstrument } from "./instruments";
import { DEFAULTS, NUMBER_SPECS, loadSettings, saveSettings } from "./settings";
import { parseWarmup, warmupNameFromFile } from "./warmup";
import { addWarmup, getWarmupData, listWarmups, removeWarmup } from "./store";
import { clamp, formatTime } from "./transport";
import { inTune, noteName, prettyName } from "./pitch";
import { clampShift, isShifted, loadShift, MAX_HALF_STEPS, MAX_OCTAVES, saveShift, semitones, shiftedRange } from "./transpose";
import { Knob } from "./knob";
import { ZoneBand } from "./zone";

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
}

// Built-in warmups shipped in public/warmups/ (made by scripts/make-example.mjs).
const BUILT_IN = [{ id: "builtin:five-note-scale", name: "Example: five-note scale", file: "five-note-scale.mid" }];
const LAST_WARMUP_KEY = "vocal-trainer.lastWarmup";

const settings = loadSettings();
// Our own scheduler looks ahead, so Tone's extra delay would only make the
// playhead run ahead of what you hear.
Tone.getContext().lookAhead = 0;
const player = new Player();
const tuner = new Tuner(settings);
player.a4 = settings.a4;
player.setVolume(settings.volume);

// ---------- tuner ----------

const noteEl = $("note");
const centsEl = $("cents");
const needle = $("needle");
const zone = $("zone");
const hzEl = $("hz");
const levelEl = $("level");
const micBtn = $<HTMLButtonElement>("mic");
const micMsg = $("mic-msg");
let lastHeard = 0;
let listenSince = 0;
const PAUSED_MSG = "Your phone paused the audio. Tap anywhere on the page to wake it.";

const toleranceSpec = NUMBER_SPECS.find((s) => s.key === "tolerance");
if (!toleranceSpec) throw new Error("missing tolerance spec");

// Slide sideways on the meter to set how close counts as in tune. The tuner
// reads settings.tolerance every frame, so the colours change as you drag.
const zoneBand = new ZoneBand($("meter"), zone, {
  min: toleranceSpec.min,
  max: toleranceSpec.max,
  home: DEFAULTS.tolerance,
  value: settings.tolerance,
  onInput: (v) => {
    settings.tolerance = v;
    saveSettings(settings);
  },
});

function drawZone(): void {
  zoneBand.set(settings.tolerance);
}

function setTone(el: HTMLElement, cls: "good" | "near" | "off" | null): void {
  el.classList.remove("good", "near", "off");
  if (cls) el.classList.add(cls);
}

tuner.onFrame = ({ reading, level }: Frame) => {
  levelEl.style.width = `${clamp(((level + 80) / 80) * 100, 0, 100)}%`;
  if (!tuner.listening) {
    noteEl.textContent = "\u2013";
    noteEl.className = "note idle";
    centsEl.textContent = "Tap Start, then sing a note";
    hzEl.textContent = "\u2013 Hz";
    needle.classList.remove("live");
    return;
  }
  const now = performance.now();
  // Say so when the phone holds the audio engine paused, instead of a silent tuner.
  if (!tuner.audioRunning) {
    if (now - listenSince > 2000 && micMsg.textContent !== PAUSED_MSG) showMicMsg(PAUSED_MSG, true);
  } else if (micMsg.textContent === PAUSED_MSG) {
    showMicMsg(null);
  }
  if (!reading) {
    if (now - lastHeard > 600) {
      noteEl.classList.add("stale");
      needle.classList.remove("live");
      if (now - lastHeard > 2500) centsEl.textContent = "Listening\u2026";
    }
    return;
  }
  lastHeard = now;
  const cents = Math.round(reading.cents);
  const state = inTune(reading.cents, settings.tolerance)
    ? "good"
    : Math.abs(reading.cents) <= Math.max(settings.tolerance * 2.5, 20)
      ? "near"
      : "off";
  noteEl.textContent = prettyName(reading.name);
  noteEl.className = "note";
  setTone(noteEl, state);
  centsEl.textContent =
    state === "good" ? "In tune" : `${Math.abs(cents)} cents ${cents > 0 ? "sharp" : "flat"}`;
  hzEl.textContent = `${reading.freq.toFixed(1)} Hz`;
  needle.style.left = `${clamp(50 + reading.cents, 1, 99)}%`;
  needle.classList.add("live");
  setTone(needle, state);
};

function showMicMsg(text: string | null, error = false): void {
  micMsg.hidden = !text;
  micMsg.textContent = text ?? "";
  micMsg.classList.toggle("error", error);
}

function drawMic(): void {
  micBtn.textContent = tuner.listening ? "Stop tuner" : "Start tuner";
  micBtn.classList.toggle("on", tuner.listening);
}

micBtn.addEventListener("click", async () => {
  if (tuner.listening) {
    tuner.stop();
    drawMic();
    syncWakeLock();
    return;
  }
  micBtn.disabled = true;
  micBtn.textContent = "Starting\u2026";
  showMicMsg(null);
  try {
    setAudioSession("auto");
    await tuner.start();
    lastHeard = 0;
    listenSince = performance.now();
    centsEl.textContent = "Listening\u2026";
  } catch (err) {
    showMicMsg((err as Error).message, true);
  } finally {
    micBtn.disabled = false;
    drawMic();
    syncWakeLock();
  }
});

tuner.onError = (err) => showMicMsg(`Tuner hiccup: ${err.message}`, true);
// Any tap can restart audio the phone paused (only a tap is allowed to).
document.addEventListener("pointerdown", () => tuner.wake(), { capture: true, passive: true });

// ---------- warmup player ----------

const warmupSel = $<HTMLSelectElement>("exercise");
const fileInput = $<HTMLInputElement>("file");
const removeBtn = $<HTMLButtonElement>("remove");
const warmupMsg = $("warmup-msg");
const instrumentSel = $<HTMLSelectElement>("instrument");
const seek = $<HTMLInputElement>("seek");
const posEl = $("pos");
const durEl = $("dur");
const playBtn = $<HTMLButtonElement>("play");
const iconPlay = $("icon-play");
const iconPause = $("icon-pause");
const backBtn = $<HTMLButtonElement>("back");
const fwdBtn = $<HTMLButtonElement>("fwd");
const bpmRange = $<HTMLInputElement>("bpm");
const bpmOut = $("bpm-out");
const bpmFile = $("bpm-file");
const bpmReset = $<HTMLButtonElement>("bpm-reset");
const bpmDown = $<HTMLButtonElement>("bpm-down");
const bpmUp = $<HTMLButtonElement>("bpm-up");
const volRange = $<HTMLInputElement>("volume");
const volOut = $("vol-out");

let scrubbing = false;
let instrumentLoading: Promise<void> | null = null;

function showWarmupMsg(text: string | null, error = false): void {
  warmupMsg.hidden = !text;
  warmupMsg.textContent = text ?? "";
  warmupMsg.classList.toggle("error", error);
}

function drawPlay(): void {
  const on = player.playing;
  iconPlay.hidden = on;
  iconPause.hidden = !on;
  playBtn.setAttribute("aria-label", on ? "Pause" : "Play");
}

function drawTransport(): void {
  const has = player.loaded !== null;
  for (const el of [playBtn, backBtn, fwdBtn, bpmRange, bpmDown, bpmUp, bpmReset, seek]) el.disabled = !has;
  const bpm = Math.round(player.bpm);
  bpmRange.value = String(bpm);
  bpmOut.textContent = String(bpm);
  bpmFile.textContent = String(Math.round(player.originalBpm * 10) / 10);
  durEl.textContent = formatTime(player.duration / (player.bpm / player.originalBpm));
  drawPosition();
  drawPlay();
  drawKey();
}

function drawPosition(): void {
  if (scrubbing) return;
  const d = player.duration;
  const rate = player.bpm / player.originalBpm;
  seek.value = String(d > 0 ? Math.round((player.position / d) * 1000) : 0);
  posEl.textContent = formatTime(player.position / rate);
}

function setBpm(bpm: number): void {
  player.setBpm(clamp(Math.round(bpm), MIN_BPM, MAX_BPM));
  drawTransport();
}

async function refreshWarmupList(selectId?: string): Promise<void> {
  const saved = await listWarmups();
  warmupSel.replaceChildren();
  const group = (label: string) => {
    const g = document.createElement("optgroup");
    g.label = label;
    warmupSel.append(g);
    return g;
  };
  const add = (parent: HTMLElement, value: string, text: string) => {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = text;
    parent.append(o);
  };
  if (saved.length) {
    const g = group("Your exercises");
    for (const w of saved) add(g, w.id, w.name);
  }
  const ex = group("Built in");
  for (const b of BUILT_IN) add(ex, b.id, b.name);
  const want = selectId ?? localStorage.getItem(LAST_WARMUP_KEY) ?? "";
  const ids = [...warmupSel.options].map((o) => o.value);
  warmupSel.value = ids.includes(want) ? want : ids[0];
}

async function readWarmup(id: string): Promise<{ name: string; data: ArrayBuffer }> {
  const b = BUILT_IN.find((x) => x.id === id);
  if (b) {
    const res = await fetch(`${import.meta.env.BASE_URL}warmups/${b.file}`);
    if (!res.ok) throw new Error("Couldn't load the built-in exercise.");
    return { name: b.name, data: await res.arrayBuffer() };
  }
  const name = warmupSel.selectedOptions[0]?.textContent ?? "Exercise";
  return { name, data: await getWarmupData(id) };
}

async function selectWarmup(id: string): Promise<void> {
  removeBtn.disabled = id.startsWith("builtin:");
  try {
    const { name, data } = await readWarmup(id);
    player.load(parseWarmup(data, name));
    try {
      localStorage.setItem(LAST_WARMUP_KEY, id);
    } catch {
      // storage refused; fine
    }
  } catch (err) {
    showWarmupMsg((err as Error).message, true);
  }
  drawTransport();
  syncWakeLock();
}

warmupSel.addEventListener("change", () => {
  showWarmupMsg(null);
  void selectWarmup(warmupSel.value);
});

fileInput.addEventListener("change", async () => {
  const files = [...(fileInput.files ?? [])];
  fileInput.value = "";
  if (!files.length) return;
  const problems: string[] = [];
  let lastId: string | undefined;
  let unsaved = false;
  for (const f of files) {
    try {
      const data = await f.arrayBuffer();
      const name = warmupNameFromFile(f.name);
      parseWarmup(data, name); // check it before keeping it
      const r = await addWarmup(name, data);
      lastId = r.id;
      unsaved ||= !r.saved;
    } catch (err) {
      problems.push(`${f.name}: ${(err as Error).message}`);
    }
  }
  if (lastId) {
    await refreshWarmupList(lastId);
    await selectWarmup(lastId);
  }
  const notes: string[] = [];
  if (lastId) {
    notes.push(
      unsaved
        ? "Loaded for this visit only. This browser won't let the app keep files."
        : files.length - problems.length > 1
          ? "Exercises saved on this phone."
          : "Saved on this phone.",
    );
  }
  notes.push(...problems);
  showWarmupMsg(notes.join(" "), problems.length > 0);
});

removeBtn.addEventListener("click", async () => {
  const id = warmupSel.value;
  if (id.startsWith("builtin:")) return;
  const name = warmupSel.selectedOptions[0]?.textContent ?? "this exercise";
  if (!confirm(`Remove "${name}" from this phone?`)) return;
  player.pause();
  await removeWarmup(id);
  await refreshWarmupList("");
  showWarmupMsg(`Removed "${name}".`);
  await selectWarmup(warmupSel.value);
});

function fillInstruments(): void {
  for (const i of INSTRUMENTS) {
    const o = document.createElement("option");
    o.value = i.id;
    o.textContent = i.label;
    instrumentSel.append(o);
  }
  instrumentSel.value = findInstrument(settings.instrument).id;
}

function useInstrument(id: string): Promise<void> {
  const def = findInstrument(id);
  const p = loadInstrument(def.id)
    .then((inst) => {
      if (instrumentSel.value !== def.id) return; // picked another one meanwhile
      player.setInstrument(inst);
      showWarmupMsg(null);
    })
    .catch(() => {
      showWarmupMsg(`Couldn't load the ${def.label.toLowerCase()} sounds. Check the connection and pick it again.`, true);
    })
    .finally(() => {
      if (instrumentLoading === p) instrumentLoading = null;
      playBtn.classList.remove("loading");
    });
  instrumentLoading = p;
  return p;
}

instrumentSel.addEventListener("change", () => {
  settings.instrument = instrumentSel.value;
  saveSettings(settings);
  showWarmupMsg(`Loading ${findInstrument(instrumentSel.value).label.toLowerCase()}\u2026`);
  void useInstrument(instrumentSel.value);
});

playBtn.addEventListener("click", async () => {
  if (player.playing) {
    player.pause();
    drawPlay();
    syncWakeLock();
    return;
  }
  // Unlock audio inside the tap; browsers refuse it anywhere else.
  void Tone.start();
  if (!tuner.listening) setAudioSession("playback");
  if (instrumentLoading) {
    playBtn.classList.add("loading");
    showWarmupMsg(`Loading ${findInstrument(instrumentSel.value).label.toLowerCase()}\u2026`);
    await instrumentLoading;
  }
  player.play();
  drawPlay();
  syncWakeLock();
});

player.onEnded = () => {
  drawTransport();
  syncWakeLock();
};

backBtn.addEventListener("click", () => {
  player.nudge(-5);
  drawPosition();
});
fwdBtn.addEventListener("click", () => {
  player.nudge(5);
  drawPosition();
});

// Dragging shows where you'll land; letting go jumps there.
seek.addEventListener("input", () => {
  scrubbing = true;
  const rate = player.bpm / player.originalBpm;
  posEl.textContent = formatTime(((Number(seek.value) / 1000) * player.duration) / rate);
});
seek.addEventListener("change", () => {
  scrubbing = false;
  player.seek((Number(seek.value) / 1000) * player.duration);
  drawPosition();
});

/**
 * Tap for one step; press and hold to keep stepping, faster the longer you
 * hold. Keyboard and screen-reader clicks still step once.
 */
function stepper(btn: HTMLButtonElement, step: () => void): void {
  let timer = 0;
  const stop = () => {
    clearTimeout(timer);
    timer = 0;
  };
  btn.addEventListener("pointerdown", (e) => {
    if (btn.disabled || e.button !== 0) return;
    step();
    let delay = 380;
    const again = () => {
      step();
      delay = Math.max(60, delay * 0.8);
      timer = window.setTimeout(again, delay);
    };
    timer = window.setTimeout(again, delay);
  });
  for (const ev of ["pointerup", "pointerleave", "pointercancel", "blur"]) btn.addEventListener(ev, stop);
  btn.addEventListener("contextmenu", (e) => e.preventDefault());
  // Pointer taps already stepped on pointerdown; only keyboard clicks (detail 0) step here.
  btn.addEventListener("click", (e) => {
    if (e.detail === 0) step();
  });
}

bpmRange.addEventListener("input", () => setBpm(Number(bpmRange.value)));
stepper(bpmDown, () => setBpm(player.bpm - 1));
stepper(bpmUp, () => setBpm(player.bpm + 1));
bpmReset.addEventListener("click", () => {
  player.setBpm(player.originalBpm);
  drawTransport();
});

// ---------- key shift ----------

let shift = loadShift();
const octDown = $<HTMLButtonElement>("oct-down");
const octUp = $<HTMLButtonElement>("oct-up");
const semiDown = $<HTMLButtonElement>("semi-down");
const semiUp = $<HTMLButtonElement>("semi-up");
const octOut = $<HTMLOutputElement>("oct-out");
const semiOut = $<HTMLOutputElement>("semi-out");
const keyRange = $<HTMLOutputElement>("key-range");
const keyWarn = $("key-warn");
const keyReset = $<HTMLButtonElement>("key-reset");

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `\u2212${-n}` : "0");

function drawKey(): void {
  octOut.textContent = signed(shift.octaves);
  semiOut.textContent = signed(shift.halfSteps);
  octOut.classList.toggle("on", shift.octaves !== 0);
  semiOut.classList.toggle("on", shift.halfSteps !== 0);
  octDown.disabled = shift.octaves <= -MAX_OCTAVES;
  octUp.disabled = shift.octaves >= MAX_OCTAVES;
  semiDown.disabled = shift.halfSteps <= -MAX_HALF_STEPS;
  semiUp.disabled = shift.halfSteps >= MAX_HALF_STEPS;
  keyReset.hidden = !isShifted(shift);
  const w = player.loaded;
  const r = w ? shiftedRange(w.notes, shift) : null;
  keyRange.textContent = r ? `${prettyName(noteName(Math.max(0, r.low)))} to ${prettyName(noteName(Math.min(127, r.high)))}` : "";
  keyWarn.hidden = !r || r.skipped === 0;
  if (r && r.skipped > 0) {
    keyWarn.textContent =
      r.skipped === w!.notes.length
        ? "That's past the edge of what can be played, so you'll hear nothing. Bring it back toward zero."
        : `${r.skipped} of ${w!.notes.length} notes are past the edge of what can be played and will be skipped.`;
  }
}

function setShift(next: Partial<typeof shift>): void {
  shift = clampShift({ ...shift, ...next });
  player.shift = semitones(shift);
  saveShift(shift);
  drawKey();
}

stepper(octDown, () => setShift({ octaves: shift.octaves - 1 }));
stepper(octUp, () => setShift({ octaves: shift.octaves + 1 }));
stepper(semiDown, () => setShift({ halfSteps: shift.halfSteps - 1 }));
stepper(semiUp, () => setShift({ halfSteps: shift.halfSteps + 1 }));
keyReset.addEventListener("click", () => setShift({ octaves: 0, halfSteps: 0 }));
player.shift = semitones(shift);

function drawVolume(): void {
  volRange.value = String(Math.round(settings.volume * 100));
  volOut.textContent = `${Math.round(settings.volume * 100)}%`;
}
volRange.addEventListener("input", () => {
  settings.volume = Number(volRange.value) / 100;
  player.setVolume(settings.volume);
  drawVolume();
  saveSettings(settings);
});

// Keep the playhead moving.
function frame(): void {
  if (player.playing) {
    drawPosition();
    durEl.textContent = formatTime(player.duration / (player.bpm / player.originalBpm));
  }
  requestAnimationFrame(frame);
}

// ---------- smoothness knob ----------

const smoothSpec = NUMBER_SPECS.find((s) => s.key === "smoothing");
if (!smoothSpec) throw new Error("missing smoothing spec");

function smoothWord(v: number): string {
  if (v <= 3) return "Raw";
  if (v <= 8) return "Quick";
  if (v <= 13) return "Steady";
  if (v <= 17) return "Balanced";
  if (v <= 23) return "Smooth";
  return "Glassy";
}

const smoothKnob = new Knob($("smooth-knob"), {
  min: smoothSpec.min,
  max: smoothSpec.max,
  step: smoothSpec.step,
  home: DEFAULTS.smoothing,
  value: settings.smoothing,
  label: "Smooth",
  name: "Smoothness",
  describe: (v) => [
    `${v} ${v === 1 ? "reading" : "readings"}`,
    v === DEFAULTS.smoothing ? `${smoothWord(v)} \u00b7 default` : smoothWord(v),
  ],
  // The tuner reads this every frame, so the needle changes feel as you turn.
  onInput: (v) => {
    settings.smoothing = v;
    saveSettings(settings);
  },
});

// ---------- settings panel ----------

const dialog = $<HTMLDialogElement>("settings");
const numberBox = $("number-settings");
const echo = $<HTMLInputElement>("echo");
const inputs = new Map<string, { range: HTMLInputElement; out: HTMLOutputElement }>();

function fmt(v: number, step: number, unit: string): string {
  const digits = step < 1 ? 2 : 0;
  return `${v.toFixed(digits)}${unit ? ` ${unit}` : ""}`;
}

for (const spec of NUMBER_SPECS) {
  if (spec.onMainScreen) continue; // lives on the front screen
  const wrap = document.createElement("label");
  wrap.className = "field";
  const head = document.createElement("div");
  head.className = "row between";
  const name = document.createElement("span");
  name.className = "label";
  name.textContent = spec.label;
  const out = document.createElement("output");
  head.append(name, out);
  const range = document.createElement("input");
  range.type = "range";
  range.min = String(spec.min);
  range.max = String(spec.max);
  range.step = String(spec.step);
  const help = document.createElement("span");
  help.className = "help";
  help.textContent = spec.help;
  wrap.append(head, range, help);
  numberBox.append(wrap);
  inputs.set(spec.key, { range, out });
  range.addEventListener("input", () => {
    settings[spec.key] = Number(range.value);
    out.textContent = fmt(settings[spec.key], spec.step, spec.unit);
    applySettings();
  });
}

function drawSettings(): void {
  for (const spec of NUMBER_SPECS) {
    const i = inputs.get(spec.key);
    if (!i) continue;
    i.range.value = String(settings[spec.key]);
    i.out.textContent = fmt(settings[spec.key], spec.step, spec.unit);
  }
  echo.checked = settings.echoCancel;
}

function applySettings(): void {
  player.a4 = settings.a4;
  drawZone();
  saveSettings(settings);
}

echo.addEventListener("change", () => {
  settings.echoCancel = echo.checked;
  saveSettings(settings);
  tuner.restart().catch((err: Error) => {
    showMicMsg(err.message, true);
    drawMic();
  });
});

$("reset-settings").addEventListener("click", () => {
  for (const spec of NUMBER_SPECS) settings[spec.key] = DEFAULTS[spec.key];
  settings.echoCancel = DEFAULTS.echoCancel;
  smoothKnob.set(settings.smoothing);
  drawSettings();
  applySettings();
  void tuner.restart();
});

$("open-settings").addEventListener("click", () => {
  drawSettings();
  dialog.showModal();
});
$("close-settings").addEventListener("click", () => dialog.close());
// Tap outside the sheet to close it.
dialog.addEventListener("click", (e) => {
  if (e.target === dialog) dialog.close();
});

// ---------- phone niceties ----------

// Keep the screen awake while the tuner or a warmup is running, so the phone
// doesn't lock mid-exercise.
let wakeLock: WakeLockSentinel | null = null;
function syncWakeLock(): void {
  const want = tuner.listening || player.playing;
  if (want && !wakeLock && "wakeLock" in navigator) {
    navigator.wakeLock
      .request("screen")
      .then((l) => {
        wakeLock = l;
        l.addEventListener("release", () => {
          if (wakeLock === l) wakeLock = null;
        });
      })
      .catch(() => {});
  } else if (!want && wakeLock) {
    void wakeLock.release();
    wakeLock = null;
  }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") syncWakeLock();
});

// On iPhone, "playback" lets warmups play even with the ringer switch on
// silent. The mic needs the default session, so switch back for the tuner.
function setAudioSession(type: "playback" | "auto"): void {
  const s = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (s) {
    try {
      s.type = type;
    } catch {
      // older Safari: nothing to do
    }
  }
}

// ---------- start up ----------

drawZone();
drawMic();
drawVolume();
fillInstruments();
drawTransport();
void useInstrument(instrumentSel.value); // fetch the default instrument's sounds now, not on first play
void refreshWarmupList().then(() => selectWarmup(warmupSel.value));
requestAnimationFrame(frame);
