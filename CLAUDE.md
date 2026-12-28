@AGENTS.md

## Watch Deployment

Whenever you modify code in the watch module (`wear/`, Gradle module `:app` of the separate `wear/` project), deploy it to Jay's Galaxy Watch before reporting the change as done:

```bash
bash scripts/deploy-watch.sh
```

The script builds the debug APK (`cd wear && ./gradlew :app:assembleDebug`), finds the watch with `adb mdns services`, connects, installs with `adb -s <ip:port> install -r -d`, and launches `com.jay.zlink` (activity `com.jay.zlink.wear.MainActivity`). Phone and watch share the app id `com.jay.zlink` and the phone's signing key.

- **Only on Jay's PC.** Skip this step when `CLAUDE_CODE_REMOTE=true` (cloud session) or when `adb` is not on PATH; the script exits 2 in that case. Say in your report that the watch was not deployed.
- Exit 3 means no watch was found: tell Jay to turn on Wireless debugging on the watch (same Wi-Fi as the PC) and run it again. Exit 4 means one-time setup is missing: point to `docs/watch-dev-deploy.md`.
- If the build or install fails, fix the cause and run the script again. Never `adb uninstall com.jay.zlink` without asking Jay: it wipes watch-only (SOLO) trips that haven't synced to the phone yet.
- Run the watch unit tests too (`cd wear && ./gradlew :app:testDebugUnitTest`). CI runs them too.

## Locked shift points

Coach's shift points (`packages/telemetry-core/src/shiftPoints.ts`) and the AUTO mode rules (`AUTO_MODE` in `autoMode.ts`) are Jay's, approved 2026-12-24. Never change a number, or add a setting, default or learned value that overrides one, without Jay's explicit permission for that exact change. `test/shift-points.test.ts` pins every number: if it fails, restore the table, don't edit the test.

The one exception is Jay's own confirmed edit in Garage → Shift Coach (`src/telemetry/shiftCalib.ts`). It sits on top of the locked table, on that phone only, and nothing else (watch, update, backup, AI, learned value) may write it.

## Tool Routing & Token Guardrails
- When CodeGraph MCP tools are available, use CodeGraph first for cross-file exploration, call chains, impact analysis, and Expo/RN-to-native tracing.
- When Serena MCP tools are available, use Serena for exact LSP symbol lookup, type-aware references, diagnostics, or targeted symbol edits.
- When the `find-docs` skill (`ctx7` CLI) is available, use it for current Expo, React Native, or Tauri docs.
- Do not full-read or broadly grep vendored Three.js files (`shared/viewer/three.*.js`, `GLTFLoader.js`, `OrbitControls.js`, `BufferGeometryUtils.js`, `SkeletonUtils.js`, `RoomEnvironment.js`), bundled pages (`preview/index.html`), or large fixtures (`packages/telemetry-core/fixtures/shift-light-vectors.txt`, `test/fixtures/*.zlink-trip`).
- Avoid reading large source files whole (`src/telemetry/engine.ts`, `shared/xray-v2/powertrain.py`, `shared/showroom/cabin.py`, `desktop/src/styles.css`, `preview/app.jsx`); use CodeGraph, Serena, or line-ranged reads instead.