#!/usr/bin/env bash
# Re-sign a release APK with Jay's private key, as an UPDATE of the builds signed with Expo's public debug key.
#
#   scripts/sign-release.sh in.apk out.apk
#
# ZLink used to be signed with the debug key every Expo project shares. Android only lets a different key update an
# installed app when the old key vouches for the new one (APK signature v3 "proof of rotation"), so this needs both.
# After that update Android refuses anything signed with the old key (--set-rollback false).
#
#   OLD_KEYSTORE             Expo's debug.keystore (public, from `expo prebuild`)
#   ZLINK_KEYSTORE           file, or ZLINK_KEYSTORE_BASE64: its contents (the GitHub secret)
#   ZLINK_KEYSTORE_PASSWORD
# The private key and its password are never printed, and the decoded file is deleted on exit.
set -euo pipefail
IN=$1; OUT=$2
OLD_ALIAS=androiddebugkey; NEW_ALIAS=zlink
fail() { echo "::error title=Signing stopped::$*"; exit 1; }
[ -n "${ZLINK_KEYSTORE_PASSWORD:-}" ] || fail "ZLINK_KEYSTORE_PASSWORD is not set. Nothing is published without the private key (docs/signing-key.md)."
[ -n "${ZLINK_KEYSTORE:-}${ZLINK_KEYSTORE_BASE64:-}" ] || fail "ZLINK_KEYSTORE_BASE64 is not set. Nothing is published without the private key (docs/signing-key.md)."
[ -f "${OLD_KEYSTORE:-}" ] || fail "OLD_KEYSTORE not found."
umask 077
TMP=$(mktemp -d)
trap 'rm -rf -- "${TMP:?}"' EXIT
if [ -z "${ZLINK_KEYSTORE:-}" ]; then
  ZLINK_KEYSTORE="$TMP/zlink.p12"
  printf '%s' "$ZLINK_KEYSTORE_BASE64" | tr -d '\r\n ' | base64 -d > "$ZLINK_KEYSTORE" || fail "ZLINK_KEYSTORE_BASE64 is not valid base64."
fi
unset ZLINK_KEYSTORE_BASE64
export ZLINK_KEYSTORE_PASSWORD
# newest apksigner in the Android SDK (apksigner.bat on Windows; the default SDK folders when ANDROID_HOME isn't set)
SIGNER=${APKSIGNER:-}
for sdk in "${ANDROID_HOME:-}" "${LOCALAPPDATA:-}/Android/Sdk" "$HOME/Library/Android/sdk"; do
  [ -n "$SIGNER" ] || SIGNER=$(ls "$sdk"/build-tools/*/apksigner "$sdk"/build-tools/*/apksigner.bat 2>/dev/null | sort -V | tail -1 || true)
done
[ -n "$SIGNER" ] || fail "apksigner not found."
OLD=(--ks "$OLD_KEYSTORE" --ks-key-alias "$OLD_ALIAS" --ks-pass pass:android --key-pass pass:android)
NEW=(--ks "$ZLINK_KEYSTORE" --ks-key-alias "$NEW_ALIAS" --ks-pass env:ZLINK_KEYSTORE_PASSWORD)

"$SIGNER" rotate --out "$TMP/lineage" --old-signer "${OLD[@]}" --set-installed-data true --set-rollback false \
  --new-signer "${NEW[@]}"
"$SIGNER" sign --in "$IN" --out "$OUT" --lineage "$TMP/lineage" --v4-signing-enabled false "${OLD[@]}" --next-signer "${NEW[@]}"

# What Android 13+ sees must be the private key, never the public one.
# (apksigner lists the signer for the newest Android first, then the old key for Android 12 and earlier.)
sha() { "$SIGNER" verify --print-certs --min-sdk-version 33 "$1" | grep 'certificate SHA-256' | sed 's/.*digest: *//;q'; }
WAS=$(sha "$IN"); NOW=$(sha "$OUT")
[ -n "$NOW" ] && [ "$NOW" != "$WAS" ] || fail "$OUT is still signed with the old key."
echo "$OUT signed. Certificate SHA-256: $NOW"
