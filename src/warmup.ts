// Turns an uploaded MIDI file into a warmup the player can schedule.
import { Midi } from "@tonejs/midi";
import type { NoteEvent } from "./transport";

export interface Warmup {
  name: string;
  notes: NoteEvent[];
  /** Length in seconds at the file's own tempo. */
  duration: number;
  /** The file's starting tempo; 120 if the file doesn't say. */
  bpm: number;
}

const DRUM_CHANNEL = 9; // MIDI channel 10

export function parseWarmup(data: ArrayBuffer | Uint8Array, name: string): Warmup {
  let midi: Midi;
  try {
    midi = new Midi(data);
  } catch {
    throw new Error("That file doesn't look like a MIDI file.");
  }

  const all = midi.tracks.flatMap((t) =>
    t.notes.map((n) => ({ note: n, drum: t.channel === DRUM_CHANNEL || t.instrument.percussion })),
  );
  // Drum parts would play as random pitches on piano, so leave them out,
  // unless the file is nothing but drums.
  const pitched = all.some((x) => !x.drum) ? all.filter((x) => !x.drum) : all;

  const notes: NoteEvent[] = pitched
    .map(({ note }) => ({
      time: note.time,
      duration: Math.max(0.05, note.duration),
      midi: note.midi,
      velocity: note.velocity || 0.8,
    }))
    .sort((a, b) => a.time - b.time || a.midi - b.midi);

  if (notes.length === 0) throw new Error("That MIDI file has no notes in it.");

  const duration = notes.reduce((end, n) => Math.max(end, n.time + n.duration), 0);
  const firstTempo = midi.header.tempos[0]?.bpm;
  const bpm = firstTempo && firstTempo > 0 ? Math.round(firstTempo * 100) / 100 : 120;

  return { name, notes, duration, bpm };
}

/** File name without the .mid / .midi ending, tidied for a menu. */
export function warmupNameFromFile(fileName: string): string {
  const base = fileName.replace(/\.(mid|midi|kar)$/i, "").replace(/[_]+/g, " ").trim();
  return base || "Untitled exercise";
}
