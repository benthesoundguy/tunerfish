# Vocal Trainer

A phone-first browser app for singers. It listens through the microphone and shows the note you're singing like a guitar tuner does: note name, how many cents flat or sharp, and a needle that turns green when you're in tune. It also plays MIDI exercises you upload, at any tempo, from any point, on piano or another instrument.

No account, no server, nothing leaves the phone. Uploaded exercises are saved in the browser (IndexedDB) so they're still there next time.

## Using it

1. Open the app over **HTTPS** (phones only allow the microphone on secure pages).
2. Tap **Start tuner** and allow the microphone.
3. Sing. The big letter is the nearest note, the needle shows cents off, and the small line under it shows how loud the mic hears you. The green band is the in-tune range: slide sideways on the meter to widen or narrow it (1 to 50 cents either side, default 10), and double-tap the meter to go back to 10.
4. Under **Exercise**, pick the built-in five-note scale or tap **Upload MIDI** to add your own `.mid` file.
5. Set the tempo with the slider or the +/- buttons, drag the position bar to start anywhere, and pick an instrument (piano is the default). Hold a +/- button to keep stepping.
6. **Key** moves the exercise up or down, up to 10 octaves and 24 half steps either way, live while it plays. The range line shows the lowest and highest note you'll hear, and **Back to the original key** undoes it. Notes shifted past the top or bottom of a piano keyboard's MIDI range are skipped, and the app tells you how many.
7. The Smoothness knob beside Start sets how many readings the needle averages (1 to 30, default 15). Drag up or right to smooth it, down or left to quicken it; double-tap goes back to 15. It changes the needle live.
8. The gear button opens settings: A4 reference (415 to 466 Hz), how close counts as in tune, mic sensitivity, echo cancellation and playback volume. Everything is saved on the phone.

Tip: with the phone speaker playing the exercise, keep echo cancellation on so the tuner hears you and not the piano. With headphones you can turn it off.

Drum tracks in a MIDI file are skipped, since drums played on a piano just sound like random notes. A file that is only drums plays as is.

## How it works

- **Pitch**: `src/analysis.ts` runs the McLeod pitch method (the [pitchy](https://github.com/ianprime0509/pitchy) library) on 2048-sample frames. A sung note's loudest frequency is often an overtone, so a plain FFT peak would read the wrong octave; McLeod finds the fundamental. The needle shows the median of the last N readings (the Smoothness knob), which shrugs off octave slips and vibrato peaks. There's no certainty setting: the detector keeps readings it's at least 90% sure of, a bar picked by scoring 40 real singers on everyday microphones, clean and quiet-with-a-fan-running (`scripts/realvoice.ts`). A stricter bar chosen from a synthetic voice (`scripts/simulate.ts`, `docs/tuner-simulation.md`) made the needle drop out on quiet phone singing, so the real-voice result wins.
- **Exercises**: `src/warmup.ts` parses MIDI with [@tonejs/midi](https://github.com/Tonejs/Midi). `src/player.ts` schedules notes with [Tone.js](https://tonejs.github.io/) a little ahead of time. Tempo changes the playback rate (chosen BPM / the file's BPM), so the file never has to be re-read.
- **Instruments**: `src/instruments.ts` loads samples from `public/samples/`, which are committed to the repo so the app doesn't depend on anyone else's server.

## Develop

Needs Node 20 or newer.

```sh
npm install
npm run dev        # dev server on your network; open the https/LAN address on a phone
npm test           # unit tests (pitch math, the analyser on synthetic voices, MIDI parsing, settings)
npm run build      # type check, then build to dist/
npm run preview    # serve dist/ locally
```

`npm run dev` serves plain HTTP, so on a phone the microphone only works through an HTTPS tunnel or once deployed. On the computer itself, `http://localhost` counts as secure.

Other scripts:

- `npm run example` rebuilds `public/warmups/five-note-scale.mid`.
- `python3 scripts/fetch-samples.py` re-downloads the instrument samples and rewrites `src/samples.json`. It keeps samples at least three semitones apart to keep the download small on phones.

## Deploy to GitHub Pages

The repo includes `.github/workflows/deploy.yml`, which tests, builds and publishes the app on every push to `main`.

1. Create an empty repository on GitHub (no README, no licence, so the first push is clean).
2. Push this repo to it:

   ```sh
   git remote add origin https://github.com/<you>/<repo>.git
   git push -u origin main
   ```

3. In the repository, go to **Settings → Pages → Build and deployment → Source** and pick **GitHub Actions**.
4. Open the **Actions** tab, and re-run the workflow if the first run went out before Pages was switched on.
5. The app is then live at `https://<you>.github.io/<repo>/`, with real HTTPS, so the microphone works on any phone.

The build uses relative paths (`base: "./"` in `vite.config.ts`), so it works under a project path or at a domain root without changes.

## Credits

- Piano: [Salamander Grand Piano](https://github.com/Tonejs/audio/tree/master/salamander) by Alexander Holm, CC BY 3.0, via Tone.js.
- Other instruments: [tonejs-instruments](https://github.com/nbrosowsky/tonejs-instruments) by Nicholas Brosowsky, CC BY 3.0.
- Pitch detection: [pitchy](https://github.com/ianprime0509/pitchy). Audio: [Tone.js](https://tonejs.github.io/). MIDI parsing: [@tonejs/midi](https://github.com/Tonejs/Midi).
