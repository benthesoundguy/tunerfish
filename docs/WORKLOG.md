# Work log (findings that must survive context loss)

## 2026-12-01
- Rename bug: worker changed `<select id="warmup">` to `id="exercise"` in index.html but main.ts still looked up "warmup" -> page threw on load. Fixed main.ts and check.mjs to `exercise`. Other ids (`warmup-msg`), storage keys and IndexedDB store unchanged on purpose.
- GorTex installed on sandbox (/usr/local/bin/gortex, v0.64.12, sha256 matches release checksums and garden copy). Env: `. /root/env.sh`. Repo tracked.
- Open: timer vs MIDI drift (unmeasured), transpose (octave + half-step), draggable In-tune range, rename in scripts/simulate.ts comments.

## 2026-12-01: tuner back to median of 15, key shift
- Real-voice harness (vocadito, 40 clips): median of 15 at 0.9 scored best clean (cost 19.5) and quiet-with-fan (35.2). The synthetic-sim pick (snap, 0.95/0.6) scored 25.8 and 47.5 and read only 57% of quiet singing. Reverted ANALYSIS_TUNING to median, no snap, flat 0.9.
- Page had also been throwing on load after the rename (picker id), which killed the tuner button. Fixed earlier today.
- Key shift: +/-10 octaves and +/-24 half steps, separate steppers, hold to repeat, saved on the phone, notes past MIDI 0-127 skipped with a warning. key.mjs passes on iPhone 13, SE and Galaxy S9+.
- Network: the only fetch is the built-in exercise file from the app's own origin; zero requests after the mic starts.
