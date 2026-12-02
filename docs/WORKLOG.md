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

## 2026-12-02: Start tuner froze
Cause found by simulation: `tuner.start()` awaited `Tone.start()` (the AudioContext resume). If the phone parks the engine as the mic opens, that promise never settles, so the button stays greyed on "Start tuner" with no message. Reproduced with `HANG=1 node /root/browser/start.mjs` (resume never settles once). Fix: wait at most 1.5 s, keep nudging resume on any tap, show "Starting…" on tap and a message if audio stays paused, and keep the frame loop alive through one bad frame. Confirmed on Ben's phone 2026-12-02: the first try needed start, stop, start (likely the mic permission prompt pausing audio); after that it started on one tap.

## 2026-12-02: draggable in-tune band, GitHub handoff
- Band on the meter is draggable (src/zone.ts): edge out widens, in narrows, double tap resets; shares the In-tune range setting. Drag side is fixed at touch-down so the edge tracks the finger (first-pixels lag fixed). zone.mjs 32/32 chromium (iPhone 13, SE, Galaxy S9+, Pixel 7), 30/30 webkit (iPhone 13, SE); vitest 51/51; audit identical to ddb1942 baseline.
- GitHub: deploy key /root/.ssh/vocal_deploy (ed25519, sandbox only). Sandbox has no route to github.com:22; ~/.ssh/config sends github.com over ssh.github.com:443. Remote: git@github.com:benthesoundguy/tunerfish.git (public). Needs the deploy key with write access and Pages source = GitHub Actions; Pages URL will be https://benthesoundguy.github.io/tunerfish/ (base './' keeps paths relative).
