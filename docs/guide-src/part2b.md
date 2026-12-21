## Added in v0.5: protection, dyno and the AI race engineer

### Polling safeguards <span class="b b-built">BUILT</span>
- **Polling budget isolation.** Wheel speeds (`ws_*`) are polled at 10 Hz only in Drag mode, so they never slow the main channels.
- **Verification flags** (Garage → Advanced). Choose whether speed comes from PID 0D or GPS, and turn individual readings on or off if the car answers them badly.
- **Haptic and spoken cues** on the phone (vibration and text-to-speech) for shift points and alerts.

### VR30DDTT protection and performance <span class="b b-built">BUILT</span>
- **Pressure Response Watchdog** (was "OPC solenoid watchdog"). Watches oil pressure against rpm and warns before the P06DA code. It stays silent until the oil-pressure Nissan code is found with the scanner.
- **Heat-soak predictor.** Estimates how many more hard pulls you have before charge air gets too hot, corrected for outside temperature.
- **Wastegate drift baseline.** Compares boost ramp-up across trips at similar outside temperatures (needs 3 or more such trips).
- **6MT virtual dyno.** Every clean full-throttle pull in 3rd or 4th becomes a wheel-horsepower and torque curve. It uses mass, gearing, rolling resistance, aero drag and slope, with SAE J1349 weather correction and a quality score. Curves are saved with a label (for example "before intake"). <span class="b b-plan">PLANNED</span> the before/after overlay screen.
- **Heel-toe band** drawn on the tach while braking. **Boost retention** shows how fast boost comes back after each upshift (green under 700 ms).
- **Density altitude** on every trip and run, from the car's own barometer and outside temperature. **Warm-up countdown** ("~3m 20s") and a **turbo cool-down timer** at idle.
- **Mods and fuel log** in Garage: one-tap fill-ups (91 / 93 / E30 / E85) and free-text mods.

### AI race engineer <span class="b b-built">BUILT</span>
- **Post-drive debrief.** Written by an AI with your own key (since v0.9: Gemini by default, free from Google AI Studio, or OpenAI or Claude; kept in Android's encrypted storage), or by the on-device rules engine when there's no key or no signal. Only trip statistics are sent. The GPS route and coordinates are never sent.
- **Cross-trip trends:** each debrief compares the drive with the median of your recent similar drives.
- **Ask Your Z** chat about a trip (built in v0.9, see Part 3).
- **Mode 22 decoder** that suggests formulas for scanned Nissan codes (capture screen built in v0.8).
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
Garage → Data management saves one **.zlink** file with every trip, sample, log, setting and Mode 22 channel, shared through Android's share sheet. Restoring replaces the current data. Your AI keys are never put in the backup; you paste it again after restoring.

### Cleaner screens <span class="b b-built">BUILT</span>
- **Live:** tach, boost and G-force, one alert banner, six tiles. Engine health and tires moved to the Data tab.
- **Trip Detail:** debrief first (at most three points), then map and scrubber, then Driving / Engine / Data tabs and the Analyze view.
- **Wrist vs OBD review.** When the watch felt a shift that the engine data didn't show, or the other way round, the Analyze view lists it to confirm or dismiss. Your answer is saved.
- **Watch 0.5:** the cockpit no longer shows wrist metrics while driving (they're in the trip afterwards), so it stays readable at a glance.

### Release clean-up <span class="b b-built">BUILT</span>
- Release builds of both apps are now minified and shrunk (R8), with debug logging stripped and unused watch libraries removed.
- **Fixed:** a too-broad ignore rule had left the phone's native watch bridge out of every phone build before this one. This is the likely reason the watch said "linked to phone" but never saw the ZLink app. Builds since v0.7 include it.

## Added in v0.8 to v0.11: the car, the PC and real drives

These versions came out between December 10 and 18. The first real drives happened in the middle of them, and much of the later work fixes what those drives showed.

### v0.8: readiness and the owner's manual <span class="b b-built">BUILT</span>
- **Owner's manual alignment.** Service intervals and tire pressures come from Nissan's own 2025 Z schedule (front 255/40R19 at 32 psi, rear 275/35R19 at 29 psi). Every warning is labelled **Factory Warning**, **Measured**, **ZLink Advisory** or **Status**. The oil watchdog is called the **Pressure Response Watchdog**, and the drag timer is the **ZLink Launch Timer**, never confused with the car's launch control.
- **Garage readiness** card, 30-second health check, Factory Service Planner, parked battery check, fuel grade and ethanol logged separately.
- **Automatic turbo cool-down** countdown on the phone and watch, drag preflight, SynchroRev override (long-press the gear), discard or label a run.
- **Data tab:** Mode 22 Decode, promote any channel to a Live tile, last good value and its age, Verify Sensors, voltage baselines, emissions readiness at every connect, trip filters.

### v0.9: ZLink Studio and Google Drive <span class="b b-car">PROVEN IN CAR</span> (upload)
- Every trip is saved as one **.zlink-trip** file with a checksum and uploaded to **My Drive/ZLink/trips** in the background. By default it waits for Wi-Fi.
- **ZLink Studio** for Windows reads those files (Part 4).
- The shift-light rules moved into one shared package that the phone, the watch and Studio all use, with shared test cases, so all three show the same cue at the same rpm.
- Watch 0.7 added the shift-light ring.

### In-app updates <span class="b b-built">BUILT</span>
Garage → **App updates** checks GitHub for a newer build when the app opens (and after 15 minutes in the background), downloads it and asks Android to install it. The phone also pushes new watch builds to the watch, and Studio updates itself the same way. Every build has a number (147 is the current phone and watch build).

### Free AI and Ask Your Z <span class="b b-built">BUILT</span>
Gemini is the default AI provider because Google AI Studio keys are free; OpenAI and Claude still work. **Ask Your Z** chat on each trip, **Send to AI App** and **Paste Debrief** on the phone, and the same chat in Studio. Only trip statistics and moments go to the AI, never GPS.

### Drive black box <span class="b b-car">PROVEN IN CAR</span>
A per-trip diagnostics log and **Mark Issue** (cockpit button, or triple-press Back on the watch). Each upload includes a readable "-report.md" next to the trip. These reports are how each real drive was reviewed.

### v0.10: built for the first drives
- **First drive fixes** (December 13): pedal rescaled for the RZ34, measured knock kept apart from the estimate, intake air from the right sensor, no slip readings below 25 km/h, engine-off "NO DATA" no longer counted as failures, rev-match blips no longer flagged as throttle spikes. <span class="b b-car">PROVEN IN CAR</span>
- **Replay clock rewritten:** Play didn't advance on real trips because each step took longer than the frame time. One clock now drives everything.
- **MapLibre maps** with no key (OpenFreeMap street, Esri satellite), with a fallback sketch if the map can't load.
- **Coach tab**, and a cue gate so the watch drops any cue that is more than 2.5 s old instead of buzzing late.
- **Watch:** keeps running with the wrist down (Ongoing Activity), haptic styles Standard, Strong and Triple, session log sent to the phone's black box.

### Watch 1.1: Galaxy Watch Ultra cockpit <span class="b b-test">BUILT · UNTESTED</span>
New watch cockpit and shifter calibration (Part 4). The wrist now only confirms shifts: the gear always comes from the car, and each wrist movement is recorded as agreeing or not with it.

### v0.11: the new look and the 3D twin <span class="b b-built">BUILT</span>
- **Live and cockpit redesign** (December 15), then the **slate-glass restyle** (December 16): dark slate, glass cards, ice cyan; one connect panel; one shift and alert strip; status shows the real adapter name.
- **3D digital twin** of the Z in portrait Live, the landscape cockpit and landscape replay, running fully offline from a model built into the app.
- **Reliability hardening:** recording queue, safe watch-trip import (the watch deletes a trip only after the phone has saved it), charge-air rule, map watchdogs.
- **Intro video** on first launch.

### Build 147: fixes from the December 17 drives <span class="b b-car">PROVEN IN CAR</span> (engine-off, GPS)
- The session now ends 60 s after the engine stops. Before, it kept trying to reconnect for about three hours in the background.
- No more frozen GPS or G-force after a quick restart: stale sensors go blank and restart.
- The watch link no longer gives up for the whole drive after one failed message.
- Cue timing corrects for the watch clock being ahead of the phone's.
- **Coach full-screen fill** and downshift cues, **Watch Calibrate** from the Coach tab, replay scrubber under the map, and the free-text AI Coach on Live.

### In review: fixes from the December 18 to 20 drives <span class="b b-rev">IN REVIEW</span>
Two pull requests are waiting for your OK. They are not in build 147.

- **Drive defects** (8 found in five trips): the app freezing for about 9 minutes while idling, a false "knock" buzz on the watch that really came from GPS lag at part throttle, watch cues still arriving about 2.5 s late, a "watch link down" label when the watch app simply wasn't open, a 4.99 g spike in the first seconds of a drive, the motion sensors restarting every 30 s while parked, and shift targets about 3.5 % low because the tire size setting didn't match your real tires (ZLink now learns the real size from 5th and 6th gear). More logging for the freeze.
- **Polish:** Coach screen delay cut from about 270 ms to almost nothing, guided watch calibration from the phone with a better Neutral hold, auto-connect to the adapter, AUTO drive mode, a softer glow behind the 3D car, and the Pilot Sport All Season 4 tire preset.

### Automated tests before every release <span class="b b-built">BUILT</span>
Every pull request and every push runs the checks in order, and nothing is published unless all pass:

1. **Type check and about 340 app tests** (Jest), including scripted drives with known gears and shifts and replays of the problems found on your real drives (December 13, 17 and 20).
2. **85 watch tests** (JUnit): buzz patterns and priorities, the cockpit states, the shift-light rules (checked against the same test cases as the phone), calibration and wrist agreement.
3. **Build the phone app, the watch app and Studio**, then check the finished APKs so minifying didn't strip anything the app needs.
4. **Publish** ZLink.apk and ZLink-Wear.apk to the "latest" release and Studio to "studio-latest", each with a version file the in-app updater reads.

Extra checks run on pull requests but don't block them: an Android emulator that opens the real app and screenshots the 3D twin and the map, a map check on the real network, a Studio layout check, and an AI code review.

<span class="b b-test">NOT COVERED</span> by the tests: the real phone, watch and car, Bluetooth timing, and Android's background limits. That is what the drive reviews are for.

# Part 4 · Phone, watch, PC and car together

## Six ways ZLink can be connected

ZLink works out which pieces are present and adapts. In **AUTO** (the default, on both phone and watch) it switches by itself; in **MANUAL** it waits for you.

<div class="setups">
<div><b>Full trio</b><i>PHONE + WATCH + OBD</i><span>Everything: full engine data on the phone, shift cues and alerts on the wrist, heart rate and wrist shift timing. This is how you drive.</span></div>
<div><b>Phone + OBD</b><i>NO WATCH</i><span>Full engine data. Cues come from the phone as vibration and voice.</span></div>
<div><b>Phone + watch</b><i>NO ADAPTER</i><span>GPS speed, shifts found from G-force, wrist cues, heart rate and wrist timing. Gear shows "--" without rpm.</span></div>
<div><b>Phone only</b><i>NO ADAPTER, NO WATCH</i><span>Same sensor-based trip, with voice callouts instead of buzzes.</span></div>
<div><b>Watch solo</b><i>WATCH ALONE</i><span>Watch GPS, heart rate and wrist timing saved on the watch, sent to the phone when it's back.</span></div>
<div><b>Watch + BLE adapter</b><i>EXPERIMENTAL</i><span>Solo plus rpm and speed straight from a Bluetooth LE adapter, with local shift buzzes.</span></div>
</div>

**Status:** <span class="b b-car">PROVEN IN CAR</span> full trio. <span class="b b-test">BUILT · UNTESTED</span> the other five.

## Phone-only mode (no adapter) <span class="b b-test">BUILT · UNTESTED</span>

Tap **PHONE ONLY (NO ADAPTER)** on Live, or let it start by itself.

- **Car auto-start.** In Garage → Car Bluetooth & phone-only, pick the car's Bluetooth (names containing NISSAN are found automatically). When the phone connects to the car, ZLink starts a session, and upgrades it to full engine data if the adapter answers. On your real drives this hasn't fired yet: every trip so far started from the engine.
- **Shift detection without OBD** from the dip in forward G during a clutch-in, and a gear estimate from speed.
- **Timers** from GPS: 0–60 mph, ⅛ and ¼ mile, 60–0 mph braking.
- **Road grade** from the barometer, and an optional rough cabin noise level (measured in memory, never recorded).
- **Voice callouts:** always, only without the watch, or never.

## The Galaxy Watch app (watch 1.1)

Phone and watch apps share the same app ID and signing key, so they talk over the watch's existing Bluetooth link with no extra pairing. New builds reach the watch through the phone's App updates. <span class="b b-car">PROVEN IN CAR</span> the link, heart rate and shift cues reached the watch on your drives (late, see Part 5).

### Cockpit <span class="b b-test">BUILT · UNTESTED</span>

The whole face is one shift light. A segmented rpm ring runs around the edge, the gear sits in the centre with the rpm under it, a link dot at the top and Bookmark at the bottom. Pictures in Part 2.

| State | What you see | What you feel |
| --- | --- | --- |
| Cruise | Dim ring, gear, rpm | Nothing |
| Approach | Ring fills white, "1,200 TO SHIFT" | Nothing |
| Get Ready | Whole ring amber, "300 RPM" | Double pulse |
| Shift Now | Solid Z-Yellow ring, "↑ 4TH SHIFT NOW" | One long pulse |
| After the shift | "ON TARGET" (or late / early) when the phone timed it, otherwise "SHIFT CONFIRMED" | Nothing |
| Over-rev | Steady red, "OVER-REV" and the rpm | Rapid burst |
| Critical | Red, "COOLANT TEMP 231 °F" | Urgent buzz |
| RPM stale | Dimmed, amber dot, "SHIFT CUES PAUSED" | Nothing until fresh rpm |
| Link lost | Dimmed, red dot, "LINK LOST" | Nothing; old cues are dropped |
| Wrist down | Thin outline and gear only | Buzzes keep working |

- **Critical takes over the face only for verified readings** (coolant 225 °F, oil temperature 245 °F) that are less than 15 s old. Oil pressure isn't verified on the RZ34, so it never takes over.
- **Tap the centre** for the drive menu: Mark Issue, launch timer, shift modes, thermal, settings.
- **Bookmark:** tap the chip or double-press Back; a very light tap confirms it. If the link is down it shows "SAVED ON WATCH · PENDING SYNC" and is sent when the phone is back.
- **Mark Issue:** triple-press Back. It goes to the drive black box.
- **Cue gate:** each cue carries the phone's time. The watch drops any cue more than 2.5 s old, or a repeat, so it never buzzes about something that already happened.

### Parked view <span class="b b-test">BUILT · UNTESTED</span>

- **Last drive** recap: duration, shifts, the best shift with its time, and how many gear changes the wrist matched.
- **Test Haptics:** feel Ready, Shift Now and Urgent in Standard or Strong.
- **Calibrate Shifter**, **Demo Drive** (an 18-second scripted drive with a link drop, to check the buzzes without the car), ring theme and settings (including the session log and direct OBD).

### Shifter calibration <span class="b b-test">BUILT · UNTESTED</span>

Parked, engine off, parking brake on. For each gear: start in Neutral, tap GO, shift, rest your hand on the knob for 1.5 s. The round goes Neutral, 1st to 6th, Reverse and the wheel (both optional), then once more. The review says how many gates are reliable ("5 / 6 GATES RELIABLE") and names problems plainly ("3RD · TOO SIMILAR TO 4TH"). **Redo Flagged** repeats only those.

- The Neutral hold timed out three times while idling on December 20. <span class="b b-rev">IN REVIEW</span> a steadier still-detector, plus a **guided calibration** that you follow on the phone screen while the watch measures.
- The wrist never decides the gear. Each wrist movement is recorded as agreeing, disagreeing, uncertain or missed against the car's gear, and the trip's Analyze view lists the disagreements.

### Shift modes and haptics <span class="b b-test">BUILT · UNTESTED</span>

The five watch shift modes are still there: Street / Cruise, Spirited / Canyon, Track / Redline, Auto-Smart and Stealth / Mute. Haptic styles are Standard, Strong and Triple. Patterns use the alarm vibration channel so the watch doesn't treat them as notifications, and safety alerts interrupt anything less important.

### Wrist kinematics <span class="b b-test">BUILT · UNTESTED</span>

You wear the watch on the right wrist, the shifting hand. In the background it measures throw time (start of the hand movement to settle) and smoothness (0–100), counts how long your hand rests on the shifter, and nudges you if it rests there above 25 mph. These show in the trip and the debrief, not on the cockpit.

### Watch solo mode and direct OBD <span class="b b-test">BUILT · UNTESTED</span>

If the phone doesn't answer within 5 seconds, the watch records the drive on its own (GPS once a second, heart rate, wrist data, bookmarks, launch timer) and sends it to the phone later. The phone saves it first, then tells the watch to delete its copy. **Direct OBD** (experimental) reads rpm and speed from a Bluetooth LE adapter. <span class="b b-no">NOT POSSIBLE</span> with the OBDLink MX+: a watch can't use Classic Bluetooth serial.

## ZLink Studio on your PC <span class="b b-test">BUILT · UNTESTED</span>

A Windows app for looking at your trips on a big screen. Install **ZLink-Studio-Setup.exe** from the "studio-latest" release (Windows SmartScreen asks once: More info → Run anyway). It updates itself.

- **Trips & Sync.** Finds trips in the Google Drive for Desktop folder or through its own Google sign-in, checks every file (format, checksum), and keeps good ones on the PC so they open offline. Broken files are listed, retried, and never replace a good copy. **Try Demo** loads sample trips.
- **Replay workspace.** The 3D Z and the route map side by side (or either one alone), the AI Coach docked on the right, and a bottom dock with speed, gear, rpm, boost, pedal and temperatures, Play, frame step, 1× to 4×, and a scrubber with every event marked (shifts, pulls, bookmarks, issue marks, OBD drops, gaps). Zoom to 10 s, 30 s or 2 min around the playhead, loop, and Demo Pull.
- **AI Coach.** Live diagnostics in groups (Driver, Engine, Thermals, Shifts, Recording), then a chat that asks about the moment or range you've selected. Playback never sends anything by itself.
- **Engineer Report:** the phone's report, with times that jump the replay.
- **Workbench:** Driving, Engine and Compare layouts, plotted against time, distance or rpm. Each trace shows its real capture rate, slow sensors draw as steps between real readings, and gaps are hatched, so nothing is invented.
- **Keyboard:** Space play/pause, arrows step a frame, [ and ] jump between events, F for full view, ? for the list.

Your trips' GPS stays in your files; Studio never uploads anything except what you ask the AI.

## One combined debrief per trip <span class="b b-built">BUILT</span>

Every trip, whatever the setup, gets one combined report that both the AI and the on-device rules read: session type, engine peaks and warm-up, driver kinematics (shifts, throw time, smoothness, shifter rest, launch), heart rate (min, average, peak, and at the moment of peak G and boost), bookmarks with a snapshot of the car, and trends against your recent similar drives.

## Privacy

- Everything stays on your phone and in your own Google Drive. There is no ZLink account and no ZLink server.
- The AI gets trip statistics and moments only, sent with your own key to the provider you picked. GPS route and coordinates are never sent.
- Weather sends the trip-start location rounded to about 1 km, and can be turned off.
- The black box and its reports never contain GPS.
- Cabin noise: the microphone level is measured in memory only. No audio is ever recorded.

# Part 5 · Status, limits and what's next

## What your real drives have shown

| Date | Trips | What it showed | Status |
| --- | --- | --- | --- |
| Dec 13 | 1 (21 min) | MX+ connected first time, no Bluetooth dropouts, fast loop about 5 per second, watch heart rate and Drive upload worked. Pedal scale, knock and slip false alarms fixed. | Fixed December 14 |
| Dec 17 | 2 | App kept reconnecting for hours after key-off, frozen GPS and G after a quick restart, watch cut off after one failed message, cues looked 2.6 s late (watch clock ahead). | Fixed in build 147 |
| Dec 18–20 | 5 | Engine-off close and fresh GPS held. New: a 9-minute freeze while idling, false wrist "knock", cues still about 2.5 s late, G spike at start, sensors restarting while parked, tire size off by 3.5 %, Neutral calibration timeouts. | Fixes in review |

All five December 18–20 trips were logged in Drag mode (the cockpit mode button had cycled to it), and car auto-start hasn't fired yet.

## Everything at a glance

| Area | Status | Notes |
| --- | --- | --- |
| OBD link, polling, trip recording, engine-off close | <span class="b b-car">PROVEN IN CAR</span> | OBDLink MX+ on the S25 Ultra |
| Drive upload, black box reports | <span class="b b-car">PROVEN IN CAR</span> | Upload waits for Wi-Fi by default |
| Watch link, heart rate, shift cues reaching the wrist | <span class="b b-car">PROVEN IN CAR</span> | Cues late; fix in review |
| Portrait Live, 3D twin, landscape cockpit, Stealth | <span class="b b-built">BUILT</span> | Twin not yet confirmed on the S25 |
| Coach full-screen fill and downshift cues | <span class="b b-built">BUILT</span> | Thresholds are first guesses |
| Trips, replay, maps, Ask Your Z, export | <span class="b b-built">BUILT</span> | Maps not yet confirmed on the S25 |
| Data tab, trouble codes, readiness, Verify Sensors | <span class="b b-built">BUILT</span> | |
| Mode 22 scanner and Decode | <span class="b b-built">BUILT</span> | No Nissan codes found yet |
| Protection, dyno, coaching, A/B, baseline (v0.5–v0.7) | <span class="b b-built">BUILT</span> | A/B and baseline need more real trips |
| In-app updates for phone, watch and Studio | <span class="b b-built">BUILT</span> | |
| Watch 1.1 cockpit, calibration, wrist agreement | <span class="b b-test">BUILT · UNTESTED</span> | Wrist-down test is the priority |
| Phone-only, car auto-start, watch solo, direct OBD | <span class="b b-test">BUILT · UNTESTED</span> | |
| ZLink Studio 0.13 | <span class="b b-test">BUILT · UNTESTED</span> | Installed Windows check not reported |
| December 18–20 fixes, auto-connect, AUTO mode, guided calibration | <span class="b b-rev">IN REVIEW</span> | Two draft pull requests |
| Camera recording with gauge overlay | <span class="b b-plan">PLANNED</span> | |
| Android Auto | <span class="b b-plan">PLANNED</span> | Deferred |
| Dyno before/after overlay, audio sync, 3D elevation ribbon | <span class="b b-plan">PLANNED</span> | |
| v0.4 roadmap (Part 6) | <span class="b b-plan">PLANNED</span> | Parts are built; see the note there |

## Limits to know about

- **Nissan-only readings** (oil pressure, real knock, wastegate, transmission temperature, TPMS, wheel speeds) need a Mode 22 scan session on the car. Until then knock is an estimate and oil pressure alerts stay off.
- **Background limits.** The 9-minute freeze on December 18 suggests Android paused the app while idling. If trips stop early, turn off battery optimisation for ZLink. The fix in review adds logging to pin it down.
- **Opening by itself.** <span class="b b-no">LIMIT</span> Android only lets ZLink open its own screen when the car connects if you allow "Display over other apps". The watch can never open its screen from the background, so it shows a notification.
- **Samsung watch buttons.** <span class="b b-no">NOT POSSIBLE</span> apps can't take over the Home or Quick button. Bookmarks use Back.
- **Google sign-in** for Drive is in "testing" mode, so Google may ask you to reconnect every 7 days.
- **Cloud checks can't reach map tiles,** so maps are checked by a separate job on the real network and by you on the phone.
- **Direct OBD on the watch** works with Bluetooth LE adapters only, never the OBDLink MX+.

## Next up

1. Review and merge the two pull requests with the December 18–20 fixes and the polish (auto-connect, AUTO mode, guided calibration).
2. Next drive: check that watch cues arrive on time, the false knock buzz is gone, and the app doesn't freeze while idling.
3. The wrist-down watch test and a full shifter calibration on the real car.
4. Confirm the 3D twin and maps on the S25 Ultra, and install Studio on Windows.
5. Mode 22 scan session for oil pressure, knock and wastegate.
6. Camera recording with a gauge overlay.
