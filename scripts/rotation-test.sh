#!/usr/bin/env bash
# Emulator proof that changing the signing key keeps everything on the phone. Needs old.apk (old key),
# new.apk (sign-release.sh) and direct.apk (only the new key) of the same build.
set -uo pipefail
PKG=com.jay.zlink; D=/data/data/$PKG; BAD=0
ok() { echo "  ok    $*"; }; bad() { echo "  FAIL  $*"; BAD=1; }
adb root >/dev/null; sleep 5; adb wait-for-device
echo "Android $(adb shell getprop ro.build.version.release) (API $(adb shell getprop ro.build.version.sdk))"
adb install -g old.apk || exit 1
adb shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null; sleep 45
adb shell am force-stop $PKG; sleep 2
state() { adb shell "cd $D && find databases files shared_prefs no_backup -type f 2>/dev/null | sort | xargs sha256sum" | tr -d '\r'; }
meta() { adb shell dumpsys package $PKG | tr -d '\r' | grep -E 'firstInstallTime|^ +(userId|appId)=' | sort -u; }
adb shell "echo jay-trip > $D/files/marker.txt"
state > before.txt; M=$(meta)
echo "files before: $(wc -l < before.txt)"; grep -E 'databases|\.db' before.txt | head; echo "$M"
step() { # label, apk, expected
  local r; r=$(adb install -r $2 2>&1 | tail -1); echo "$1: $r"
  if [ "$3" = yes ]; then [[ $r == *Success* ]] && ok "$1 accepted" || bad "$1 refused"; else [[ $r == *INSTALL_FAILED_UPDATE_INCOMPATIBLE* ]] && ok "$1 refused" || bad "$1 was not refused"; fi
}
same() { adb shell am force-stop $PKG; state > after.txt; diff before.txt after.txt && [ "$(meta)" = "$M" ] && ok "every file, app id and install date unchanged" || bad "data changed"; }
step "update from the old key to the new key" new.apk yes; same
step "build signed with the old key again" old.apk no; same
step "next build with the new key" new.apk yes; same
step "build with only the new key" direct.apk yes; same
adb shell dumpsys package $PKG | grep -iE 'signatures|Signing' | head -5
bash scripts/smoke-launch.sh new.apk $PKG 45 || bad "app does not open"
[ "$(adb shell cat $D/files/marker.txt | tr -d '\r')" = jay-trip ] && ok "marker still there after opening" || bad "marker gone"
exit $BAD
