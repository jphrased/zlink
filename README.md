# ZLink

A personal telemetry and trip logger for a 2025 Nissan Z (RZ34). Android first, written in Expo/React Native so iPhone can come later.

## What it does
- **Cockpit (Live)**: full-width shift-light bar, RPM sweep with 6,800 rpm redline, speed, calculated gear (6-speed manual, from Nissan's published ratios and tire size), boost/vacuum, G-G circle, oil / coolant / charge-air temps with thermal guardrails (oil warming up, overheating, heat soak), and red peak-hold ticks on every gauge (long-press to reset). Night (true-black OLED) and Day themes.
- **Drive modes**: Daily, Spirited, Backroad, Circuit, Drag. Drag mode arms at a stop and times 0-30, 0-60, 0-100 km/h, 60 ft, 1/8 and 1/4 mile with trap speed, plus rolling 30-70 and 40-80, each with road slope from GPS altitude (runs over ±1% are flagged).
- **Trips**: start automatically above 400 RPM, save 15 s after the engine stops. Errands under 0.5 mi or 2 min are flagged and hidden by default.
- **Push analysis**: route heatmap switchable between throttle+boost, G-force, speed and gear; pins for top speed, peak boost, hardest braking, peak cornering and hardest pull; push score; % time in boost and above 75% throttle; elevation gain/loss; thermal peaks; best acceleration runs found in the drive.
- **Synced playback**: map with rotating car marker and fading 15 s trail, G-G circle with RPM/gear/speed/boost/throttle readouts, and a stacked RPM/boost/speed/throttle graph with zoom, scrubbing, 0.5-4× speed and jump-to-next-peak.
- **All data**: every standard PID the car reports, phone sensors, custom channels, trouble codes, and a **Mode 22 scanner** to find Nissan-only data (oil pressure, knock, wastegate duty, transmission temp) and save it as a custom channel with a formula.
- **Export**: CSV (every channel) and GPX, via the Android share sheet.
- **Landscape cockpit** (v0.9, the screen icon at the top of Live): shift strip (green fill → amber "300 RPM TO SHIFT" → red/white "↑ 4TH"), oil / coolant / charge-air, one alert banner, adapter name + measured Hz, a big Bookmark button. The watch shows the same shift light as a ring with haptics.
- **Google Drive trip inbox** (v0.9): each trip uploads as a `.zlink-trip` file to My Drive → ZLink → trips (Wi-Fi only by default). Setup: [docs/google-drive-setup.md](docs/google-drive-setup.md).
- **ZLink Studio** (v0.9, Windows): desktop workbench for those trips. See [docs/zlink-studio.md](docs/zlink-studio.md).
- **Demo drive**: a simulator that speaks the ELM327/STN protocol (multi-PID requests and fake Mode 22 included); Drag mode in the demo does repeated launches.

## How it reads the car
- **Adapters**: Bluetooth Classic (OBDLink MX+ and other STN adapters, pair in Android settings first) or Bluetooth LE (OBDLink CX, Vgate). USB-C wired is planned.
- **Speed**: the app detects STN chips and asks for up to six PIDs per request on CAN, so fast channels (RPM, speed, throttle, MAP, load) update many times a second; temps and other slow channels rotate in between; custom Mode 22 channels poll about once a second.
- **G-force** (100 Hz phone IMU): mount the phone any way and tap Calibrate while parked. The app learns which way is forward by matching the IMU against the car's own speed changes, and checks left/right against the gyro. Until it has learned, it uses OBD speed change and gyro yaw.

## Known unknowns (need the real car)
- Which PIDs the RZ34 answers. Oil temp (PID 5C) is likely; "charge air" currently shows intake air temp (PID 0F), which may be pre-intercooler on this engine.
- Nissan Mode 22 DIDs for oil pressure, knock retard, wastegate duty and transmission temp are unpublished for the RZ34; use the scanner.
- Passive CAN sniffing (STN STMA) for 50 Hz data needs the RZ34's CAN message IDs, which have to be logged first.
- Thermal warning thresholds are starting guesses, adjustable in Garage.

## Layout
- `packages/telemetry-core/` maths shared by phone, watch tests and Studio: `.zlink-trip` bundle schema, FS6R31A gears, virtual dyno + SAE J1349, A/B pulls, shift light, Mode 22 decoding, deterministic demo fixtures
- `desktop/` ZLink Studio (Tauri + React + Vite)
- `wear/` Galaxy Watch app; `modules/` local Expo native modules (watch bridge, Google Drive uploader)
- `src/obd/` ELM327 protocol, PID table, BLE transport, simulator transport
- `src/telemetry/` polling engine, phone sensors, simulator physics, trip auto start/stop
- `src/db/` trip storage and stats
- `src/screens/`, `src/ui/` screens and gauge components
- `src/map/` Leaflet map (no API key needed; needs internet for tiles). Mapbox can replace it once there's a Mapbox token.
- Navigation is a simple tab bar rather than Expo Router, to keep the app small.

## Build
No local Android SDK is needed: the GitHub Actions workflow in `.github/workflows/android-apk.yml` builds `ZLink.apk` on every push to `main` and publishes it as the `latest` release. Download it on the phone and allow "install unknown apps" for your browser.

ZLink Studio: `.github/workflows/studio-windows.yml` builds `ZLink-Studio-Setup.exe` / `ZLink-Studio.msi` and publishes them to the `studio-latest` release. Locally: `cd desktop && npm install && npm run dev` (browser preview with demo trips) or `npx tauri dev`.

Locally (with Android Studio installed): `npm install && npx expo run:android`.
