# Part 1 · What ZLink is

ZLink is your own telemetry and trip app for the 2025 Nissan Z (RZ34, 6-speed manual, VR30DDTT twin-turbo V6). An Android phone talks to an OBD-II adapter plugged into the car's diagnostic port. ZLink shows live data in a cockpit-style screen, records every drive automatically, and lets you replay and analyse each one afterwards.

A companion app on the Galaxy Watch puts shift cues and alerts on your wrist as buzzes, measures your heart rate and your shifting hand, and can record a drive on its own when the phone isn't there. The phone also works without an adapter, from its own GPS and motion sensors.

<div class="note"><b>How to read this guide.</b> Every feature carries a status tag:
<span class="b b-built">BUILT</span> in the app and checked on simulated drives ·
<span class="b b-test">BUILT · UNTESTED</span> compiled and published, not yet tried on the real car, phone or watch ·
<span class="b b-plan">PLANNED</span> specified, not built yet ·
<span class="b b-no">NOT POSSIBLE</span> blocked by Android, Samsung or the hardware.
Nothing has been driven on the real car yet: no adapter has been bought, so every "built" feature has only run on the simulator.</div>

<div class="facts">
<div><b>Car</b><span>2025 Nissan Z · 6MT · VR30DDTT 3.0 L twin-turbo</span></div>
<div><b>Phone</b><span>Android, app installed as an APK (sideloaded)</span></div>
<div><b>Adapter</b><span>OBDLink MX+ (Bluetooth Classic) or CX (Bluetooth LE); any ELM327-compatible adapter works. Optional: the phone works without one</span></div>
<div><b>Watch</b><span>Galaxy Watch Ultra (Wear OS), ZLink-Wear app 0.4, sideloaded from a computer</span></div>
<div><b>Version</b><span>Phone v0.6 + connection passes 1–3 · watch 0.4 · v0.4 roadmap partly planned</span></div>
<div><b>Try without the car</b><span>Built-in demo drive (Garage tab) and the web preview</span></div>
<div><b>Install</b><span>See Part 4 · Install and update</span></div>
</div>

## How ZLink reads the car

1. **Connect.** ZLink pairs with the adapter over Bluetooth LE or Bluetooth Classic (SPP). If the link drops, it reconnects in the background and the trip keeps recording.
2. **Wake the adapter.** It sends the ELM327 setup commands (echo off, headers off, adaptive timing, automatic protocol). It detects OBDLink's STN chip, which allows faster requests.
3. **Ask the car what it supports.** The car answers bitmaps (PIDs 00, 20, 40, 60, 80, A0) listing every standard reading it can give. ZLink only polls those, so the Data tab really is "everything the car reports".
4. **Poll fast and slow.** Fast channels (rpm, speed, throttle, boost, load, timing) are asked for every cycle, up to 6 in one request on CAN. Slow channels (temperatures, fuel, battery) rotate one per cycle. Nissan-specific channels found with the scanner are read about once a second.
5. **Add the phone.** GPS gives position, heading and altitude. The accelerometer and gyro at 100 Hz give G-force. ZLink learns which way the phone faces by matching its readings to the car's own speed changes, so any mount angle works.
6. **Work out the rest.** ZLink calculates:
    - the current gear, from rpm ÷ wheel speed against Nissan's 6MT ratios
    - boost, from manifold pressure minus barometric pressure
    - Push score, wheel slip, intercooler efficiency, knock retard
    - shift grades and corners
7. **Record.** Every sample goes into an on-phone database. A trip starts when rpm passes 400 and ends 15 s after the engine stops. Trips under 0.5 mi or 2 min are marked as short errands.

**Nissan-only data.** Oil pressure, per-cylinder knock, wastegate duty, transmission temperature, TPMS, wheel speeds and S-Mode status sit behind Nissan's own Mode 22 codes. Nissan doesn't publish them for the RZ34. ZLink includes a scanner to find them on your car. Each one you find can be assigned to a "feature slot", and the matching feature switches from its estimate to the real value.

# Part 2 · The phone app today

## The app at a glance

Screens from the demo drive. The phone app shows the same layout with live car data.

<div class="gallery">
<figure><img src="live1.png"><figcaption>Live: tach, gear, shift guide</figcaption></figure>
<figure><img src="live2.png"><figcaption>Live: boost, G-force, vitals</figcaption></figure>
<figure><img src="live3.png"><figcaption>Live: engine health, tires, warnings</figcaption></figure>
<figure><img src="drag.png"><figcaption>Drag mode: timer and results</figcaption></figure>
<figure><img src="stealth.png"><figcaption>Stealth mode</figcaption></figure>
<figure><img src="trips.png"><figcaption>Trips list</figcaption></figure>
<figure><img src="trip1.png"><figcaption>Trip: heat map and callouts</figcaption></figure>
<figure><img src="trip2.png"><figcaption>Trip: synced chart and stats</figcaption></figure>
<figure><img src="trip3.png"><figcaption>Trip: health and shift grades</figcaption></figure>
<figure><img src="trip4.png"><figcaption>Trip: corner analysis</figcaption></figure>
</div>

## Live screen

- **Shift light bar.** 18 LEDs fill green → amber → red and flash red at the shift point (6,500 rpm).
- **Header.** Yellow ZLink logo, a red REC pill with the trip timer (tap to start or stop), a moon button for Stealth mode, and a LIVE pill with the adapter name (amber "RECONNECTING" during a dropout).
- **Drive modes.** Daily, Backroad, Circuit and Drag change the shift points and what the Live screen shows.
- **Tachometer.**
    - 0–8,000 rpm arc with fine ticks and a glowing yellow sweep
    - red zone from the 6,800 rpm redline
    - red peak-hold tick for the session's highest rpm (long-press to reset)
    - big centre speed, a glowing gear box beside the rpm readout, and "×1000 RPM" under it
- **Shift guide.** One pill under the tach. It shows one of these:
    - "▲ SHIFT NOW" at the mode's shift point
    - "▼ 3RD · BLIP TO 4,250" while braking with the clutch about to go in. This rev-match target hides if SynchroRev is on.
    - after each shift, its grade (smooth / ok / rough, or clutch slip) and how far the revs were off

The S-Mode tag shows SynchroRev on, off or unknown.

- **Turbo Boost gauge.** Cyan arc in boost, grey under vacuum ("PSI VAC"), with a zero tick and a red peak tick.
- **G-Force meter.**
    - friction circle with 0.5, 1.0 and 1.5 g rings
    - ACCEL / BRAKE / L / R labels
    - a comet trail of the last second and a dashed red ring at the session's peak G
- **Throttle and Engine Load bars.**
- **Six vitals tiles.** Oil temp (blue with "WARMING UP" when cold), coolant, charge air ("HEAT SOAK" when hot), ignition timing, battery voltage, live Push score. Each shows its session peak.

- **VR30DDTT Health card.**
    - **Intercooler efficiency.** Measured if the car reports compressor outlet temperature, otherwise estimated from boost.
    - **Knock Guard.** "OK", or the degrees of timing retard.
    - **Wastegate duty.** When available.
    - **Boost taper.** How much boost falls off at high rpm on a full-throttle pull.
- **Tire card.** Pressure and air temperature for each wheel, coloured blue (cold), green (optimal), orange (hot) or red (overheated). It needs the TPMS codes from your car. The demo shows simulated tires.
- **Smart warnings.**
    - amber "Oil warming up: Keep under 4,000 RPM until 176°F"
    - yellow "Heat Soak – High Charge Temp" above 135°F
    - violet "Timing Retard Detected: −2.5° (Fuel/Heat Limit)"
    - red for hot oil or coolant
    - amber while reconnecting

## Drag mode

- Come to a full stop and the timer arms (green). Launch and it runs.
- **Times recorded:** 0–30, 0–60, 0–100 mph, 0–100 km/h, 60 ft, ⅛ mile and ¼ mile with trap speed, plus rolling 30–70 and 40–80 mph.
- Each standing run also stores **launch RPM** and **peak wheel slip** in the first 60 ft. Live RPM and slip show while the run is going.
- **Slope check.** GPS altitude gives the slope of every run. Runs on more than ±1% slope are flagged, Dragy-style.

## Stealth mode

A black screen with dim speed and gear only, so OLED pixels stay off and the phone stays cooler. The display redraws 4 times a second instead of 30. Logging continues at full rate. Long-press to exit.

## Trips list

- A summary bar: drives, total distance, top speed, peak G, best Push score.
- One card per trip: the route's silhouette, date and time, duration, drive mode, best 0–60, and a glowing Push ring labelled CRUISE (under 35), SPIRITED (35–59) or ATTACK (60+).
- Short errands can be hidden. Pull down to refresh.

**Push score** blends the trip's average intensity with its 90th percentile. A few hard corners count even on a long cruise. Intensity mixes throttle, rpm, boost and G-force.

## Trip detail and playback

- **Header.** Date, time, mode, Push label and ring.
- **Map.** Tactical dark map (real street tiles on the phone) with the route coloured by your choice of heat mode:
    - Throttle + boost, G-force, Speed, or Gear
    - a halo under the route, green start and red finish dots
    - glass callout pills for top speed, peak boost, hardest braking, peak cornering and hardest pull. Tap one to jump there.
    - numbered corner markers
- **Car marker.** A heading-rotated arrow with a view cone and a fading cyan trail follows playback.
- **G-G meter and readouts.** Friction circle with lateral/longitudinal values, a glowing gear badge, rpm and speed, and bar meters for throttle, boost and braking G.
- **Telemetry chart.** Stacked lanes for rpm, boost, speed and throttle with gradient fills, a push-heat strip on top, event markers, a glowing cursor and a timestamp pill. Drag anywhere to scrub. Zoom 1×, 4× or 16× around the cursor.
- **Transport.** Previous peak, Play/Pause and next peak, at 0.5×, 1×, 2× or 4× speed. Map, G-G, readouts and chart all move together.

- **Trip stats.** Distance, duration, average and top speed, climb and descent, % time in boost, % time above 75% throttle, peak boost, max rpm, max lateral G, hardest braking.
- **VR30DDTT thermal strip.** Peak oil, coolant and charge-air temperatures with colour-coded bars.
- **Engine health.** Knock events (with worst retard), lowest intercooler efficiency under boost, seconds in heat soak, max wastegate duty, peak launch slip.
- **Shifts.** A smooth / ok / rough bar for every shift in the trip, plus the rough ones listed (for example "4 → 3 downshift · 31% rpm gap"). Tap to jump there.
- **Corners.** Every detected corner numbered L/R, with entry, apex and exit speed, apex G and apex throttle. A small green or red number compares apex speed with your best at the same bend on other trips.
- **Acceleration runs** found in the trip, with slope.
- **Export** as CSV (every sample) or GPX (route with time and elevation), shared through Android's share sheet.

## Data tab

- **Phone sensors.** Lateral and longitudinal G with sparklines, calculated gear, GPS position, altitude.
- **Every standard reading the car reports.** Live, with sparklines.
- **Trouble codes.** Read with one tap (Mode 03).
- **Mode 22 scanner.**
    - Pick a module (engine 7E0, transmission 7E1, or 7E2/7E3) and a code range, then scan while parked with the engine running.
    - Re-read any hit while revving or warming up to see what it tracks.
    - Save it as a channel with a formula (for example "(A*256+B)/10"), a unit, and optionally a feature slot (TPMS, knock, S-Mode, wheel speeds, wastegate and more).

## Garage tab

- **Connect.** Scan for Bluetooth LE adapters or pick a paired Bluetooth Classic one (OBDLink MX+), or start the demo drive.
- **Calibrate.** Zero the G-sensor with the phone in its mount and the car still. Flip lateral G if needed.
- **Car setup.** Transmission (6MT or 9AT ratios) and tire rolling circumference.
- **App settings.**
    - imperial or metric units, Night or Day theme, auto-record on/off
    - warning thresholds: oil warm and hot, coolant hot, charge-air heat soak

## Reliability built in

- **Bluetooth dropout recovery.** Two missed replies in a row trigger a background reconnect, retried with backoff for about a minute. ZLink skips protocol detection and PID discovery the second time. The trip stays open and records a short gap.
- **Crash-safe trips.** Samples are written to the database every 2 s. A trip left open by a crash is closed and summarised next time you connect.
- **Screen stays on while connected.** The UI is throttled to 30 fps, or 4 fps in Stealth mode.

## OBD feature coverage (v0.3 core)

| Area | Works with any OBD adapter today | Waits on Nissan codes from your car |
| --- | --- | --- |
| Live gauges | Speed, rpm, gear, boost, throttle, load, timing, temps, battery, G-force | — |
| Shift guide | SHIFT cue, rev-match target, shift grading, clutch-slip detection | S-Mode / SynchroRev status |
| Drag | All timers, trap speed, launch rpm, slope check | Precise wheel slip (wheel speeds) |
| Engine health | Intercooler efficiency (estimated), Knock Guard (from timing), boost taper | Per-cylinder knock, wastegate duty, oil pressure, trans temp |
| Tires | Card and colour bands ready | TPMS pressures and temps |
| Trips | Auto-record, maps, events, playback, corners, shifts, export | — |
| Reliability | Auto-reconnect, crash recovery, Stealth mode | — |
