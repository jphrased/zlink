# ZLink Studio (desktop)

Windows app for looking at ZLink trips on a big screen. It reads the `.zlink-trip` files the phone uploads to
Google Drive (through Google Drive for Desktop) and never changes them.

**Install**: download `ZLink-Studio-Setup.exe` from the repo's **studio-latest** release and run it. It isn't
code-signed, so Windows SmartScreen asks once: **More info → Run anyway**. It installs for your user only.

![Workbench](img/studio-workbench.png)

## Inbox (left)
- Finds `G:\My Drive\ZLink\trips` (or wherever Drive for Desktop put My Drive) and checks it every 10 s.
  **Change** lets you paste another folder.
- You can also drop `.zlink-trip` files anywhere on the window.
- Every file is checked (format, schema version, column lengths, SHA-256) before it is shown. A file that is still
  syncing fails the check and is retried. Problems are listed under **Not imported**.
- Good files are copied into Studio's own cache, so trips stay available offline and after you delete them from Drive.
- Same trip, newer revision (you edited tags or a debrief arrived): the newer one replaces the old. Same revision but
  different content: both are kept and the copy is marked **CONFLICT**.
- **+ B** picks a second trip for Compare and Setup A/B. Demo trips (simulated) load on first launch.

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
- Sign in to Google Drive directly (it uses Drive for Desktop's folder). That needs a separate Desktop OAuth client later.
- Map tiles (the route draws on a plain background, fully offline).
