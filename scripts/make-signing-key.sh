#!/usr/bin/env bash
# Make ZLink's private signing key. Run ONCE, on Jay's own PC (Git Bash on Windows):
#   bash scripts/make-signing-key.sh
# Writes ~/.zlink/ (never the repo): zlink-release.p12, password.txt, github-secret.txt and fingerprints.txt.
# Prints only the fingerprints, which are public. What to do with each file: docs/signing-key.md
set -euo pipefail
DIR="${ZLINK_KEY_DIR:-$HOME/.zlink}"
if [ -e "$DIR/zlink-release.p12" ]; then
  echo "There is already a key in $DIR. It is never replaced: builds signed with another key could not update ZLink."
  exit 1
fi
command -v openssl >/dev/null || { echo "openssl not found. On Windows, run this in Git Bash."; exit 1; }
umask 077
mkdir -p "$DIR"
TMP=$(mktemp -d)
trap 'rm -rf -- "${TMP:?}"' EXIT
# Windows' openssl ends lines with CR LF, and Git Bash rewrites "file:/c/..." arguments: so no line end, and env:
ZP=$(openssl rand -hex 24 | tr -d '\r\n')
[ ${#ZP} -eq 48 ] || { echo "Could not make a password; nothing was saved."; exit 1; }
export ZP
printf '%s' "$ZP" > "$DIR/password.txt"
# a config file instead of -subj: Git Bash rewrites "/CN=..." into a Windows path
printf '[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=ext\n[dn]\nCN=ZLink\n[ext]\nbasicConstraints=CA:FALSE\n' > "$TMP/c.cnf"
openssl req -x509 -newkey rsa:4096 -sha256 -days 18250 -config "$TMP/c.cnf" -passout env:ZP \
  -keyout "$TMP/k.pem" -out "$TMP/c.pem" 2>/dev/null
openssl pkcs12 -export -name zlink -inkey "$TMP/k.pem" -in "$TMP/c.pem" -passin env:ZP -passout env:ZP -out "$TMP/zlink.p12"
openssl pkcs12 -in "$TMP/zlink.p12" -passin env:ZP -nokeys >/dev/null 2>&1 \
  || { echo "The new key could not be read back; nothing was saved."; exit 1; }
openssl base64 -A -in "$TMP/zlink.p12" > "$DIR/github-secret.txt"
{
  echo "SHA-256 (Android developer verification):"
  openssl x509 -in "$TMP/c.pem" -noout -fingerprint -sha256 | sed 's/.*=//'
  echo "SHA-1 (Google Drive sign-in):"
  openssl x509 -in "$TMP/c.pem" -noout -fingerprint -sha1 | sed 's/.*=//'
} > "$DIR/fingerprints.txt"
mv "$TMP/zlink.p12" "$DIR/zlink-release.p12"
echo "Key saved in $DIR"
cat "$DIR/fingerprints.txt"
echo "Next: docs/signing-key.md"
