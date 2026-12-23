# Part 7 · Under the hood

## Technology

| Layer | Choice | Why |
| --- | --- | --- |
| Phone app | Expo SDK 58 (React Native 0.88, TypeScript) | One codebase, native Android performance, APK builds in the cloud |
| Bluetooth | react-native-bluetooth-classic (OBDLink MX+, LX), react-native-ble-plx (CX and other BLE adapters) | Both kinds of adapter |
| Storage | expo-sqlite (database version 11), one ordered recording queue with numbered batches, startup recovery | Every trip and sample on the phone, crash-safe and never saved twice |
| Shared logic | `@zlink/telemetry-core` package used by phone and Studio, mirrored line for line in the watch's Kotlin with shared test cases | Phone, watch and PC give the same shift cue and the same numbers |
| 3D twin | Offline three.js viewer in a WebView (`zlink-viewer` module), model built into the app | Works with no signal |
| Coach fill, Drive cluster | React Native Skia + Reanimated | Smooth full-screen fill and lit gauges on the UI thread |
| Map | MapLibre GL in a WebView: OpenFreeMap street, Esri satellite | No API key needed |
| Watch link | Local Expo module (Kotlin) + Google Play services Wearable | Phone and watch talk over the existing Bluetooth link, even in the background |
| Watch app | Kotlin, Jetpack Compose for Wear OS, Health Services, Ongoing Activity | Low battery, keeps running with the wrist down |
| Drive sync | Android WorkManager + Google Drive (only files ZLink created) | Uploads in the background, waits for Wi-Fi by default |
| Updates | Own updater for phone, watch (pushed from the phone) and Studio, reading GitHub releases | No app store needed |
| Studio | Tauri 2 (Rust) + React 19 + Vite, MapLibre, the same 3D viewer | Small Windows installer; Rust only touches files, sign-in and updates |
| AI | Gemini (default, free key), OpenAI or Claude with your own key; on-device rules fallback | Keys in Android's encrypted storage or Windows Credential Manager |
| Weather | Open-Meteo | Free, no key |
| Tests | Jest (about 520), JUnit (100), architecture guard, APK check, emulator probe, map probe, Studio layout probe | Nothing is published unless the required checks pass |
| Builds | GitHub Actions → ZLink.apk and ZLink-Wear.apk on "latest", ZLink-Studio-Setup.exe on "studio-latest" | Every merge builds fresh install files with a build number |

## Code map

| Folder | What lives there |
| --- | --- |
| `src/obd/` | ELM327/STN protocol, PID table, Bluetooth transports, the simulated adapter |
| `src/telemetry/` | Telemetry engine, trip recorder, session guard (engine-off, stale sensors), black box, sensors, settings, alerts, tires, service planner, A/B, baseline, dyno |
| `src/db/` | Trip database and migrations, summaries, CSV/GPX export |
| `src/screens/` | Live views (Showroom, Drive cluster, Telemetry), Cockpit, Coach, Data, Trips, Trip detail, replay, Garage sections, Updates, intro video |
| `src/ui/`, `src/cockpit/` | Theme, gauges, showroom stage, Coach fill rules, charts |
| `src/map/`, `src/replay/` | MapLibre page and its state, the replay clock |
| `src/ai/` | Debrief, Ask Your Z, providers, share-to-AI-app prompt |
| `src/wear/`, `src/sync/`, `src/update/` | Watch bridge and coach, Drive sync, in-app updater |
| `packages/telemetry-core/` | Shared logic (with a `domain/` folder for the new framework-free rules: trip analysis, health decisions, replay gaps): trip file format, shift light, coach, downshift, dyno, Mode 22, diagnostics, wrist agreement, AI prompts |
| `modules/` | Native Android modules: `zlink-wear`, `zlink-drive`, `zlink-update`, `zlink-viewer` |
| `shared/viewer/` | The 3D Z viewer (kept read-only) |
| `wear/` | The Galaxy Watch app |
| `desktop/` | ZLink Studio |
| `test/` | App tests, including replays of the real-drive problems |
| `scripts/` | APK check, release manifests, emulator and map probes, watch deploy |
| `docs/` | This guide and its sources, setup guides for the watch, Drive, Studio and updates, the architecture plan (docs/architecture) and the device checklist |

## Install and update

1. **Phone, first time:** open github.com/jphrased/zlink/releases/download/latest/ZLink.apk on the phone, open the file and allow installs from your browser.
2. **Phone updates:** Garage → Advanced & Privacy → App updates (a banner also appears when a new build is out). Install over the old app; trips are kept.
3. **Watch:** the phone pushes new watch builds by itself; accept the prompt on the watch. The first install, or a rescue install, is done from a computer with `adb` (docs/watch-sideload.md), and on your PC `scripts/deploy-watch.sh` builds and installs in one step.
4. **Studio:** ZLink-Studio-Setup.exe from the "studio-latest" release; it updates itself after that.
5. **Google Drive:** Garage → Connections → Google Drive on the phone, Connect Google Drive in Studio (docs/google-drive-setup.md, docs/studio-sync.md).
6. **Try it without the car:** Garage → Connections → Try Demo Drive.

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
| Digital twin | The 3D model of the Z that moves with live or replayed data |
| Black box | The per-trip diagnostics log and report |
| Cue gate | The watch's rule that drops late or repeated cues |
| Topology | Which devices are connected (phone, watch, adapter): one of six setups |
| Solo mode | The watch recording a drive on its own |
| Throw time | How long your hand takes to move the shifter from one gear to the next |
| FS6R31A | The Z's 6-speed manual gearbox |
| SynchroRev | Nissan's automatic rev-matching on the 6MT (S-Mode) |
