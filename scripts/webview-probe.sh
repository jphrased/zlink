#!/usr/bin/env bash
# Device probe on the emulator (after smoke-launch.sh installed the app): opens ZLink's hidden probe screen with an
# explicit intent (zlinkprobe:// URL, see src/screens/Probe.tsx), waits, then saves
#   probe.png          screenshot: the 3D twin (top) and the Trip Replay map (bottom)
#   probe-logcat.txt   full logcat;  probe-summary.txt  the map page's messages + the viewer's console lines
# Advisory: always exits 0. It reports what a real Android WebView did, so a phone-only map or viewer failure
# shows up in CI as text and a picture instead of a guess.
set -u
PKG=${1:-com.jay.zlink}; WAIT=${2:-50}
adb shell am force-stop "$PKG"
adb logcat -c
adb shell am start -W -n "$PKG/.MainActivity" -a android.intent.action.VIEW -d "zlinkprobe://all" || true
sleep "$WAIT"
adb exec-out screencap -p > probe.png || true
adb logcat -d > probe-logcat.txt
{
  echo "== map page messages (ZLINKPROBE) =="
  grep -o "ZLINKPROBE.*" probe-logcat.txt | head -40
  echo "== 3D viewer console (ZLinkViewer) =="
  grep "ZLinkViewer" probe-logcat.txt | head -40
  echo "== WebView / JS errors =="
  grep -E "chromium|ReactNativeJS" probe-logcat.txt | grep -iE "error|exception|uncaught|webgl" | head -30
} > probe-summary.txt
cat probe-summary.txt
S="${GITHUB_STEP_SUMMARY:-/dev/null}"
if grep -q "ZLINKPROBE map ready" probe-logcat.txt; then echo "### ✅ Map: MapLibre started in the Android WebView" >> "$S"
else echo "::warning title=Map probe::The Trip Replay map never reported ready in the Android WebView (see probe-summary.txt / probe.png)"; echo "### ⚠️ Map: never reported ready" >> "$S"; fi
grep -q "ZLINKPROBE map basemap .*" probe-logcat.txt && echo "::warning title=Map probe::basemap problem: $(grep -o 'ZLINKPROBE map basemap.*' probe-logcat.txt | head -1)"
grep -q "ZLINKPROBE map fatal" probe-logcat.txt && echo "::warning title=Map probe::$(grep -o 'ZLINKPROBE map fatal.*' probe-logcat.txt | head -1)"
if grep -q "ZLink screen" probe-logcat.txt; then echo "### ✅ 3D twin: GLB loaded in the Android WebView" >> "$S"
else echo "::warning title=3D twin probe::No sign the GLB loaded (no [ZLink screen] console lines). See probe.png"; echo "### ⚠️ 3D twin: no load sign" >> "$S"; fi
exit 0
