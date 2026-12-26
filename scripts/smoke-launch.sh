#!/usr/bin/env bash
# Launch smoke test on an emulator: install the APK, open it, and fail if it crashes or isn't running.
#   scripts/smoke-launch.sh ZLink.apk com.jay.zlink 45
# Writes logcat.txt (uploaded by CI) and prints the crash (Java stack or React Native JS error) if any.
set -u
APK=$1; PKG=$2; WAIT=${3:-40}
adb install -r -g "$APK" || { echo "::error::adb install failed"; exit 1; }
launch() {
  adb logcat -c
  adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null
  sleep "$WAIT"
  adb logcat -d > logcat.txt
  PID=$(adb shell pidof "$PKG" | tr -d '\r')
}
launch
# Google Play Services restarts itself on a fresh emulator, and Android then closes every app that uses its fonts
# (build 304, 2026-12-25). Only for exactly that line, and only once: open the app again for the full wait.
if [ -z "$PID" ] && ! grep -A1 "FATAL EXCEPTION" logcat.txt | grep -q "Process: $PKG," \
  && grep -qE "Killing [0-9]+:$PKG/.*depends on provider com\.google\.android\.gms/.* in dying proc com\.google\.android\.gms" logcat.txt; then
  echo "Google Play Services restarted and Android closed $PKG with it: opening it once more"
  cp logcat.txt logcat-first.txt
  launch
fi
CRASH=0
# Only this app's crashes count: the emulator's own Google apps (Gmail, GMS) sometimes crash on boot.
# AndroidRuntime prints "Process: <pkg>, PID: <n>" on the line after "FATAL EXCEPTION".
grep -A1 "FATAL EXCEPTION" logcat.txt | grep -q "Process: $PKG," && CRASH=1
[ -z "$PID" ] && CRASH=1
echo "---- crash / JS errors ----"
grep -A60 "FATAL EXCEPTION" logcat.txt | head -120
grep -A1 "FATAL EXCEPTION" logcat.txt | grep "Process: " | grep -v "Process: $PKG," | sed 's/^/(ignored, not this app) /'

grep -E "ReactNativeJS|E ReactNative|unknown:React" logcat.txt | grep -iE "error|exception|invariant" | head -40
if [ "$CRASH" = 1 ]; then
  # gone without a Java crash: a native crash, or Android closing it (memory, not responding), leaves only these lines
  echo "---- why the app is gone ----"
  grep -E "Fatal signal|Low on memory|lmkd|lowmemorykiller|ANR in|am_(crash|anr|kill|proc_died|low_memory)|Process $PKG|Killing .*$PKG|Force stopping $PKG|Start proc .*$PKG" logcat.txt | tail -40
  grep -A25 "Fatal signal" logcat.txt | grep -E "DEBUG|libc" | head -40
  echo "::error title=App crashed on launch::$PKG crashed or was not running ${WAIT}s after launch (see log above / logcat artifact)"
  exit 1
fi
echo "$PKG is running (pid $PID) ${WAIT}s after launch"
