# Part 7 · Under the hood

## Technology

| Layer | Choice | Why |
| --- | --- | --- |
| App | Expo SDK 58 (React Native 0.88, TypeScript) | One codebase, native Android performance, easy APK builds |
| Bluetooth LE | react-native-ble-plx | OBDLink CX and other BLE adapters |
| Bluetooth Classic | react-native-bluetooth-classic | OBDLink MX+ (SPP serial) |
| Storage | expo-sqlite | Every trip and sample on the phone, no account or cloud |
| Map | MapLibre GL (bundled) in a WebView: OpenFreeMap street map, Esri satellite | No API key needed |
| Charts and gauges | react-native-svg | Smooth 30 fps gauges and stacked charts |
| Fonts | Chakra Petch (labels), JetBrains Mono (numbers) | OEM cockpit look with tabular digits |
| Watch link | Local Expo module (Kotlin) + Google Play services Wearable (messages, capabilities, channels) | Phone and watch talk over the existing Bluetooth link, even with ZLink in the background |
| Watch app | Kotlin, Jetpack Compose for Wear OS, Health Services | Native performance, low battery use, always-on view |
| Phone sensors | expo-sensors (100 Hz motion, barometer), expo-location, expo-speech | Phone-only mode, grade, voice callouts |
| AI | Claude (claude-opus-5-5) with your own key, on-device rules fallback | Debriefs and insights; key kept in expo-secure-store |
| Weather | Open-Meteo | Free, no key |
| Tests | Jest 30 (app, with a scripted drive simulator), JUnit 4 (watch), APK check with apkanalyzer | Nothing is published unless every check passes |
| Builds | GitHub Actions → ZLink.apk and ZLink-Wear.apk on the "latest" release, minified with R8 | Every push builds fresh install files |

## Code map

| Folder | What lives there |
| --- | --- |
| `src/obd/` | ELM327/STN protocol, PID table, Bluetooth LE and Classic transports, the simulated adapter |
| `src/telemetry/` | Telemetry engine (polling loop, trip recording, reconnect), sensors, settings, runs, corners, derived analysis (shift tracker, knock guard, intercooler, slip, feature slots), demo car model |
| `src/db/` | Trip database, summaries (Push score, events, health, shifts, corners), CSV/GPX export |
| `src/screens/` | Live, Data, Trips, Trip detail, Garage, Live widgets |
| `src/ui/` | Theme, gauges (tach, boost), G meter, push ring, route silhouette, multi-lane chart |
| `src/map/` | Leaflet map page (heat route, pins, corners, car marker) |
| `src/ai/` | Race engineer (Claude + rules), combined debrief merger |
| `src/wear/` | Watch bridge (messages, buzz patterns), watch coach (shift cues, alerts), solo-trip import |
| `modules/zlink-wear/` | Native phone side: watch listener, car Bluetooth receiver, trip foreground service, sound meter |
| `wear/` | The Galaxy Watch app: cockpit, haptic engine, solo service, wrist kinematics, direct OBD |
| `preview/` | Web preview that runs the same analysis code on a simulated drive |
| `test/` | App tests and the fakes for native modules (database, files, storage) |
| `scripts/` | APK check run after each build |
| `docs/` | Specifications, this guide, the watch sideload guide |

## Install and update

1. On the phone, open github.com/jphrased/zlink/releases/download/latest/ZLink.apk (sign in to GitHub if asked; the repo is private).
2. Open the downloaded file and allow your browser to install unknown apps when Android asks.
3. Open ZLink → Garage → Demo drive to try it without the car.
4. With the adapter: plug it in, ignition on, Garage → pick the adapter. Trips start recording on their own.
5. Updates: the same link always serves the newest build. Install over the old app; trips are kept.
6. **Watch:** download ZLink-Wear.apk from the same release on a Windows or Mac computer, turn on Wireless debugging on the watch, and install with `adb` (full steps in docs/watch-sideload.md). Updates: `adb install -r ZLink-Wear.apk`.

## Glossary

| Term | Meaning |
| --- | --- |
| OBD-II | The car's standard diagnostic port and protocol (under the dash, driver side) |
| PID | A standard reading the car can report (for example 0C = rpm) |
| Mode 22 / DID | Manufacturer-specific readings; Nissan's are unpublished for the RZ34 |
| STN | The faster chip inside OBDLink adapters |
| Feature slot | A reserved name a scanned Nissan reading can be saved under, so a feature uses it |
| CAT | Charge-air temperature (after the intercooler) |
| WGDC | Wastegate duty cycle: how hard the ECU holds the wastegates shut |
| Push score | 0–100 trip intensity from throttle, rpm, boost and G |
| Topology | Which devices are connected (phone, watch, adapter): one of six setups |
| Solo mode | The watch recording a drive on its own |
| Throw time | How long your hand takes to move the shifter from one gear to the next |
| FS6R31A | The Z's 6-speed manual gearbox |
| SynchroRev | Nissan's automatic rev-matching on the 6MT (S-Mode) |
