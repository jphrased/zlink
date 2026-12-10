# ZLink Feature Specification v0.4

Dec 9, 2026 · @Jay

## Overview

ZLink v0.3 already ships about a third of this list, so v0.4 is mostly scoring, history and sharing on top of the existing analysis code. The car-side unknowns (Nissan Mode 22 codes) are the main risk. Every feature that needs one has a working fallback or a clear "needs code" state.

Conventions used below:

- **Units.** Internal storage is metric: km/h, kPa gauge boost, °C, metres. Display follows the Imperial / Metric setting.
- **Sample.** One logged frame (about 15–60 Hz depending on the adapter) with speed, rpm, throttle, boost, gear, G, GPS, plus `v{}` for every other channel.
- **Feature slot.** A Mode 22 channel found with the Data-tab scanner and saved under a reserved key (for example `knock`, `tp_fl`). Code: `src/telemetry/derived.ts` `SLOTS`.
- **Status.** Built = in v0.3. Partial = the core exists, the spec adds to it. New = not started.

| # | Feature | Status | Depends on Nissan code? |
| --- | --- | --- | --- |
| A1 | Shift Quality Score + Smooth Shifts % | Partial (grades smooth/ok/rough, slip flag) | No (S-Mode slot optional) |
| A2 | Corner / Sector Coach | Partial (corner table, apex-speed delta) | No |
| A3 | Launch Consistency Log | Partial (launch rpm, slip, 60 ft per run) | Wheel speeds improve slip |
| B4 | Oil pressure map | New | Yes (oil pressure DID) |
| B5 | Knock history with context | Partial (Knock Guard, trip count) | Better with knock DID |
| B6 | Trans / diff temperature trends | New | Yes |
| B7 | Spool health score | Partial (boost taper, WGDC slot) | Commanded boost PID 70 or DID |
| B8 | Intercooler efficiency | Built | No (better with compressor-out temp) |
| C8 | Smart alerts | Partial (oil warm-up, heat soak, knock) | No |
| C9 | Mount self-check | New | No |
| C10 | Session Summary Card | New | No |
| D11 | Run cards, GPS blur, highlight clip | New | No |
| D12 | Compare two trips | New | No |
| D13 | Video overlay | New | No |
| E13 | Adapter health | Partial (Hz, auto-reconnect) | No |
| E14 | Thermal / battery guard | Partial (Stealth mode) | No |
| E15 | External GNSS architecture | Partial (`GpsSource` interface) | No |
| F16 | Fuel economy + smoothness score | New | No (MAF or fuel-rate PID) |
| F17 | Maintenance log | New | No |
| F18 | Custom HUD layouts | New | No |
| — | TPMS dashboard | Built (UI, sim data) | Yes (TPMS DIDs) |
| — | Auto-reconnect, Stealth mode | Built | No |

## Implementation order

Build in four phases. Each phase ships as its own APK and finishes features that only need data ZLink already logs, before anything that waits on Nissan codes or new hardware.

1. **Phase 1 — Scores on existing data (v0.4).** A1 Shift Quality Score, A3 Launch Consistency Log, B5 knock history, C10 Session Summary Card, C8 smart alerts v2, E13 adapter health. Reason: all inputs are already recorded, so the work is mostly maths and UI.
2. **Phase 2 — Coaching and comparison (v0.5).** A2 Sector Coach with time deltas and saved favourite roads, D12 Compare Two Trips, F16 smoothness score and fuel economy, E14 thermal guard. Reason: these share one piece of infrastructure, distance-aligning two laps of the same road.
3. **Phase 3 — Car discovery (needs the adapter in the car).** One scan session finds DIDs for oil pressure, knock per cylinder, wastegate, commanded boost, trans and diff temps, TPMS, wheel speeds, S-Mode. Then turn on B4, B6, B7 and the TPMS card. Reason: blocked until a real scan; each slot plugs into UI that is already built.
4. **Phase 4 — Sharing and hardware (v0.6+).** D11 run cards with GPS blur, D13 video overlay, F18 custom HUD, F17 maintenance log, C9 mount self-check, E15 RaceBox, USB-C adapters, Mapbox. Reason: heaviest native work (camera, encoding, USB), and the least tied to driving data quality.

C9 mount self-check moves into Phase 1 if timed runs show inconsistent G readings.

## Data sources

Standard OBD-II PIDs cover the core channels. Turbo, transmission and chassis detail on the RZ34 sits behind Nissan's unpublished Mode 22 codes. Discovery asks the car which PIDs it supports, so a missing PID simply hides its feature.

| Source | Key | What it is | Rate | Used by |
| --- | --- | --- | --- | --- |
| PID 0C / 0D | `rpm`, `speed` | Engine speed, vehicle speed (ABS wheel average) | Fast | Gear calc, shifts, launches, corners |
| PID 11 / 49 | `throttle`, `pedal` | Throttle plate, accelerator pedal | Fast | Shifts, launches, smoothness |
| PID 0B / 33 | `map`, `baro` | Manifold and barometric pressure, giving boost | Fast | Spool, intercooler, knock context |
| PID 04 | `load` | Calculated load | Fast | Knock cells, spool cells |
| PID 0E | `timing` | Ignition advance | Fast | Knock Guard fallback |
| PID 0F / 68 | `iat`, `iatSensor` | Intake air temp (which sensor is unverified) | Slow | Intercooler |
| PID 77 / 75 | `cact`, `compOut` | Charge-air cooler temp, compressor outlet temp | Slow | Intercooler (measured) |
| PID 70 | `boostCmd` (new) | Commanded vs actual boost | Slow | Spool health |
| PID 72 / 74 | `wgdc`, `turboRpm` | Wastegate command, turbo speed | Slow | Spool health |
| PID 5C / 05 | `oil`, `coolant` | Oil and coolant temp | Slow | Alerts, warm-up |
| PID 10 / 5E | `maf`, `fuelRate` | Air mass, fuel rate | Fast / slow | Fuel economy |
| Mode 22 slot | `oilPress` (new) | Oil pressure | 2 Hz | B4 |
| Mode 22 slot | `knock`, `knock1`–`knock6` | Knock retard (worst / per cylinder) | 2 Hz | B5 |
| Mode 22 slot | `transTemp`, `diffTemp` (new) | Gearbox and diff oil temp | 1 Hz | B6 |
| Mode 22 slot | `tp_*`, `tt_*` | TPMS pressure and air temp per wheel | 0.5 Hz | TPMS |
| Mode 22 slot | `ws_fl` … `ws_rr` | Individual wheel speeds | 10 Hz if possible | Launch slip |
| Mode 22 slot | `smode`, `clutch` (new) | S-Mode switch, clutch switch | 2 Hz | Shift score |
| Phone | IMU | 100 Hz accelerometer and gyro, orientation learned on the fly | 100 Hz | G, shock penalty, mount check |
| Phone / RaceBox | GNSS | Position, ground speed, heading, altitude | 1 Hz phone, 25 Hz RaceBox | Maps, slip fallback, sectors |

**Polling budget.** CAN with STN batching gives about 15–25 fast cycles per second. Mode 22 slots are round-robined at 1–2 Hz total unless marked otherwise. Wheel speeds at 10 Hz would cost about 30% of the fast budget, so they are only polled in Drag mode.

## A. Driver feedback and coaching

### A1. Shift Quality Score

Every manual shift gets a 0–100 score, flashed on the Live screen and kept in the trip. It replaces v0.3's three-step grade (smooth / ok / rough) with a continuous number from the same detector.

**Data.** rpm, speed, throttle (fast PIDs); gear calculated from rpm ÷ wheel speed against the 6MT ratios (3.795, 2.325, 1.625, 1.272, 1.000, 0.795; final drive 3.538); phone IMU longitudinal G at 100 Hz. Optional slots: `clutch` switch, `smode`.

**Detection (built).** The gear calculation goes blank when the clutch is in (no ratio within 7%). It locks again in a different gear: that is a shift. The engagement moment is the last unlocked sample before lock-in, or the clutch-switch release edge when that slot exists.

**Calculation.**

- Target rpm = rpm the new gear needs at the engagement speed: speed ÷ tire circumference × 60 × gear ratio × final drive.
- Match error e = |actual rpm at engagement − target rpm|.
- Match score uses a curve, so small errors cost little and 800 rpm or more scores 0:

```latex
\text{Match} = 100 \cdot \left(1 - \min\left(1, \tfrac{e}{E_0}\right)^{1.3}\right), \quad E_0 = 800\ \text{rpm}
```

- Examples: 100 rpm off scores 93, 200 rpm scores 83, 400 rpm scores 59.
- Slip penalty: time t with the clutch unlocked and throttle above 20%. Penalty = min(40, (t − 300 ms) ÷ 20) once t passes 300 ms. With the `clutch` slot, slip is instead the rpm/ratio mismatch while the pedal is up.
- Shock penalty: peak longitudinal jerk J in the 400 ms after engagement (IMU low-passed at 20 Hz). Penalty = min(25, max(0, (J − 1.5 g/s) × 10)).
- Score = clamp(Match − Slip − Shock, 0, 100).
- Trip Smooth Shifts % = shifts scoring 80 or more ÷ all shifts × 100.
- SynchroRev on (`smode` = 1): downshift match is the car's work. Store the score but tag it "SynchroRev", and keep it out of Smooth Shifts %.

**UI.**

- Live: the shift guide pill flashes the score for 1.2 s after a shift. Green 85 and up, yellow 60–84, red below 60. Also shows "3→4 · 92".
- Trip: Smooth Shifts % ring, average score, and a strip of every shift coloured by score along the timeline. The worst 5 are tappable and jump playback there.
- Garage: score trend across the last 20 trips.

**Edge cases.**

- Skip shifts (2→4): valid; target uses the new gear.
- Ignore shifts below 15 km/h and "shifts" after more than 4 s in neutral (coasting).
- Heel-toe blips without a gear change are not shifts.
- Tire wear changes circumference about 1%. Auto-calibrate circumference from GPS speed on steady cruises.
- Clutch-kick launches and burnouts: excluded (speed below 15 km/h or slip over 2 s).

**Tunables.** E0 (default 800 rpm), smooth threshold (80), slip grace (300 ms), shock threshold (1.5 g/s), minimum speed (15 km/h), flash on/off.

### A2. Corner and Sector Coach

On a saved favourite road or track, ZLink times every sector and shows the delta to your personal best, live and after the run. v0.3 already detects corners and compares apex speed at the same bend.

**Data.** GPS (phone 1 Hz, or RaceBox 25 Hz), OBD speed for distance between fixes, gLat / gLon, throttle, heading.

**Setup.**

- Save favourite: on any trip, pick a start and end point on the map. ZLink stores gates (point, heading, 25 m width) and the route polyline.
- Sectors: automatic split gates halfway along each straight between detected corners, or user-placed gates. Track sessions use start/finish as gate 0.

**Calculation.**

- Gate crossing: intersect the car's path segment with the gate line. Interpolate the crossing time using speed-integrated distance between GPS fixes, so 1 Hz GPS still gives about ±0.1 s.
- Per corner (built): entry speed (1.5 s before lateral load), apex = minimum speed in the loaded stretch, exit speed (1.5 s after), apex G, apex throttle.
- Added: brake point = first gLon below −0.3 g before the corner, as metres before the apex. Throttle point = first throttle above 20% after the apex, as metres after it (negative = before the apex).
- Delta to PB per sector = this sector time − best sector time. Theoretical best = the sum of best sectors.
- Live running delta: align the PB trace by distance from the start gate and compare elapsed time at the same distance.

**UI.**

- Live (Backroad and Circuit modes): delta pill under the tach (−0.32 s green, +0.41 s red), refreshed at each gate and continuously in between.
- Trip: sector table (time, delta, entry / apex / exit, apex G, brake and throttle points) and numbered markers on the map coloured by delta.
- A "Coach" line per corner names the biggest gain, for example "Corner 4: brake 12 m later, apex speed is 6 mph below your best".

**Edge cases.** Traffic (drop runs where any sector is 40% or more slower than PB median and flag them "traffic"). Reverse direction (heading check at each gate). Partial runs (keep completed sectors only). Phone GPS drift of ±5 m is about ±0.2 s at 55 mph; recommend RaceBox for track use.

**Tunables.** Gate width (25 m), corner minimum G (0.25 g), minimum turn (25°), match radius (35 m), traffic filter (40%), delta display (time or speed).

### A3. Launch Consistency Log

Every standing start in Drag mode is stored with its inputs, results and a Launch Quality Score, and the last 5–10 can be compared side by side. v0.3 already records launch rpm, wheel slip and 60 ft on each run.

**Data.** rpm, speed, throttle, boost (fast PIDs); wheel-speed slots (`ws_*`) polled at 10 Hz in Drag mode; GPS altitude for slope; ambient temp.

**Stored per launch.** Launch rpm (rpm at the sample where speed passes 0.5 km/h), bog (launch rpm minus the lowest rpm in the first 1 s), peak and mean slip in the first 1.0 s, time spent above 20% slip, 60 ft, 0–30, 0–60, 0–100 mph, ¼-mile ET and trap, time to peak boost, slope %, ambient °F.

**Launch Quality Score.**

- RPM score: 100 inside the launch window (default 3,500–4,500 rpm), falling linearly to 0 at 1,500 rpm outside it.
- Slip score: 100 inside the target band (default 5–15%). Below it: 100 − (5 − slip) × 6, so 0% scores 70. Above it: 100 − (slip − 15) × 5, so 35% scores 0.
- 60 ft score: 100 − (actual ÷ best − 1) × 400, clamped to 0–100. 5% slower than your best scores 80. Before 3 launches exist, best = a reference time (default 2.10 s, adjustable).
- Bog penalty: 10 points per 400 rpm of bog above 1,200 rpm, at most 30.

```latex
\text{LQS} = 0.25\,\text{RPM} + 0.35\,\text{Slip} + 0.40\,\text{60ft} - \text{Bog}
```

**UI.**

- Drag panel: LQS ring and the four inputs right after the launch.
- Launches list: last 10 as a table (date, rpm, slip, 60 ft, 0–60, LQS). Select up to 5 to overlay rpm, slip and speed over the first 3 s on one chart.
- Consistency line: standard deviation of the 60 ft time over the last 5 launches.

**Edge cases.**

- Slip without wheel speeds: phone GPS at 1 Hz cannot resolve 1 s of wheelspin. Show "slip needs wheel speeds or RaceBox" and score slip as neutral (excluded, weights rescaled).
- Vehicle speed PID 0D may come from the driven wheels. Verify on the car before trusting it against GPS.
- Runs on slopes above 1% are kept but flagged and excluded from bests.
- Rolling starts (speed never below 0.5 km/h for 0.8 s) are not launches.

**Tunables.** Launch window, slip band, reference 60 ft, weights, bog threshold.

## B. Engine and powertrain health

### B4. Oil pressure map

ZLink builds a map of normal oil pressure for each rpm and load cell, then flags readings well below normal under load. It needs the Nissan oil-pressure DID, found in Phase 3.

**Data.** `oilPress` slot (2 Hz), rpm, load, oil temp, gLat.

**Calculation.**

- Grid: rpm in 500 rpm bins (1,000–7,000) × load in 10% bins. Each cell keeps min, mean, max, 10th percentile and sample count.
- Only learn when oil temp is 90–120 °C (194–248 °F). Cold oil reads high.
- Low-pressure alert under load: rpm above 2,500, load above 50%, and pressure below the larger of the floor (default 10 psi per 1,000 rpm, capped at 45 psi) and 80% of that cell's 10th percentile, for 0.5 s or more.
- Starvation risk: pressure drops 25% or more while lateral G stays above 0.9 g for 1 s or more.
- Trip summary: min and max pressure under load (load above 60%), with rpm at each.

**UI.** Health card cell "OIL PRESS" live. Garage → Engine health: rpm × load heatmap of mean pressure, tap a cell for min/max. Alerts in red with the rpm.

**Edge cases.** No map until a cell has 30 or more samples, so the floor rule only. A sensor that answers but never moves (dead DID) is caught by zero variance across 5 minutes: hide it.

**Tunables.** Floor (psi per 1,000 rpm), percentile margin (80%), learning temperature window.

### B5. Knock history with context

Every significant knock or timing-pull event is logged with what the engine was doing, so patterns (one cylinder, one rpm band, hot days, a fuel fill-up) show up across trips. v0.3's Knock Guard already detects events and counts them per trip.

**Data.** `knock` or `knock1`–`knock6` slots if found, otherwise timing advance PID 0E against a learned rpm/load baseline (built). Context: rpm, boost, gear, throttle, load, charge-air temp, oil temp, short and long fuel trims (PIDs 06–09).

**Event rule.**

- Knock slot: retard at or above the threshold (default 1.5°) under boost above 3 psi.
- Estimated: timing 2.0° or more below the learned cell baseline under boost.
- One event = continuous retard. A new event needs 1 s below threshold in between.
- Exclude 500 ms around a shift, throttle closing faster than 50%/s, and traction-control intervention (sudden load drop with wheel slip), because these also pull timing.

**Stored per event.** Time, location, duration, peak retard, cylinder (if per-cylinder), rpm, boost, gear, throttle, CAT, oil temp, STFT, LTFT.

**Fuel-trim safeguard.** Under boost, alert "Running lean" when STFT + LTFT exceeds +15% for 2 s. Flag LTFT beyond ±10% at idle in the trip summary.

**UI.**

- Live: the violet banner "Timing Retard Detected: −2.5° (Fuel/Heat Limit)" (built). Add the cylinder when known.
- Trip: knock events listed with context, each jumps playback there. Map pins in violet.
- Garage → Engine health: events per 100 boosted minutes over the last 20 trips, a bar per rpm band, a bar per cylinder.
- Optional fill-up note ("91", "93", "E30") so history can be grouped by fuel.

**Tunables.** Retard threshold, boost minimum, exclusion windows, lean threshold.

### B6. Transmission and rear-differential temperatures

Trend gearbox and diff oil temperatures and warn before they get hot on track days. This only exists if the Phase 3 scan finds the DIDs. There is no reliable estimate, so the feature hides without them.

**Data.** `transTemp`, `diffTemp` slots at 1 Hz.

**Calculation.** Per trip: max, time above the warning threshold, and rise rate in °F per minute during sustained driving. Per session on track: temp at the end of each lap.

**UI.** Thermal strip gets two more cells when available. Trip graph adds lanes for both. Warning when trans reaches 250 °F (121 °C) or diff reaches 265 °F (129 °C).

**Edge cases.** Defaults are conservative general values, not Nissan figures for the RZ34. Treat them as unverified until checked against the service manual.

**Tunables.** Both warning thresholds.

### B7. Boost response and spool health

On each full-throttle pull, ZLink measures how fast the twin turbos spool and how closely actual boost follows the ECU's target. Each pull gets a status: Spool Healthy, Slow Spool or Possible Leak. v0.3 already tracks boost taper and wastegate duty when present.

**Data.** MAP and baro (boost); commanded boost from PID 70 or a DID (`boostCmd`); `wgdc`; rpm, gear, throttle, CAT.

**Pull detection.** Throttle above 90% for 1.5 s or more in gear 3 or 4, from below 3,000 rpm. Gears 1–2 are traction-limited and excluded by default.

**Metrics per pull.**

- Spool rpm: rpm where boost first reaches 90% of the pull's plateau.
- Spool time: seconds from throttle above 90% to that point.
- Tracking error: mean (commanded − actual) boost from 3,500 to 6,500 rpm.
- Taper: plateau boost minus boost above 6,000 rpm (built).

**Status rules.**

- Possible Leak: actual is 25 kPa (3.6 psi) or more below commanded for 1 s, while WGDC is above 85% (wastegate nearly shut, yet the turbos are not making boost).
- Slow Spool: spool rpm 400 rpm or more above your baseline, or spool time 30% or more longer.
- Spool Healthy: neither of the above.
- Without commanded boost: the baseline is the median of your first 10 clean pulls per gear. Status compares against that baseline only, and Possible Leak is off.

**UI.** Health card shows the last pull's status and spool rpm. Trip lists pulls with a spool chart (boost vs rpm, commanded dashed). Garage shows the spool rpm trend across trips.

**Edge cases.** Altitude: compare pressure ratio (absolute ÷ baro), not gauge boost. Hot charge air: the ECU lowers its target, so tag pulls with CAT above the heat-soak threshold and exclude them from baselines. Overboost spikes do not count as plateau.

**Tunables.** Pull gears, leak threshold (kPa, seconds), slow-spool margins.

### B8. Intercooler efficiency (built)

Live efficiency is shown on the Health card. The yellow "Heat Soak – High Charge Temp" warning fires above 135 °F.

```latex
\eta_{IC} = \frac{T_{comp,out} - T_{charge}}{T_{comp,out} - T_{intake}}
```

- Compressor outlet temp comes from PID 75 or a slot. Without it, estimate it from pressure ratio PR at 72% compressor efficiency: T\_out = T\_in × (1 + (PR^0.286 − 1) ÷ 0.72), in kelvin. The card marks it "EST."
- Shown only above 40 kPa (5.8 psi) boost, where the temperature rise is large enough to measure.
- Add for v0.4: live ΔT (charge − intake), and recovery time (seconds from the warning until CAT drops back below the threshold) in the trip summary.
- Tunables: warning threshold (135 °F), assumed compressor efficiency (72%).

## C. Safety and awareness

### C8. Contextual smart alerts

Alerts become rules that look at several channels and the drive mode, so the app tells you what to do, not just which number is high. v0.3 has oil warm-up, heat soak, knock and reconnect banners as fixed rules.

**Engine.** Each rule has a condition, a message template, a priority (critical / caution / info), hysteresis, a cooldown (default 60 s), and the drive modes it runs in. One banner shows at a time, highest priority first. During a timed run, only critical alerts show.

| Rule | Condition | Message | Priority |
| --- | --- | --- | --- |
| Cold oil, high revs | Oil below the warm threshold and (rpm above 4,000 or throttle above 70%) | "Oil 150°F: keep under 4,000 rpm until 176°F" | Caution |
| Heat soak between runs | Drag mode, CAT above threshold after a run | "Charge air 142°F. About 90 s to cool for a best run" (time from the measured cool-down rate) | Info |
| Repeated knock | 3 or more knock events in 10 min | "Repeated knock: back off, or check fuel octane" | Caution |
| Coolant climbing | Coolant rising more than 2 °F/min above 220 °F | "Coolant climbing: ease off for a lap" | Caution |
| Oil pressure low | B4 rule | "Low oil pressure at 5,200 rpm" | Critical |
| Low fuel on track | Circuit mode, fuel below 15% | "Fuel 14%: starvation risk in long corners" | Caution |
| Charging | Engine running, battery below 12.2 V for 30 s | "Battery 12.0 V: check charging" | Caution |
| Tire imbalance | Left-right pressure difference above 3 psi when warm | "Front-left 4 psi below front-right" | Caution |

**UI.** Banner under the tiles (built style). Critical alerts also vibrate, and can be spoken aloud (optional, via text-to-speech). Each trip lists its alerts with timestamps.

**Tunables.** Each rule on/off and its threshold, voice on/off, cooldown.

### C9. Mount and orientation self-check

Before a timed run or a track session, a one-screen checklist confirms the readings will be trustworthy. It warns but never blocks.

| Check | Pass condition | Source |
| --- | --- | --- |
| Mount solid | While driving, IMU vibration RMS above 15 Hz below 0.15 g | Phone IMU |
| Orientation learned | Forward axis learned (built) or calibrated in the last 7 days | IMU fusion |
| Phone level | Gravity within 35° of the phone's calibrated position | Accelerometer |
| GPS | Accuracy 10 m or better (5 m for sector timing) | GNSS |
| Adapter | 15 Hz or more on fast channels, latency below 80 ms | Adapter health (E13) |
| Engine warm | Oil at or above the warm threshold | PID 5C |

**UI.** Opens when you pick Drag or Circuit, and from a button on the Drag panel. Each line is green or amber with a one-line fix ("Tap Calibrate while parked"). Results are stored with each run.

**Edge cases.** The mount check needs about 30 s of driving, so it shows "checking" until then. Phones that move in the mount mid-session trigger re-learning (built) and a one-time warning.

### C10. End-of-session Summary Card

When a trip ends, ZLink makes a shareable card with the session's highlights. One tap shares it as an image.

**Content.** Route silhouette (privacy-trimmed, see D11), date, distance, duration, Push score, top speed, peak G, peak boost, best runs (0–60, ¼ mile), Smooth Shifts %, sector PBs, warnings and knock count, heat-soak seconds.

**Rendering.** A React view drawn at 1080 × 1350 px (4:5 for social feeds), captured with a view-to-image library and shared through the Android share sheet. New dependency: a view-capture library.

**UI.** Trip screen opens with the card collapsed at the top. Choose which stats appear (up to 6). Trips under 2 minutes get no automatic card.

**Tunables.** Stats shown, units, include route or not, theme.

## D. Trip and sharing

### D11. Run cards, GPS privacy blur, highlight clip

Any run or trip moment can become a branded card or a short clip, with your home and start points hidden.

**Run card.** Same renderer as C10, sized 1080 × 1920 (stories) or 1080 × 1350. It shows one run: time, trap speed, launch rpm, slip, slope (with a "slope-verified" badge within ±1%), date, car. A speed-vs-time trace sits underneath.

**Privacy blur.**

- Trim the first and last 400 m of every shared route (default), so start and end points are hidden.
- Optional privacy zones: circles of 200–1,000 m drawn on the map. Points inside are cut from shared routes and exports.
- Shared maps use the silhouette or the tactical dark map without street labels, never raw coordinates. CSV and GPX exports get a "privacy" toggle that applies the same trim.

**Highlight clip.**

- Pick a moment (an event pin, a run, a corner). ZLink renders 10–15 s of the playback panes (map, G-G, gauges) frame by frame at 30 fps to an MP4.
- First version: animated gauges only, no camera video. Encoding uses Android's built-in hardware encoder (MediaCodec) through a small native module or a maintained encoding library. Pick the library at build time, because the long-standing FFmpeg wrapper for React Native was retired in 2025.
- GIF output as a fallback at 480 px wide, 15 fps.

**Tunables.** Trim distance, privacy zones, card template, clip length.

### D12. Compare two trips

Pick two trips over the same road. ZLink overlays both routes and lines up speed, G and throttle by distance, showing where one was faster.

**Alignment.**

1. Find the shared stretch: map-match both GPS tracks, keeping points within 20 m of each other in the same direction.
2. Resample both onto a common distance axis every 5 m, using speed-integrated distance between GPS fixes.
3. Time delta at distance d = time of trip B at d − time of trip A at d. A rising line means B is losing time.

**UI.**

- Map: trip A in yellow, B in cyan, with the delta coloured along the route (green where B gains).
- Stacked graph by distance: speed (both traces), time delta, throttle, gLat. One cursor scrubs both trips together.
- Corner table side by side, from A2.
- Entry points: "Compare" on a trip opens a picker that lists only trips with 2 km or more of shared road.

**Edge cases.** Opposite directions (heading check, offer to compare reversed). Detours in one trip (split into multiple shared stretches). Different GPS sources (phone vs RaceBox) are allowed but labelled.

### D13. Video overlay (phone camera or dashcam)

Record the drive with the phone camera, or import a dashcam file, and export a video with speed, tach, boost and the G circle burned into a corner.

**Phase A (in-app).** Record with the phone's camera module while logging. Store the video path and the recording start time on the trip. Playback shows the video with live gauge overlays drawn on top, synced to trip time.

**Phase B (export).** Render the overlay frames and composite them onto the video with the hardware encoder (same native path as D11 clips). Output 1080p30 H.264 MP4 with original audio.

**Dashcam import.** Pick a file. Sync by the file's creation time, then fine-tune with a slider (±10 s) while watching a hard-braking event line up with the G trace.

**Edge cases.** Recording video, Bluetooth and GPS together heats the phone: tie into E14 and drop the UI to 4 fps while recording. Storage use is about 130 MB per minute at 1080p30, so warn below 2 GB free. Android may kill a background camera, so recording needs the screen on.

**Tunables.** Overlay layout (corner, size, which gauges), resolution, audio on/off.

## E. Reliability and polish

### E13. Adapter health

A small indicator shows how well the adapter link is doing. When Bluetooth keeps struggling, it suggests a wired USB-C adapter. v0.3 already shows the update rate (Hz) and reconnects automatically after dropouts.

**Metrics (rolling 30 s).**

- Update rate: fast-channel cycles per second (built).
- Latency: median and 95th-percentile time from request to the `>` prompt, per request.
- Loss: timeouts and NO DATA replies ÷ requests.
- Dropouts: reconnects this session (built), and total gap seconds in the trip.

**Status.** Good: 15 Hz or more, p95 latency under 80 ms, loss under 2%. Fair: 8–15 Hz, or loss of 2–10%. Poor: below 8 Hz, loss above 10%, or 2 or more dropouts in 10 minutes. Three Poor sessions in a row trigger the suggestion "Bluetooth is unstable in this car. A USB-C adapter (OBDLink EX) logs faster and never drops."

**UI.** The LIVE pill takes a coloured signal icon. Tap it for a sheet with the metrics. Trips store gap seconds and show gaps as hatched sections on graphs.

**Edge cases.** Mode 22 scanning (scanner pauses polling) is excluded. Simulator always reads Good.

### E14. Thermal and battery guard

The app lowers non-critical work when the phone gets hot or the battery is low. Logging never slows down. v0.3 has a manual Stealth mode that drops the UI to 4 fps on a black screen.

**Inputs.** Android thermal status (none, light, moderate, severe, critical) through the platform thermal API, battery level, and whether the phone is charging.

**Levels.**

| Level | Trigger | Action |
| --- | --- | --- |
| Normal | Thermal none or light | UI 30 fps |
| Eco | Thermal moderate, or battery below 20% and not charging | UI 10 fps, map redraw every 2 s, sparkline animation off |
| Stealth | Thermal severe, or user toggle (built) | Black screen, 4 fps, speed and gear only |
| Protect | Thermal critical | Stealth plus GPS at 1 Hz and camera recording stopped, with a banner |

Polling the car and writing samples continue at full rate on every level. Auto-Stealth after N seconds without a touch while moving is optional.

**Tunables.** Auto levels on/off, idle seconds before auto-Stealth, Eco frame rate.

### E15. External GNSS (RaceBox) architecture

Position comes through one `GpsSource` interface (built), so a RaceBox or any second receiver plugs in without touching analysis code.

**Interface.** `start(onFix)`, `stop()`, and fixes carrying lat, lon, alt, speed, heading, accuracy, time, plus `source` and `rateHz`. A source registry picks the best available source: RaceBox (Bluetooth LE, 25 Hz), then phone.

**Fusion.**

- Use the fix's own timestamp, not arrival time, and interpolate GPS to each OBD sample time.
- With RaceBox present, its built-in IMU can replace phone G for runs. This removes mount issues.
- Store `gpsSource` and `gpsRate` on every trip. Sector and launch features show which source timed them, and only compare like with like for personal bests.

**Edge cases.** Losing the RaceBox mid-trip falls back to the phone with a banner. Two sources disagreeing by more than 15 m for 5 s gets the worse one dropped (accuracy field).

## F. Nice-to-haves

### F16. Fuel economy and Driving Smoothness score

Show instant and trip fuel economy, plus a trip score for how progressive your inputs were. Smoothness is a separate axis from Push score: a hard drive can still be smooth.

**Fuel flow.**

- Best: fuel rate PID 5E (litres per hour) if the car reports it.
- Otherwise from air mass (PID 10) and commanded lambda (PID 44): fuel g/s = MAF ÷ (14.7 × λ). Litres per hour = g/s × 3,600 ÷ 745 (gasoline at 745 g/L).
- Deceleration fuel cut: throttle closed and rpm above 1,200 means 0 fuel.
- Instant mpg = mph ÷ gallons per hour, smoothed over 2 s and capped at 99. Trip mpg = distance ÷ integrated fuel.
- Calibration: at a fill-up, enter the gallons pumped. ZLink scales its estimate by the ratio (kept as a rolling factor).

**Smoothness score (0–100, only above 15 km/h).**

- Throttle: S\_thr = 100 × (1 − min(1, p95 of |throttle change rate| ÷ 400 %/s)).
- Braking: S\_brk = 100 × (1 − min(1, p95 of |jerk| while gLon is below −0.1 g ÷ 3 g/s)). Uses OBD-speed G low-passed at 5 Hz, so rough roads don't count.
- Cornering: S\_g = 100 × (1 − min(1, RMS of gLat minus its 1 s moving average ÷ 0.15 g)).

```latex
\text{Smooth} = 0.40\,S_{thr} + 0.35\,S_{brk} + 0.25\,S_{g}
```

**UI.** Trip header shows mpg and Smoothness next to Push. Trips list can plot each trip as a dot on Push (x) against Smooth (y). Live: optional tile for instant mpg.

**Tunables.** Fuel calibration factor, component weights.

### F17. Maintenance log

A simple service log with reminders driven by the miles and engine hours ZLink records.

**Data.** Odometer PID A6 if supported (preferred), otherwise ZLink's own logged distance plus a starting odometer you enter. Engine hours from trip durations. Track time from Circuit-mode trips.

**Items and default intervals (all editable).** Engine oil and filter 5,000 mi or 6 months. Tire rotation 5,000 mi. Brake fluid 24 months or after 3 track days. Brake pads by inspection. Air filters 15,000 mi. Transmission and diff fluid 30,000 mi. Spark plugs: set from the owner's manual. Defaults are generic; check them against Nissan's schedule.

**Logic.** Circuit-mode time counts 3× toward oil and brake-fluid intervals (tunable). Reminders as local notifications at 90% and 100% of an interval.

**UI.** Garage → Maintenance: a list with progress bars to the next service, an "add service" form (date, odometer, item, cost, notes) and history.

**Storage.** New table `maintenance(id, item, date, odometer_mi, cost, notes)` and `intervals(item, miles, months, track_multiplier)`.

### F18. Custom HUD layouts

Pick the 4–6 gauges you care about for each drive mode. The tach stays as the hero gauge.

**Catalog.** Any standard PID, feature slot, custom channel or derived value (Push, intercooler %, knock, slip, mpg).

**Tile types.** Number, bar, mini arc gauge, sparkline (last 60 s). Each tile can carry its own warn and alarm thresholds, which colour it amber or red.

**Layouts.** One saved layout per drive mode. Daily: oil, coolant, battery, mpg. Circuit: oil, CAT, tires, knock. Drag: launch rpm, slip, boost, CAT. Edit mode: long-press the Live screen, then drag tiles to reorder and tap to swap. Stored as JSON in settings.

**Edge cases.** A channel the car doesn't report shows "--" with the hint "not reported by your car". The cap of 6 tiles plus 2 cards keeps the screen at 30 fps on mid-range phones.

## Settings, data model and open questions

All tunables live in one Garage → Advanced screen, grouped by feature, each with a reset-to-default button. Data changes are additive, so v0.3 trips still open.

### Tunables

| Feature | Setting | Default |
| --- | --- | --- |
| A1 Shift score | Zero-score rpm error E0 | 800 rpm |
| A1 Shift score | Smooth threshold | 80 |
| A1 Shift score | Slip grace / shock threshold | 300 ms / 1.5 g/s |
| A2 Sector coach | Gate width / match radius | 25 m / 35 m |
| A2 Sector coach | Corner min G / min turn | 0.25 g / 25° |
| A3 Launch | Launch window | 3,500–4,500 rpm |
| A3 Launch | Slip band / reference 60 ft | 5–15% / 2.10 s |
| B4 Oil pressure | Floor | 10 psi per 1,000 rpm (max 45) |
| B5 Knock | Retard threshold (knock slot / estimated) | 1.5° / 2.0° |
| B5 Knock | Lean alert (STFT + LTFT) | +15% |
| B6 Trans / diff | Warning temps | 250 °F / 265 °F |
| B7 Spool | Leak threshold | 25 kPa for 1 s at WGDC above 85% |
| B8 Intercooler | Heat-soak warning / compressor efficiency | 135 °F / 72% |
| C8 Alerts | Cooldown / voice | 60 s / off |
| D11 Privacy | Route trim | 400 m |
| E14 Thermal | Auto levels / auto-Stealth idle | On / off |
| F16 Fuel | Calibration factor | 1.00 |
| F17 Maintenance | Track multiplier | 3× |
| TPMS | Cold / hot air temp | 77 °F / 131 °F (built) |

### Data model changes

- `TripSummary` (JSON in `trips.summary`) gains: `shiftScores[]` (idx, from, to, score, error, slip, shock), `smoothShiftPct`, `launches[]` (A3 fields + LQS), `knockEvents[]` (B5 context), `pulls[]` (B7 metrics), `alerts[]` (rule, t, message), `smoothness`, `mpg`, `gapSec`, `gpsSource`, `gpsRate`.
- New tables: `roads(id, name, gates_json, polyline)`, `sector_times(road_id, trip_id, sector, seconds, entry, apex, exit)`, `maintenance`, `intervals`, `media(trip_id, path, start_t, kind)`.
- `telemetry_frames` stays the source of truth. Every score can be recomputed from frames when formulas change, so store a `scoreVersion` on each trip.

### Open questions

- [ ] Which Mode 22 DIDs on the RZ34 give oil pressure, knock (per cylinder), wastegate, commanded boost, trans temp, diff temp, TPMS, wheel speeds, S-Mode and clutch switch? (Phase 3 scan with the adapter in the car.)
- [ ] Does PID 0D (vehicle speed) come from the driven rear wheels or all four? This decides whether OBD speed vs GPS can stand in for wheel slip.
- [ ] Is PID 0F the pre-turbo intake temp or post-intercooler charge air on this car?
- [ ] Which adapter goes in first: OBDLink MX+ (Bluetooth Classic) or CX (Bluetooth LE)? E13 thresholds may need tuning per adapter.
- [ ] Video export library: hardware encoder via a small custom native module, or a maintained third-party library? Decide before D11 clips and D13.
- [ ] Reference 60 ft and launch window for a stock RZ34 6MT: confirm from your own first 10 launches before relying on the defaults.
