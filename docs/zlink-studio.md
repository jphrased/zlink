# ZLink Studio (desktop)

Windows app for looking at ZLink trips on a big screen. It reads the `.zlink-trip` files the phone uploads to
Google Drive (through Google Drive for Desktop, or Studio's own Google sign-in) and never changes them.
Sync setup and troubleshooting: [studio-sync.md](studio-sync.md).

**Install**: download `ZLink-Studio-Setup.exe` from the repo's **studio-latest** release and run it. It isn't
code-signed, so Windows SmartScreen asks once: **More info → Run anyway**. It installs for your user only.

![Workbench](img/studio-workbench.png)

## Trips & Sync (left)
- **Sync Now** checks every source right away; auto-sync does the same every 10 s (Drive folder) / 60 s (Google
  Drive). The panel says when it last checked, where it looked, and what changed ("1 trip imported · Report attached ·
  CSV available", "Up to date", or the exact error).
- Sources: the Google Drive for Desktop folder (`G:\My Drive\ZLink\trips` and other usual places, every path it
  checked is listed), and **Connect Google Drive** (Studio's own sign-in, finds `My Drive/ZLink/trips` by itself).
- **Import Trip File** (or drop files on the window) uses the same checks. You can pick the `-report.md` and `.csv` too.
- One trip per trip id inside the bundle: syncing twice, both sources and a manual import still give one row.
  The `-report.md` (Engineer Report) and `.csv` attach to their trip, even when they arrive later.
- Every file is checked (format, schema, columns, SHA-256). A broken or half-synced file is listed under
  **Not imported**, retried on the next sync, never replaces the last good copy and never blocks other files.
- Good files and reports are cached on the PC: trips open offline after a restart.
- **Try Demo** loads simulated sample trips, badged **DEMO**. They no longer load by themselves.

## Replay
![Replay](img/studio-replay-demo.png)
- Map (dark street or satellite) with the route coloured by speed or boost, the car marker, **Follow Car** and
  **Recenter**. Without tiles (offline) the route and marker still draw. No GPS in the trip: "No GPS recorded".
- Charts and the **At cursor** readout (speed, gear, RPM, boost, pedal, oil, coolant, intake air) follow the
  same clock. Slow temps show how old their last reading is; inside a recording gap everything says NO DATA.
- Bottom bar: Play/Pause, 1×/2×/4×, scrubber (gaps hatched), elapsed/total, Loop; **Replay** at the end.
  Keys: Space = play/pause, ←/→ = 5 s, Shift+←/→ = 30 s. Clicking the chart or the route seeks.
- **Engineer Report** tab: the phone's report; yellow times jump the replay to that moment.

![Gap](img/studio-replay-gap.png)

## Workbench
- Presets: **Driving** (speed, rpm, throttle, gear, long/lat G), **Engine** (rpm, throttle, boost, gear, charge air,
  coolant/oil, long G), **Compare** (trip A solid, trip B dashed, lined up on the chosen pulls).
- X axis: **Time**, **Distance**, or **RPM** (plots a pull against rpm: best for comparing).
- One Z-yellow cursor across every trace and the map. Scroll to zoom, drag to pan, double-click for the whole trip.
- Each trace shows its **real capture rate** (Hz). Slow sensors (oil, coolant at ~1 Hz) draw as steps from one real
  reading to the next, with dots on the readings when zoomed in; "held 0.7 s" tells you how old the value under the
  cursor is. Nothing is interpolated. Gaps in the recording are hatched; OBD link drops say so.
- Above the traces: the route (coloured by push, only if the phone included precise GPS), the **shift list**
  (shift-light grade and cue→lock time, boost recovery, watch bookmarks; click to jump) and the **AI findings**.
![Ask about this trip](img/studio-ask.png)
- **Ask about this trip** (next to AI findings): chat with a race engineer about the trip on screen. Uses your free
  Google AI Studio key (Gemini) or, optionally, a paid OpenAI key; set it under *settings* in the panel. The key is
  kept in Studio's settings on this PC only, never in trip files or exports. The model sees the phone's summary and
  debrief, time-stamped moments, 1-second sample windows around graded shifts and boost recovery, every full-throttle
  pull (IAT rise, boost taper, spool), the SAE dyno, setup A/B against trip B if one is picked, Mode 22 byte
  candidates and trends against the other trips in the library. **Never GPS.** Times in answers like `[9:32]` are
  buttons: click one and the cursor jumps there. **Copy prompt for ChatGPT** puts the same instructions and context on
  the clipboard for the ChatGPT, Gemini or Claude apps.
  Models: `gemini-flash-latest`, falling back to `gemini-flash-lite-latest` (Google retired `gemini-2.5-flash` on
  2026-10-16); OpenAI `gpt-5-mini` then `gpt-4.1-mini`.
- Inspector (right, collapsible): trip facts, privacy flags, checksum, SAE factor, every channel with its Hz and value at the cursor.

## Setup A/B · Dyno
![Setup A/B](img/studio-ab.png)
- Headline: same-gear acceleration window time (3,000–6,500 rpm, or 4,500–6,500), median of comparable pulls,
  with pull count, spread, setup tags, road grade and starting charge-air temp for each side. If the difference is
  smaller than the run-to-run spread, it says so.
- Spool, boost taper, peak WHP, charge-air rise, recovery time and start temp, side by side.
- Virtual dyno in two separate charts: **Raw** (as measured) and **Weather-Adjusted** (SAE J1349 from the car's own
  baro/ambient PIDs, else the weather at trip start).
- Charge-air rise after each pull, and post-shift boost recovery per upshift.

## Mode 22 Lab
![Mode 22 Lab](img/studio-mode22.png)
- Needs raw captures in the trip: phone **Garage → Cloud & Backup → Raw Mode 22 captures** on, then capture a DID
  in Data → Mode 22 scanner.
- Byte grid of every reply (bytes used by the formula highlighted), proposed formulas fitted to the reference PIDs,
  your own formula (same safe parser as the phone), decoded vs reference overlay, residual error, RMSE / max / bias / r.
- **COPY FOR PHONE** / **SAVE .JSON** → on the phone: **Data → Import from ZLink Studio** → paste. It becomes a
  custom channel. Verify it against a gauge before trusting alerts.

## What it doesn't do yet
- Satellite and street tiles need internet; cached trips, charts and the route outline work offline.
