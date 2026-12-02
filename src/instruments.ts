// The exercise instruments. Piano is the default.
// Sample files live in public/samples/<id>/ and are listed in samples.json
// (written by scripts/fetch-samples.py).
import * as Tone from "tone";
import manifest from "./samples.json";

export interface InstrumentDef {
  id: string;
  label: string;
  /** Seconds a note takes to fade after it ends. */
  release: number;
}

export const INSTRUMENTS: InstrumentDef[] = [
  { id: "piano", label: "Piano", release: 1 },
  { id: "organ", label: "Organ", release: 0.3 },
  { id: "harmonium", label: "Harmonium", release: 0.3 },
  { id: "guitar-nylon", label: "Nylon guitar", release: 1 },
  { id: "guitar-acoustic", label: "Acoustic guitar", release: 1 },
  { id: "harp", label: "Harp", release: 1.2 },
  { id: "violin", label: "Violin", release: 0.4 },
  { id: "cello", label: "Cello", release: 0.4 },
  { id: "flute", label: "Flute", release: 0.3 },
  { id: "clarinet", label: "Clarinet", release: 0.3 },
  { id: "saxophone", label: "Saxophone", release: 0.3 },
  { id: "trumpet", label: "Trumpet", release: 0.3 },
  { id: "synth", label: "Simple synth (no download)", release: 0.4 },
];

export const DEFAULT_INSTRUMENT = "piano";

export function findInstrument(id: string): InstrumentDef {
  return INSTRUMENTS.find((i) => i.id === id) ?? INSTRUMENTS[0];
}

/** Sample file stem "Cs4" -> Tone note name "C#4". */
export function stemToNote(stem: string): string {
  return stem.replace("s", "#");
}

export function sampleUrls(id: string): Record<string, string> {
  const stems = (manifest as Record<string, string[]>)[id] ?? [];
  const urls: Record<string, string> = {};
  for (const stem of stems) urls[stemToNote(stem)] = `${stem}.mp3`;
  return urls;
}

export type Voice = Tone.Sampler | Tone.PolySynth;

/**
 * A loaded instrument. `make()` returns a fresh voice that shares the
 * already-downloaded samples, so the player can throw a voice away to cut
 * every note instantly (pause, seek) and start clean with a new one.
 */
export interface LoadedInstrument {
  def: InstrumentDef;
  make(): Voice;
}

const cache = new Map<string, Promise<LoadedInstrument>>();

/** Load (once) and return the instrument. Downloads its samples the first time. */
export function loadInstrument(id: string): Promise<LoadedInstrument> {
  const def = findInstrument(id);
  let p = cache.get(def.id);
  if (!p) {
    p = build(def);
    cache.set(def.id, p);
    p.catch(() => cache.delete(def.id));
  }
  return p;
}

function build(def: InstrumentDef): Promise<LoadedInstrument> {
  if (def.id === "synth") {
    return Promise.resolve({
      def,
      make: () =>
        new Tone.PolySynth(Tone.Synth, {
          oscillator: { type: "triangle" },
          envelope: { attack: 0.02, decay: 0.2, sustain: 0.6, release: def.release },
          volume: -8,
        }),
    });
  }
  const urls = sampleUrls(def.id);
  return new Promise((resolve, reject) => {
    const buffers: Tone.ToneAudioBuffers = new Tone.ToneAudioBuffers({
      urls,
      baseUrl: `${import.meta.env.BASE_URL}samples/${def.id}/`,
      onload: () => {
        // Hand each voice the raw AudioBuffers: disposing a voice then never
        // frees the shared samples.
        const raw: Record<string, AudioBuffer> = {};
        for (const note of Object.keys(urls)) {
          const b = buffers.get(note).get();
          if (b) raw[note] = b;
        }
        resolve({ def, make: () => new Tone.Sampler({ urls: raw, release: def.release }) });
      },
      onerror: (err) => reject(err),
    });
  });
}
