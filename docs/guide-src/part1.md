# Part 1 · What ZLink is

ZLink is your own telemetry and trip app for the 2025 Nissan Z (RZ34, 6-speed manual, VR30DDTT twin-turbo V6). An Android phone talks to an OBD-II adapter plugged into the car's diagnostic port. ZLink shows live data on a portrait Live screen and a landscape cockpit, with a 3D model of the Z that moves with the car. It records every drive by itself and lets you replay and analyse each one afterwards, on the phone or on a PC.

The system has three apps:

- **ZLink (phone).** Live data, the Shift Coach, trips, replay, trouble codes and the AI debrief.
- **ZLink Wear (Galaxy Watch).** Shift cues and alerts as buzzes on your wrist, heart rate, how your shifting hand moves, and drives recorded on the watch alone when the phone isn't there.
- **ZLink Studio (Windows PC).** Opens the trips the phone uploads to Google Drive and replays them on a big screen with the 3D car, the map, charts and an AI coach.

The phone also works without an adapter, from its own GPS and motion sensors.

<div class="note"><b>How to read this guide.</b> Every feature carries a status tag:
<span class="b b-car">PROVEN IN CAR</span> worked on your real drives (December 13 to 20) ·
<span class="b b-built">BUILT</span> in the published app and checked by the automated tests and simulated drives, not yet confirmed in the car ·
<span class="b b-test">BUILT · UNTESTED</span> compiled and published, not yet tried on the real phone, watch or PC ·
<span class="b b-rev">IN REVIEW</span> written and waiting in a pull request, not in the app you have yet ·
<span class="b b-plan">PLANNED</span> specified, not built ·
<span class="b b-no">NOT POSSIBLE</span> blocked by Android, Samsung or the hardware.</div>

<div class="facts">
<div><b>Car</b><span>2025 Nissan Z · 6MT · VR30DDTT 3.0 L twin-turbo</span></div>
<div><b>Adapter</b><span>OBDLink MX+ (Bluetooth Classic, STN2255), used on every real drive. Any ELM327-compatible adapter works; the phone also works without one</span></div>
<div><b>Phone</b><span>Galaxy S25 Ultra. ZLink 0.11, build 147 (December 18), installed as an APK and updated from inside the app</span></div>
<div><b>Watch</b><span>Galaxy Watch Ultra. ZLink Wear 1.1, build 147, updated through the phone</span></div>
<div><b>PC</b><span>ZLink Studio 0.13 for Windows, build 53</span></div>
<div><b>Real drives</b><span>Eight trips logged from December 13 to 20, each reviewed for how the app behaved</span></div>
<div><b>Try without the car</b><span>Demo Drive on the phone (Live and Garage), Demo Drive on the watch, Try Demo in Studio</span></div>
<div><b>Install</b><span>See Part 7 · Install and update</span></div>
</div>

## How ZLink reads the car

1. **Connect.** ZLink pairs with the adapter over Bluetooth Classic (OBDLink MX+, LX) or Bluetooth LE (OBDLink CX and others). If the link drops it reconnects in the background and the trip keeps recording. <span class="b b-car">PROVEN IN CAR</span>
2. **Wake the adapter.** It sends the ELM327 setup commands and detects OBDLink's STN chip, which allows faster requests. On your Z the adapter settles on CAN (11-bit, 500 kbit).
3. **Ask the car what it supports.** The car answers bitmaps listing every standard reading it can give. ZLink polls only those, so the Data tab really is "everything the car reports".
4. **Poll fast and slow.** Fast channels (rpm, speed, pedal, boost, load, timing) are asked for together, six in one request. On your car the fast loop runs at about 5 times a second. Slow channels (temperatures, fuel, battery) rotate one per cycle.
5. **Add the phone.** GPS gives position, heading and altitude. The accelerometer and gyro give G-force. ZLink learns which way the phone faces from the car's own speed changes, so any mount angle works.
6. **Work out the rest:**
    - the current gear, from rpm and wheel speed against the 6MT ratios and your tire size
    - boost, from manifold pressure minus barometric pressure
    - Push score, wheel slip, intercooler efficiency, shift grades and corners
7. **Record.** Every sample goes into the phone's database in small batches, so a crash loses at most a second or two. A trip starts when the engine starts, and closes 60 seconds after the engine stops. A trip under 0.5 mi or 2 min is marked as a short errand.
8. **Upload.** Each finished trip is written to Google Drive (My Drive/ZLink/trips) with a plain-text report beside it, so Studio can open it. <span class="b b-car">PROVEN IN CAR</span>

### What your Z answers <span class="b b-car">PROVEN IN CAR</span>

Your first drive (December 13) showed which standard readings the RZ34 gives:

| Answers | Does not answer |
| --- | --- |
| Load, coolant, fuel trims, manifold pressure, rpm, speed, timing, intake temperature sensors (PID 68), throttle plate, pedal, run time, barometer, battery voltage, ambient temperature, **oil temperature (PID 5C)**, torque reference (536 Nm), **turbo speed (PID 74, peaked at 176,000 rpm)**, **odometer (PID A6)** | Fuel pressure, older intake temperature (0F), MAF (10), oil pressure and the other Nissan-only readings below |

Quirks ZLink now corrects for: the pedal reads 12.9 % at rest and 91 % floored, so ZLink rescales it to 0–100 %. The throttle plate tops out at about 82 %. Intake air comes from PID 68, not the usual 0F.

**Nissan-only data.** Oil pressure, per-cylinder knock, wastegate duty, transmission temperature, TPMS, wheel speeds and S-Mode status sit behind Nissan's own Mode 22 codes, which Nissan doesn't publish for the RZ34. ZLink includes a scanner to find them on your car. Each one you find can be saved to a "feature slot", and the matching feature switches from its estimate to the real value. None have been found yet, so knock is shown as an estimate and oil pressure alerts stay off.

# Part 3 · The phone app today

The phone app has five tabs along the bottom: **Live**, **Coach**, **Data**, **Trips** and **Garage**. Since December 16 it uses the slate-glass look: a dark slate background, glass cards and ice-cyan accents, with amber and red kept for shift cues, warnings and Mark Issue. Pictures of every screen are in Part 2.

## First launch <span class="b b-built">BUILT</span>

A five-second intro clip of the Z plays the first time ZLink opens (and once after an update that adds it). Tap to skip.

## Live screen (portrait) <span class="b b-built">BUILT</span>

- **Header.** ZLink logo, a red REC pill with the trip timer, a moon button for Stealth mode, and a status pill with the real source ("LIVE · OBDLINK MX+", "OFFLINE", or "DEMO").
- **Drive modes.** Daily, Backroad, Circuit and Drag change the shift points, the cues and what the screen shows. <span class="b b-rev">IN REVIEW</span> a fifth mode, **AUTO**, becomes the default: it switches to Spirited after two hard pulls and back after a minute of calm driving.
- **The 3D stage.** A 3D model of your Z sits on a lit pedestal and moves with the car: wheels turn with speed, the body leans with G-force. Small gauges (speed, gear, rpm, boost) sit around it. Pick a view under it:
    - **Live View** (the gauges around the car), **Exterior** (the whole car), **Cockpit** (from the driver's seat)
    - **Demo Pull** plays a simulated full-throttle pull when you aren't connected
    - **X-Ray** shows the drivetrain through the body
- **Not connected.** One panel with one instruction: **CONNECT TO YOUR Z** (your last adapter) or **PHONE ONLY (NO ADAPTER)**.
- **One shift and alert strip.** "SHIFT NOW", a rev-match target, or the single most important warning, with "+1" if more are waiting. Warnings are labelled **Factory Warning**, **Measured**, **ZLink Advisory** or **Status**, so you can tell the car's own limits from ZLink's suggestions.
- **Cards below:** GPS route of the last minute, Performance (boost, G-force, rpm, trip time and average speed), Boost & intake air chart, and an **AI Coach** box where you can type a question about your latest drive.
- **Vitals tiles.** Oil temp ("WARMING UP" when cold), coolant, intake air, ignition timing, battery and Push score. You can promote any other reading to a tile from the Data tab.
- **Tap any reading** for a sheet that says where it comes from (OBD, phone, watch or simulator), whether it is measured, estimated, stale or unavailable, which PID it uses and how old the last value is.

## Landscape cockpit <span class="b b-built">BUILT</span>

Turn the phone sideways for a full-width cockpit:

- **Left:** speed, gear and the tach strip (0–7,000 rpm, with the same shift target as the Coach), plus oil, coolant and intake-air readouts.
- **Centre:** the 3D twin with buttons for X-Ray Drivetrain, Exterior, Cockpit, Demo Pull, Cluster and MFD views.
- **Right:** four pages: **Drive** (boost, pedal, G-force, knock), **Shifts**, **Therm** and **Diag**.
- **Bottom:** **Mark Issue** (flags a moment for the drive black box) and **Bookmark** (marks a moment to look at later).

## Coach tab (Shift Coach) <span class="b b-built">BUILT</span>

A full-screen shift light you can read from the corner of your eye. The whole screen fills from the bottom as the revs climb toward the shift point, and the colour says what to do:

- **Charge** (dark, green floor) at 3,400 rpm to go, **Build** (yellow-green) at 750 to go, **Get Ready** (orange) at 300 to go
- **Shift** (full green, one pulse) at the target, with "↑ 4TH SHIFT NOW"
- **Downshift** (cyan, chevrons pointing down) with the rev-match blip target, for example "↓ 3RD · BLIP TO 3,878 RPM"
- **Over-rev** (red) past the shift point, and **RPM signal lost** (grey) when the rpm reading goes stale, so it never shows an old number as if it were live
- **Reduced motion:** if Android's "remove animations" is on, the fill is steady with no pulses

Downshift cues follow the drive mode: Daily gives no braking cues, and no cue ever asks for a gear that would pass the redline. <span class="b b-rev">IN REVIEW</span> Long-press the rpm figure to see how far behind the car the screen is running; the review also cuts that delay from about a quarter second to almost nothing.

**Watch calibrate.** A button on the Coach tab opens the shifter calibration on your watch. <span class="b b-rev">IN REVIEW</span> a guided version walks through Neutral, 1st to 6th and Reverse step by step on the phone while the watch measures.

## Drag mode <span class="b b-built">BUILT</span>

- Come to a full stop and the **ZLink Launch Timer** arms. Launch and it runs. (It is ZLink's own timer; it never assumes the car's launch control is on.)
- **Times:** 0–30, 0–60, 0–100 mph, 0–100 km/h, 60 ft, ⅛ and ¼ mile with trap speed, rolling 30–70 and 40–80 mph.
- Each standing run stores launch rpm and peak wheel slip. Runs on more than ±1 % slope are flagged. A standing run that doesn't reach 60 mph within 15 s is dropped, so ordinary pull-aways aren't timed.
- **Drag preflight** checks before a run that the oil is warm (175 °F), the road is flat (within ±1 %) and, once its Nissan code is found, the wheel is straight. Discard a bad run, or label a good one so it feeds the A/B test.

## Stealth mode <span class="b b-built">BUILT</span>

A black screen with dim speed and gear only, so OLED pixels stay off and the phone stays cooler. Logging continues at full rate. Long-press to exit.

## Trips list <span class="b b-car">PROVEN IN CAR</span>

- A summary bar: drives, distance, top speed, peak G, best Push score.
- Filters: All, OBD trips, Since last mod, Drag runs, Watch solo.
- One card per trip: route outline, date and time, duration, drive mode, distance, peak boost, max G, top speed, and a Push ring labelled CRUISE, SPIRITED or ATTACK.

## Trip detail and replay <span class="b b-built">BUILT</span>

- **AI debrief** first: at most three points, each with a "Show me this moment" button that jumps the replay there.
- **Ask Your Z.** Type a question about the trip. With a free Gemini key (or OpenAI or Claude) it answers from the trip's numbers and cites moments as times you can tap. **Send to AI App** copies a ready-made prompt for ChatGPT, Gemini or Claude, and **Paste Debrief** saves their answer with the trip. GPS is never included.
- **Map** with the route coloured by throttle and boost, speed, boost, G-force or gear, with callout pins for top speed, peak boost, hardest braking and best corner. MapLibre with OpenFreeMap street tiles or Esri satellite, no key needed. If the map can't load it shows a route sketch and a **Try map again** button instead of spinning forever.
- **Replay scrubber** right under the map. Play, pause and jump between peaks at 0.5× to 4×. One clock drives the map marker, readouts and charts, so they always show the same moment. Gaps where the adapter dropped are shown as gaps, never drawn as flat lines.
- **Landscape replay.** Turn the phone sideways for the replay with the 3D twin moving as the car did.
- **Tabs:** **Driving** (stats, shifts, corners, acceleration runs), **Engine** (thermal peaks with time in range, engine health, boost retention, virtual dyno) and **Data** (every channel).
- **Export** as CSV or GPX through Android's share sheet.

## Data tab <span class="b b-built">BUILT</span>

- **Engine thermals, boost and intake, timing and battery** at a glance, with a VR30DDTT Health card (intercooler efficiency, knock estimate, wastegate duty, boost taper) and tires.
- **All data:** every standard reading the car reports and the phone's own sensors, with sparklines and the real poll rate of each.
- **Verify Sensors.** Mark a reading as checked against the car's own gauge. Oil pressure alerts stay off until that sensor is verified.
- **Trouble codes** (stored, pending and permanent) with the freeze frame and a case history, **emissions readiness** recorded at every connect, and **voltage baselines** (resting, cranking, charging).
- **Mode 22 scanner** with a **Decode** helper that suggests a formula for a captured value. Save a hit as a channel, assign it to a feature slot, or promote it to a Live tile.
- **From ZLink Studio:** paste a channel set that you built in Studio.

## Garage tab <span class="b b-built">BUILT</span>

- **Your car** card: 2025 Nissan Z Performance, 6MT, mods count, shift point.
- **OBD adapter** and **Galaxy Watch** status, **Find Adapter**, **Try Demo Drive**, and a one-time "Before you plug in" caution.
- **Readiness** card and a 30-second health check. **Factory Service Planner** with Nissan's 2025 Z schedule (oil 10,000 mi / 12 months, brake fluid 20,000 mi / 24 months, and so on), fluids and the dipstick top-off log. Factory numbers are marked as such; anything ZLink suggests is marked "ZLink Advisory".
- **Tires (front / rear).** Presets for the factory tires and <span class="b b-rev">IN REVIEW</span> Michelin Pilot Sport All Season 4 (265/40ZR19 front, 285/35ZR19 rear). The gear and shift maths use the rear tire's real rolling circumference, and ZLink can learn it from your drives.
- **Mods, setup and fuel log**, **My Z Baseline**, **Setup A/B test**.
- **AI race engineer:** pick Gemini (free key from Google AI Studio, the default), OpenAI or Claude, and paste the key. Keys stay in Android's encrypted storage.
- **Cues & watch:** phone vibration and voice cues, watch buzz style, Test Watch Buzz, Calibrate on Watch.
- **Car Bluetooth & phone-only:** start a session when the phone connects to the car's Bluetooth.
- **Google Drive sync**, **App updates**, **Drive black box**, backup and restore, units, theme and warning thresholds.

## Reliability built in

- **Durable recording.** Samples are written in small batches through one queue, and a trip left open by a crash is closed and summarised next time. <span class="b b-built">BUILT</span>
- **Engine-off close.** The session ends 60 s after the engine stops, and a key-off failure ends the trip instead of trying to reconnect for hours. <span class="b b-car">PROVEN IN CAR</span>
- **Fresh sensors only.** If GPS or the motion sensors stop updating, the reading goes blank and the sensor restarts. A stale position is never shown as current. <span class="b b-car">PROVEN IN CAR</span>
- **Watch link recovery.** One failed message no longer cuts the watch off for the rest of the drive. <span class="b b-built">BUILT</span>
- **Auto-connect.** <span class="b b-rev">IN REVIEW</span> ZLink reconnects to your adapter by itself when the car comes on, retrying at 0, 3, 5, 10, 20 and 30 s, and stops if you tap Disconnect.
- **Drive black box.** Every trip keeps a diagnostics log: the last 200 adapter replies, gaps, stalls, frozen or spiking channels, and every Mark Issue. It is uploaded as a readable report beside the trip, and **Copy Diagnostic Report** puts it on the clipboard. GPS is never in it. <span class="b b-car">PROVEN IN CAR</span>
