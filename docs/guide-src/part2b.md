## Added in v0.5: protection, dyno and the AI race engineer

### Polling safeguards <span class="b b-built">BUILT</span>
- **Polling budget isolation.** Wheel speeds (`ws_*`) are polled at 10 Hz only in Drag mode, so they never slow the main channels.
- **Verification flags** (Garage → Advanced). Choose whether speed comes from PID 0D or GPS, and turn individual readings on or off if the car answers them badly.
- **Haptic and spoken cues** on the phone (vibration and text-to-speech) for shift points and alerts.

### VR30DDTT protection and performance <span class="b b-built">BUILT</span>
- **OPC solenoid watchdog.** Watches oil pressure against rpm and warns before the P06DA code. It stays silent until the oil-pressure Nissan code is found with the scanner.
- **Heat-soak predictor.** Estimates how many more hard pulls you have before charge air gets too hot, corrected for outside temperature.
- **Wastegate drift baseline.** Compares boost ramp-up across trips at similar outside temperatures (needs 3 or more such trips).
- **6MT virtual dyno.** Every clean full-throttle pull in 3rd or 4th becomes a wheel-horsepower and torque curve. It uses mass, gearing, rolling resistance, aero drag and slope, with SAE J1349 weather correction and a quality score. Curves are saved with a label (for example "before intake"). <span class="b b-plan">PLANNED</span> the before/after overlay screen.
- **Heel-toe band** drawn on the tach while braking. **Boost retention** shows how fast boost comes back after each upshift (green under 700 ms).
- **Density altitude** on every trip and run, from the car's own barometer and outside temperature. **Warm-up countdown** ("~3m 20s") and a **turbo cool-down timer** at idle.
- **Mods and fuel log** in Garage: one-tap fill-ups (91 / 93 / E30 / E85) and free-text mods.

### AI race engineer <span class="b b-built">BUILT</span>
- **Post-drive debrief.** Written by Claude using your own Anthropic API key (pasted in Garage and kept in Android's encrypted storage), or by the on-device rules engine when there's no key or no signal. Only trip statistics are sent. The GPS route and coordinates are never sent.
- **Cross-trip pattern detection** (engine built, <span class="b b-plan">PLANNED</span> Trips card).
- **Ask Your Z** chat over your trip history (engine and tools built, <span class="b b-plan">PLANNED</span> chat screen).
- **AI Mode 22 hex decoder** that suggests formulas for scanned Nissan codes (engine built, <span class="b b-plan">PLANNED</span> capture screen).
- **Voice race engineer:** end-of-drive recap and cues built. <span class="b b-plan">PLANNED</span> warm-up and sector callouts.

## Added in v0.6: coaching and context <span class="b b-built">BUILT</span>

- **Mode-aware shift coach.**
    - **Daily:** learns your own upshift habits by gear, throttle and road grade (needs 5 trips).
    - **Backroad:** a fixed sporty point.
    - **Circuit / Drag:** shifts at the limiter, with a reaction lead so the cue comes early enough to act on. With the VR30's flat torque, the fastest shift really is near the limiter in every gear.
- **"Show me this moment".** Debrief insight cards point at real moments in the trip (a rough shift, a knock event, a corner). Tap one and the playback chart zooms, centres and highlights the right lanes, and the map pans there. The AI can only cite moments ZLink found itself, so it can't invent a timestamp.
- **Time-in-range histograms.** Tap the thermal, boost, rpm or throttle tiles on Trip Detail for time spent in each band. Dropouts are left out, and the longest continuous stretch in each band is listed with a jump button.
- **Weather at trip start** from Open-Meteo (free, no key): temperature, humidity, pressure, wind, rain and a dry / damp / wet surface guess. Only the start location rounded to about 1 km is sent, and Garage → Weather turns it off.

## Added in v0.7: honest data, proof and cleaner screens

### Data honesty <span class="b b-built">BUILT</span>
- **Every reading knows where it came from:** OBD, phone, watch or simulator, and whether it is **measured**, **estimated**, **stale** or **unavailable**. Tap a tile or gauge to see it, with the PID and how old the last value is. A small badge on Live shows the main source.
- **No guessed gears.** Without rpm (phone-only, or the watch without the car) the gear shows "--" instead of a guess from speed.
- **OBD dropouts are marked.** "OBD link lost" and "OBD back (2.6 s gap)" are stored with the trip and drawn on the playback chart and the map, so a flat line is never mistaken for real data.
- **Trips record their source** (OBD, phone, watch or simulator). The baseline and A/B tests only use real OBD trips.

### Setup A/B test <span class="b b-built">BUILT</span>
Garage → Mods → pick a logged mod. ZLink compares full-throttle pulls from before and after it, but only pulls that are fair to compare: same gear, outside temperature within ±8 °C, road flatter than 2 %.
- **Power mods:** time from 3,000 to 6,500 rpm (or 4,500 to 6,500), turbo spool, boost taper and virtual-dyno wheel horsepower.
- **Cooling mods:** how fast charge air heats up under boost and how fast it recovers.
- Each result shows the median, the spread, how many pulls were used and the conditions, so a small difference isn't read as a gain.

### My Z Baseline <span class="b b-built">BUILT</span>
After 5 or more real trips since the last mod, ZLink learns what's normal for your car: warm idle, charging voltage, charge-air recovery and boost response. Readings outside that range are flagged in red. Logging a new mod starts a new baseline.

### Trouble-code case history <span class="b b-built">BUILT</span>
Stored, pending and permanent codes (Modes 03, 07, 0A) are kept as cases with the freeze-frame snapshot (Mode 02: rpm, speed, coolant, load, throttle, fuel trims), when each first and last showed up, which trips it appeared in, whether it came back after clearing, and your own notes ("what I checked or replaced").

### Backup and restore <span class="b b-built">BUILT</span>
Garage → Data management saves one **.zlink** file with every trip, sample, log, setting and Mode 22 channel, shared through Android's share sheet. Restoring replaces the current data. Your Anthropic key is never put in the backup; you paste it again after restoring.

### Cleaner screens <span class="b b-built">BUILT</span>
- **Live:** tach, boost and G-force, one alert banner, six tiles. Engine health and tires moved to the Data tab.
- **Trip Detail:** debrief first (at most three points), then map and scrubber, then Driving / Engine / Data tabs and the Analyze view.
- **Wrist vs OBD review.** When the watch felt a shift that the engine data didn't show, or the other way round, the Analyze view lists it to confirm or dismiss. Your answer is saved.
- **Watch 0.5:** the cockpit no longer shows wrist metrics while driving (they're in the trip afterwards), so it stays readable at a glance.

### Release clean-up <span class="b b-built">BUILT</span>
- Release builds of both apps are now minified and shrunk (R8), with debug logging stripped and unused watch libraries removed.
- **Fixed:** a too-broad ignore rule had left the phone's native watch bridge out of every phone build before this one. This is the likely reason the watch said "linked to phone" but never saw the ZLink app. Builds since v0.7 include it.

### Automated tests before every release <span class="b b-built">BUILT</span>
Every push to GitHub runs the checks in order, and nothing is published unless all pass:

1. **Type check and 67 app tests** (Jest) on scripted drives with known gears and shifts: gear detection, shift grading, 0–60 timing, alerts, OBD gap markers, trip summaries and the virtual dyno, backup and restore, A/B and baseline maths, and the phone–watch message format.
2. **28 watch tests** (JUnit) for the buzz patterns and their priorities, the link rules for the six setups, wrist throw detection, and the phone-watch message contract.
3. **Build both apps**, then **check the finished APKs** to make sure minifying didn't strip anything the app needs (the watch listener, the native bridge).
4. **Publish** ZLink.apk and ZLink-Wear.apk to the "latest" release.

The tests found and fixed real problems:
- Gear shown at idle with the clutch in: gear is now ignored below 1,000 rpm.
- Phantom shifts during a rev-match blip: a new gear must hold for two samples in a row.
- Ordinary drives timed as a slow "0–60 in 27 s": a standing run is now dropped if 60 mph isn't reached within 15 s.
- The minifier had merged the watch's message listener away; an explicit keep rule fixes it.

<span class="b b-test">NOT COVERED</span> by the tests: the real phone, watch and car, Bluetooth timing, and Android's background limits.

# Part 4 · Phone, watch and car together

## Six ways ZLink can be connected

ZLink works out which pieces are present and adapts. In **AUTO** (the default, on both phone and watch) it switches by itself; in **MANUAL** it waits for you. The current setup is shown in Garage → Advanced on the phone and as a pill on the watch.

<div class="setups">
<div><b>Full trio</b><i>PHONE + WATCH + OBD</i><span>Everything: full engine data on the phone, shift cues and alerts on the wrist, heart rate and wrist shift timing.</span></div>
<div><b>Phone + OBD</b><i>NO WATCH</i><span>Full engine data. Cues come from the phone as vibration and voice.</span></div>
<div><b>Phone + watch</b><i>NO ADAPTER</i><span>GPS speed, estimated gear, shifts found from G-force, wrist cues, heart rate and wrist timing.</span></div>
<div><b>Phone only</b><i>NO ADAPTER, NO WATCH</i><span>Same sensor-based trip, with voice callouts instead of buzzes.</span></div>
<div><b>Watch solo</b><i>WATCH ALONE</i><span>Watch GPS, heart rate and wrist timing saved on the watch, sent to the phone when it's back.</span></div>
<div><b>Watch + BLE adapter</b><i>EXPERIMENTAL</i><span>Solo plus rpm and speed straight from the car, with local shift buzzes.</span></div>
</div>

**Status:** <span class="b b-test">BUILT · UNTESTED</span> all six setups and the AUTO/MANUAL switch.

## Phone-only mode (no adapter) <span class="b b-test">BUILT · UNTESTED</span>

Tap **PHONE ONLY (NO ADAPTER)** on the Live tab, or let it start by itself.

- **Zero-touch trips.** In Garage → Advanced, turn on **Car auto-start** and pick the car's Bluetooth. Names containing NISSAN or MY-CAR are found automatically. When the phone connects to the car, ZLink starts a session. A trip begins above about 10 mph and is saved 90 seconds after the car's Bluetooth disconnects (or after 5 minutes parked). If the last OBD adapter answers, the session upgrades to full engine data without ending the trip.
- **G-force at 100 Hz.** The phone's motion sensors re-zero themselves whenever the car has been still for 2 seconds.
- **Shift detection without OBD.** A clutch-in shows up as a short dip in forward G between two pulls (pull > 0.18 g, coast under 0.06 g for 150–700 ms, then surge). Each shift gets a time, and the gear is estimated from speed and the FS6R31A ratios.
- **Gear calculator.** Ratios 3.794 / 2.324 / 1.624 / 1.271 / 1.000 / 0.794, final drive 3.538, tire circumference 2.12 m (2.10 / 2.14 selectable). Neutral is shown when speed doesn't match any gear for 150 ms.
- **Timers:** 0–60 mph, ⅛ mile, ¼ mile and 60–0 mph braking distance, from GPS.
- **Road grade** from the phone's barometer, and climb per trip.
- **Cabin noise level** (optional, off by default). A rough dB figure from the microphone level. The sound is measured in memory and thrown away every 50 ms; nothing is ever recorded or saved.
- **Voice callouts:** 0–60 and 60–0 results, "Oil temp ready", bookmarks, launch results. Settings: always, only without the watch, or never.

## The Galaxy Watch app <span class="b b-test">BUILT · UNTESTED</span>

Installed from a computer with Google's `adb` tool over Wi-Fi (see the sideload guide). Phone and watch apps share the same app ID and signing key, so they talk over the watch's existing Bluetooth link with no extra pairing.

- **Gate screen.** Shows whether the watch is linked, whether ZLink is installed on the phone, and whether the phone app replied (the phone answers even when ZLink is in the background). **TEST BUZZ** and **PING PHONE** buttons.
- **Cockpit.** Unlocks by itself while a session runs (pictures in Part 2). It has:
    - an RPM ring that goes green, then amber, then red
    - big gear, rpm, mode and shift point, speed and heart rate (gear "--" when there is no rpm)
    - scroll down for the five shift modes, Thermal & Boost, Bookmark and Settings
- **Five shift modes:**

| Mode | What you feel |
| --- | --- |
| Street / Cruise | One soft tick at about 3,200 rpm, later under heavy throttle |
| Spirited / Canyon | Double-tap warning at 5,800, firm pulse at 6,400 |
| Track / Redline | Urgent triple pulse at 6,750, before fuel cut |
| Auto-Smart | Street until the oil is warm (175 °F), Spirited for 20 s after you push; silent when stopped |
| Stealth / Mute | No shift buzzes; safety alerts stay on |

- **Predictive lead.** In 1st and 2nd the cue fires up to about 280 ms early, based on how fast the revs are climbing, so your hand arrives on time.
- **Thermal grid:** oil (COLD / READY / HOT), coolant, intake air and boost with peak hold.
- **Bookmarks:** double-press the Back button (or tap BOOKMARK). The moment is marked in the trip and the debrief comments on it.
- **Turbo cool-down countdown** at a stop after a hot run, with a buzz when done, even with the app closed.
- **Always-on view.** Lower your wrist and it switches to a dim low-power view. Buzzes keep working.
- **Settings:** AUTO / MANUAL, haptic strength (light / medium / strong), gate calibration, direct OBD.

## Watch solo mode <span class="b b-test">BUILT · UNTESTED</span>

If the phone doesn't answer within 5 seconds (AUTO), the watch goes solo:

- It records the watch's own GPS (once a second) and heart rate in the background with the screen off. Recording starts above about 10 mph and ends after 3 minutes parked.
- Live speed, a REC timer and distance, 0–60 with a buzz at 60 mph, bookmarks, and the launch timer.
- When the phone is back, the trip is sent over and appears in Trips as a watch trip. G-force is estimated from GPS speed and heading changes, with heart rate, bookmarks and wrist shifts included. The watch deletes its copy only after the phone confirms.

## Haptic language <span class="b b-test">BUILT · UNTESTED</span>

Eleven distinct patterns so you know what happened without looking. Safety alerts interrupt anything less important, and never drop below 80 % strength.

| Pattern | Feel (ms on / off) | Meaning |
| --- | --- | --- |
| Street shift | 35 soft | Cruise upshift point |
| Spirited pre-shift | 30 · 45 · 30 | Shift point coming |
| Spirited shift | 85 firm | Shift now |
| Track shift | 45 · 30 · 45 · 30 · 80 full | Shift now, near fuel cut |
| Oil warm-up | 50 · 70 · 90 rising | Oil ready, once per drive |
| Heat | 240 · 180 · 240 heavy | Oil, coolant or intake air too hot (max every 90 s) |
| Knock / slip | 4 × 25 sharp | Timing pulled or wheelspin (max every 15 s) |
| Shifter rest | 25 · 120 · 25 gentle | Hand resting on the shifter |
| Launch countdown | 60 · 60 · 140 | Ready, set, GO |
| Hit 60 | 70 · 50 · 110 | 60 mph reached |
| Bookmark | 35 | Moment saved |

Plus an oil-pressure critical buzz (1.2 s full), a rev-match tick and a soft notice. Patterns use the alarm vibration channel so the watch doesn't swallow them as notification buzzes.

## Wrist kinematics: your shifting hand <span class="b b-test">BUILT · UNTESTED</span>

You wear the watch on the right wrist, the shifting hand, so the watch can measure how you shift. This runs in the background with the screen off for the whole drive.

- **Throw time.** At 50 Hz the motion sensors spot a still hand that moves quickly and settles again. The time between the start and the settle (120 ms to 1.5 s) is the throw time.
- **Smoothness, 0–100.** Based on the sharpest jolt during the throw. A clean gate entry scores high; a notchy or forced one scores low.
- **Shifter-rest nudge.** If your hand rests on the shifter for more than 10 s above 25 mph, you get a gentle double nudge (at most every 30 s). Resting a hand on the lever wears the shift forks.
- **Gate calibration** (watch Settings, while parked). Hold your hand on the wheel, then on 1 to 6 and R, for 1.5 s each. After that, a movement only counts as a shift if the hand ends near a gear, and the shifter-rest nudge uses the real lever position. Without calibration every clean throw counts and the nudge is off.
- **Where it shows:** every shift saved in the trip, the Analyze view (with the wrist-vs-OBD review), and the debrief. Since watch 0.5 it no longer shows on the cockpit while driving.
- The gear itself still comes from rpm and speed (or the estimate in phone-only mode). The watch measures how your hand got there.

## Launch timer <span class="b b-test">BUILT · UNTESTED</span>

In **Track** mode, stopped, the watch shows a **LAUNCH TIMER** card (in solo mode, whenever stopped).

1. Tap **ARM LAUNCH**. You feel buzz, buzz, then a strong GO, one second apart.
2. Launch. The result shows reaction time, peak launch G, the 1→2 shift time and 0–60.

With the phone, the phone measures it: reaction is timed to the first surge over 0.15 g from its 100 Hz sensors, and it speaks the result. Reaction time includes a little Bluetooth delay. Watch-only uses GPS, so reaction time is rough (GPS updates once a second; faster with direct OBD).

## Direct OBD on the watch <span class="b b-test">EXPERIMENTAL · UNTESTED</span>

Watch Settings → **DIRECT OBD**. In solo mode the watch connects by itself to a **Bluetooth LE** ELM327 adapter (Vgate iCar Pro BLE, Veepeak BLE, vLinker in BLE mode). It reads rpm and speed several times a second and gives shift buzzes on its own. rpm is saved in the solo trip.

<span class="b b-no">NOT POSSIBLE</span> with the OBDLink MX+ or other Classic-Bluetooth adapters: a watch can't use Classic Bluetooth serial. Only one device can use an adapter at a time, so the phone must be disconnected from it.

## One combined debrief per trip <span class="b b-built">BUILT</span>

Every trip, whatever the setup, gets one combined report that both the AI and the on-device rules read:

- **Session type:** full OBD, sensors only, or watch solo.
- **Engine:** peak boost and temperatures, and warm-up time, when there was an adapter.
- **Driver kinematics:**
    - number of shifts and average throw time
    - fastest 2→3, smoothness
    - shifter-rest count
    - peak launch G, best 0–60, reaction time
- **Biometrics and bookmarks:**
    - minimum, average and peak heart rate
    - heart rate at the moment of peak G and peak boost
    - a snapshot of the car at each bookmark

## Privacy

- Everything stays on the phone: trips, heart rate, wrist data. No account and no ZLink server.
- The AI debrief sends trip statistics only, to Anthropic with your own key. GPS route and coordinates are never sent.
- Weather sends the trip-start location rounded to about 1 km, and can be turned off.
- Cabin noise: the microphone level is measured in memory only. No audio is ever recorded or saved.

# Part 5 · Status, limits and what's next

## Everything at a glance

| Area | Status | Notes |
| --- | --- | --- |
| Live cockpit, drive modes, Drag, Stealth | <span class="b b-built">BUILT</span> | Simulator only so far |
| Trips, playback, map, corners, shifts, export | <span class="b b-built">BUILT</span> | |
| Mode 22 scanner and feature slots | <span class="b b-built">BUILT</span> | Nissan codes still to be found on the car |
| v0.5 protection, dyno engine, AI debrief | <span class="b b-built">BUILT</span> | Dyno overlay, chat and decoder screens planned |
| v0.6 shift coach, moments, histograms, weather | <span class="b b-built">BUILT</span> | |
| v0.7 data sources, OBD gap markers, no guessed gear | <span class="b b-built">BUILT</span> | |
| v0.7 Setup A/B, My Z Baseline | <span class="b b-built">BUILT</span> | Needs real OBD trips to show anything |
| v0.7 code case history, freeze frame, backup / restore | <span class="b b-built">BUILT</span> | |
| Automated tests and release gate | <span class="b b-built">BUILT</span> | 67 app + 28 watch tests, APK check |
| Watch gate, cockpit, modes, alerts, bookmarks, HR | <span class="b b-test">BUILT · UNTESTED</span> | Earlier phone builds lacked the watch bridge (fixed in v0.7); link not yet confirmed |
| Six setups, AUTO/MANUAL | <span class="b b-test">BUILT · UNTESTED</span> | |
| Phone-only mode, car auto-start, voice callouts | <span class="b b-test">BUILT · UNTESTED</span> | Background behaviour unproven |
| Watch solo mode and sync | <span class="b b-test">BUILT · UNTESTED</span> | |
| Wrist kinematics, gate calibration | <span class="b b-test">BUILT · UNTESTED</span> | Thresholds need tuning on real drives |
| Launch timer | <span class="b b-test">BUILT · UNTESTED</span> | |
| Direct BLE OBD on the watch | <span class="b b-test">EXPERIMENTAL</span> | BLE adapters only |
| Combined debrief | <span class="b b-built">BUILT</span> | |
| v0.4 roadmap (Part 6) | <span class="b b-plan">PLANNED</span> | Except intercooler efficiency, already built |
| Camera recording with gauge overlay | <span class="b b-plan">PLANNED</span> | Needs camera and video encoding work |
| View on PC, audio sync, 3D elevation ribbon | <span class="b b-plan">PLANNED</span> | Spec only |
| Readiness monitors (Mode 01 PID 01) | <span class="b b-plan">PLANNED</span> | Freeze frame and pending codes built in v0.7 |

## Limits to know about

- **No real-car testing yet.** Which standard readings the Z answers (for example oil temperature) and the Nissan codes for oil pressure, knock, wastegate and transmission temperature are still unknown until an adapter is plugged in.
- **Opening by itself.** <span class="b b-no">LIMIT</span> Android only lets ZLink open its own screen when the car connects if you allow "Display over other apps"; otherwise it posts a notification to tap. The watch can never open its own screen from the background, so it shows a notification instead.
- **Activity recognition** (Google's "driving" detection) isn't used. Trips start on speed instead, which is more reliable for a car you drive yourself.
- **Background timing.** How Android and Samsung treat the phone app's timers while it's in the background is unproven. If trips stop early, battery optimisation for ZLink needs to be turned off.
- **Samsung watch buttons.** <span class="b b-no">NOT POSSIBLE</span> apps can't take over the Home or the orange Quick button. Bookmarks use Back double-press; the Quick button can be set to open ZLink.
- **Cabin dB** is approximate and unweighted, not a calibrated sound meter.
- **Launch reaction time** includes Bluetooth delay when the phone measures it, and is rough (about 1 s steps) on watch GPS alone.
- **Direct OBD on the watch** works with Bluetooth LE adapters only, never the OBDLink MX+.

## Next up

1. First real drive with an adapter: confirm which readings answer, then run the Mode 22 scan session.
2. Install both v0.7 builds (the phone build now includes the watch bridge) and confirm the watch link, wrist timing and solo sync on your Galaxy Watch Ultra and S25 Ultra, then tune thresholds.
3. Camera recording with a gauge overlay.
4. Ask Your Z chat screen, cross-trip drift card, dyno before/after overlay.
5. Mode 22 capture screen for the AI decoder, then readiness monitors.
