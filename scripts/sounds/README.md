# ZLink signature sounds

Original synthesis, no samples. `sounds.js` (Tone.js) describes 10 sounds in 3 styles; `render.mjs` renders them offline in
headless Chromium; `master.py` trims, levels and checks them and writes wav + ogg.

    mkdir -p raw out && npm i tone@15.1.22 && node render.mjs && python3 master.py   # needs playwright, ffmpeg, numpy, scipy

The app ships Jay's picks (2026-12-24) in `modules/zlink-sound/android/src/main/res/raw/`:
startup, mode change, drive finished, scrub click and shift = Titanium; connected and showroom = Machine; tap = Midnight.
`sync` (trip synced to Google Drive) is a sample only until Jay picks one.
The warning pick (Titanium `attention`) is not shipped: real engine alerts are unchanged for now.
Rules for when a sound may play: `src/audio/sounds.ts`.
