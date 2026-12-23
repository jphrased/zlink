# Offline 3D Digital Twin

Both apps ship `shared/viewer` with the `shared/showroom` studio on top, built by `node shared/showroom/release.mjs` (see its README). Rebuild both apps after a change. The Three.js r187 modules and their helper modules came from the supplied standalone HTML. Their license is in `LICENSE-three.txt`. The separate GLB is the only model loaded at startup. Serve the directory over HTTP for standalone use. Opening the HTML from a file URL will fail browser module security checks.

## Phone

Use an Android development or release build with the local Expo module. After pulling native changes, run `npx expo prebuild --platform android` and rebuild. The config plugin adds a preBuild task that runs `node shared/showroom/release.mjs` and syncs the result. Generated files under android/app/src/main/assets/viewer are disposable.

The twin is the only car view on Android: portrait Live shows it under the drive modes, and the landscape cockpit and landscape trip replay (3D TWIN) show it in the stage. The old wireframe is only a fallback where the native viewer isn't available (not Android). Drag on the car to orbit; inside the portrait Live scroll view the viewer keeps the drag. The existing engine supplies OBD and watch data. The phone forwards the latest snapshot at most once per 33 ms. Missing raw PIDs stay null even if the engine uses zero internally. The viewer converts no units itself. The shared adapter supplies mph, psi, degrees Fahrenheit and heart rate in bpm.

## Studio

Vite builds that bundle and copies it into public/viewer at startup. Restart Vite after editing the source. The import map has a SHA-256 entry in the Tauri content security policy. Recompute it if the inline import map text changes.

- In Replay, select 3D Digital Twin (the wireframe and its Static switch are gone). Playing or seeking a trip sends the selected sample. Recording gaps clear readings.
- `npm run build` fails if dist/viewer is missing zlink-viewer.html, zlink_nissan_z.glb, viewer.js or three.module.js.
- For live input, choose More → Live 3D Digital Twin. Pair an OBDLink MX+ in Windows first and enter its outgoing Bluetooth serial COM port. USB ELM327-compatible adapters must support 115200 baud, 8N1. Close other connections to that port first. Disconnect releases it after the outstanding read. BLE-only devices are unsupported.
- Studio polls standard Mode 01 RPM, speed, throttle, coolant, manifold and barometric pressure. Boost requires both pressures. Frame rate depends on ECU and adapter response time.

## Viewer API

Append `?embed=1` to hide the debug panel. After load, call these functions in the viewer window.

```js
window.zlinkViewer.camera('cockpit') // exterior, cockpit, drivetrain
window.zlinkViewer.xray(true)
window.zlinkViewer.cluster() // toggle full screen
window.zlinkViewer.demo(true)
window.updateZLinkTelemetry({ rpm: 3400, gear: 3, speedMph: 45, oilTemp: null })
```

Each telemetry call replaces the previous sample and ends Demo Pull. Pause playback or disconnect live input before trying the demo. Tap the cluster to return to the car. Hold the cluster to reset peaks.

For device checks, open Cockpit in airplane mode with Bluetooth enabled. Verify the car loads before connecting, compare readings to the phone instruments, and disconnect to check missing readings. In Studio, repeat with an imported trip and no basemap. Verify that scrubbing updates the cluster and the wheels move during playback.

## Device probe (CI)

`scripts/webview-probe.sh` runs on the emulator after the release smoke test (and in the advisory `Android device probe` workflow on pull requests that touch the viewer, the map or their screens). It opens a hidden probe screen (`src/screens/Probe.tsx`, reachable only by an explicit adb intent carrying a `zlinkprobe://` URL), then uploads `probe.png`, `probe-summary.txt` and `probe-logcat.txt` as the `device-probe` artifact. The summary lists every Trip Replay map page message (`ZLINKPROBE map ...`) and the viewer's console lines (logcat tag `ZLinkViewer`). On a phone, `adb logcat -s ZLinkViewer` shows the same viewer lines.
