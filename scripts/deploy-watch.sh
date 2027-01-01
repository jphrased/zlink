#!/usr/bin/env bash
# Build the ZLink watch app (debug) and push it to a Galaxy Watch over wireless debugging.
#
#   bash scripts/deploy-watch.sh            # find the watch, build, install, launch
#   ZLINK_WATCH=192.168.1.50:38765 bash scripts/deploy-watch.sh   # skip discovery
#
# Runs on the PC (Git Bash on Windows, Terminal on Mac/Linux). Needs adb, a JDK 17 and the
# Android SDK. One-time setup: docs/watch-dev-deploy.md. Exit codes: 0 done, 2 no adb (skip),
# 3 no watch found, 4 setup missing, anything else = build/install failure.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_ID="com.jay.zlink"
ACTIVITY="com.jay.zlink.wear.MainActivity"
KEYSTORE="$ROOT/android/app/debug.keystore"

say() { printf '[deploy-watch] %s\n' "$*"; }

if [ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || ! command -v adb >/dev/null 2>&1; then
  say "adb is not on PATH: skipping watch deploy (cloud session or SDK not set up)."
  exit 2
fi

is_watch() { # $1 = serial
  [ "$(adb -s "$1" get-state 2>/dev/null)" = "device" ] || return 1
  adb -s "$1" shell getprop ro.build.characteristics 2>/dev/null | tr -d '\r' | grep -q watch
}

find_watch() {
  # 1. a watch adb already knows about
  local s
  for s in $(adb devices | tr -d '\r' | awk 'NR>1 && $2=="device" {print $1}'); do
    if is_watch "$s"; then echo "$s"; return 0; fi
  done
  # 2. wireless-debugging services advertised on the LAN (needs a one-time `adb pair`)
  for s in $(adb mdns services 2>/dev/null | tr -d '\r' | grep '_adb-tls-connect' \
             | grep -oE '([0-9]{1,3}\.){3}[0-9]{1,3}:[0-9]+' | sort -u); do
    adb connect "$s" >/dev/null 2>&1 || continue
    sleep 1
    if is_watch "$s"; then echo "$s"; return 0; fi
  done
  return 1
}

if [ -n "${ZLINK_WATCH:-}" ]; then
  adb connect "$ZLINK_WATCH" >/dev/null 2>&1 || true
  SERIAL="$ZLINK_WATCH"
  is_watch "$SERIAL" || { say "ZLINK_WATCH=$SERIAL is not a connected watch."; exit 3; }
else
  SERIAL="$(find_watch)" || {
    say "No Galaxy Watch found. On the watch: Developer options > Wireless debugging ON, same Wi-Fi as this PC."
    say "First time on this PC? Pair once: adb pair <ip:pairing-port> (see docs/watch-dev-deploy.md)."
    exit 3
  }
fi
say "Watch: $SERIAL ($(adb -s "$SERIAL" shell getprop ro.product.model | tr -d '\r'))"

if [ ! -f "$KEYSTORE" ]; then
  say "Missing $KEYSTORE (the phone app's signing key; the watch must use the same one)."
  say "Run once from the repo root: npx expo prebuild -p android --no-install"
  exit 4
fi

# Build with the installed build number, so `install -r` is never a downgrade of a CI release
# (Android refuses to downgrade a non-debuggable app even with -d) and the updater still offers newer CI builds.
INSTALLED="$(adb -s "$SERIAL" shell dumpsys package "$APP_ID" 2>/dev/null | tr -d '\r' \
            | grep -oE 'versionCode=[0-9]+' | head -1 | cut -d= -f2 || true)"
BUILD="${INSTALLED:-10}"
[ "$BUILD" -lt 10 ] && BUILD=10
say "Building watch debug APK (build $BUILD)..."
( cd "$ROOT/wear" && ./gradlew :app:assembleDebug -PzlinkBuild="$BUILD" -PzlinkKeystore="$KEYSTORE" --console=plain -q )

APK="$ROOT/wear/app/build/outputs/apk/debug/app-debug.apk"
# Once ZLink is on Jay's private key, the watch refuses anything else (docs/signing-key.md)
if [ -f "$HOME/.zlink/zlink-release.p12" ]; then
  SIGNED="${APK%.apk}-signed.apk"
  OLD_KEYSTORE="$KEYSTORE" ZLINK_KEYSTORE="$HOME/.zlink/zlink-release.p12" \
    ZLINK_KEYSTORE_PASSWORD="$(tr -d '\r\n' < "$HOME/.zlink/password.txt")" bash "$ROOT/scripts/sign-release.sh" "$APK" "$SIGNED"
  APK="$SIGNED"
fi
say "Installing $APK"
adb -s "$SERIAL" install -r -d "$APK"

# Lets ZLink come back by itself when the music player covers a drive (StayOnTop.kt); no screen for it on most watches.
adb -s "$SERIAL" shell appops set "$APP_ID" SYSTEM_ALERT_WINDOW allow || say "Could not allow display over other apps (the phone brings ZLink back instead)."

say "Launching $APP_ID"
adb -s "$SERIAL" shell am start -n "$APP_ID/$ACTIVITY" >/dev/null
say "Done: ZLink is running on the watch."
