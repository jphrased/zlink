#!/usr/bin/env bash
# Runs ./gradlew (from the current directory) and retries ONLY when the failure is a download problem
# (Gradle Plugin Portal / Maven miss or network error), e.g. builds 114 and the PR 23 merge build:
#   Plugin [id: 'org.gradle.toolchains.foojay-resolver-convention', version: '1.0.0'] was not found
#   ... could not resolve plugin artifact ...
# A real compile or test failure fails at once, with no retry.
#   cd android && bash ../scripts/gradle-retry.sh assembleRelease --no-daemon
set -o pipefail
for attempt in 1 2 3; do
  log=$(mktemp)
  ./gradlew "$@" 2>&1 | tee "$log"
  code=${PIPESTATUS[0]}
  [ "$code" = 0 ] && exit 0
  if grep -qE "could not resolve plugin artifact|Could not resolve [a-zA-Z0-9_.-]+:|Could not GET|Could not HEAD|Read timed out|Connection reset|Connect timed out|Remote host terminated" "$log" && [ "$attempt" -lt 3 ]; then
    echo "::warning title=Gradle download retry::attempt $attempt failed on a download/network error; retrying in $((attempt * 30)) s"
    sleep $((attempt * 30))
    continue
  fi
  exit "$code"
done
