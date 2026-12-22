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
sleep 12
adb exec-out screencap -p > probe-early.png || true
echo "probe screen pid after 12 s: $(adb shell pidof "$PKG" | tr -d '\r')"
sleep "$WAIT"
echo "probe screen pid after $((WAIT + 12)) s: $(adb shell pidof "$PKG" | tr -d '\r')"
adb exec-out screencap -p > probe.png || true
timeout 25 adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb shell cat /sdcard/ui.xml > probe-ui.xml || true
adb logcat -d > probe-logcat.txt
{
  echo "== on-screen text (uiautomator) =="
  grep -o 'text="[^"]\+"\|content-desc="[^"]\+"' probe-ui.xml 2>/dev/null | head -40
  echo "== map page messages (ZLINKPROBE) =="
  grep -o "ZLINKPROBE.*" probe-logcat.txt | head -40
  echo "== 3D viewer console (ZLinkViewer) =="
  grep "ZLinkViewer" probe-logcat.txt | head -40
  echo "== WebView / JS errors =="
  grep -E "chromium|ReactNativeJS" probe-logcat.txt | grep -iE "error|exception|uncaught|webgl" | head -30
  echo "== app crash / death =="
  grep -E "FATAL EXCEPTION|AndroidRuntime|Fatal signal|DEBUG   :|libc    :|has died|died|Killing .*$PKG|ANR in|Render process|renderer|lmkd|lowmemory|Kill .$PKG" probe-logcat.txt | head -60
  echo "== ReactNativeJS (first 40) =="
  grep "ReactNativeJS" probe-logcat.txt | head -40
  echo "== chromium / cr_ (first 30) =="
  grep -E " chromium| cr_" probe-logcat.txt | head -30
} > probe-summary.txt
cat probe-summary.txt
# the screenshot, inline, so it can be read from the job log when artifacts can't be downloaded
for f in probe-early.png probe.png; do [ -s "$f" ] && { echo "PROBE_PNG_BEGIN $f"; base64 -w0 "$f"; echo; echo "PROBE_PNG_END"; }; done
S="${GITHUB_STEP_SUMMARY:-/dev/null}"
if grep -q "ZLINKPROBE map ready" probe-logcat.txt; then echo "### ✅ Map: MapLibre started in the Android WebView" >> "$S"
else echo "::warning title=Map probe::The Trip Replay map never reported ready in the Android WebView (see probe-summary.txt / probe.png)"; echo "### ⚠️ Map: never reported ready" >> "$S"; fi
grep -q "ZLINKPROBE map basemap .*" probe-logcat.txt && echo "::warning title=Map probe::basemap problem: $(grep -o 'ZLINKPROBE map basemap.*' probe-logcat.txt | head -1)"
grep -q "ZLINKPROBE map fatal" probe-logcat.txt && echo "::warning title=Map probe::$(grep -o 'ZLINKPROBE map fatal.*' probe-logcat.txt | head -1)"
if grep -q "ZLink screen" probe-logcat.txt; then echo "### ✅ 3D twin: GLB loaded in the Android WebView" >> "$S"
else echo "::warning title=3D twin probe::No sign the GLB loaded (no [ZLink screen] console lines). See probe.png"; echo "### ⚠️ 3D twin: no load sign" >> "$S"; fi

# Redesign screens (src/screens/Probe.tsx ScreenProbe): Live and the landscape cockpit, offline / Demo Drive /
# camera states, each screenshotted in the real Android WebView with on-screen text checked for clipping.
# Galaxy S25 viewport: 1080 x 2340 px at density 450 (384 x 832 dp), reset afterwards.
adb shell wm size 1080x2340; adb shell wm density 450
echo "viewport: $(adb shell wm size | tr -d '\r' | tail -1) · $(adb shell wm density | tr -d '\r' | tail -1)"
# live-route: the app's own location pipeline records a phone-only GPS session while the emulator's GPS is driven
# along a winding ~1.2 km route, one fix a second (adb emu geo fix takes longitude first).
adb shell pm grant "$PKG" android.permission.ACCESS_FINE_LOCATION 2>/dev/null || true
adb shell pm grant "$PKG" android.permission.ACCESS_COARSE_LOCATION 2>/dev/null || true
adb shell cmd location set-location-enabled true 2>/dev/null || true
route() { python3 - <<'PY'
import math
lat, lon, hdg = 34.0522, -118.2437, 30.0
for i in range(75):
    hdg += 25 * math.sin(i / 9.0)          # gentle S-bends
    d = 16.0                               # m per second (~36 mph)
    lat += d * math.cos(math.radians(hdg)) / 111320
    lon += d * math.sin(math.radians(hdg)) / (111320 * math.cos(math.radians(lat)))
    print("%.6f %.6f" % (lon, lat))
PY
}
for SCREEN in live-drive-offline live-drive-reference live-drive-pull live-drive-reduced live-drive-sweep live-drive-demo live-offline live-bloom-before live-bloom-after live-demo live-cockpitcam cockpit-offline cockpit-demo cockpit-xray live-route coach-charge coach-build coach-ready coach-shift coach-down coach-overrev coach-stale coach-reduced coach-sweep data-overview-offline data-sensors-demo data-diagnostics-offline trips-history garage-home garage-connections garage-vehicle garage-driving garage-advanced live-telemetry-offline live-telemetry-demo cockpit-thermal-demo cockpit-shifts-demo; do
  adb shell am force-stop "$PKG"
  adb logcat -c
  # The emulator runner normally disables system animation; turn it back on only for the explicit effects probes.
  case "$SCREEN" in live-drive-pull|live-drive-sweep) adb shell settings put global animator_duration_scale 1 ;; *) adb shell settings put global animator_duration_scale 0 ;; esac
  adb shell am start -W -n "$PKG/.MainActivity" -a android.intent.action.VIEW -d "zlinkprobe://$SCREEN" >/dev/null 2>&1 || true
  if [ "$SCREEN" = coach-sweep ]; then
    # Android screen recording of the scripted loop: rise, Shift Now, fall, downshift chevrons (base64 in chunks)
    sleep 8
    adb shell screenrecord --time-limit 18 --bit-rate 2000000 --size 540x1170 /sdcard/coach.mp4 || true
    adb pull /sdcard/coach.mp4 coach-sweep.mp4 >/dev/null 2>&1 || true
    if [ -s coach-sweep.mp4 ]; then
      echo "PROBE_MP4_BEGIN coach-sweep.mp4 $(stat -c %s coach-sweep.mp4)"
      base64 -w 60000 coach-sweep.mp4
      echo "PROBE_MP4_END"
    fi
  elif [ "$SCREEN" = live-drive-sweep ]; then
    sleep 5
    adb shell screenrecord --time-limit 12 --bit-rate 2000000 --size 540x1170 /sdcard/drive-sweep.mp4 || true
    adb pull /sdcard/drive-sweep.mp4 drive-sweep.mp4 >/dev/null 2>&1 || true
  elif [ "$SCREEN" = live-route ]; then
    sleep 6
    route | while read -r LON LAT; do adb emu geo fix "$LON" "$LAT" </dev/null >/dev/null 2>&1; sleep 1; done
    adb logcat -d | grep -o "ZLINKPROBE route.*" | tail -3
  else
    # live telemetry keeps the emulator's software GPU busy: give the car's first frame longer at S25 density
    case "$SCREEN" in data-*|trips-history|garage-*|live-telemetry-*) sleep 12 ;; live-drive-demo) sleep 24 ;; live-drive-*) sleep 12 ;; *demo|*xray) sleep 90 ;; coach-*) sleep 12 ;; *) sleep 40 ;; esac
  fi
  adb exec-out screencap -p > "screen-$SCREEN.png" || true
  timeout 25 adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb shell cat /sdcard/ui.xml > "screen-$SCREEN.xml" || true
  echo "== screen $SCREEN =="
  echo "pid: $(adb shell pidof "$PKG" | tr -d '\r') · viewer: $(adb logcat -d | grep -c 'ZLink screen') load lines"
  adb logcat -d | grep -E "FATAL EXCEPTION|AndroidRuntime" | head -5
  adb logcat -d | grep -o "\[zlhost\].*" | head -4
  adb logcat -d | grep -E "ZLinkViewer|chromium" | grep -viE "ZLink screen|page finished" | grep -iE "error|warn|webgl|context|memory|fail" | head -8
  # text whose bounds leave the screen = clipped
  python3 - "screen-$SCREEN.xml" <<'PY' || true
import re, sys
try: x = open(sys.argv[1]).read()
except Exception: sys.exit(0)
root = re.search(r'bounds="\[0,0\]\[(\d+),(\d+)\]"', x)
W, H = (int(root.group(1)), int(root.group(2))) if root else (0, 0)
bad = []
for m in re.finditer(r'text="([^"]+)"[^>]*bounds="\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]"', x):
    t, l, tp, r, b = m.group(1), *map(int, m.groups()[1:])
    if W and (l < 0 or r > W): bad.append(f"{t[:30]} [{l},{r}]")
n = len(re.findall(r'text="[^"]+"', x))
print("screen %dx%d; texts %d; clipped horizontally: %s" % (W, H, n, bad[:10] or "none"))
PY
  [ -s "screen-$SCREEN.png" ] && { echo "PROBE_PNG_BEGIN screen-$SCREEN.png"; base64 -w0 "screen-$SCREEN.png"; echo; echo "PROBE_PNG_END"; }
done
adb shell wm size reset; adb shell wm density reset
exit 0
