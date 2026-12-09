# ZLink

A personal telemetry and trip logger for a 2025 Nissan Z (RZ34). Android first, written in Expo/React Native so iPhone can come later.

## What it does
- **Live**: RPM sweep with redline, speed, throttle, boost (manifold pressure minus barometric), G-force circle, coolant/oil/intake temps, battery, fuel, timing, airflow, and a "push" score.
- **Data**: every Mode 01 parameter the car says it supports (asked from the car on connect), with sparklines, plus reading trouble codes.
- **Trips**: recorded automatically when you start moving, stored on the phone (SQLite). Each trip has stats, a map with the route coloured green to red by how hard the car was pushed, and playback at 1×/4×/16× with a scrubbable speed/throttle chart.
- **Demo drive**: a built-in simulator that speaks the ELM327 protocol, so the app can be tried without the car.

## How it reads the car
An ELM327-compatible **Bluetooth LE** adapter in the OBD-II port (under the dash, left of the steering column). The app sends standard SAE J1979 requests and auto-detects the protocol (the RZ34 should be CAN 11-bit 500 kbps, unverified).

G-force doesn't depend on how the phone is mounted: forward/back G comes from the change in car speed, side G from speed × the phone gyro's rotation around gravity.

## Known unknowns (need the real car)
- Which PIDs the RZ34 actually answers. Oil temp (PID 5C) and wideband lambda are likely but unverified.
- Transmission temp, steering angle, wheel speeds, gear, etc. are not in standard OBD-II. Nissan exposes some through its own diagnostic services (Mode 21/22), but the RZ34's are undocumented. Finding them needs logging sessions on the car.
- Gear ratios in the simulator are approximations.

## Layout
- `src/obd/` ELM327 protocol, PID table, BLE transport, simulator transport
- `src/telemetry/` polling engine, phone sensors, simulator physics, trip auto start/stop
- `src/db/` trip storage and stats
- `src/screens/`, `src/ui/` screens and gauge components
- `src/map/` Leaflet map (no Google API key needed; needs internet for tiles)

## Build
No local Android SDK is needed: the GitHub Actions workflow in `.github/workflows/android-apk.yml` builds `ZLink.apk` on every push to `main` and publishes it as the `latest` release. Download it on the phone and allow "install unknown apps" for your browser.

Locally (with Android Studio installed): `npm install && npx expo run:android`.
