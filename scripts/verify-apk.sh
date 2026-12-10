#!/usr/bin/env bash
# Release APK check after R8: every component the manifest declares, plus the classes and methods
# that are started by name or reflection, must still exist in the dex. A missing one is the
# ClassNotFoundException / NoSuchMethodException you would otherwise only see on the phone or watch.
#
#   scripts/verify-apk.sh <apk> [Class | Class#method ...]
#
# Uses apkanalyzer from the Android SDK command-line tools (preinstalled on GitHub's Ubuntu runners).
set -euo pipefail
APK="$1"; shift
fail() { echo "::error title=R8 verification failed::$*"; echo "FAIL: $*" >&2; exit 1; }
[ -f "$APK" ] || fail "APK not found: $APK"

AA="$(command -v apkanalyzer || true)"
if [ -z "$AA" ]; then
  for d in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}" /usr/local/lib/android/sdk; do
    [ -n "$d" ] || continue
    AA="$(ls "$d"/cmdline-tools/*/bin/apkanalyzer 2>/dev/null | sort -r | head -1 || true)"
    [ -n "$AA" ] && break
  done
fi
[ -n "$AA" ] || fail "apkanalyzer not found (set ANDROID_HOME)"

WORK="$(mktemp -d)"
"$AA" manifest print "$APK" > "$WORK/manifest.xml" || fail "apkanalyzer could not read the manifest of $APK"
"$AA" dex packages --defined-only "$APK" > "$WORK/dex.txt" || fail "apkanalyzer could not list the dex of $APK"
# columns: type state defined referenced size name [method signature]
awk '$1=="C"{print $NF}' "$WORK/dex.txt" | sort -u > "$WORK/classes.txt"
awk '$1=="M"{ $1=$2=$3=$4=$5=""; sub(/^ +/, ""); print }' "$WORK/dex.txt" > "$WORK/methods.txt"
NCLS=$(wc -l < "$WORK/classes.txt")
[ "$NCLS" -gt 100 ] || { head -20 "$WORK/dex.txt"; fail "only $NCLS classes listed; apkanalyzer output format changed?"; }

PKG="$(grep -o 'package="[^"]*"' "$WORK/manifest.xml" | head -1 | cut -d'"' -f2)"
echo "APK: $APK  package=$PKG  classes=$NCLS"

missing=0
check_class() {
  if grep -qxF "$1" "$WORK/classes.txt"; then echo "  ok    $1"; else echo "  MISSING class $1"; missing=$((missing+1)); fi
}
check_method() { # Class#method → the method must be defined on that class (constructors are listed without a return type)
  local cls="${1%%#*}" m="${1#*#}"
  if grep -E "^$(printf '%s' "$cls" | sed 's/[.$]/\\&/g') (.* )?$(printf '%s' "$m" | sed 's/[.$]/\\&/g')\(" "$WORK/methods.txt" >/dev/null; then echo "  ok    $cls#$m"; else echo "  MISSING method $cls#$m"; missing=$((missing+1)); fi
}

echo "Manifest components (application, activity, service, receiver, provider):"
# component names: android:name on <activity|service|receiver|provider> elements, relative names resolved against the package
python3 - "$WORK/manifest.xml" "$PKG" > "$WORK/components.txt" <<'PY'
import sys, xml.etree.ElementTree as ET
A = '{http://schemas.android.com/apk/res/android}'
root = ET.parse(sys.argv[1]).getroot(); pkg = sys.argv[2]
app = root.find('application')
res = lambda n: pkg + n if n.startswith('.') else (n if '.' in n else pkg + '.' + n)
if app.get(A + 'name'): print(res(app.get(A + 'name')))  # the Application class
for tag in ('activity', 'service', 'receiver', 'provider'):
    for e in app.iter(tag):
        n = e.get(A + 'name')
        if not n: continue
        print(res(n))
PY
while read -r c; do check_class "$c"; check_method "$c#<init>"; done < "$WORK/components.txt"

if [ "$#" -gt 0 ]; then
  echo "Started by name or reflection:"
  for x in "$@"; do if [[ "$x" == *"#"* ]]; then check_class "${x%%#*}"; check_method "$x"; else check_class "$x"; fi; done
fi

[ "$missing" -eq 0 ] || fail "$missing class(es)/method(s) stripped or renamed by R8 in $(basename "$APK"). Add -keep rules (app.json extraProguardRules or wear/app/proguard-rules.pro)."
echo "R8 verification passed for $(basename "$APK")"
