#!/usr/bin/env bash
# The phone and the watch find each other by a capability name in the APK's resources. Nothing in the code
# references it, so resource shrinking can drop it without any error: the watch then looks "not reachable".
#   scripts/verify-capability.sh <apk> <capability>
set -euo pipefail
unzip -p "$1" resources.arsc > "${TMPDIR:-/tmp}/zlink-res.arsc"
for s in android_wear_capabilities "$2"; do
  grep -aqF "$s" "${TMPDIR:-/tmp}/zlink-res.arsc" || { echo "::error title=Capability missing::$s is not in $1 (see wear/app/src/main/res/raw/keep.xml)"; exit 1; }
done
echo "ok    $2 is in $1"
