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
<span class="b b-plan">PLANNED</span> specified, not built ·
<span class="b b-no">NOT POSSIBLE</span> blocked by Android, Samsung or the hardware.</div>

<div class="facts">
<div><b>Car</b><span>2025 Nissan Z · 6MT · VR30DDTT 3.0 L twin-turbo</span></div>
<div><b>Adapter</b><span>OBDLink MX+ (Bluetooth Classic, STN2255), used on every real drive. Any ELM327-compatible adapter works; the phone also works without one</span></div>
<div><b>Phone</b><span>Galaxy S25 Ultra. ZLink 0.11, build 202 (December 23), installed as an APK and updated from inside the app</span></div>
<div><b>Watch</b><span>Galaxy Watch Ultra. ZLink Wear 1.1, build 202, updated through the phone</span></div>
<div><b>PC</b><span>ZLink Studio 0.13 for Windows, build 70</span></div>
<div><b>Real drives</b><span>Eight trips logged from December 13 to 20, each reviewed for how the app behaved</span></div>
<div><b>Try without the car</b><span>Garage → Connections → Try Demo Drive on the phone, Demo Drive on the watch, Try Demo in Studio</span></div>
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
7. **Record.** Every sample goes through one ordered write queue into the phone's database in small numbered batches, so a crash loses at most a second or two and a retried batch is never saved twice. A trip starts when the engine starts, and closes 60 seconds after the engine stops. Each new trip also stores a snapshot of your car setup at that moment (tires, gearing, shift point), so later Garage changes never rewrite old trips. A trip under 0.5 mi or 2 min is marked as a short errand.
8. **Upload.** Each finished trip is written to Google Drive (My Drive/ZLink/trips) with a plain-text report beside it, so Studio can open it. <span class="b b-car">PROVEN IN CAR</span>

### What your Z answers <span class="b b-car">PROVEN IN CAR</span>

Your first drive (December 13) showed which standard readings the RZ34 gives:

| Answers | Does not answer |
| --- | --- |
| Load, coolant, fuel trims, manifold pressure, rpm, speed, timing, intake temperature sensors (PID 68), throttle plate, pedal, run time, barometer, battery voltage, ambient temperature, **oil temperature (PID 5C)**, torque reference (536 Nm), **turbo speed (PID 74, peaked at 176,000 rpm)**, **odometer (PID A6)** | Fuel pressure, older intake temperature (0F), MAF (10), oil pressure and the other Nissan-only readings below |

Quirks ZLink now corrects for: the pedal reads 12.9 % at rest and 91 % floored, so ZLink rescales it to 0–100 %. The throttle plate tops out at about 82 %. Intake air comes from PID 68, not the usual 0F.

**Nissan-only data.** Oil pressure, per-cylinder knock, wastegate duty, transmission temperature, TPMS, wheel speeds and S-Mode status sit behind Nissan's own Mode 22 codes, which Nissan doesn't publish for the RZ34. ZLink includes a scanner to find them on your car. Each one you find can be saved to a "feature slot", and the matching feature switches from its estimate to the real value. None have been found yet, so knock is shown as an estimate and oil pressure alerts stay off.

# Part 3 · The phone app today

The phone app has five tabs along the bottom: **Live**, **Coach**, **Data**, **Trips** and **Garage**. It uses the slate-glass look: a dark slate background, glass cards and ice-cyan accents, with amber and red kept for shift cues, warnings and Mark Issue. Since December 22 each tab shows one thing at a time instead of repeating the same readings in several places. Pictures of every screen are in Part 2.

## First launch <span class="b b-built">BUILT</span>

A five-second intro clip of the Z plays the first time ZLink opens. Tap to skip.

## Live: Showroom, Drive and Telemetry <span class="b b-built">BUILT</span>

Live has three views, picked from the row under the header. Switching views only changes what you see: it never starts or stops a trip, resets a peak or moves a shift target.

- **Header (all views).** ZLink logo, a REC pill with the trip timer, a moon button for Stealth mode, a button for the landscape cockpit, and a status pill with the real source ("LIVE · OBDLINK MX+", "OFFLINE", or "LIVE · SIM" for the demo).
- **Drive modes (all views).** **AUTO** (the default), Daily, Backroad, Circuit and Drag. AUTO uses Daily's light-gas shift points until the coolant reaches 170 °F, then the full Daily range. Once the oil has also reached 175 °F, it switches to the Backroad shift points after a second above 70 % gas or two upshifts in a row above 4,800 rpm, then back to Daily after 45 seconds of calm driving. It never picks Circuit or Drag for you. It never switches in the middle of a shift cue, and ignores gaps in the data longer than a second.
- **Follow motion.** With **Switch to Drive when moving** on (Garage → Driving & Coach), Live moves to Drive once per trip after 3 seconds above 8 km/h, and back to Showroom when the trip ends. If you pick a view yourself, your choice wins for that trip.

### Showroom

- The **3D twin** of your Z on a lit pedestal, with Live View, Exterior, Cockpit and Demo Pull, and an X-Ray button for the drivetrain.
- **Ready to drive:** three rows for the OBD adapter (with its name), the watch, and trip capture ("Recording · 4:12"). Tap a row to open Garage → Connections.
- **Connect your Z** or **Phone only** when not connected. One advisory from the alert rules.
- **Last Drive** card: the newest real trip; tap it to open it in Trips.

### Drive (portrait cluster)

A full-screen instrument cluster made for a glance, drawn with Skia:

- A big **tach arc** to 7,000 rpm with the true 6,800 rpm redline, ten recessed **shift-light lenses**, the shift-target marker and a glowing needle.
- **Speed** and a **gear pod** in the middle, a **pedal bar**, and a live **boost meter** in psi (it shows "-- PSI" unless both the manifold and barometer readings are fresh).
- **Personal Race Engineer** strip: the current note ("Oil warming · Target 3,200 RPM"), the grade of your last shift, and SynchroRev status.
- **Open Full Screen Shift Coach**, then oil, coolant and intake-air gauges, **Bookmark** and **Mark Issue**, and the cue strip.
- **Drive visual effects** (Garage → Driving & Coach) turns the glow and motion on or off. Reduced motion, warnings and missing signals switch the effects off by themselves, and missing readings always show as dashes, never as made-up numbers.

### Telemetry

The working dashboard, without the 3D model (that stays in Showroom): speed, gear and engine load, the shift grade and advisory, **GPS route** of the last minute, **Performance** (boost, G-force, rpm, trip time and average speed), a **Boost & intake air** chart of the last 60 s (gaps show as gaps), **Ask Engineer** with the live context, and the vitals tiles (oil, coolant, intake air, timing, battery, Push score, plus any channel you promoted from Data). Tap any reading for where it comes from and how old it is.

## Landscape cockpit <span class="b b-built">BUILT</span>

Turn the phone sideways (or tap the cockpit button) for a full-width cockpit:

- **Left:** speed, gear, the tach strip with the shift point, oil, coolant and intake air, and a status line ("Oil warm").
- **Centre:** the 3D twin with X-Ray Drivetrain, Exterior, Cockpit, Demo Pull, Cluster and MFD views, and a strip with shift, boost and wheel-speed effects.
- **Right:** **Drive** (boost, pedal, longitudinal and lateral G, knock), **Shifts** (last shift and its cue-to-lock time, rev-match, peak rpm, clutch slip) and **Therm** (extra temperature and speed channels). Readings already on the left aren't repeated here.
- **Bottom:** **Mark Issue** and **Bookmark**.

## Coach tab (Shift Coach) <span class="b b-built">BUILT</span>

A full-screen shift light you can read from the corner of your eye. The whole screen fills from the bottom as the revs climb toward the shift point, and the colour says what to do:

- **Charge** (dark, green floor) at 3,400 rpm to go, **Build** (yellow-green) at 750 to go, **Get Ready** (orange) at 300 to go
- **Shift** (full green, one pulse) at the target, with "↑ 4TH SHIFT NOW"
- **Downshift** (cyan, chevrons pointing down) with the rev-match blip target, for example "↓ 3RD · BLIP TO 3,878 RPM"
- **Over-rev** (red) past the shift point, and **RPM signal lost** (grey) when the rpm reading goes stale
- **Reduced motion:** if Android's "remove animations" is on, the fill is steady with no pulses

The top row has quick switches for watch buzzes, screen-on, the boost readout, and **Watch Calibrate**, which opens a **guided shifter calibration**: the phone shows each step (Neutral, 1st to 6th, Reverse) while the watch measures. The screen now runs only a few milliseconds behind the car (it was about a quarter of a second). Long-press the rpm figure to see that delay. Downshift cues follow the drive mode: Daily gives no braking cues, and no cue ever asks for a gear that would pass the redline.

## Drag mode <span class="b b-built">BUILT</span>

- Come to a full stop and the **ZLink Launch Timer** arms. Launch and it runs. (It is ZLink's own timer; it never assumes the car's launch control is on.)
- **Times:** 0–30, 0–60, 0–100 mph, 0–100 km/h, 60 ft, ⅛ and ¼ mile with trap speed, rolling 30–70 and 40–80 mph.
- Each standing run stores launch rpm and peak wheel slip. Runs on more than ±1 % slope are flagged. A standing run that doesn't reach 60 mph within 15 s is dropped.
- **Drag preflight** checks that the oil is warm (175 °F), the road is flat (within ±1 %) and, once its Nissan code is found, the wheel is straight.

## Stealth mode <span class="b b-built">BUILT</span>

A black screen with dim speed and gear only, so OLED pixels stay off and the phone stays cooler. Logging continues at full rate. Long-press to exit.

## Trips <span class="b b-car">PROVEN IN CAR</span>

- A summary bar (drives, distance, top speed, peak G, best Push score) and filters: All, OBD trips, Since last mod, Drag runs, Watch solo. Short errands are hidden unless you show them.
- **Last Drive** recap at the top: date, duration, distance and mode, what was captured ("GPS route and OBD recorded · no link drops logged", or "GPS unavailable", "OBD gaps · 2", "Phone only · no OBD"), and up to three **moments** (bookmarks, marked issues, rough shifts, OBD drops). Tap a moment to open the replay right there.
- Older trips below, each with its route, stats and Push ring (CRUISE, SPIRITED or ATTACK). Demo trips are tagged DEMO.

## Trip detail <span class="b b-built">BUILT</span>

Three sections, and the chat and replay position stay put when you switch between them.

- **Overview:** distance, duration, average and top speed, climb and descent; time in boost and above 75 % throttle, peak boost, max rpm, max lateral G and hardest braking (tap the ones with › for time in range); shift and corner counts with **Analyze Shifts & Corners**.
- **Replay:** the map with the route coloured by throttle and boost, speed, boost, G-force or gear (street or satellite, route only, follow, 3D), the scrubber with Play at 1× to 4× and Loop, a G-G meter, gear, rpm, speed, throttle, boost and brake G, the stacked chart (rpm, boost, speed, throttle) with zoom, and **Landscape Replay** with the 3D twin. If map tiles can't load the route is still drawn. Gaps longer than 2 seconds show as gaps on both the phone and Studio, which now use the same rule.
- **Analysis:** **Race Engineer** (the AI debrief, Ask Your Z, Send to AI App, Paste Debrief), **Shifts & Corners** (every shift with its rpm gap, time and "manual blip"; every corner with entry, apex and exit speed, apex G and throttle), **Engine** (thermal peaks, engine health, boost retention, virtual dyno) and **Data** (every channel, CSV/GPX export).

## Data tab <span class="b b-built">BUILT</span>

Three views with no repeated readings:

- **Overview:** health first (check-engine light and codes: not connected, not read yet, no fault, or fault, with faults on top), then engine thermals, boost and intake, timing, battery, one tire view and VR30DDTT health.
- **All sensors:** search by name or PID; phone sensors, then the car's standard readings grouped into Thermals, Intake & Boost, Electrical and Other, each with a sparkline, its PID and how old the value is. Tap one to expand its details, pin it or promote it to a Live tile.
- **Diagnostics:** trouble codes (stored, pending, permanent) with **Read Codes + Freeze Frame** and the **case history** (kept and readable offline), **Verify Sensors** against the factory gauges, emissions readiness, voltage baselines, and the **Enhanced PID scanner (Mode 22)** with Decode.

## Garage tab <span class="b b-built">BUILT</span>

A car card (2025 Nissan Z Performance, 6MT, mods, shift point) and four sections:

- **Connections:** OBD adapter (Find Adapter, Disconnect, Reconnect, Try Demo Drive, the "Before you plug in" caution), Galaxy Watch and link mode (Auto or Manual, test buzz), Google Drive upload, and car Bluetooth for phone-only sessions.
- **My Vehicle:** transmission, **tires** (factory Performance and Sport sizes, Michelin Pilot Sport All Season 4 265/40R19 and 285/35R19, or custom; the rear 2.079 m rolling circumference drives the gear maths, and ZLink can learn the real figure from 5th and 6th gear), wheel spacers, the **Factory Service Planner** with the odometer, dipstick log and fluids, mods, setup and fuel log (with the **Setup A/B test**), **My Z Baseline**, and Verify on your car.
- **Driving & Coach:** units and theme, **Switch to Drive when moving**, **Drive visual effects**, auto-record, flip G; warning thresholds; the shift coach (your locked shift points for each driving mode and gear; tap one to change it, see recent changes, or restore the locked table); phone cues; watch buzz style and Test on Watch.
- **Advanced & Privacy:** Android battery and "display over other apps" checks with FIX buttons, the 30-second health check, adapter caution, **AI race engineer** provider and key, weather, maps, backup and restore with the black box, and **App updates**.

## Reliability built in

- **Durable recording.** One ordered write queue with numbered batches and retries, so a batch is never lost or saved twice. A banner tells you if recording needs attention. A trip left open by a crash is recovered and closed when the app starts. <span class="b b-built">BUILT</span>
- **Engine-off close.** The session ends 60 s after the engine stops, and a key-off failure ends the trip instead of trying to reconnect for hours. <span class="b b-car">PROVEN IN CAR</span>
- **Fresh sensors only.** If GPS or the motion sensors stop updating, the reading goes blank and the sensor restarts. G-force is capped at a believable 2 g, and a suspicious peak is flagged "PEAK G?" instead of being trusted. <span class="b b-car">PROVEN IN CAR</span> (blank on stale)
- **Auto-connect.** ZLink reconnects to your adapter by itself when the car comes on, retrying at 0, 3, 5, 10, 20 and 30 s, and stops if you tap Disconnect. <span class="b b-built">BUILT</span>
- **Watch link.** One failed message no longer cuts the watch off, the phone retries waking the watch every 15 s while recording, and the label says honestly what's going on: WATCH CONNECTED, WATCH LINK LOST, WATCH APP CLOSED, NO WATCH LINKED or WATCH OFF (never "ready", because the watch doesn't confirm each cue). <span class="b b-built">BUILT</span>
- **Safe watch-trip import.** A watch trip's samples, heart rate, bookmarks and events are saved together and checked before the phone tells the watch to delete its copy. The same trip is never imported twice. <span class="b b-built">BUILT</span>
- **Drive uploads survive restarts.** A finished trip waiting to upload is remembered and retried when the app starts. <span class="b b-built">BUILT</span>
- **Drive black box.** Every trip keeps a diagnostics log (adapter replies, gaps, stalls, frozen or spiking channels, app pauses and every Mark Issue), uploaded as a readable report beside the trip. GPS is never in it. <span class="b b-car">PROVEN IN CAR</span>
