#!/usr/bin/env bash
# Launch smoke test on an emulator: install the APK, open it, and fail if it crashes or isn't running.
#   scripts/smoke-launch.sh ZLink.apk com.jay.zlink 45
# Writes logcat.txt (uploaded by CI) and prints the crash (Java stack or React Native JS error) if any.
set -u
APK=$1; PKG=$2; WAIT=${3:-40}
adb install -r -g "$APK" || { echo "::error::adb install failed"; exit 1; }
adb logcat -c
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null
sleep "$WAIT"
adb logcat -d > logcat.txt
PID=$(adb shell pidof "$PKG" | tr -d '\r')
CRASH=0
grep -q "FATAL EXCEPTION" logcat.txt && CRASH=1
[ -z "$PID" ] && CRASH=1
echo "---- crash / JS errors ----"
grep -A60 "FATAL EXCEPTION" logcat.txt | head -120
grep -E "ReactNativeJS|E ReactNative|unknown:React" logcat.txt | grep -iE "error|exception|invariant" | head -40
if [ "$CRASH" = 1 ]; then
  echo "::error title=App crashed on launch::$PKG crashed or was not running ${WAIT}s after launch (see log above / logcat artifact)"
  exit 1
fi
echo "$PKG is running (pid $PID) ${WAIT}s after launch"
