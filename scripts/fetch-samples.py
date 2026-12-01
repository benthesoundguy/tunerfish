#!/usr/bin/env python3
"""Download the instrument samples into public/samples and write src/samples.json.

Run once from the repo root: python3 scripts/fetch-samples.py
The samples are committed, so normal builds don't need this.

Sources (both CC-BY 3.0, credited in README and in the app):
  Piano: Salamander Grand Piano by Alexander Holm, as hosted by Tone.js
  Others: tonejs-instruments by Nicholas Brosowsky (public-domain recordings, edited)
"""
import json
import os
import re
import sys
import urllib.request

PIANO_BASE = "https://tonejs.github.io/audio/salamander/"
LIB_BASE = "https://nbrosowsky.github.io/tonejs-instruments/samples/"
LIB_INDEX = "https://raw.githubusercontent.com/nbrosowsky/tonejs-instruments/master/Tonejs-Instruments.js"

# Ids must match src/instruments.ts.
LIBRARY = ["organ", "harmonium", "guitar-nylon", "guitar-acoustic", "harp",
           "violin", "cello", "flute", "clarinet", "saxophone", "trumpet"]

# Keep samples from A1 to C7 (MIDI 33..96). Notes outside get re-pitched from the nearest one.
LOW, HIGH = 33, 96
PC = {"C": 0, "Cs": 1, "D": 2, "Ds": 3, "E": 4, "F": 5, "Fs": 6, "G": 7, "Gs": 8, "A": 9, "As": 10, "B": 11}


def stem_to_midi(stem):
    m = re.fullmatch(r"([A-G]s?)(-?\d)", stem)
    if not m:
        return None
    return PC[m.group(1)] + (int(m.group(2)) + 1) * 12


def thin(stems, gap=3):
    """Keep samples at least `gap` semitones apart so a phone downloads less.
    The sampler re-pitches each sample by up to about a semitone and a half, which sounds fine."""
    kept, last = [], None
    for s in sorted(set(stems), key=stem_to_midi):
        m = stem_to_midi(s)
        if last is None or m - last >= gap:
            kept.append(s)
            last = m
    return kept


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "vocal-trainer-fetch"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def save(url, path):
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return
    data = fetch(url)
    with open(path, "wb") as f:
        f.write(data)


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out = os.path.join(root, "public", "samples")
    manifest = {}

    # Piano: Salamander has A, C, D#, F# in every octave.
    stems = []
    for octave in range(0, 9):
        for name in ["A", "C", "Ds", "Fs"]:
            stem = f"{name}{octave}"
            midi = stem_to_midi(stem)
            if midi is not None and LOW - 3 <= midi <= HIGH + 3 and 21 <= midi <= 108:
                stems.append(stem)
    os.makedirs(os.path.join(out, "piano"), exist_ok=True)
    for stem in stems:
        save(PIANO_BASE + stem + ".mp3", os.path.join(out, "piano", stem + ".mp3"))
    manifest["piano"] = sorted(stems, key=stem_to_midi)

    index = fetch(LIB_INDEX).decode("utf-8")
    for inst in LIBRARY:
        block = re.search(r"'" + re.escape(inst) + r"'\s*:\s*\{(.*?)\}", index, re.S)
        if not block:
            sys.exit(f"instrument {inst} not found in library index")
        files = re.findall(r"'([A-G]s?\d)\.\[mp3\|ogg\]'", block.group(1))
        keep = thin([s for s in files if LOW <= stem_to_midi(s) <= HIGH]) or thin(files)
        os.makedirs(os.path.join(out, inst), exist_ok=True)
        for stem in keep:
            save(LIB_BASE + inst + "/" + stem + ".mp3", os.path.join(out, inst, stem + ".mp3"))
        manifest[inst] = sorted(set(keep), key=stem_to_midi)
        print(inst, len(manifest[inst]), "samples")

    with open(os.path.join(root, "src", "samples.json"), "w") as f:
        json.dump(manifest, f, indent=1)
        f.write("\n")
    print("piano", len(manifest["piano"]), "samples")


if __name__ == "__main__":
    main()
